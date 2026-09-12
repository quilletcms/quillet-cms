import type { Provider } from '@nestjs/common'
import { ConfigService } from '../../config/config.module'
import { ConfigError } from '../../config/config.schema'
import { ASSET_STORE, type AssetStore } from './asset-store'
import { DiskAssetStore } from './disk.store'
import { S3AssetStore } from './s3.store'

/** Chosen once at boot by `ASSET_BACKEND`; nothing outside `assets/store/` knows which one runs. */
export const assetStoreProvider: Provider = {
  provide: ASSET_STORE,
  inject: [ConfigService],
  useFactory: (config: ConfigService): AssetStore => {
    const { assets } = config.get()
    if (assets.backend !== 's3') return new DiskAssetStore(assets.diskRoot)
    // `parseConfig`'s `superRefine` has already established the whole S3 group
    // under this backend, so this cannot be null. Thrown rather than fallen
    // back from all the same: a deployment that asked for a bucket and was
    // handed a disk store would write its uploads to a path nobody mounted,
    // and only notice when the pod restarted.
    if (!assets.s3) {
      throw new ConfigError('ASSET_BACKEND=s3 without a complete ASSET_S3_* group')
    }
    return new S3AssetStore(assets.s3)
  },
}
