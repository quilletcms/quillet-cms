import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { ConfigError } from '../../config/config.schema'
import type { AssetStore, StoredObject } from './asset-store'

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
    const full = resolve(this.root, key)
    // No key this API builds holds a backslash or a percent escape, so either is a caller that is not this API.
    if (key === '' || /[\\%]/.test(key) || !full.startsWith(this.root + sep)) {
      throw new Error(`Asset key "${key}" resolves outside the asset root`)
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
      const real = await realpathOrNull(probe)
      if (real !== null) {
        if (real !== root && !real.startsWith(root + sep)) {
          throw new Error(`Asset path "${path}" resolves outside the asset root`)
        }
        return
      }
      const parent = dirname(probe)
      // Walked past the filesystem root without finding anything, so the asset
      // root itself is gone and there is nothing under it to reach.
      if (parent === probe) {
        throw new Error(`Asset path "${path}" resolves outside the asset root`)
      }
      probe = parent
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
    try {
      // `lstat` rather than `stat`: a key that is a symlink is not an asset
      // this store wrote, and following it is how a reader would be served a
      // file from outside the root.
      const info = await lstat(path)
      if (!info.isFile()) return null
      await this.assertWithinRoot(path)
      return { size: info.size }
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

/** `realpath`, with "there is nothing there" as a value rather than as a throw. */
async function realpathOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    // `ENOTDIR` is the same answer through a different door: an ancestor is a
    // file, so nothing below it exists either.
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw err
  }
}
