/** What a rebuild did (§5.5). */
export type SearchReindexView = {
  /** How many published documents the pass considered — distinct keys, not translations. */
  documents: number
  /** How many entries the index holds for this environment afterwards. */
  entries: number
}
