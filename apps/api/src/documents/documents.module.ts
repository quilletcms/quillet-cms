import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { FoldersService } from './folders.service'
import {
  DocumentVersion,
  DocumentVersionSchema,
  type DocumentVersionDocument,
} from './schemas/document-version.schema'
import { Document, DocumentSchema, type DocumentDocument } from './schemas/document.schema'

/**
 * The content core: documents, their immutable versions, and the folder rules
 * that decide what a document inherits.
 *
 * A leaf for now — folder settings are pure reads over the two models — so that
 * anything needing `FoldersService` can import it without pulling in the write
 * path. Task 8 adds the service and controller that write documents here.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Document.name, schema: DocumentSchema },
      { name: DocumentVersion.name, schema: DocumentVersionSchema },
    ]),
  ],
  providers: [FoldersService],
  exports: [FoldersService, MongooseModule],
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
