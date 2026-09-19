import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { AuthModule } from '../auth/auth.module'
import { EnvironmentParamGuard } from '../documents/environment-param'
import {
  DocumentVersion,
  DocumentVersionSchema,
} from '../documents/schemas/document-version.schema'
import { Document, DocumentSchema } from '../documents/schemas/document.schema'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { SchemasService } from './schemas.service'
import { TypesController } from './types.controller'

/**
 * What the API knows about schema documents, as opposed to what it does with
 * them: `DocumentsModule` owns the write path and imports this for the one
 * question it cannot answer from the request alone.
 *
 * It registers the two content models itself rather than importing
 * `DocumentsModule` for them — that import runs the other way, and a module
 * that imported it back would be a cycle Nest resolves only with `forwardRef`.
 * The same rule is why `SchemasController` is declared by `DocumentsModule`
 * rather than here: the validate action needs `FoldersService` to resolve a
 * folder-inherited binding, and that lives on the other side of the arrow.
 * `TypesController` is declared here for the mirror of that reason — it asks
 * `SchemasService` for the environment's schemas and nothing else, so the only
 * modules it drags in are the ones its guards are built from, none of which
 * knows content exists.
 */
@Module({
  imports: [
    // `ActorGuard` is built from `SessionGuard`, `ApiKeyGuard` and
    // `PersonalTokenGuard`, and Nest resolves a guard's dependencies in the
    // module that declares the controller — so all three, and the guards that
    // run after them, have to be reachable from here.
    AuthModule,
    KeysModule,
    ProjectsModule,
    MongooseModule.forFeature([
      { name: Document.name, schema: DocumentSchema },
      { name: DocumentVersion.name, schema: DocumentVersionSchema },
    ]),
  ],
  controllers: [TypesController],
  providers: [SchemasService, EnvironmentParamGuard],
  exports: [SchemasService],
})
export class SchemasModule {}
