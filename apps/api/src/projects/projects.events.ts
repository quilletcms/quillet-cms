/**
 * The name of the event a change to a project's locales raises.
 *
 * A constant for the same reason `PUBLISH_CHANGED` is one: a subscriber that
 * misspells an event name is not an error anywhere — it simply never fires, and
 * the symptom is a cache serving an answer resolved against locales the project
 * no longer has.
 */
export const PROJECT_LOCALES_CHANGED = 'project.locales.changed'

/**
 * A project whose locale set or default locale has moved.
 *
 * Every environment of the project is named, because locale resolution is a
 * property of the *project* while everything cached is addressed per
 * environment: changing the default locale changes the answer to a delivery
 * read in each of them at once.
 *
 * Ids as strings rather than `ObjectId`s, like `PublishChangedEvent`: a
 * listener is most likely a cache building a key out of them, and every one of
 * them would otherwise call `toString` itself. It says what changed and not
 * what it changed to — the only correct reaction is to forget what you knew
 * and resolve again.
 */
export type ProjectLocalesChangedEvent = {
  projectId: string
  envIds: string[]
}

/**
 * The name of the event a project's deletion raises, once committed.
 *
 * What the database held went in the deletion's own transaction; this is for
 * what lives outside it — the asset files under the project's prefix, and the
 * caches — and a listener that misspelled it would leave those behind silently.
 */
export const PROJECT_DELETED = 'project.deleted'

/** A project that has been removed with everything in it. Ids as strings, like every event here. */
export type ProjectDeletedEvent = {
  projectId: string
}
