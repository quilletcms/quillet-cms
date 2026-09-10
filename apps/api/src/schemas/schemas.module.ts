import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { Document, DocumentSchema } from '../documents/schemas/document.schema'
import { SchemasService } from './schemas.service'

/**
 * What the API knows about schema documents, as opposed to what it does with
 * them: `DocumentsModule` owns the write path and imports this for the one
 * question it cannot answer from the request alone.
 *
 * It registers the documents model itself rather than importing
 * `DocumentsModule` for it — that import runs the other way, and a module that
 * imported it back would be a cycle Nest resolves only with `forwardRef`.
 */
@Module({
  imports: [MongooseModule.forFeature([{ name: Document.name, schema: DocumentSchema }])],
  providers: [SchemasService],
  exports: [SchemasService],
})
export class SchemasModule {}
