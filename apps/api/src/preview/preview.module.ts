import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { PreviewCoreModule } from './preview-core.module'
import { PreviewController } from './preview.controller'
import { PreviewMintRateLimitGuard } from './preview-rate-limit.guard'
import { PreviewService } from './preview.service'

/**
 * The mint route and nothing else.
 *
 * `ProjectsModule` supplies `ProjectRoleGuard`, `EnvironmentsService` and —
 * through its re-exported `MongooseModule` — the `Document` model the key
 * check reads. `AuthModule` and `KeysModule` supply the three halves of
 * `ActorGuard`, which Nest resolves in whichever module declares the
 * controller. `PreviewCoreModule` supplies the signer, and is the only thing
 * `DeliveryModule` shares with this: delivery must not reach an authenticating
 * guard, and a single module holding both halves would put one in its import
 * graph.
 */
@Module({
  imports: [AuthModule, KeysModule, ProjectsModule, PreviewCoreModule],
  controllers: [PreviewController],
  // `EnvironmentParamGuard` is declared here as it is in the three other
  // modules owning content routes: Nest builds a guard in the module declaring
  // the controller, and `ProjectsModule` exports the service it needs rather
  // than the guard itself.
  providers: [PreviewService, EnvironmentParamGuard, PreviewMintRateLimitGuard],
})
export class PreviewModule {}
