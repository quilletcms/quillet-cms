import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { ASSET_CHANGED, type AssetChangedEvent } from '../assets/assets.events'
import {
  FOLDER_SETTINGS_CHANGED,
  type FolderSettingsChangedEvent,
} from '../documents/folders.events'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../documents/publishing.events'
import { DOCUMENTS_IMPORTED, type DocumentsImportedEvent } from '../import/import.events'
import {
  ENVIRONMENT_DELETED,
  type EnvironmentDeletedEvent,
} from '../environments/environments.events'
import {
  PROJECT_LOCALES_CHANGED,
  type ProjectLocalesChangedEvent,
} from '../projects/projects.events'
import { DeliveryCacheService } from './delivery-cache.service'

/**
 * What makes a publish visible.
 *
 * An event rather than a call from `PublishingService`, because publishing must
 * not know that a cache exists: `DocumentsModule` has no idea `DeliveryModule`
 * is there, and adding a second consumer of "what is live changed" — a webhook,
 * a search index — is a new listener rather than an edit to the publish path.
 *
 * Unpublishing and deleting raise the same event, and have to: taking a page
 * down is exactly as urgent as putting one up, and a cache that only learned
 * about publishes would keep serving a withdrawn page for the rest of its TTL.
 *
 * A change to the project's locales is the second subscription, because it is
 * the one change no key can name: locale fallback is resolved against the
 * project, so moving the default locale changes the answer for every key in
 * every environment at once.
 *
 * A publish also follows the key's *referrers*: a page that inlines a component
 * holds a copy of its body, under a cache key that names the page and not the
 * component. See `invalidateReferrers` for how far it climbs.
 *
 * A folder's settings are the third, and the only one raised by a *save* rather
 * than by a publish: a listing item reports the schema in force for it, and
 * that is read from the current `_index` (design §3.1) — so an editor changing
 * a folder's `defaultSchema` changes what every listing under it says without
 * publishing anything.
 *
 * An environment's deletion is the fourth: every cached answer addressed to it
 * is retired at once, and its keys have already been revoked, so what remains
 * is only the TTL's worth of entries a reader with a stale key could not reach
 * anyway.
 *
 * An import is the sixth, and the only one that is about a whole environment
 * arriving at once: a restore writes every document of an environment and its
 * publish pointers in one transaction, so every content answer and every
 * listing addressed to it is wrong together. It is answered with the purge an
 * environment deletion gets — the content dropped by pattern and the listings
 * retired by generation — because a per-key invalidation would be one round
 * trip per restored document to say the same thing.
 *
 * An asset changing is the fifth, and the second raised by something that is
 * not a publish at all: what delivery inlines where a body holds a pointer is
 * read from the asset row at request time (§6.2), so a rename or an alt fix
 * changes what every page showing it answers — and a page holds no version of
 * the asset to republish. It is also the only one that crosses environments,
 * because an asset belongs to a project and the documents pointing at it do
 * not.
 */
@Injectable()
export class DeliveryInvalidationListener {
  private readonly logger = new Logger(DeliveryInvalidationListener.name)

  constructor(private readonly cache: DeliveryCacheService) {}

  @OnEvent(PUBLISH_CHANGED)
  async onPublishChanged(event: PublishChangedEvent): Promise<void> {
    try {
      // Every locale of the key, not the one that was published: a locale with
      // nothing of its own is served the default's content, so publishing the
      // English page changes the German answer too.
      await this.cache.invalidate(event.projectId, event.envId, event.key)
      // And every page that inlines it. A component is served twice — once as
      // itself and once inside every document that references it — and only
      // the first of those is addressed by this key.
      await this.cache.invalidateReferrers(event.projectId, event.envId, event.key)
    } catch (err) {
      this.report(`${event.key} in environment ${event.envId}`, err)
    }
  }

  @OnEvent(FOLDER_SETTINGS_CHANGED)
  async onFolderSettingsChanged(event: FolderSettingsChangedEvent): Promise<void> {
    try {
      // The generation, not a per-key purge: a folder's settings are inherited
      // by everything beneath it, at every depth and under every filter, which
      // is the shape a listing key already has no way to address.
      await this.cache.bumpGeneration(event.envId)
    } catch (err) {
      this.report(`listings under ${event.path || '/'} in environment ${event.envId}`, err)
    }
  }

  @OnEvent(PROJECT_LOCALES_CHANGED)
  async onProjectLocalesChanged(event: ProjectLocalesChangedEvent): Promise<void> {
    try {
      await this.cache.invalidateProject(event.projectId, event.envIds)
    } catch (err) {
      this.report(`project ${event.projectId}`, err)
    }
  }

  @OnEvent(ASSET_CHANGED)
  async onAssetChanged(event: AssetChangedEvent): Promise<void> {
    try {
      // A name or alt change reaches every page that embeds the asset, in every
      // environment of the project, without a publish.
      //
      // Raised by a delete as well, where it is close to a no-op by
      // construction: the delete guard refuses while any live document names
      // the asset, so the query here has nothing left to find. What a delete
      // can leave behind is a page whose *published* version still holds the
      // pointer while its draft has dropped it — `assets[]` is the current
      // version's, as `refs[]` is — and that entry is covered by the TTL and by
      // the next publish of the page, exactly as the same case is for a
      // reference.
      await this.cache.invalidateAssetReferrers(event.projectId, event.assetId)
    } catch (err) {
      this.report(`asset ${event.assetId} in project ${event.projectId}`, err)
    }
  }

  @OnEvent(DOCUMENTS_IMPORTED)
  async onDocumentsImported(event: DocumentsImportedEvent): Promise<void> {
    try {
      // The same purge a deleted environment gets, and for the same reason: the
      // whole environment moved at once, and nothing cached against it is still
      // true. The generation bump is what retires the listings, which is the
      // half no per-key purge can address.
      await this.cache.invalidateEnvironment(event.projectId, event.envId)
    } catch (err) {
      this.report(`environment ${event.env} (${event.envId}) after an import`, err)
    }
  }

  @OnEvent(ENVIRONMENT_DELETED)
  async onEnvironmentDeleted(event: EnvironmentDeletedEvent): Promise<void> {
    try {
      await this.cache.invalidateEnvironment(event.projectId, event.envId)
    } catch (err) {
      this.report(`environment ${event.key} (${event.envId})`, err)
    }
  }

  /**
   * Why a site is a few minutes behind, as one line.
   *
   * Swallowed, deliberately. The change is already committed — throwing here
   * would reject a promise nobody is waiting on, which in Node takes the
   * process down. The cost of the failure is bounded by the TTL.
   */
  private report(what: string, err: unknown): void {
    const reason = err instanceof Error ? err.message : String(err)
    this.logger.error(`Could not invalidate ${what}: ${reason}`)
  }
}
