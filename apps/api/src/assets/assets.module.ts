import { Inject, Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AuthModule } from '../auth/auth.module'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { Asset, AssetSchema, type AssetDocument } from './schemas/asset.schema'
import { ASSET_STORE, type AssetStore } from './store/asset-store'
import { assetStoreProvider } from './store/store.provider'

/**
 * Assets: the model, the store adapter behind `ASSET_STORE`, and (from Task 3)
 * the routes and the variant generator. It never imports `DocumentsModule` —
 * `DocumentsModule` imports *it* for the target checks and the resolver's
 * inlining — so the `Document` model it needs for the `in_use` guard is
 * registered here with its own `forFeature`.
 */
@Module({
  imports: [
    AuthModule,
    KeysModule,
    ProjectsModule,
    MongooseModule.forFeature([{ name: Asset.name, schema: AssetSchema }]),
  ],
  providers: [assetStoreProvider],
  exports: [ASSET_STORE, MongooseModule],
})
export class AssetsModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(Asset.name) private readonly assets: Model<AssetDocument>,
    @Inject(ASSET_STORE) private readonly store: AssetStore,
  ) {}

  async onApplicationBootstrap() {
    // The unique `(projectId, sha256)` index is the dedup rule: a write before
    // it exists could store the same file twice.
    await this.assets.init()
    // After Mongo and Redis have connected and before `listen`: a store that
    // cannot be used fails boot with the adapter's reason (§4.5).
    await this.store.check()
  }
}
