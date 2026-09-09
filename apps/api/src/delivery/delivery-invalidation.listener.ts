import { Injectable, Logger } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../documents/publishing.events'
import { DeliveryCacheService } from './delivery-cache.service'

/**
 * What makes a publish visible.
 *
 * An event rather than a call from `PublishingService`, because publishing must
 * not know that a cache exists: `DocumentsModule` has no idea `DeliveryModule`
 * is there, and adding a second consumer of "what is live changed" — a webhook,
 * a search index — is a new listener rather than an edit to the publish path.
 *
 * Unpublishing raises the same event, and has to: taking a page down is exactly
 * as urgent as putting one up, and a cache that only learned about publishes
 * would keep serving a withdrawn page for the rest of its TTL.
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
      // Swallowed, deliberately. The publish is already committed — throwing
      // here would reject a promise nobody is waiting on, which in Node takes
      // the process down. The cost of the failure is bounded by the TTL, and
      // the log line is what says why a site is a few minutes behind.
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.error(
        `Could not invalidate ${event.key} in environment ${event.envId}: ${reason}`,
      )
    }
  }
}
