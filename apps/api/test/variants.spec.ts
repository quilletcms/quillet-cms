import { Logger } from '@nestjs/common'
import type Redis from 'ioredis'
import { Readable } from 'node:stream'
import { StorageUnavailableException } from '../src/common/errors/storage-unavailable'
import { TransformBusyException } from '../src/common/errors/transform-busy'
import { FieldValidationException } from '../src/common/errors/field-error'
import { parseVariantQuery } from '../src/assets/variant-query'
import type { AssetStore } from '../src/assets/store/asset-store'
import type { ConfigService } from '../src/config/config.module'
import { SHUTDOWN_GRACE_MS_DEFAULT } from '../src/config/config.schema'
import { decideVariant, defaultFormatOf, VariantsService } from '../src/assets/variants.service'

const WIDTHS = [320, 640, 960, 1280, 1920, 2560]

/** Only what `VariantsService` reads: the transform ceiling and the shutdown drain. */
const settings = (transformConcurrency = 4, shutdownGraceMs = SHUTDOWN_GRACE_MS_DEFAULT) =>
  ({
    get: () => ({ assets: { transformConcurrency }, shutdownGraceMs }),
  }) as unknown as ConfigService
const wide = { mime: 'image/png', animated: false, width: 2400 }

describe('variant parameters', () => {
  it('reads w and f, and treats absent or empty as unset', () => {
    expect(parseVariantQuery({ w: '640', f: 'webp' }, WIDTHS)).toEqual({
      width: 640,
      format: 'webp',
    })
    expect(parseVariantQuery({}, WIDTHS)).toEqual({ width: null, format: null })
    expect(parseVariantQuery({ w: '', f: '' }, WIDTHS)).toEqual({ width: null, format: null })
  })

  /**
   * The damaging shape the review reproduced: a valid `w` beside a repeated
   * `f` used to discard *both* and answer the 2400-pixel original under the
   * original's strong ETag with a year of `immutable` caching. A `srcset`
   * template that appends `&f=webp` to a URL already carrying one shipped the
   * full-size original to a phone, and a CDN held it for twelve months.
   */
  it('refuses an unreadable field rather than discarding the valid one beside it', () => {
    expect(() => parseVariantQuery({ w: '320', f: ['webp', 'avif'] }, WIDTHS)).toThrow(
      FieldValidationException,
    )
    try {
      parseVariantQuery({ w: ['320', '640'], f: 'gif' }, WIDTHS)
    } catch (err) {
      // Both fields at once: a caller fixing the URL should not have to ask twice.
      expect((err as FieldValidationException).getResponse()).toMatchObject({
        fields: {
          w: 'Use one of: 320, 640, 960, 1280, 1920, 2560.',
          f: 'Use one of: webp, avif, jpeg, png.',
        },
      })
    }
  })

  /** A name the route does not read is not a variant anybody asked for. */
  it('leaves an unknown parameter name alone', () => {
    expect(parseVariantQuery({ 'w[]': '640' }, WIDTHS)).toEqual({ width: null, format: null })
    expect(parseVariantQuery({ W: '640', F: 'webp' }, WIDTHS)).toEqual({
      width: null,
      format: null,
    })
  })

  it.each([
    [{ w: '999' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ w: '640.5' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ f: 'gif' }, 'f', 'Use one of: webp, avif, jpeg, png.'],
    [{ f: 'JPEG' }, 'f', 'Use one of: webp, avif, jpeg, png.'],
    // Express 5's `simple` parser gives a repeated field an array. It is the
    // field, given twice, so §7.1 refuses it on that field — it is never a
    // query nobody sent, and it must never answer the original.
    [{ w: ['320', '640'] }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ f: ['webp', 'avif'] }, 'f', 'Use one of: webp, avif, jpeg, png.'],
    // `Number()` reads all of these as 640. Same bytes, same key — but each is
    // a distinct URL a CDN caches separately, and the allow-list is what is
    // supposed to bound how many of those there can be.
    [{ w: '0x280' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ w: '6.4e2' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ w: '640.0' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ w: ' 640' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
    [{ w: '+640' }, 'w', 'Use one of: 320, 640, 960, 1280, 1920, 2560.'],
  ])('refuses %p on %s', (query, field, message) => {
    expect(() => parseVariantQuery(query, WIDTHS)).toThrow(FieldValidationException)
    try {
      parseVariantQuery(query, WIDTHS)
    } catch (err) {
      expect((err as FieldValidationException).getResponse()).toMatchObject({
        fields: { [field]: message },
      })
    }
  })
})

describe('deciding a variant', () => {
  it('never upscales: a width at or above the image’s own is the image’s width', () => {
    expect(decideVariant(wide, { width: 640, format: 'webp' })).toEqual({
      width: 640,
      format: 'webp',
    })
    expect(decideVariant(wide, { width: 2560, format: null })).toEqual({
      width: 2400,
      format: 'png',
    })
    expect(decideVariant({ ...wide, width: 640 }, { width: 640, format: null })).toEqual({
      width: 640,
      format: 'png',
    })
  })

  it('keeps the original format unless asked, and turns a GIF into PNG', () => {
    expect(
      decideVariant(
        { mime: 'image/jpeg', animated: false, width: 800 },
        { width: null, format: 'avif' },
      ),
    ).toEqual({ width: 800, format: 'avif' })
    expect(
      decideVariant({ mime: 'image/gif', animated: false, width: 8 }, { width: 320, format: null }),
    ).toEqual({ width: 8, format: 'png' })
    expect(defaultFormatOf('image/webp')).toBe('webp')
  })

  it('answers null where a variant cannot be made, or nothing was asked for', () => {
    expect(decideVariant(wide, { width: null, format: null })).toBeNull()
    expect(
      decideVariant(
        { mime: 'image/gif', animated: true, width: 1 },
        { width: 320, format: 'webp' },
      ),
    ).toBeNull()
    expect(
      decideVariant(
        { mime: 'image/svg+xml', animated: false, width: null },
        { width: 320, format: null },
      ),
    ).toBeNull()
    expect(
      decideVariant(
        { mime: 'application/pdf', animated: false, width: null },
        { width: 320, format: 'webp' },
      ),
    ).toBeNull()
  })
})

/**
 * The queue is a denial-of-service control, not an optimisation: the bytes
 * route is public and unauthenticated, and a transform is the most expensive
 * thing this process does. So what matters is that a full queue *refuses*
 * rather than growing, and that a transform which throws gives its slot back —
 * a leaked slot would take the route down for good after 32 failures.
 */
describe('the transform queue', () => {
  const SOURCE = {
    _id: 'aaaaaaaaaaaaaaaaaaaaaaaaaa',
    projectId: 'p1',
    mime: 'image/png',
  } as unknown as Parameters<VariantsService['serve']>[0]
  const slotsOf = (service: VariantsService) => (service as unknown as { pending: number }).pending

  /** A store with nothing in it whose originals cannot be read, and a lock nobody else holds. */
  function failing(concurrency = 4): { service: VariantsService; lock: string[] } {
    const lock: string[] = []
    const store = {
      head: async () => null,
      // Nothing is cached; it is the *original* this store cannot hand over.
      get: async (key: string) => {
        if (key.endsWith('/original')) throw new Error('the bucket went away')
        return null
      },
    } as unknown as AssetStore
    const redis = {
      set: async (key: string) => {
        lock.push(`set ${key}`)
        return 'OK'
      },
      eval: async (_script: string, _keys: number, key: string) => {
        lock.push(`release ${key}`)
        return 1
      },
    } as unknown as Redis
    return { service: new VariantsService(store, redis, settings(concurrency)), lock }
  }

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })
  afterAll(() => {
    jest.restoreAllMocks()
  })

  it('gives the slot back when a transform throws', async () => {
    const { service, lock } = failing()
    await expect(service.serve(SOURCE, { width: 320, format: 'webp' })).rejects.toBeInstanceOf(
      StorageUnavailableException,
    )
    expect(slotsOf(service)).toBe(0)
    // And the cross-replica lock too, or every other replica would wait out its
    // thirty seconds for a file this one already failed to write.
    expect(lock).toEqual([
      'set q:av:aaaaaaaaaaaaaaaaaaaaaaaaaa:320.webp',
      'release q:av:aaaaaaaaaaaaaaaaaaaaaaaaaa:320.webp',
    ])
  })

  it('refuses past the configured ceiling rather than queueing, and takes no slot doing it', async () => {
    const { service, lock } = failing()
    expect(service.maxPending).toBe(4)
    ;(service as unknown as { pending: number }).pending = service.maxPending
    await expect(service.serve(SOURCE, { width: 320, format: 'webp' })).rejects.toBeInstanceOf(
      TransformBusyException,
    )
    expect(slotsOf(service)).toBe(service.maxPending)
    expect(lock.at(-1)).toBe('release q:av:aaaaaaaaaaaaaaaaaaaaaaaaaa:320.webp')
  })

  /**
   * The ceiling is a memory bound, so a deployment that raises its memory limit
   * has to be able to raise this with it — and one that does not must not be
   * stuck with a number derived from a container it is not running in.
   */
  it('takes its ceiling from the configuration', () => {
    const { service } = failing(2)
    expect(service.maxPending).toBe(2)
  })
})

/**
 * §7.2's actual promise: *one* transform at a time per variant, across every
 * replica.
 *
 * The lock is not an optimisation. This route is public, unauthenticated and
 * the most expensive thing the process does, so a waiter that gives up and
 * transforms anyway turns one decode into as many as there are readers — and
 * the images it happens to costs the most on (a 50-megapixel AVIF takes longer
 * than any wait worth making a reader sit through) are exactly the ones the
 * lock exists for. A loser therefore re-attempts the lock on every turn and
 * takes a deliberate 503 when it runs out of budget; it never transforms beside
 * the winner.
 */
describe('one transform at a time per variant', () => {
  const SOURCE = {
    _id: 'bbbbbbbbbbbbbbbbbbbbbbbbbb',
    projectId: 'p1',
    mime: 'image/png',
  } as unknown as Parameters<VariantsService['serve']>[0]

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  /**
   * A real `SET NX` and a store that only holds what a transform wrote, with
   * `generate` itself replaced by a stopwatch: what is under test is the
   * waiting in `serve`, not `sharp`.
   */
  function harness(options: { transformMs: number; waitMs: number; failFirst?: boolean }) {
    const held = new Map<string, string>()
    const written = new Set<string>()
    const counts = { transforms: 0, running: 0, peak: 0 }
    const store = {
      head: async (key: string) => (written.has(key) ? { size: 1 } : null),
      get: async (key: string) =>
        written.has(key) ? { stream: Readable.from(['x']), size: 1, range: null } : null,
    } as unknown as AssetStore
    const redis = {
      set: async (key: string, value: string) => {
        if (held.has(key)) return null
        held.set(key, value)
        return 'OK'
      },
      del: async (key: string) => (held.delete(key) ? 1 : 0),
      eval: async (_script: string, _keys: number, key: string, token: string) => {
        if (held.get(key) === token) held.delete(key)
        return 1
      },
    } as unknown as Redis
    const service = new VariantsService(store, redis, settings())
    const knobs = service as unknown as { waitMs: number; pollMs: number }
    knobs.waitMs = options.waitMs
    knobs.pollMs = 25
    jest
      .spyOn(service as unknown as { generate: unknown }, 'generate')
      .mockImplementation(async (...args: unknown[]) => {
        const key = args[3] as string
        counts.transforms += 1
        counts.running += 1
        counts.peak = Math.max(counts.peak, counts.running)
        await sleep(options.transformMs)
        counts.running -= 1
        if (options.failFirst && counts.transforms === 1) throw new StorageUnavailableException()
        written.add(key)
        return { stream: Readable.from(['x']), size: 1 }
      })
    return { service, counts }
  }

  /**
   * The wait and the shutdown drain govern the same request from opposite
   * ends, and the drain is the one that wins.
   *
   * A waiter may hold a connection open for twenty seconds; a pod that has
   * been told to stop waits `SHUTDOWN_GRACE_MS` for its in-flight requests and
   * then closes anyway. With the wait the longer of the two, a rolling deploy
   * handed a cold-variant reader a dropped connection rather than its image or
   * its deliberate 503 — and a dropped connection is the one answer a caller
   * cannot act on.
   */
  it('never waits longer than the drain will honour', () => {
    const budgetOf = (graceMs: number): number => {
      const service = new VariantsService(
        {} as unknown as AssetStore,
        {} as unknown as Redis,
        settings(4, graceMs),
      )
      return (service as unknown as { waitMs: number }).waitMs
    }
    // The default drain is ten seconds, so the full twenty is not available.
    expect(budgetOf(SHUTDOWN_GRACE_MS_DEFAULT)).toBe(8_000)
    expect(budgetOf(SHUTDOWN_GRACE_MS_DEFAULT)).toBeLessThan(SHUTDOWN_GRACE_MS_DEFAULT)
    // Raising the drain is what buys the full wait back, and it stops there.
    expect(budgetOf(30_000)).toBe(20_000)
    expect(budgetOf(120_000)).toBe(20_000)
    // And a drain shorter than the margin still leaves one poll turn, rather
    // than a budget that refuses before the loop has looked once.
    expect(budgetOf(500)).toBe(250)
  })

  it('lets exactly one caller transform when the winner outlasts every waiter’s budget', async () => {
    // The measured case: a large AVIF takes longer than a reader will wait, so
    // every loser's wait expires while the winner is still working.
    const { service, counts } = harness({ transformMs: 400, waitMs: 120 })
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => service.serve(SOURCE, { width: 320, format: 'avif' })),
    )
    expect(counts.transforms).toBe(1)
    expect(counts.peak).toBe(1)
    // The nine that ran out of budget are refused deliberately, not served a
    // second decode of the same image.
    const refused = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof TransformBusyException,
    )
    expect(refused).toHaveLength(9)
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })

  it('hands the lock to one waiter when the winner releases without a file', async () => {
    // A winner whose transform failed releases its lock at once. Exactly one
    // waiter takes it over; the others get the file that waiter wrote.
    const { service, counts } = harness({ transformMs: 60, waitMs: 5_000, failFirst: true })
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => service.serve(SOURCE, { width: 640, format: 'webp' })),
    )
    expect(counts.peak).toBe(1)
    expect(counts.transforms).toBe(2)
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3)
  })
})

/**
 * What the route costs, and what it does when the things it leans on misbehave.
 */
describe('the variant store and lock', () => {
  const SOURCE = {
    _id: 'cccccccccccccccccccccccccc',
    projectId: 'p1',
    mime: 'image/png',
  } as unknown as Parameters<VariantsService['serve']>[0]

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })
  afterAll(() => {
    jest.restoreAllMocks()
  })

  /**
   * The hot path: every request for a variant some replica has already made.
   * `get` already answers `null` for a key that is not there, so asking `head`
   * first doubled the store's latency and its request cost on the route's most
   * common answer.
   */
  it('reads a cached variant in one store call', async () => {
    const calls: string[] = []
    const store = {
      head: async (key: string) => {
        calls.push(`head ${key}`)
        return { size: 3 }
      },
      get: async (key: string) => {
        calls.push(`get ${key}`)
        return { stream: Readable.from(['abc']), size: 3, range: null }
      },
    } as unknown as AssetStore
    const redis = {
      set: async () => {
        throw new Error('the lock must not be reached for a variant that exists')
      },
    } as unknown as Redis
    const service = new VariantsService(store, redis, settings())
    const made = await service.serve(SOURCE, { width: 320, format: 'webp' })
    expect(made.size).toBe(3)
    expect(calls).toEqual(['get p1/cccccccccccccccccccccccccc/w320.webp'])
  })

  /**
   * A transform that outruns the lock's thirty seconds must not delete the lock
   * whichever replica holds it *now* — that would let a third start beside the
   * second, eroding the same §7.2 guarantee the wait exists for.
   */
  it('deletes only its own lock, never whoever holds it now', async () => {
    const held = new Map<string, string>()
    const lock = 'q:av:cccccccccccccccccccccccccc:640.webp'
    let ownedAtTakeover: string | undefined
    const store = {
      head: async () => null,
      get: async (key: string) => {
        if (key.endsWith('/original')) {
          // The takeover happens *inside* the transform, which is the only
          // moment it can: the lock this caller took has to be somebody else's
          // by the time the `finally` releases it. Hanging it off the store
          // call rather than off a timer is what makes the ordering a fact of
          // the test rather than a race between the poll and timer phases —
          // scheduled with `setTimeout(0)` it lost that race in roughly three
          // runs of four, and a `serve()` that had already released its own
          // lock made the assertions below pass without the compare-and-delete
          // ever running.
          ownedAtTakeover = held.get(lock)
          held.set(lock, 'the-next-replica')
          throw new Error('the bucket went away')
        }
        return null
      },
    } as unknown as AssetStore
    const redis = {
      set: async (key: string, value: string) => {
        if (held.has(key)) return null
        held.set(key, value)
        return 'OK'
      },
      // A stand-in for Redis, not for the release: it runs the script it is
      // handed rather than assuming what that script says. A bare `del`
      // deletes whoever holds the key now; only a script that reads the key
      // and compares leaves the next replica's lock alone. That is what makes
      // this case fail if the fenced release is ever replaced by a plain DEL.
      eval: async (script: string, _keys: number, key: string, token: string) => {
        const fenced = script.includes("redis.call('get', KEYS[1]) == ARGV[1]")
        if (fenced && held.get(key) !== token) return 0
        held.delete(key)
        return 1
      },
    } as unknown as Redis
    const service = new VariantsService(store, redis, settings())
    await expect(service.serve(SOURCE, { width: 640, format: 'webp' })).rejects.toBeInstanceOf(
      StorageUnavailableException,
    )
    // The lock really was this caller's own token when the takeover displaced
    // it, so the release that followed was a compare-and-delete against a key
    // that had moved — not a release of a lock nobody held.
    expect(ownedAtTakeover).toMatch(/^[0-9a-f]{32}$/)
    expect(held.get(lock)).toBe('the-next-replica')
  })

  /**
   * Redis being unreachable is a dependency being down, and every other
   * dependency failure on this route answers 503 `unavailable`. A raw rejection
   * escaped as a generic 500 instead.
   */
  it('answers a Redis that is down with the same 503 as a store that is down', async () => {
    const store = {
      head: async () => null,
      get: async () => null,
    } as unknown as AssetStore
    const redis = {
      set: async () => {
        throw new Error('Connection is closed.')
      },
    } as unknown as Redis
    const service = new VariantsService(store, redis, settings())
    await expect(service.serve(SOURCE, { width: 320, format: 'png' })).rejects.toBeInstanceOf(
      StorageUnavailableException,
    )
  })
})
