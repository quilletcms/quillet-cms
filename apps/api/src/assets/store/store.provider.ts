import type { Provider } from '@nestjs/common'
import { ConfigService } from '../../config/config.module'
import { ASSET_STORE, type AssetStore } from './asset-store'
import { DiskAssetStore } from './disk.store'
import { S3AssetStore } from './s3.store'

/** Chosen once at boot by `ASSET_BACKEND`; nothing outside `assets/store/` knows which one runs. */
export const assetStoreProvider: Provider = {
  provide: ASSET_STORE,
  inject: [ConfigService],
  useFactory: (config: ConfigService): AssetStore => {
    const { assets } = config.get()
    if (assets.backend === 's3' && assets.s3) return new S3AssetStore(assets.s3)
    return new DiskAssetStore(assets.diskRoot)
  },
}
