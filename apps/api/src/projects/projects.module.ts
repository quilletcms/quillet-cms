import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AuthModule } from '../auth/auth.module'
import { EnvironmentParamGuard } from '../documents/environment-param'
import {
  DocumentVersion,
  DocumentVersionSchema,
} from '../documents/schemas/document-version.schema'
import { Document, DocumentSchema } from '../documents/schemas/document.schema'
import { EnvironmentDeletionService } from '../environments/environment-deletion.service'
import { EnvironmentsService } from '../environments/environments.service'
import {
  Environment,
  EnvironmentSchema,
  type EnvironmentDocument,
} from '../environments/schemas/environment.schema'
import { KeysController } from '../keys/keys.controller'
import { KeysModule } from '../keys/keys.module'
import { Promotion, PromotionSchema } from '../promotion/schemas/promotion.schema'
import { WebhooksCoreModule } from '../webhooks/webhooks-core.module'
import { ProjectRoleGuard } from './guards/project-role.guard'
import { MembersController } from './members.controller'
import { MembershipsService } from './memberships.service'
import { ProjectsController } from './projects.controller'
import { ProjectDeletionService } from './project-deletion.service'
import { ProjectsService } from './projects.service'
import { Membership, MembershipSchema, type MembershipDocument } from './schemas/membership.schema'
import { Project, ProjectSchema, type ProjectDocument } from './schemas/project.schema'

/**
 * Projects, their members, their environments and their API keys.
 *
 * One module rather than four because they are one unit: creating a project
 * writes three of those collections in a single transaction, and every
 * environment, member and key route is authorised by the same
 * `ProjectRoleGuard`. Splitting them would buy a set of circular imports and
 * nothing else. `KeysController` lives here for that reason, while the key
 * *model* and the guard that authenticates one stay in `KeysModule`, which
 * `AuthModule` needs and so cannot import this one.
 */
@Module({
  imports: [
    // For `ActorGuard`, which must run in front of `ProjectRoleGuard`, and for
    // the `User` model the member list joins against.
    AuthModule,
    // For `KeysService`, which `KeysController` below is the front of, and for
    // the `ApiKey` model it exports: `EnvironmentDeletionService` revokes the
    // keys bound to a deleted environment inside that deletion's own
    // transaction, which a call into `KeysService` could not join.
    KeysModule,
    // For `EnvironmentsService`, which raises `environment.created` through the
    // outbox, and `EnvironmentDeletionService`, which raises
    // `environment.deleted`. The core module imports nothing back.
    WebhooksCoreModule,
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Membership.name, schema: MembershipSchema },
      { name: Environment.name, schema: EnvironmentSchema },
      // Read for the locale-in-use check and the environment's document count;
      // written only by `EnvironmentDeletionService`. Registered a second time
      // on the same connection, which Mongoose treats as the same model.
      { name: Document.name, schema: DocumentSchema },
      // Written from here in one place only: `EnvironmentDeletionService`.
      { name: DocumentVersion.name, schema: DocumentVersionSchema },
      // `EnvironmentDeletionService` drops the records of a promotion into the
      // environment it removes (R11), inside that deletion's own transaction.
      // Registered here rather than imported from `PromotionModule`: that
      // module needs `EnvironmentsService` and `ProjectRoleGuard` from this
      // one, and a module that imported it back would be a cycle Nest resolves
      // only with `forwardRef`.
      { name: Promotion.name, schema: PromotionSchema },
    ]),
  ],
  // `EnvironmentsController` is *not* here, and that is the one surprise in
  // this module. Its create route clones (§6), which writes content — so it
  // needs `CloneService`, which needs `DocumentsModule`, which imports this
  // module. `PromotionModule` declares it instead, for exactly the reason
  // `DocumentsModule` declares `SchemasController`: a controller sits on the
  // side of the arrow its dependencies are on, and the alternative is a
  // `forwardRef`, which is a cycle with a decorator on it.
  controllers: [ProjectsController, MembersController, KeysController],
  providers: [
    ProjectsService,
    MembershipsService,
    EnvironmentsService,
    EnvironmentDeletionService,
    ProjectDeletionService,
    ProjectRoleGuard,
    // Declared here as well as in the three modules that own content routes:
    // Nest resolves a guard's dependencies in the module declaring the
    // controller, and `EnvironmentsController`'s `:env` routes are behind it.
    // It needs only `EnvironmentsService`, which this module provides — so
    // this stays a provider rather than an import of `DocumentsModule`, which
    // imports this one.
    EnvironmentParamGuard,
  ],
  // Every content route resolves its project through the guard and its
  // environment through `EnvironmentsService`.
  exports: [
    ProjectsService,
    MembershipsService,
    EnvironmentsService,
    // For `EnvironmentsController`, which `PromotionModule` declares.
    EnvironmentDeletionService,
    ProjectRoleGuard,
    MongooseModule,
  ],
})
export class ProjectsModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(Membership.name) private readonly memberships: Model<MembershipDocument>,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
  ) {}

  async onApplicationBootstrap() {
    // Mongoose builds these in the background as soon as the models compile.
    // Waiting means the very first request is already protected by the unique
    // slug, membership and environment-key indexes, rather than racing one
    // that is still building — the duplicate would be accepted, and no later
    // index build could remove it.
    await Promise.all([this.projects.init(), this.memberships.init(), this.environments.init()])
  }
}
