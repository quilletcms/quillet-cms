/**
 * Whether an `If-None-Match` header names this entity.
 *
 * A list, because a client holding several copies sends all of them, and `*`
 * because it means "any copy at all" — which a client uses to ask "has this
 * changed since *whatever* I have". The comparison is weak, per RFC 9110: `W/`
 * marks an ETag that promises semantic rather than byte equality, and that is
 * the only promise either surface makes — delivery hashes the resolved body and
 * the type generator hashes the versions it read, and neither claims the bytes
 * would serialise identically twice.
 *
 * Shared rather than written once per surface: delivery and the management
 * API's types route both answer 304, and two copies of a conditional-request
 * comparison is two chances for one of them to compare strongly and stop ever
 * matching.
 */
export function ifNoneMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false
  const candidates = header
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '')
  if (candidates.includes('*')) return true

  const target = weak(etag)
  return candidates.some((candidate) => weak(candidate) === target)
}

/** An ETag with its weakness marker dropped, for a weak comparison. */
function weak(etag: string): string {
  return etag.startsWith('W/') ? etag.slice(2) : etag
}
