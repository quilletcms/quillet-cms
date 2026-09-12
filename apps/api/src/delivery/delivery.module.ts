import { Module } from '@nestjs/common'
import { DocumentsModule } from '../documents/documents.module'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { SchemasModule } from '../schemas/schemas.module'
import { DeliveryCacheService } from './delivery-cache.service'
import { DeliveryInvalidationListener } from './delivery-invalidation.listener'
import { DeliveryQueryService } from './delivery-query.service'
import { DeliveryController } from './delivery.controller'
import { DeliveryKeyGuard } from './guards/delivery-key.guard'
import { DeliveryRateLimitGuard } from './guards/delivery-rate-limit.guard'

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
 * Note what is *absent*: no `AuthModule`, so there is no `SessionGuard` and no
 * `ActorGuard` reachable from here, and a session cookie is not a credential on
 * this surface at all.
 */
@Module({
  imports: [DocumentsModule, ProjectsModule, KeysModule, SchemasModule],
  controllers: [DeliveryController],
  providers: [
    DeliveryCacheService,
    DeliveryQueryService,
    DeliveryInvalidationListener,
    DeliveryKeyGuard,
    DeliveryRateLimitGuard,
  ],
})
export class DeliveryModule {}
