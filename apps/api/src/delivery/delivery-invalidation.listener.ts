import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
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
    } catch (err) {
      this.report(`${event.key} in environment ${event.envId}`, err)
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
