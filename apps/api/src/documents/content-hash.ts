import { createHash } from 'node:crypto'

/**
 * `value` as JSON with every object's keys in sorted order.
 *
 * `JSON.stringify` preserves insertion order, which is not a property of the
 * content: parsing and re-serialising a body, editing it in a dashboard form,
 * or writing it back out of the CLI can all reorder keys without changing a
 * single value. Hashing the raw stringification would report all of those as
 * edits, which is exactly the noise the CLI's diff exists to avoid.
 *
 * Arrays keep their order, because in an array order *is* content.
 */
function canonical(value: unknown): string {
  // `JSON.stringify` answers `undefined` — the value, not the string — for
  // `undefined` and for anything it cannot represent. A hash function must be
  // total, so those become a token no other value can produce: the *string*
  // "undefined" canonicalises to `"undefined"`, with the quotes.
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined'
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  const keys = Object.keys(value as object).sort()
  return (
    '{' +
    keys
      .map((key) => JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key]))
      .join(',') +
    '}'
  )
}

/**
 * The identity of a document's body: canonical JSON, sha256, hex.
 *
 * One function for the whole system — the write path uses it to decide whether
 * a save is a no-op, the CLI's three-way diff compares against it, and delivery
 * turns it into an ETag. Two implementations would eventually disagree, and the
 * symptom would be a version appended on every save forever.
 */
export function contentHash(content: unknown): string {
  return createHash('sha256').update(canonical(content)).digest('hex')
}

/**
 * What `contentHash` produces, as a pattern: 64 lowercase hex characters.
 *
 * Beside the function that mints them, for the reason its own docblock gives
 * about the function: every surface that has to recognise one of these strings
 * without recomputing it — a push's `baseHash`, a compare's `hash`, a save's
 * `If-Match` — asks this, so there is nothing for a second copy to drift from.
 */
export const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/
