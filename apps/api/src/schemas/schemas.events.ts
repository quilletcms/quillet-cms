/**
 * The name of the event a saved schema document raises.
 *
 * A constant rather than the string spelled out at each end, for the reason
 * `PUBLISH_CHANGED` gives: a subscriber that misspells an event name is not an
 * error anywhere — it simply never fires.
 */
export const SCHEMA_CHANGED = 'schema.changed'

/**
 * Which schema, in which environment, changed.
 *
 * It says what changed and not what it changed to, again like
 * `PublishChangedEvent`: the only correct reaction is to forget the compiled
 * validator you were holding and read the schema again.
 */
export type SchemaChangedEvent = {
  projectId: string
  envId: string
  name: string
}
