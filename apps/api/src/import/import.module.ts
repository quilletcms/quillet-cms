import { Module, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AssetsModule } from '../assets/assets.module'
import { AuthModule } from '../auth/auth.module'
import { DocumentsModule } from '../documents/documents.module'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { SchemasModule } from '../schemas/schemas.module'
import { ImportCommitService } from './import-commit.service'
import { ImportController } from './import.controller'
import { ImportsService, SWEEP_INTERVAL_MS } from './imports.service'
import { ImportDocument, ImportDocumentSchema } from './schemas/import-document.schema'
import {
  ProjectImport,
  ProjectImportSchema,
  type ProjectImportDocument,
} from './schemas/import.schema'

/**
 * Backup and restore's server half: the staging collections, the three routes
 * and the sweeper.
 *
 * A module of its own for the reason `SyncModule` is one: it is a separate
 * consumer with a separate audience, and nothing else in the API has any reason
 * to know an import exists. It imports the content core, the assets core and
 * the schema reader, and exports nothing — so the dependency runs one way and
 * the pieces it reuses (`FoldersService`, `AssetFoldersService`,
 * `SchemasService`, `SchemaValidationService`) are used as primitives rather
 * than copied.
 */
@Module({
  imports: [
    // `ActorGuard` is built from both halves, and Nest resolves a guard's
    // dependencies in the module that declares the controller.
    AuthModule,
    KeysModule,
    // For `ProjectRoleGuard`, and for the `Project` model the commit's quota
    // increment writes.
    ProjectsModule,
    DocumentsModule,
    AssetsModule,
    SchemasModule,
    MongooseModule.forFeature([
      { name: ProjectImport.name, schema: ProjectImportSchema },
      { name: ImportDocument.name, schema: ImportDocumentSchema },
    ]),
  ],
  controllers: [ImportController],
  providers: [ImportsService, ImportCommitService],
})
export class ImportModule implements OnApplicationBootstrap, OnModuleDestroy {
  /** The sweeper's timer, kept so a shutdown can stop it. */
  private timer: NodeJS.Timeout | null = null

  constructor(
    @InjectModel(ProjectImport.name) private readonly imports: Model<ProjectImportDocument>,
    private readonly service: ImportsService,
  ) {}

  async onApplicationBootstrap() {
    await this.imports.init()
    // The sweeper, not the TTL index, is what actually frees an expired
    // import's bytes: the row is the only record of which keys they were
    // written under, so Mongo's own expiry runs an hour behind this and only
    // ever finds rows this has already dealt with. `unref` so a process — or a
    // test harness — with nothing else to do is not held open by it.
    this.timer = setInterval(() => {
      void this.service.sweep().catch(() => undefined)
    }, SWEEP_INTERVAL_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
