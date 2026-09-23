import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { AuthModule } from '../auth/auth.module'
import { DocumentsModule } from '../documents/documents.module'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { EnvironmentsController } from '../environments/environments.controller'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { SyncModule } from '../sync/sync.module'
import { WebhooksCoreModule } from '../webhooks/webhooks-core.module'
import { CloneService } from './clone.service'
import { PromotionController } from './promotion.controller'
import { CloneRateLimitGuard, PromotionRateLimitGuard } from './promotion-rate-limit.guard'
import { PromotionService } from './promotion.service'
import { Promotion, PromotionSchema } from './schemas/promotion.schema'

/**
 * The promotion slice: the collection, the compare, and the routes over both.
 *
 * `MongooseModule.forFeature` is exported rather than kept private, so a module
 * that needs the records and does not need the routes can have them. The
 * environment deletion is not one of them — it drops an environment's records
 * (R11) from inside `ProjectsModule`, which this module imports, and registers
 * the model itself rather than closing the circle. The migration needs neither:
 * it reconciles the indexes by walking every model on the connection (R12).
 */
@Module({
  imports: [
    MongooseModule.forFeature([{ name: Promotion.name, schema: PromotionSchema }]),
    // The environment lookup behind `from`, and the scope reads behind the
    // report. Neither module learns anything about promotion in return.
    ProjectsModule,
    SyncModule,
    // The write path a promotion goes through — `DocumentsService` for the
    // saves and deletions, `FoldersService` for the policy — reused as a
    // primitive rather than copied, exactly as `SyncModule` reuses it.
    DocumentsModule,
    // The outbox: a promotion's revives and deletions are its own rows, written
    // in its own transaction (R1).
    WebhooksCoreModule,
    // Nest resolves a guard's dependencies in the module that declares the
    // controller, and `ActorGuard` is built from all three of `SessionGuard`,
    // `ApiKeyGuard` and `PersonalTokenGuard`.
    AuthModule,
    KeysModule,
  ],
  // `EnvironmentsController` is declared here rather than in `ProjectsModule`,
  // where the rest of the environment story lives, because its create route
  // clones (§6) — the one environment operation that writes content, and so
  // the one that needs the content core. A controller sits on the side of the
  // arrow its dependencies are on; `DocumentsModule` declares
  // `SchemasController` for the same reason.
  controllers: [PromotionController, EnvironmentsController],
  providers: [
    PromotionService,
    CloneService,
    EnvironmentParamGuard,
    PromotionRateLimitGuard,
    CloneRateLimitGuard,
  ],
  exports: [MongooseModule],
})
export class PromotionModule {}
