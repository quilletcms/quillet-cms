import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { DocumentsModule } from '../documents/documents.module'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { WebhooksCoreModule } from '../webhooks/webhooks-core.module'
import { SyncController } from './sync.controller'
import { SyncQueryService } from './sync-query.service'
import { SyncService } from './sync.service'

/**
 * The endpoints the `quillet` CLI needs and nothing else does.
 *
 * A module of its own rather than two more routes on `DocumentsModule`, for the
 * same reason `DeliveryModule` is one: it is a separate consumer with a
 * separate audience. It imports the content core and exports nothing, so the
 * dependency runs one way — `DocumentsModule` has no idea a CLI exists, and the
 * write ordering it owns is reused here as a primitive rather than copied.
 *
 * `AuthModule` and `KeysModule` are here because Nest resolves a guard's
 * dependencies in the module that declares the controller, and `ActorGuard` is
 * built from all three of `SessionGuard`, `ApiKeyGuard` and
 * `PersonalTokenGuard`. `EnvironmentParamGuard` is a provider rather than an
 * import because `DocumentsModule` keeps it to itself.
 */
@Module({
  // `WebhooksCoreModule` for the outbox: a push's deletions are one
  // `content.deleted` row, written in the push's own transaction.
  imports: [AuthModule, KeysModule, ProjectsModule, DocumentsModule, WebhooksCoreModule],
  controllers: [SyncController],
  providers: [SyncService, SyncQueryService, EnvironmentParamGuard],
  // The one thing another slice reads from here: `PromotionModule`'s compare
  // is the CLI's compare over two environments rather than two machines, and
  // both must cover exactly the same rows (§4.5).
  exports: [SyncQueryService],
})
export class SyncModule {}
