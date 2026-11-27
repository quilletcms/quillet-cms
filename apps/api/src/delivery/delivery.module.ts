import { Module } from '@nestjs/common'
import { AssetsModule } from '../assets/assets.module'
import { DocumentsModule } from '../documents/documents.module'
import { KeysModule } from '../keys/keys.module'
import { PreviewCoreModule } from '../preview/preview-core.module'
import { ProjectsModule } from '../projects/projects.module'
import { SchemasModule } from '../schemas/schemas.module'
import { SearchCoreModule } from '../search/search-core.module'
import { DeliveryCacheModule } from './delivery-cache.module'
import { DeliveryInvalidationListener } from './delivery-invalidation.listener'
import { AssetDeliveryController } from './asset-delivery.controller'
import { DeliveryQueryService } from './delivery-query.service'
import { DeliveryController } from './delivery.controller'
import { DeliveryKeyGuard } from './guards/delivery-key.guard'
import { DeliveryPreAuthGuard } from './guards/delivery-preauth.guard'
import { DeliveryRateLimitGuard } from './guards/delivery-rate-limit.guard'
import { LakeDeliveryService } from './lake-delivery.service'

/**
 * The public delivery API and the cache in front of it.
 *
 * It consumes and exports nothing: `DocumentsModule` gives it the resolver and
 * the models, `SchemasModule` the one question the listing asks about the
 * environment's components — which of them have their single instance at a
 * reserved key (§6.6) — `ProjectsModule` and `KeysModule` what the guard needs
 * to decide whether a key may read this environment, and nothing anywhere
 * imports this module back. The invalidation listener is the only wire in the other
 * direction, and it is an event subscription rather than a dependency — which
 * is what lets publishing stay unaware that a cache exists at all.
 *
 * `PreviewCoreModule` is the one exception to "consumes nothing but what the
 * read needs": it is the signer alone, so `?preview=` can be checked without a
 * database read on a public route (§6). It brings no route and no session with
 * it.
 *
 * Note what is *absent*: no `AuthModule`, so there is no `SessionGuard` and no
 * `ActorGuard` reachable from here, and a session cookie is not a credential on
 * this surface at all.
 */
@Module({
  imports: [
    DocumentsModule,
    ProjectsModule,
    KeysModule,
    AssetsModule,
    SchemasModule,
    PreviewCoreModule,
    DeliveryCacheModule,
    // The index's *read*, and only that: `SearchModule` — the listener and the
    // rebuild route — is not in this graph, exactly as `PreviewModule` is not.
    SearchCoreModule,
  ],
  // `AssetDeliveryController` first, and the order is load-bearing: it is
  // mounted at `d/v1/:project/assets/:id` and `DeliveryController` at
  // `d/v1/:project/:env/…`, so Express would hand `/d/v1/acme/assets/b7k2…`
  // to whichever of the two was registered first. Registered this way round,
  // `assets` is the asset route; the environment key reserved in
  // `EnvironmentsController` is what stops anything from wanting it to be an
  // environment instead (§3.4).
  controllers: [AssetDeliveryController, DeliveryController],
  providers: [
    DeliveryQueryService,
    DeliveryInvalidationListener,
    DeliveryKeyGuard,
    DeliveryPreAuthGuard,
    DeliveryRateLimitGuard,
    LakeDeliveryService,
  ],
})
export class DeliveryModule {}
