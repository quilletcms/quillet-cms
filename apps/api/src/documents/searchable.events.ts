/**
 * The name of the event a moved `searchable` flag raises.
 *
 * A constant for the reason `PUBLISH_CHANGED` is one: a subscriber that
 * misspells an event name is not an error anywhere — it simply never fires,
 * and the symptom here is a page an editor hid from search that the public can
 * still find.
 */
export const SEARCHABLE_CHANGED = 'document.searchable.changed'

/**
 * A document whose own `searchable` was just saved to a different value.
 *
 * **Not `PUBLISH_CHANGED` reused**, although it would work: that event means
 * "what this environment serves for this key changed", and a search flag
 * changes no delivery answer. Raising it would purge the key's content entries
 * and bump the listing generation on every metadata save that touched a
 * checkbox — a cache invalidation for a change no cached answer reflects. A
 * second event with one subscriber is the cheaper lie to avoid.
 *
 * The *folder's* flag raises nothing of its own: it is read from the published
 * `_index` (spec §5.2), and publishing one already raises `PUBLISH_CHANGED`.
 *
 * Ids as strings, like `PublishChangedEvent`.
 */
export type SearchableChangedEvent = {
  projectId: string
  envId: string
  key: string
  locale: string
}
