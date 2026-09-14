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
 * them.
 */
const LIVE = 'public, max-age=60, s-maxage=300, stale-while-revalidate=60'

/**
 * A time-travel read is never cached anywhere.
 *
 * `?at=` is a debugging and auditing tool: the answer is pinned to an instant,
 * the questions are one-off, and an edge full of them would be an edge with no
 * room for the pages people are actually reading.
 */
const PINNED = 'no-store'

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
 */
export function withCacheHeaders(
  req: Request,
  res: Response,
  contentHash: string,
  at: Date | null,
): { notModified: boolean } {
  const etag = `W/"${contentHash}"`
  res.setHeader('ETag', etag)
  res.setHeader('Vary', 'Authorization')
  res.setHeader('Cache-Control', at ? PINNED : LIVE)

  const header = req.headers['if-none-match']
  if (!ifNoneMatches(typeof header === 'string' ? header : undefined, etag)) {
    return { notModified: false }
  }
  res.status(304)
  return { notModified: true }
}
