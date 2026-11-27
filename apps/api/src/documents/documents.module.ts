import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AssetsModule } from '../assets/assets.module'
import { AuthModule } from '../auth/auth.module'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { SchemaValidationService } from '../schemas/schema-validation.service'
import { SchemasController } from '../schemas/schemas.controller'
import { SchemasModule } from '../schemas/schemas.module'
import { TypesController } from '../schemas/types.controller'
import { WebhooksCoreModule } from '../webhooks/webhooks-core.module'
import { DocumentsController } from './documents.controller'
import { DocumentsQueryService } from './documents-query.service'
import { DerivedFieldsService } from './derived-fields'
import { DocumentsService } from './documents.service'
import { EnvironmentParamGuard } from './environment-param'
import { FoldersService } from './folders.service'
import { LakesController } from './lakes.controller'
import { LakesService } from './lakes.service'
import { PublishImpactService } from './publish-impact.service'
import { PublishingController } from './publishing.controller'
import { PublishingService } from './publishing.service'
import { ResolverService } from './resolver.service'
import {
  DocumentVersion,
  DocumentVersionSchema,
  type DocumentVersionDocument,
} from './schemas/document-version.schema'
import { Document, DocumentSchema, type DocumentDocument } from './schemas/document.schema'
import { TranslationsService } from './translations.service'
import { WorkQueueService } from './work-queue.service'

/**
 * The content core: documents, their immutable versions, and the folder rules
 * that decide what a document inherits.
 *
 * It imports `ProjectsModule` for the guard that resolves `:project` and the
 * service that resolves `:env`, and `AuthModule` and `KeysModule` for the guard
 * that decides who is asking, and `AssetsModule` for the asset a body points
 * at. Nothing imports it back for *writes* — `ProjectsModule` reads the
 * document model only to refuse removing a locale in use, and `AssetsModule`
 * registers the model rather than importing this one — so the dependency stays
 * one-way in every path that changes content.
 */
@Module({
  imports: [
    // `ActorGuard` is built from `SessionGuard`, `ApiKeyGuard` and
    // `PersonalTokenGuard`, and Nest resolves a guard's dependencies in the
    // module that declares the controller — so all three have to be reachable
    // from here.
    AuthModule,
    KeysModule,
    ProjectsModule,
    // The write path asks it which schema names an environment already holds,
    // and what each of them compiles to.
    SchemasModule,
    // For `AssetsService.byIds`: a save checks every `{ "$asset" }` the schema
    // marked against the row it names. One way round — `AssetsModule` registers
    // the `Document` model itself for its own delete guard rather than importing
    // this module — so there is no cycle and no `forwardRef`.
    AssetsModule,
    // The outbox: every publish, delete and revive writes its webhook rows in
    // its own transaction.
    WebhooksCoreModule,
    MongooseModule.forFeature([
      { name: Document.name, schema: DocumentSchema },
      { name: DocumentVersion.name, schema: DocumentVersionSchema },
    ]),
  ],
  // `SchemasController` and the service behind it live in `schemas/` and are
  // declared here, because the validate action resolves a folder-inherited
  // binding and so needs `FoldersService`; `TypesController` likewise, because
  // the `Lakes` map is read through `LakesService`. The import between the two
  // modules already runs this way; declaring them there instead would need a
  // `forwardRef`, which is a cycle with a decorator on it.
  controllers: [
    DocumentsController,
    LakesController,
    PublishingController,
    SchemasController,
    TypesController,
  ],
  providers: [
    FoldersService,
    DerivedFieldsService,
    DocumentsService,
    LakesService,
    DocumentsQueryService,
    PublishImpactService,
    PublishingService,
    ResolverService,
    SchemaValidationService,
    TranslationsService,
    WorkQueueService,
    EnvironmentParamGuard,
  ],
  exports: [
    FoldersService,
    // The five fields a body has to be read a second way to get, shared by the
    // import's restore and the clone (R7).
    DerivedFieldsService,
    DocumentsService,
    DocumentsQueryService,
    PublishingService,
    ResolverService,
    // Exported for the import commit, which reports — rather than enforces —
    // what the schemas now in force make of a restored environment. The same
    // reader the validate action uses, so the two can never disagree.
    SchemaValidationService,
    // For the MCP tools that mirror `documents.translations` and
    // `documents.workQueue`, which call what those two routes call.
    TranslationsService,
    WorkQueueService,
    // For `get_publish_impact`, which mirrors `publishing.impact`.
    PublishImpactService,
    MongooseModule,
  ],
})
export class DocumentsModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
  ) {}

  async onApplicationBootstrap() {
    // Both unique indexes are correctness, not speed: without the document one
    // a key could exist twice in a locale, and without the version one two
    // concurrent writers could both append version 4 and fork the history.
    // Waiting for the build means the first write is already protected rather
    // than racing an index that is still coming up — the duplicate would be
    // accepted, and no later build could remove it.
    await Promise.all([this.documents.init(), this.versions.init()])
  }
}
