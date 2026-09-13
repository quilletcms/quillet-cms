import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common'
import type Redis from 'ioredis'
import { randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'
import { StorageUnavailableException } from '../common/errors/storage-unavailable'
import { TransformBusyException } from '../common/errors/transform-busy'
import { ConfigService } from '../config/config.module'
import { REDIS } from '../db/redis.module'
import { NOT_FOUND } from '../delivery/inputs'
import { isVariantSource, MAX_PIXELS } from './image-probe'
import type { Asset } from './schemas/asset.schema'
import { ASSET_STORE, originalKey, variantKey, type AssetStore } from './store/asset-store'
import type { VariantRequest } from './variant-query'
import type { VariantFormat } from './views'

/** A variant that can actually be made: the *effective* width, never the asked-for one. */
export type Variant = { width: number; format: VariantFormat }

/** What deciding a variant needs to know about the image. */
type Source = Pick<Asset, 'mime' | 'animated' | 'width'>

/** What serving one needs to know about the row. */
type Stored = Pick<Asset, '_id' | 'projectId' | 'mime'>

/**
 * Fixed, because they are what browsers decode (§7.1).
 *
 * Not configurable, and not negotiated on `Accept`: an explicit `?f=` gives a
 * URL exactly one body, which is what a CDN cache and a `srcset` both want.
 */
export const ENCODINGS = {
  webp: { quality: 80 },
  avif: { quality: 50, effort: 4 },
  jpeg: { quality: 82, mozjpeg: true },
  png: {},
} satisfies Record<VariantFormat, object>

/** The original's own format is kept when `f` is absent; GIF is not an output format. */
export function defaultFormatOf(mime: string): VariantFormat {
  switch (mime) {
    case 'image/jpeg':
      return 'jpeg'
    case 'image/webp':
      return 'webp'
    case 'image/avif':
      return 'avif'
    default:
      return 'png'
  }
}

/**
 * Which variant a request gets, if any.
 *
 * The effective width is the smaller of the asked-for and the image's own, so
 * `?w=2560` on a 2400-pixel image and `?w=2400` are one variant rather than two
 * cache entries holding identical bytes — and a variant is never larger in
 * pixels than the original it came from. An SVG, an animated GIF or a non-image
 * takes no variant however it is asked, and neither does a request that asked
 * for nothing (§7.1, §7.4, §7.5).
 */
export function decideVariant(asset: Source, request: VariantRequest): Variant | null {
  if (!isVariantSource(asset.mime) || asset.animated || asset.width === null) return null
  if (request.width === null && request.format === null) return null
  return {
    width: request.width === null ? asset.width : Math.min(request.width, asset.width),
    format: request.format ?? defaultFormatOf(asset.mime),
  }
}

/** How long a winner holds the lock. */
const LOCK_TTL_SECONDS = 30

/**
 * How long a loser keeps trying before it takes the 503 instead.
 *
 * Above the worst transform this route can be asked for, and below the lock's
 * own TTL. A 49.9-megapixel source — §7.6's ceiling — encodes to AVIF in about
 * 7.5 s on an idle machine, so the five seconds this used to wait expired
 * *during* exactly the transforms the lock exists for: every reader of one cold
 * large photo gave up together and decoded it again. Below `LOCK_TTL_SECONDS`
 * so a waiter never outlives the lock it is waiting on.
 */
const WAIT_MS = 20_000
const POLL_MS = 250

/**
 * How much of the shutdown drain a waiter must leave for its own answer.
 *
 * A waiter that gave up at the exact moment the pod closed would have nowhere
 * to write its 503. One poll turn is not enough margin for a refusal to reach
 * the socket through an event loop that is also finishing everything else.
 */
const DRAIN_MARGIN_MS = 2_000

/**
 * The wait a **draining** process can actually honour.
 *
 * The two numbers govern the same request from opposite ends: this one says how
 * long a waiter may hold a connection open, and `SHUTDOWN_GRACE_MS` says how
 * long a pod that has been told to stop will wait for its in-flight requests
 * before closing anyway. When the wait is the longer of the two — 20 s against
 * the 10 s default — a rolling deploy hands a cold-variant reader a dropped
 * connection instead of its image or its deliberate 503, which is the one
 * answer a caller cannot retry on.
 *
 * **The drain governs.** A 503 a caller can act on beats a socket that closes
 * mid-wait, so the budget is clamped to the grace period less
 * `DRAIN_MARGIN_MS`. At the 10 s default that is 8 s, which is only just above
 * the 7.45 s a 49.9-megapixel AVIF was measured at: a deployment that serves
 * originals near §7.6's ceiling should raise `SHUTDOWN_GRACE_MS` to at least
 * the wait it wants plus this margin, and raising it is what buys the full 20 s
 * back. Never below one poll turn, or the loop would refuse before it looked.
 */
const waitBudget = (shutdownGraceMs: number): number =>
  Math.max(POLL_MS, Math.min(WAIT_MS, shutdownGraceMs - DRAIN_MARGIN_MS))

/**
 * Release the lock only if it is still ours.
 *
 * A bare `DEL` deletes whatever holds the key now, so a transform that outran
 * `LOCK_TTL_SECONDS` would hand its successor's lock away and let a third
 * replica start beside it — the same §7.2 guarantee, eroded from the other end.
 */
const RELEASE_LOCK =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end\nreturn 0"

@Injectable()
export class VariantsService {
  private readonly logger = new Logger(VariantsService.name)
  private pending = 0
  // Fields rather than the constants directly, so a test can drive the waiting
  // loop without sitting through twenty real seconds of it.
  private waitMs: number
  private pollMs = POLL_MS

  constructor(
    @Inject(ASSET_STORE) private readonly store: AssetStore,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: ConfigService,
  ) {
    this.waitMs = waitBudget(config.get().shutdownGraceMs)
  }

  /**
   * More than this many transforms in flight in one process is a 503.
   *
   * A memory ceiling, not a tuning knob, and read from the configuration
   * because it has to move with the container's memory limit rather than being
   * frozen into the image. `sharp.concurrency(2)` does *not* bound this: it
   * caps libvips' worker threads inside one pipeline, while this caps how many
   * pipelines run at once — six concurrent 23.5-megapixel transforms were
   * measured at 396 MB peak RSS against 172 MB for the same six in sequence.
   * The old thirty-two was several gigabytes against a 768Mi limit, so the pod
   * died of the very burst the 503 exists to refuse. See
   * `AssetConfig.transformConcurrency`.
   */
  get maxPending(): number {
    return this.config.get().assets.transformConcurrency
  }

  decide(asset: Source, request: VariantRequest): Variant | null {
    return decideVariant(asset, request)
  }

  /**
   * The variant's bytes: from the store if any replica has made it, else made
   * here under a cross-replica lock and stored before it is answered (§7.2).
   *
   * One transform at a time per variant, across every replica — a correctness
   * rule and not an optimisation, because this route is public, keyless and the
   * most expensive thing the process does. A loser never falls through to
   * transforming beside the winner: it polls for the winner's file and
   * *re-attempts the lock* on every turn, so a winner that died, failed or let
   * its lock expire is replaced by exactly one waiter rather than by all of
   * them at once. A waiter that runs out of budget is refused with the busy
   * 503, which is an answer a caller can retry — a second decode of the same
   * image is not.
   *
   * **What that costs, per waiting turn:** one store `head` *and* one Redis
   * `SET NX`. Re-attempting the lock is what buys the guarantee above, and it
   * is not free: over a whole budget a single waiter was measured at 83 `head`
   * and 84 `SET`, so thirty-nine readers arriving on one cold URL together are
   * ~3.1k store `HEAD`s and ~3.1k Redis commands inside the wait. The Redis
   * half is the one to watch — the object store is per-deployment, while Redis
   * is the single dependency every route in this service shares.
   */
  async serve(asset: Stored, variant: Variant): Promise<{ stream: Readable; size: number }> {
    const projectId = String(asset.projectId)
    const key = variantKey(projectId, asset._id, variant.width, variant.format)
    const found = await this.fromStore(key)
    if (found) return found

    const lock = `q:av:${asset._id}:${variant.width}.${variant.format}`
    // A token rather than a flag, so the lock is released with a
    // compare-and-delete: a transform that outran `LOCK_TTL_SECONDS` would
    // otherwise delete whichever replica holds the lock *now*, letting a third
    // start beside the second.
    const token = randomBytes(16).toString('hex')
    const deadline = Date.now() + this.waitMs
    let waited = false
    let held = await this.acquire(lock, token)
    while (!held) {
      waited = true
      await new Promise((resolve) => setTimeout(resolve, this.pollMs))
      // `head` rather than `get`, so a poll that finds nothing costs the store
      // a header and not a body.
      if (await this.present(key)) {
        const ready = await this.fromStore(key)
        if (ready) return ready
      }
      held = await this.acquire(lock, token)
      if (!held && Date.now() >= deadline) throw new TransformBusyException()
    }
    // Only for a waiter, and only under the lock: the winner may have written
    // the file and released between this caller's last look and its own
    // acquisition, and transforming again would answer a question already
    // answered. A caller that won on its first attempt looked a moment ago.
    if (waited) {
      const ready = await this.fromStore(key)
      if (ready) {
        await this.release(lock, token)
        return ready
      }
    }
    try {
      return await this.generate(projectId, asset, variant, key)
    } finally {
      // Released whatever happened, a refusal included: a lock held for its
      // full thirty seconds after a failure would make every other replica
      // wait out its budget for a file that is never coming.
      await this.release(lock, token)
    }
  }

  /**
   * `SET … NX`: whether this caller is the one that transforms.
   *
   * Redis being unreachable is a dependency being down, and every other
   * dependency failure on this route is a 503 `unavailable` the caller may
   * retry. Left to escape, the rejection was a generic 500 instead.
   */
  private async acquire(lock: string, token: string): Promise<boolean> {
    try {
      return (await this.redis.set(lock, token, 'EX', LOCK_TTL_SECONDS, 'NX')) === 'OK'
    } catch (err) {
      this.report(lock, err)
      throw new StorageUnavailableException()
    }
  }

  /**
   * The lock back, but only if it is still this caller's.
   *
   * A failure to release is swallowed: the variant has been made, and turning a
   * served image into an error over a lock that expires in thirty seconds
   * anyway would be the worse answer.
   */
  private async release(lock: string, token: string): Promise<void> {
    await this.redis.eval(RELEASE_LOCK, 1, lock, token).catch(() => undefined)
  }

  /** Whether the winner's file has landed yet, without opening it. */
  private async present(key: string): Promise<boolean> {
    return (await this.sizeOf(key)) !== null
  }

  /**
   * The variant's size without opening it, or `null` when no replica has made
   * it yet.
   *
   * What a `HEAD` needs and the whole of what it needs (§6.1). `serve()` cannot
   * answer this question cheaply: it reads the object because it has a body to
   * hand back, so a `HEAD` routed through it paid a full `GetObject` for a
   * header — the same defect the original path had before `@Head` was declared
   * ahead of `@Get`. A variant that does not exist yet answers `null` rather
   * than a size, because its length cannot be known without encoding it.
   */
  async peek(asset: Stored, variant: Variant): Promise<number | null> {
    return this.sizeOf(
      variantKey(String(asset.projectId), asset._id, variant.width, variant.format),
    )
  }

  /** The object's size from its header alone; a store that is down is the same 503 as everywhere else here. */
  private async sizeOf(key: string): Promise<number | null> {
    try {
      const found = await this.store.head(key)
      return found ? found.size : null
    } catch (err) {
      this.report(key, err)
      throw new StorageUnavailableException()
    }
  }

  /**
   * The variant from the store, in one call.
   *
   * `get` already answers `null` for a key that is not there, so a `head` in
   * front of it doubled the store's latency and its request cost on this
   * route's most common answer — a request for a variant some replica has
   * already made. §7.1's "by `head`/`get`" is licence, not a requirement of two
   * round trips.
   */
  private async fromStore(key: string): Promise<{ stream: Readable; size: number } | null> {
    try {
      const object = await this.store.get(key)
      return object ? { stream: object.stream, size: object.size } : null
    } catch (err) {
      this.report(key, err)
      throw new StorageUnavailableException()
    }
  }

  private async generate(
    projectId: string,
    asset: Pick<Asset, '_id'>,
    variant: Variant,
    key: string,
  ): Promise<{ stream: Readable; size: number }> {
    // Before a byte is read and before a slot is taken: a queue that refuses
    // after doing the expensive part would not be a queue.
    if (this.pending >= this.maxPending) throw new TransformBusyException()
    this.pending += 1
    const source = join(tmpdir(), `quillet-variant-src-${randomBytes(8).toString('hex')}`)
    const out = join(tmpdir(), `quillet-variant-${randomBytes(8).toString('hex')}`)
    try {
      // A row whose original is gone — a restore from two different moments
      // (§12) — is the same 404 the bytes route answers for the same row, not
      // a 503. "Retry shortly" about a file that is never coming back would be
      // a lie a public caller acts on for ever.
      const original = await this.store.get(originalKey(projectId, asset._id))
      if (!original) throw new NotFoundException(NOT_FOUND)
      await pipeline(original.stream, createWriteStream(source))
      // `.rotate()` first, so orientation is applied and then stripped with
      // everything else; `sharp` keeps no metadata unless asked, so a variant
      // carries no EXIF and no GPS. `withoutEnlargement` is the never-upscale
      // rule a second time, for an original whose stored width has drifted from
      // the row's.
      await sharp(source, { limitInputPixels: MAX_PIXELS })
        .rotate()
        .resize({ width: variant.width, withoutEnlargement: true })
        .toFormat(variant.format, ENCODINGS[variant.format])
        .toFile(out)
      const { size } = await stat(out)
      await this.store.put(key, { path: out, size, mime: `image/${variant.format}` })
      // Answered from the file just written, which is removed once the response
      // has read it — or once the caller has destroyed the stream, which is
      // what a client that disconnected mid-transform leaves behind.
      const stream = createReadStream(out)
      stream.once('close', () => void rm(out, { force: true }))
      return { stream, size }
    } catch (err) {
      await rm(out, { force: true })
      // `NotFoundException` among them, or the catch-all below would rewrite
      // the missing-original 404 straight back into a 503.
      if (
        err instanceof TransformBusyException ||
        err instanceof StorageUnavailableException ||
        err instanceof NotFoundException
      ) {
        throw err
      }
      this.report(key, err)
      throw new StorageUnavailableException()
    } finally {
      // The slot comes back on every path. Leaking one is how a route that
      // works today answers 503 for ever after its thirty-third failure.
      this.pending -= 1
      await rm(source, { force: true })
    }
  }

  private report(key: string, err: unknown): void {
    this.logger.error(`Variant ${key} failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}
