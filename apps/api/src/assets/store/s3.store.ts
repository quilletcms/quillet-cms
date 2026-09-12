import type { S3Config } from '../../config/config.schema'
import type { AssetStore, StoredObject } from './asset-store'

/**
 * The S3-compatible backend — a placeholder until Task 2 fills it in.
 *
 * It exists now so `store.provider.ts` can choose between the two backends and
 * compile, and it throws rather than returning nothing so a deployment that
 * sets `ASSET_BACKEND=s3` against this build fails loudly at boot — `check()`
 * runs before the process listens — instead of on its first upload.
 */
export class S3AssetStore implements AssetStore {
  constructor(private readonly config: S3Config) {}

  private unbuilt(): never {
    throw new Error(`s3 backend arrives in Task 2 (bucket ${this.config.bucket})`)
  }

  put(): Promise<void> {
    return this.unbuilt()
  }

  get(): Promise<StoredObject | null> {
    return this.unbuilt()
  }

  head(): Promise<{ size: number } | null> {
    return this.unbuilt()
  }

  deletePrefix(): Promise<void> {
    return this.unbuilt()
  }

  check(): Promise<void> {
    return this.unbuilt()
  }
}
