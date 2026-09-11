/**
 * The name of the event a saved `_index` raises.
 *
 * A constant for the reason `PUBLISH_CHANGED` gives: a subscriber that
 * misspells an event name is not an error anywhere — it simply never fires, and
 * the symptom here is a delivery listing that keeps reporting the binding a
 * folder used to have.
 */
export const FOLDER_SETTINGS_CHANGED = 'folder.settings.changed'

/**
 * A folder whose settings document has been written.
 *
 * Raised on a *save*, not on a publish, because that is what makes it worth
 * having: `defaultSchema` is read from the current `_index` on every surface
 * (design §3.1), so an editor changing a folder's default changes what a
 * delivery listing reports without anything being published. A delete needs no
 * event of its own — it already raises `PUBLISH_CHANGED`.
 *
 * `path` is the folder itself, slash-terminated, `''` for the project root.
 * Ids as strings, like `PublishChangedEvent`: a listener is most likely a cache
 * building a key out of them.
 */
export type FolderSettingsChangedEvent = {
  projectId: string
  envId: string
  path: string
}
