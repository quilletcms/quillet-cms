/**
 * The name of the event an environment's deletion raises, once committed.
 *
 * A constant for the reason `PUBLISH_CHANGED` is one: a subscriber that
 * misspells an event name simply never fires, and the symptom here would be a
 * delivery cache serving an environment that no longer exists for an hour.
 */
export const ENVIRONMENT_DELETED = 'environment.deleted'

/**
 * An environment that has been removed with everything in it.
 *
 * Raised after the transaction commits, never inside it — a listener that
 * purged a cache for a deletion that then rolled back would have thrown away
 * answers that were still right. Ids as strings, like `PublishChangedEvent`,
 * because a listener is most likely a cache building a key out of them. `key`
 * rides along for a listener that reports rather than caches — the parked
 * webhooks spec reserves this event and would want the name a person knows.
 */
export type EnvironmentDeletedEvent = {
  projectId: string
  envId: string
  key: string
}
