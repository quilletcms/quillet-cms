import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { DeliveryCacheModule } from '../delivery/delivery-cache.module'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { SearchCoreModule } from './search-core.module'
import { SearchController } from './search.controller'
import { SearchIndexListener } from './search-index.listener'
import { SearchReindexRateLimitGuard } from './search-rate-limit.guard'

/**
 * Everything that maintains the index, and the route that rebuilds it.
 *
 * `AuthModule` and `KeysModule` supply the three halves of `ActorGuard`, which
 * Nest resolves in whichever module declares the controller; `ProjectsModule`
 * supplies `ProjectRoleGuard` and `EnvironmentsService`. `DeliveryCacheModule`
 * is here for the generation bump alone. `SearchCoreModule` is the model and
 * the services, and `DeliveryModule` imports *that* rather than this one — so
 * the public surface never gains an authenticating guard.
 */
@Module({
  imports: [AuthModule, KeysModule, ProjectsModule, SearchCoreModule, DeliveryCacheModule],
  controllers: [SearchController],
  // `EnvironmentParamGuard` is declared here as it is in the other modules
  // owning `envs/:env` routes: Nest builds a guard in the module declaring the
  // controller, and `ProjectsModule` exports the service it needs rather than
  // the guard itself.
  providers: [SearchIndexListener, EnvironmentParamGuard, SearchReindexRateLimitGuard],
})
export class SearchModule {}
