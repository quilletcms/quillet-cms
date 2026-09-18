/**
 * The name of the event a committed environment raises.
 *
 * A constant rather than the string at each end, for the reason
 * `PUBLISH_CHANGED` gives: a subscriber that misspells an event name is not an
 * error anywhere — it simply never fires, and the symptom is a cache serving an
 * environment that was empty ten seconds ago.
 */
export const DOCUMENTS_IMPORTED = 'documents.imported'

/**
 * One environment that has just had a whole archive written into it.
 *
 * Deliberately not per key. An import restores an entire environment in one
 * transaction — publish pointers included — so every content answer and every
 * listing addressed to it is now wrong at once, and a per-key event would be
 * one invalidation per document to say something one generation bump says
 * better.
 */
export type DocumentsImportedEvent = {
  projectId: string
  envId: string
  /** The environment's key, for anything that logs rather than looks up. */
  env: string
  documents: number
}
