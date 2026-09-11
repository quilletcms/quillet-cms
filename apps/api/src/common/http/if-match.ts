/** A content hash as this API mints them: sha256 over canonical JSON, lowercase hex. */
const HASH = /^[0-9a-f]{64}$/

/**
 * The content hash inside an `If-Match` header, or `null` when there is not one.
 *
 * Both spellings are read — `W/"<hash>"` as `DocumentView.contentHash` would be
 * quoted, and the bare `"<hash>"` a client may send instead — because the
 * comparison is semantic either way: the hash is of the canonical JSON, so it
 * is already a weak validator whatever marker precedes it. That is the same
 * reading `ifNoneMatches` beside this file applies, for the same reason.
 *
 * `null` for a header this API could not have issued, `*` included. That is not
 * the same as an absent header, and the caller must not treat it as one: a
 * header nothing can match is a client sending a validator from somewhere else,
 * and admitting it would make `If-Match` a field that silently does nothing.
 *
 * A list is deliberately not accepted. `If-Match` may carry several ETags per
 * RFC 9110, but a save is about the one version the editor was holding, and
 * "any of these five" is not a question an editor asks.
 */
export function ifMatchHash(header: string | undefined): string | null {
  if (!header) return null
  const trimmed = header.trim()
  const quoted = trimmed.startsWith('W/') ? trimmed.slice(2) : trimmed
  if (!quoted.startsWith('"') || !quoted.endsWith('"') || quoted.length < 3) return null
  const hash = quoted.slice(1, -1)
  return HASH.test(hash) ? hash : null
}
