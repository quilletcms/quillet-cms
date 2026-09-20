import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { WebhookTestRateLimitGuard } from './test-rate-limit.guard'
import { WebhooksController } from './webhooks.controller'
import { WebhooksCoreModule } from './webhooks-core.module'
import { WebhooksService } from './webhooks.service'

/**
 * The management routes. `AuthModule` and `KeysModule` because Nest resolves
 * a guard's dependencies in the module that declares the controller and
 * `ActorGuard` is built from both; `ProjectsModule` for `ProjectRoleGuard`
 * and the environment list; the core module for everything that delivers.
 * Exports nothing: nobody calls the management API from inside.
 */
@Module({
  imports: [AuthModule, KeysModule, ProjectsModule, WebhooksCoreModule],
  controllers: [WebhooksController],
  providers: [WebhooksService, WebhookTestRateLimitGuard],
})
export class WebhooksModule {}
