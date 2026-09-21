import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AssetsModule } from '../assets/assets.module'
import { DocumentsModule } from '../documents/documents.module'
import { ProjectsModule } from '../projects/projects.module'
import {
  SearchEntry,
  SearchEntrySchema,
  type SearchEntryDocument,
} from './schemas/search-entry.schema'
import { SearchIndexService } from './search-index.service'
import { SearchQueryService } from './search-query.service'

/**
 * The index itself: the model, the write and the read.
 *
 * Split from `SearchModule` for the reason `PreviewCoreModule` is split from
 * `PreviewModule`: `DeliveryModule` reaches the *read* of the index
 * without gaining the listener that writes it, the controller that rebuilds it
 * or the `AuthModule` behind that controller. It brings no route with it.
 *
 * `DocumentsModule` supplies `FoldersService` and the two content models,
 * `ProjectsModule` the `Project` model, `AssetsModule` the URL matcher the
 * json walk excludes leaves with. Nothing imports this back.
 */
@Module({
  imports: [
    DocumentsModule,
    ProjectsModule,
    AssetsModule,
    MongooseModule.forFeature([{ name: SearchEntry.name, schema: SearchEntrySchema }]),
  ],
  providers: [SearchIndexService, SearchQueryService],
  exports: [SearchIndexService, SearchQueryService, MongooseModule],
})
export class SearchCoreModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(SearchEntry.name) private readonly entries: Model<SearchEntryDocument>,
  ) {}

  async onApplicationBootstrap() {
    // Waited for rather than left in the background, as `DocumentsModule` does
    // for its own: the unique index is correctness — without it two writers
    // could both upsert the same section — and the text index is the only
    // thing that makes a query answerable at all. For an empty collection this
    // is instant; on a deploy over existing data it is the build's cost, once
    // (§10).
    await this.entries.init()
  }
}
