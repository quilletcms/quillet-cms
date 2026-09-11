import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import {
  FOLDER_SETTINGS_CHANGED,
  type FolderSettingsChangedEvent,
} from '../documents/folders.events'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../documents/publishing.events'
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
