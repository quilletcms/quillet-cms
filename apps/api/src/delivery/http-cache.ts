import type { Request, Response } from 'express'
import { ifNoneMatches } from '../common/http/if-none-match'

/**
 * What a shared cache — a CDN, a reverse proxy, a browser — may do with an
 * answer about what is live now.
 *
 * `public` because a shared cache is meant to hold this, not because every
 * reader gets an identical body: the credential in the `Authorization` header
 * selects the *environment*, and — since `assets:private` — also which asset
 * urls the body carries, which is exactly why `Vary: Authorization` below is
 * load-bearing rather than defensive. Short in the browser and longer at the
 * edge, because the edge is the copy an invalidation can reach and a
 * browser's is not; and `stale-while-revalidate` so a reader whose copy has
 * just expired gets the old page instantly while the fetch happens behind
 * them. An answer that holds content an access limit protects is not this one:
 * see `LIMITED`.
 */
const LIVE = 'public, max-age=60, s-maxage=300, stale-while-revalidate=60'

/**
 * An answer about what is live now that holds content an access limit protects:
 * one the asking key may read because its group is named by that limit.
 *
 * `private`, so no shared cache keeps it: which keys may read it is decided on
 * every request, and a limit must not depend on a cache in front honouring
 * `Vary: Authorization`. The browser's or the client's own cache may still keep
 * it for as long as a `LIVE` answer.
 */
const LIMITED = 'private, max-age=60'

/**
 * A time-travel read is never cached anywhere.
 *
 * `?at=` is a debugging and auditing tool: the answer is pinned to an instant,
 * the questions are one-off, and an edge full of them would be an edge with no
 * room for the pages people are actually reading.
 */
const PINNED = 'no-store'

/**
 * Which of the four answers is being written. `live` and `limited` are both
 * about what is live now; `limited` is the one that holds content an access
 * limit protects.
 *
 * A preview read is never cached and never revalidated: `no-store` as a pinned
 * read answers, and — unlike a pinned read — **no `ETag`**. What was live at an
 * instant is immutable and worth a conditional request; a draft changes as
 * somebody types, so an entity tag over it would be a promise the next
 * keystroke breaks. No tag also means no 304, which is what keeps the "leaves
 * the cache untouched" property honest at the edge as well as in Redis.
 */
export type CacheMode = 'live' | 'limited' | 'pinned' | 'preview'

/**
 * Writes the caching headers for a delivery answer, and reports whether the
 * caller already has it.
 *
 * The ETag is the hash of the *resolved* payload, which is why a cache hit and
 * a cache miss produce the same one: it is computed from the answer rather than
 * from where the answer came from, so a Redis eviction never invalidates a
 * client's copy.
 *
 * `Vary: Authorization` is not optional. Two projects' delivery keys address
 * the same URL shape, and a shared cache that ignored the credential would hand
 * one project's content to another's reader.
 *
 * On a preview, this also strips the request's `If-None-Match` and
 * `If-Modified-Since`, because the answer bears no validator for them to match.
 */
export function withCacheHeaders(
  req: Request,
  res: Response,
  contentHash: string,
  mode: CacheMode,
): { notModified: boolean } {
  res.setHeader('Vary', 'Authorization')
  // Before the tag rather than after it: a preview answers no `ETag` at all,
  // so there is nothing for `If-None-Match` to match.
  if (mode === 'preview') {
    res.setHeader('Cache-Control', PINNED)
    // And the conditional headers go with it. Express decides freshness itself
    // in `res.send` — and `If-None-Match: *` is fresh *whatever* the response
    // carries, tag or no tag — so a caller sending one would be told 304 about
    // a draft it has never seen. Dropped here rather than answered around,
    // because this is the one place that knows the answer bears no validator.
    delete req.headers['if-none-match']
    delete req.headers['if-modified-since']
    return { notModified: false }
  }

  const etag = `W/"${contentHash}"`
  res.setHeader('ETag', etag)
  res.setHeader('Cache-Control', mode === 'pinned' ? PINNED : mode === 'limited' ? LIMITED : LIVE)

  const header = req.headers['if-none-match']
  if (!ifNoneMatches(typeof header === 'string' ? header : undefined, etag)) {
    return { notModified: false }
  }
  res.status(304)
  return { notModified: true }
}
