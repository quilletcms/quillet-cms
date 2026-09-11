import { CONTENT_HASH_PATTERN } from '../../documents/content-hash'

/**
 * The content hash inside an `If-Match` header, or `null` when there is not one.
 *
 * Both spellings are read — `W/"<hash>"` as `DocumentView.contentHash` would be
 * quoted, and the bare `"<hash>"` a client may send instead — because the
 * comparison is semantic either way: the hash is of the canonical JSON, so it
 * is already a weak validator whatever marker precedes it. That is the same
 * reading `ifNoneMatches` beside this file applies, for the same reason.
 *
 * `W/` is matched case-sensitively, and `w/"<hash>"` is therefore not a header
 * this API issued. Deliberate: RFC 9110 defines the weak marker as the two
 * characters `W/`, so a lowercase one is a client inventing a spelling, and the
 * one thing worse than refusing it is accepting it here and nowhere else.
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
  if (!quoted.startsWith('"') || !quoted.endsWith('"')) return null
  // `'"'` alone clears both checks above and slices to `''`, which the pattern
  // refuses like every other string that is not 64 hex characters.
  const hash = quoted.slice(1, -1)
  return CONTENT_HASH_PATTERN.test(hash) ? hash : null
}
