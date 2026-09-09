/**
 * The name of the event a publish or an unpublish raises.
 *
 * A constant rather than the string spelled out at each end: a subscriber that
 * misspells an event name is not an error anywhere — it simply never fires, and
 * the symptom is a cache that serves yesterday's content with nothing in the
 * logs to explain it.
 */
export const PUBLISH_CHANGED = 'publish.changed'

/**
 * What changed about what is live.
 *
 * Ids as strings rather than `ObjectId`s because a listener may well be a cache
 * building a key out of them, and every listener would otherwise call
 * `toString` itself. It says *what* changed and not what it changed to: the
 * only correct reaction to it is to forget what you knew and read again, and an
 * event carrying the new version would invite a listener to write that version
 * into a cache it did not read under a transaction.
 */
export type PublishChangedEvent = {
  projectId: string
  envId: string
  key: string
  locale: string
}
