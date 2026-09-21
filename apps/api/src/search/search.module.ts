import { Module } from '@nestjs/common'
import { DeliveryCacheModule } from '../delivery/delivery-cache.module'
import { SearchCoreModule } from './search-core.module'
import { SearchIndexListener } from './search-index.listener'

/**
 * Everything that *maintains* the index, and (from Task 5) the route that
 * rebuilds it.
 *
 * `SearchCoreModule` is the model and the services; this is the wiring into
 * the rest of the process. `DeliveryCacheModule` is here for the generation
 * bump alone — the index and the cache are retired together or the cache
 * serves answers computed from an index that has since moved.
 */
@Module({
  imports: [SearchCoreModule, DeliveryCacheModule],
  providers: [SearchIndexListener],
})
export class SearchModule {}
