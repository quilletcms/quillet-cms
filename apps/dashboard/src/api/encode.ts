/**
 * Encodes a document key for the URL, segment by segment.
 *
 * A key is a slash path — `docs/guides/intro` — and the API substitutes it into
 * the route as written, so the slashes have to reach it as slashes. Encoding
 * the key whole (which is what a URL builder does by default) turns them into
 * `%2F` and the route 404s; leaving it raw would let a space, a `?` or a `#`
 * change which URL is being requested. Splitting first is what gets both: the
 * separators stay, and everything inside a segment is escaped.
 *
 * `%` is escaped along with the rest, so a key that already looks encoded is
 * sent as the literal characters it is made of rather than being decoded twice
 * by the server.
 */
export function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/')
}

/**
 * The inverse of `encodeKey`: the key a URL path tail spells.
 *
 * Segment by segment for the same reason — a `%2F` inside a segment is a
 * literal slash in that segment's name and must not become a separator. Used by
 * the test doubles, which have to recover the key the client sent in order to
 * behave like the API.
 */
export function decodeKey(path: string): string {
  return path.split('/').map(decodeURIComponent).join('/')
}
