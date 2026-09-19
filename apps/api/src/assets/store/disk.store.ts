import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { ConfigError } from '../../config/config.schema'
import { AssetKeyError, assertAssetKey, type AssetStore, type StoredObject } from './asset-store'

/**
 * A mounted volume. Every key is resolved against the root and checked to stay
 * under it before any filesystem call — defence in depth, since no part of a
 * key comes from a request (§4.3, §10).
 */
export class DiskAssetStore implements AssetStore {
  /** Absolute and normalised once, so `startsWith(root + sep)` is a sound test. */
  private readonly root: string

  /**
   * The root with every symlink resolved, memoised.
   *
   * A root cannot move under a running process, and this is consulted on every
   * write and read; the lexical check below cannot answer for it, because on
   * macOS a `tmpdir()` root is already a link (`/var` → `/private/var`).
   */
  private real: string | null = null

  constructor(root: string) {
    this.root = resolve(root)
  }

  private pathOf(key: string): string {
    // The shared grammar first — a backslash, a percent escape, an empty
    // segment or a `..` is refused identically on both backends — and then the
    // one question only a root can answer: where this key lands under it.
    assertAssetKey(key)
    const full = resolve(this.root, key)
    if (!full.startsWith(this.root + sep)) {
      throw new AssetKeyError(`Asset key "${key}" resolves outside the asset root`)
    }
    return full
  }

  private async realRoot(): Promise<string> {
    if (this.real !== null) return this.real
    try {
      this.real = await realpath(this.root)
      return this.real
    } catch {
      // Nothing exists there yet, so nothing can be under it either. Not
      // memoised: `check()` is about to create it, and then it has a real path.
      return this.root
    }
  }

  /**
   * Where `path` really lands, once symlinks are followed.
   *
   * `pathOf` judges the *spelling* of a key; this judges the filesystem it
   * lands in. A link planted under the root is the one way a lexically clean
   * key can still leave it — and the bytes under this root are served
   * publicly, so a link that escaped would be too.
   *
   * The deepest ancestor that exists is the one whose identity can be read;
   * anything below it is about to be created *inside* it.
   */
  private async assertWithinRoot(path: string): Promise<void> {
    const root = await this.realRoot()
    let probe = path
    for (;;) {
      const real = await resolvePath(probe)
      if (real === null) {
        const parent = dirname(probe)
        // Walked past the filesystem root without finding anything, so the
        // asset root itself is gone and there is nothing under it to reach.
        if (parent === probe) {
          throw new AssetKeyError(`Asset path "${path}" resolves outside the asset root`)
        }
        probe = parent
        continue
      }
      // Something is here. Either it resolves under the root, or this call does
      // not happen: an unresolvable link is one whose target nobody can vouch
      // for, which is the same answer as one pointing somewhere else.
      if (real === UNRESOLVABLE || (real !== root && !real.startsWith(root + sep))) {
        throw new AssetKeyError(`Asset path "${path}" resolves outside the asset root`)
      }
      return
    }
  }

  async put(key: string, file: { path: string; size: number; mime: string }): Promise<void> {
    const target = this.pathOf(key)
    // Before `mkdir`, not after: creating a directory through a link would
    // already be a write outside the root.
    await this.assertWithinRoot(dirname(target))
    await mkdir(dirname(target), { recursive: true })
    // A temporary name in the target directory, then one `rename`: a reader
    // never sees a half-written file.
    const temp = `${target}.tmp-${randomBytes(6).toString('hex')}`
    try {
      await copyFile(file.path, temp)
      await rename(temp, target)
    } catch (err) {
      await rm(temp, { force: true })
      throw err
    }
  }

  async move(from: string, to: string): Promise<void> {
    const source = this.pathOf(from)
    const target = this.pathOf(to)
    await this.assertWithinRoot(dirname(source))
    await this.assertWithinRoot(dirname(target))
    await mkdir(dirname(target), { recursive: true })
    // One `rename`, which is the same atomic step `put` ends with: a reader sees
    // the old object or the new one, never a half-copied one.
    await rename(source, target)
  }

  async get(key: string, range?: { start: number; end: number }): Promise<StoredObject | null> {
    const found = await this.head(key)
    if (!found) return null
    const path = this.pathOf(key)
    const stream = range
      ? createReadStream(path, { start: range.start, end: range.end })
      : createReadStream(path)
    return { stream, size: found.size, range: range ?? null }
  }

  async head(key: string): Promise<{ size: number } | null> {
    const path = this.pathOf(key)
    // Before the `lstat`, not after: `lstat` follows every ancestor, so a key
    // under an escaping link directory would otherwise be measured outside the
    // root and only then refused. Reads are guarded as closely as writes —
    // §10 makes everything under this root publicly served.
    await this.assertWithinRoot(path)
    try {
      // `lstat` rather than `stat` so that a key which is itself a link inside
      // the root — pointing at something that is not an asset — reads as
      // nothing rather than as whatever it names.
      const info = await lstat(path)
      return info.isFile() ? { size: info.size } : null
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    const path = this.pathOf(prefix)
    await this.assertWithinRoot(path)
    await rm(path, { recursive: true, force: true })
  }

  async check(): Promise<void> {
    const probe = resolve(this.root, `.probe-${randomBytes(4).toString('hex')}`)
    try {
      await mkdir(this.root, { recursive: true })
      await writeFile(probe, 'ok')
      await unlink(probe)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new ConfigError(`ASSET_DISK_ROOT: ${this.root} is not a writable directory (${reason})`)
    }
  }
}

/** A path that is there but cannot be followed: a dangling link, or a loop. */
const UNRESOLVABLE = Symbol('UNRESOLVABLE')

/**
 * Where a path really is — `null` when nothing is there at all.
 *
 * Existence is decided with `lstat` and *then* resolved, rather than with
 * `realpath` alone, because `realpath` answers `ENOENT` for a **dangling**
 * symlink. A link with no target is very much there, and it is precisely the
 * ancestor a containment walk must not climb past: read as "nothing here", the
 * walk would carry on to a parent that really is inside the root and approve
 * the write. So a path that is present but unresolvable is its own answer, and
 * the caller refuses it — it is not under the root by any reading.
 */
async function resolvePath(path: string): Promise<string | typeof UNRESOLVABLE | null> {
  try {
    await lstat(path)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    // `ENOTDIR` is the same answer through a different door: an ancestor is a
    // file, so nothing below it exists either. `ELOOP` is not: `lstat` follows
    // every *ancestor*, so a cycle used as an intermediate directory is met
    // here rather than by the `realpath` below — and reported raw, it would
    // leave a publicly served route with a Node errno instead of the guard's
    // own refusal. Present and unresolvable, like a dangling link.
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    if (code === 'ELOOP') return UNRESOLVABLE
    throw err
  }
  try {
    return await realpath(path)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') return UNRESOLVABLE
    throw err
  }
}
