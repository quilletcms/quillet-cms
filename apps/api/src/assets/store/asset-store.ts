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
  /** A readable stream of a key, or `null` when there is nothing at it. `range` is inclusive bytes. */
  get(key: string, range?: { start: number; end: number }): Promise<StoredObject | null>
  head(key: string): Promise<{ size: number } | null>
  /** Removes every key under a prefix. Missing keys are not an error. */
  deletePrefix(prefix: string): Promise<void>
  /** Once at boot; throws a `ConfigError` when the store cannot be used. */
  check(): Promise<void>
}

export const ASSET_STORE = Symbol('ASSET_STORE')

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
