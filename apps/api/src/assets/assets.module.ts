import { Inject, Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AuthModule } from '../auth/auth.module'
import {
  DocumentVersion,
  DocumentVersionSchema,
} from '../documents/schemas/document-version.schema'
import { Document, DocumentSchema } from '../documents/schemas/document.schema'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { WebhooksCoreModule } from '../webhooks/webhooks-core.module'
import { AssetSigner } from './asset-signer'
import { AssetUrls } from './asset-urls'
import { AssetsController } from './assets.controller'
import { AssetsService } from './assets.service'
import { AssetFoldersController } from './folders/asset-folders.controller'
import { AssetFoldersService } from './folders/asset-folders.service'
import { AssetFolder, AssetFolderSchema } from './folders/schemas/asset-folder.schema'
import { Asset, AssetSchema, type AssetDocument } from './schemas/asset.schema'
import { ASSET_STORE, type AssetStore } from './store/asset-store'
import { ProjectFilesListener } from './project-files.listener'
import { assetStoreProvider } from './store/store.provider'
import { AssetUploadRateLimitGuard } from './upload-rate-limit.guard'
import { VariantsService } from './variants.service'

/**
 * Assets: the model, the store adapter behind `ASSET_STORE`, the management
 * routes, and the variant generator the public bytes route transforms with. It never imports
 * `DocumentsModule` — `DocumentsModule` imports *it* for the target checks and
 * the resolver's inlining — so the `Document` and `DocumentVersion` models the
 * `in_use` guard and the references route read are registered here with their
 * own `forFeature`, which Mongoose resolves to the same models on the same
 * connection.
 */
@Module({
  imports: [
    // For `ActorGuard`, which must run in front of `ProjectRoleGuard`.
    AuthModule,
    // `ActorGuard` authenticates a key through `KeysService`, and the upload
    // routes are reachable by one.
    KeysModule,
    // For `ProjectRoleGuard` itself, and the `Project` and `Environment` models
    // the quota counter and the references route read. `ProjectsModule` does
    // not import this one, so there is no cycle.
    ProjectsModule,
    // The outbox: an upload, a rename and a delete each write their webhook row
    // in the same session as the metadata write.
    WebhooksCoreModule,
    MongooseModule.forFeature([
      { name: Asset.name, schema: AssetSchema },
      { name: AssetFolder.name, schema: AssetFolderSchema },
      { name: Document.name, schema: DocumentSchema },
      { name: DocumentVersion.name, schema: DocumentVersionSchema },
    ]),
  ],
  controllers: [AssetsController, AssetFoldersController],
  providers: [
    assetStoreProvider,
    AssetsService,
    AssetFoldersService,
    AssetUrls,
    AssetSigner,
    AssetUploadRateLimitGuard,
    VariantsService,
    ProjectFilesListener,
  ],
  exports: [
    ASSET_STORE,
    AssetsService,
    AssetFoldersService,
    AssetUrls,
    AssetSigner,
    VariantsService,
    MongooseModule,
  ],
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
