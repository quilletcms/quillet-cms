/** Mongo's "a unique index rejected this write" code. */
const DUPLICATE_KEY = 11000

/**
 * Whether a write failed because the unique index over `field` already held
 * this value.
 *
 * The index is named rather than assumed: a collection can have several unique
 * indexes, and answering "the slug is taken" to a clash on the environment key
 * would point the caller at the wrong input. `keyPattern` is the index's own
 * key spec, which is what makes the check exact.
 *
 * Checking the write's failure rather than reading first is deliberate — two
 * simultaneous requests both pass a read, and only the index can settle it.
 */
export function isDuplicateKeyOn(err: unknown, field: string): boolean {
  if (typeof err !== 'object' || err === null) return false
  if (!('code' in err) || err.code !== DUPLICATE_KEY) return false
  const pattern: unknown = 'keyPattern' in err ? err.keyPattern : undefined
  return typeof pattern === 'object' && pattern !== null && field in pattern
}
