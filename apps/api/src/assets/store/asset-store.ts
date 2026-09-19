import type { Readable } from 'node:stream'

export type StoredObject = {
  stream: Readable
  /** The whole object's size, whatever range was asked for. */
  size: number
  range: { start: number; end: number } | null
}

/**
 * Where bytes live, behind one shape (§4.1). `put` takes a *path*: an upload
 * is spooled to a temporary file while it is hashed and sniffed, so by the time
 * it is stored its size is known — one `PutObject` with a `ContentLength`,
 * no multipart machinery.
 */
export interface AssetStore {
  /** Writes a whole file from a local path. Overwriting is allowed and idempotent. */
  put(key: string, file: { path: string; size: number; mime: string }): Promise<void>
  /**
   * Moves one object. `to` is replaced if something is there; a missing `from`
   * is an error, because a caller that moves what it never wrote has a bug.
   */
  move(from: string, to: string): Promise<void>
  /** A readable stream of a key, or `null` when there is nothing at it. `range` is inclusive bytes. */
  get(key: string, range?: { start: number; end: number }): Promise<StoredObject | null>
  head(key: string): Promise<{ size: number } | null>
  /** Removes every key under a prefix. Missing keys are not an error. */
  deletePrefix(prefix: string): Promise<void>
  /** Once at boot; throws a `ConfigError` when the store cannot be used. */
  check(): Promise<void>
}

export const ASSET_STORE = Symbol('ASSET_STORE')

/**
 * A key no adapter will touch.
 *
 * Its own class because the public bytes route has to tell it apart from a
 * store that is merely down: a refused key is a bug or a symlink somebody
 * planted under the asset root, which is a logged 500, while an unreachable
 * bucket is a 503 the caller may retry (§6.1). Answering the first as the
 * second would file tampering as a transient outage nobody reads.
 */
export class AssetKeyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AssetKeyError'
  }
}

/** Everything `assetPrefix`, `originalKey` and `variantKey` can spell, and nothing else. */
const KEY_CHARACTERS = /^[A-Za-z0-9._/-]+$/

/** S3's own ceiling, and far above anything `assetPrefix` produces. */
const MAX_KEY_LENGTH = 1024

/**
 * The one grammar both adapters accept, checked before either touches anything.
 *
 * Shared rather than written per adapter, because the two used to disagree:
 * disk refused a backslash, a percent escape and anything that resolved out of
 * its root, while S3 would have written `p/../escape` into the bucket under
 * exactly that name. A key that one backend refuses has to be a key the other
 * refuses too, or the same bug is a containment failure on one deployment and a
 * working URL on the next.
 *
 * A trailing slash is allowed because `deletePrefix` takes a directory; an
 * empty segment anywhere else, and `.` or `..` as a segment, are not — those
 * are the spellings that mean something other than themselves on a filesystem.
 */
export function assertAssetKey(key: string): void {
  const refuse = (why: string): never => {
    throw new AssetKeyError(`Asset key "${key}" ${why}`)
  }
  if (key === '') refuse('is empty')
  if (key.length > MAX_KEY_LENGTH) refuse(`is longer than ${MAX_KEY_LENGTH} characters`)
  if (!KEY_CHARACTERS.test(key)) refuse('holds a character no asset key is built from')
  const segments = key.split('/')
  segments.forEach((segment, index) => {
    // The last one may be empty: that is the trailing slash of a prefix.
    if (segment === '' && index < segments.length - 1) refuse('has an empty path segment')
    if (segment === '.' || segment === '..') refuse('walks the path it names')
  })
}

/**
 * The same grammar as a question rather than a refusal.
 *
 * For a value that is *checked* rather than *used* — `ASSET_S3_PREFIX`, which
 * is prepended to every key an adapter addresses and so has to satisfy exactly
 * what the keys do. The alternative was a second, looser pattern in the config
 * schema, which is how `../escape` became an accepted prefix.
 */
export function isAssetKey(key: string): boolean {
  try {
    assertAssetKey(key)
    return true
  } catch {
    return false
  }
}

/** `{projectId}/{assetId}/` — one prefix per asset, the project first (§4.2). */
export const assetPrefix = (projectId: string, assetId: string): string =>
  `${projectId}/${assetId}/`

export const originalKey = (projectId: string, assetId: string): string =>
  `${assetPrefix(projectId, assetId)}original`

export const variantKey = (
  projectId: string,
  assetId: string,
  width: number,
  format: string,
): string => `${assetPrefix(projectId, assetId)}w${width}.${format}`

/**
 * `{projectId}/imports/{importId}/` — where an import's bytes wait until its
 * commit. Under the project, so a project's own prefix still holds everything
 * of its; `imports` can never be mistaken for an asset id, which is 26 base32
 * characters (§4.2).
 */
export const importPrefix = (projectId: string, importId: string): string =>
  `${projectId}/imports/${importId}/`

export const importKey = (projectId: string, importId: string, assetId: string): string =>
  `${importPrefix(projectId, importId)}${assetId}`
