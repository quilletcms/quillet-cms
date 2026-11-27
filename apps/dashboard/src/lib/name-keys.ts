/** How many keys a refusal names before it starts counting them. */
const NAMED_REFERRERS = 5

/**
 * Some of a list of keys, and a count of the rest.
 *
 * Five, then a count. A dialog that listed fifty keys would be a dialog nobody
 * reads to the end, and the Used-by panel on the document itself is where the
 * whole list belongs. Shared between `inUseMessage`, the gate on the row
 * actions and the lake refusal in `copy.ts`, so a refusal reads the same
 * however it was arrived at. Here rather than in `api/errors.ts`, which
 * imports `copy.ts`: `copy.ts` needs this too, and must not import back.
 */
export function nameKeys(keys: readonly string[]): string {
  const named = keys.slice(0, NAMED_REFERRERS)
  const rest = keys.length - named.length
  return `${named.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`
}
