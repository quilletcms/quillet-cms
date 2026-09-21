/**
 * The name of the event the per-project search switch raises.
 *
 * A constant for the reason `PROJECT_LOCALES_CHANGED` is one: a misspelled
 * subscription never fires, and the symptom is a project whose owner turned
 * search off still answering queries.
 */
export const PROJECT_SEARCH_CHANGED = 'project.search.changed'

/**
 * A project whose `settings.search.enabled` has moved.
 *
 * `envIds` for the reason `ProjectLocalesChangedEvent` carries them: the
 * setting is the project's, and everything indexed and cached is addressed per
 * environment. `enabled` is carried because the two directions are not
 * symmetrical — off is a delete the caller waits for, on is a backfill that
 * runs behind the response (§5.6).
 */
export type ProjectSearchChangedEvent = {
  projectId: string
  envIds: string[]
  enabled: boolean
}
