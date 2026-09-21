import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { DeliveryCacheService } from '../delivery/delivery-cache.service'
import { indexFolderOf } from '../documents/key.util'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../documents/publishing.events'
import { SEARCHABLE_CHANGED, type SearchableChangedEvent } from '../documents/searchable.events'
import {
  ENVIRONMENT_DELETED,
  type EnvironmentDeletedEvent,
} from '../environments/environments.events'
import { DOCUMENTS_IMPORTED, type DocumentsImportedEvent } from '../import/import.events'
import {
  PROJECT_LOCALES_CHANGED,
  type ProjectLocalesChangedEvent,
} from '../projects/projects.events'
import { PROJECT_SEARCH_CHANGED, type ProjectSearchChangedEvent } from '../projects/search.events'
import { SearchIndexService } from './search-index.service'

/**
 * What keeps the search index in step with what is published.
 *
 * A **second** listener beside `DeliveryInvalidationListener` rather than an
 * edit to the publish path — the property that listener's docblock exists to
 * protect, and the "search index" it names as the second consumer of
 * `PUBLISH_CHANGED`. Every handler is wrapped: the change is already
 * committed, and throwing here would reject a promise nobody is waiting on,
 * which in Node takes the process down.
 *
 * `emitAsync` awaits every listener, so by default the caller's 200 is
 * evidence that the index has moved — which is what a publish, an unpublish, a
 * `searchable` change and a folder pass all want, and each of those is bounded
 * by one document or by the content under one folder. Two handlers are not
 * bounded that way: the import's rebuild and the toggle-on backfill, each
 * proportional to a whole environment. Both **delete first, awaited**, and then
 * run the rebuild without awaiting it. So the caller's response is evidence
 * that nothing stale is being served, and not yet that everything findable is.
 *
 * Every handler that changed anything ends by **bumping the environment's
 * generation itself** (§6.6). `DeliveryInvalidationListener` bumps it on the
 * same `PUBLISH_CHANGED`, in whichever order the emitter runs the two: if that
 * bump landed first, a search arriving in between would be computed from the
 * old index and stored under the *new* generation, where nothing would retire
 * it for an hour. The second bump costs one `INCR` and makes the ordering
 * irrelevant.
 *
 * `FOLDER_SETTINGS_CHANGED` is deliberately **not** subscribed to: it is raised
 * on a *save* of an `_index`, and a save moves that document's current version,
 * which this slice does not read.
 *
 * There is **no project-deletion event**, because there is no route that
 * deletes a project. When one is added it has to take `search_entries` with
 * it.
 */
@Injectable()
export class SearchIndexListener {
  private readonly logger = new Logger(SearchIndexListener.name)

  constructor(
    private readonly index: SearchIndexService,
    private readonly cache: DeliveryCacheService,
  ) {}

  @OnEvent(PUBLISH_CHANGED)
  async onPublishChanged(event: PublishChangedEvent): Promise<void> {
    try {
      const folder = indexFolderOf(event.key)
      if (folder === null) {
        await this.index.indexDocument(event.projectId, event.envId, event.key, event.locale)
      } else {
        // A folder's `_index` has no entries of its own and never will; what
        // its publish changes is the `searchable` every document under it
        // inherits.
        await this.index.reindexSubtree(event.projectId, event.envId, folder)
      }
      await this.cache.bumpGeneration(event.envId)
    } catch (err) {
      this.report(`${event.key} in environment ${event.envId}`, err)
    }
  }

  @OnEvent(SEARCHABLE_CHANGED)
  async onSearchableChanged(event: SearchableChangedEvent): Promise<void> {
    try {
      await this.index.indexDocument(event.projectId, event.envId, event.key, event.locale)
      await this.cache.bumpGeneration(event.envId)
    } catch (err) {
      this.report(`searchable for ${event.key} in environment ${event.envId}`, err)
    }
  }

  @OnEvent(DOCUMENTS_IMPORTED)
  async onDocumentsImported(event: DocumentsImportedEvent): Promise<void> {
    try {
      // Delete awaited, rebuild not: a restore writes a whole environment at
      // once, and making it wait out a full reindex is the alternative.
      await this.index.dropEnvironment(event.projectId, event.envId)
      await this.cache.bumpGeneration(event.envId)
      void this.rebuild(event.projectId, event.envId)
    } catch (err) {
      this.report(`environment ${event.env} (${event.envId}) after an import`, err)
    }
  }

  @OnEvent(ENVIRONMENT_DELETED)
  async onEnvironmentDeleted(event: EnvironmentDeletedEvent): Promise<void> {
    try {
      await this.index.dropEnvironment(event.projectId, event.envId)
      await this.cache.bumpGeneration(event.envId)
    } catch (err) {
      this.report(`environment ${event.key} (${event.envId})`, err)
    }
  }

  @OnEvent(PROJECT_LOCALES_CHANGED)
  async onProjectLocalesChanged(event: ProjectLocalesChangedEvent): Promise<void> {
    try {
      await this.index.dropUnlistedLocales(event.projectId, event.envIds)
      for (const envId of event.envIds) await this.cache.bumpGeneration(envId)
    } catch (err) {
      this.report(`project ${event.projectId}`, err)
    }
  }

  @OnEvent(PROJECT_SEARCH_CHANGED)
  async onProjectSearchChanged(event: ProjectSearchChangedEvent): Promise<void> {
    try {
      if (!event.enabled) {
        // Dropped rather than left dormant, and awaited: the 200 on the PATCH
        // is the owner's evidence that the text is out of the database.
        await this.index.dropProject(event.projectId)
        for (const envId of event.envIds) await this.cache.bumpGeneration(envId)
        return
      }
      for (const envId of event.envIds) {
        // Delete first and awaited, then rebuild unawaited — the shape §5.1
        // gives both unbounded handlers, and the import's above. A no-op by
        // construction, because a publish into a project with search off
        // writes nothing (§5.2) and the toggle's own `dropProject` emptied the
        // rest; kept because the one state in which it is *not* a no-op is a
        // previous toggle-off whose delete failed, and that is precisely the
        // state in which turning search back on must not make text somebody
        // withdrew findable again before the rebuild reaches it.
        await this.index.dropEnvironment(event.projectId, envId)
        await this.cache.bumpGeneration(envId)
        void this.rebuild(event.projectId, envId)
      }
    } catch (err) {
      this.report(`search for project ${event.projectId}`, err)
    }
  }

  /**
   * A whole environment, rebuilt behind the response that asked for it.
   *
   * Not awaited by its caller and therefore catching its own failure: an
   * unhandled rejection here would take the process down for a backfill
   * nobody is waiting on. The generation is bumped again at the end, so a
   * search cached from the half-built index is retired when the build
   * finishes.
   */
  private async rebuild(projectId: string, envId: string): Promise<void> {
    try {
      await this.index.reindexEnvironment(projectId, envId)
      await this.cache.bumpGeneration(envId)
    } catch (err) {
      this.report(`the rebuild of environment ${envId}`, err)
    }
  }

  /**
   * Why a search is behind, as one line.
   *
   * Swallowed, deliberately, exactly as the delivery cache's listener swallows
   * its own — but with one difference worth stating: this index has **no TTL
   * and does not heal itself**. A missed event leaves a page out of the index,
   * or leaves a withdrawn page in it, until somebody rebuilds. That is why the
   * key and the environment are in the line, and why the rebuild route exists.
   */
  private report(what: string, err: unknown): void {
    const reason = err instanceof Error ? err.message : String(err)
    this.logger.error(`Could not update the search index for ${what}: ${reason}`)
  }
}
