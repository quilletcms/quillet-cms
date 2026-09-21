/** What the merge needs of a hit, and nothing more. */
export type MergeCandidate = {
  key: string
  sectionId: string
  score: number
  updatedAt: Date
  /** Whether this hit came from the project's default locale instead of the one asked for. */
  fallback: boolean
}

/**
 * The two locales' hits as one ordered list (spec §6.4).
 *
 * `translated` is the set of keys that have a **published** translation in the
 * requested locale — a live `documents` row, not a search entry, because a
 * translation hidden from search still exists — and a fallback hit whose key is
 * in it is dropped. That is the load-bearing step, and it is about the page
 * rather than about matching: a key whose German page exists but does not match
 * the query (or is not searchable) must not be answered with its English text,
 * because a reader clicking that hit is served the German page, which does not
 * contain what the snippet promised.
 *
 * The two lists' scores are **not strictly comparable** — different stemmers
 * over different text, and `textScore` has no absolute meaning anyway — and
 * they are sorted together regardless, because the alternative (two blocks,
 * translations first) would bury a perfect match under a weak one for the only
 * readers this feature exists for. What the order *does* guarantee is that a
 * requested-locale hit sorts before a fallback hit of **equal** score: the
 * language the reader asked for is the tiebreak before `updatedAt`.
 *
 * Pure, and takes the sets rather than a database: a merge is where a
 * ranking's rules live, and rules are worth testing without a collection.
 */
export function mergeHits<T extends MergeCandidate>(
  requested: readonly T[],
  fallback: readonly T[],
  translated: ReadonlySet<string>,
): T[] {
  const kept = fallback.filter((hit) => !translated.has(hit.key))
  return [...requested, ...kept].sort(
    (a, b) =>
      b.score - a.score ||
      Number(a.fallback) - Number(b.fallback) ||
      b.updatedAt.getTime() - a.updatedAt.getTime() ||
      // The last two so a page of results is stable across two identical
      // requests, which is what makes an ETag and a cache entry mean anything.
      a.key.localeCompare(b.key) ||
      a.sectionId.localeCompare(b.sectionId),
  )
}
