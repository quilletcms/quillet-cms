import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import {
  DocumentVersion,
  DocumentVersionSchema,
} from '../documents/schemas/document-version.schema'
import { Document, DocumentSchema } from '../documents/schemas/document.schema'
import { SchemasService } from './schemas.service'

/**
 * What the API knows about schema documents, as opposed to what it does with
 * them: `DocumentsModule` owns the write path and imports this for the one
 * question it cannot answer from the request alone.
 *
 * It registers the two content models itself rather than importing
 * `DocumentsModule` for them — that import runs the other way, and a module
 * that imported it back would be a cycle Nest resolves only with `forwardRef`.
 * The same rule is why `SchemasController` and `TypesController` are declared
 * by `DocumentsModule` rather than here: the validate action needs
 * `FoldersService` to resolve a folder-inherited binding, the types file reads
 * every data lake through `LakesService`, and both live on the other side of
 * the arrow. With no controller of its own it needs none of the guards'
 * modules either.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Document.name, schema: DocumentSchema },
      { name: DocumentVersion.name, schema: DocumentVersionSchema },
    ]),
  ],
  providers: [SchemasService],
  exports: [SchemasService],
})
export class SchemasModule {}
