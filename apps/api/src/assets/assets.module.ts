import { Inject, Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { Asset, AssetSchema, type AssetDocument } from './schemas/asset.schema'
import { ASSET_STORE, type AssetStore } from './store/asset-store'
import { assetStoreProvider } from './store/store.provider'

/**
 * Assets: the model, the store adapter behind `ASSET_STORE`, and (from Task 3)
 * the routes and the variant generator. It never imports `DocumentsModule` —
 * `DocumentsModule` imports *it* for the target checks and the resolver's
 * inlining — so the `Document` model it needs for the `in_use` guard is
 * registered here with its own `forFeature`.
 *
 * `AuthModule`, `KeysModule` and `ProjectsModule` arrive in Task 3 with the
 * controller and service that need them: imported now they would be three
 * module graphs booted for nothing, and `ProjectsModule` is the one most
 * likely to become a cycle once something here depends on it.
 */
@Module({
  imports: [MongooseModule.forFeature([{ name: Asset.name, schema: AssetSchema }])],
  providers: [assetStoreProvider],
  exports: [ASSET_STORE, MongooseModule],
})
export class AssetsModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(Asset.name) private readonly assets: Model<AssetDocument>,
    @Inject(ASSET_STORE) private readonly store: AssetStore,
  ) {}

  async onApplicationBootstrap() {
    // Waits for whatever this deployment's index building is. With `autoIndex`
    // on — everywhere but production — that is the indexes themselves, so the
    // unique `(projectId, sha256)` that makes an upload dedup rather than
    // duplicate exists before the first write. In production `autoIndex` is
    // off and this builds nothing: there the guarantee comes from
    // `npm run migrate`, run before any pod of the release takes traffic.
    await this.assets.init()
    // After Mongo and Redis have connected and before `listen`: a store that
    // cannot be used fails boot with the adapter's reason (§4.5).
    await this.store.check()
  }
}
