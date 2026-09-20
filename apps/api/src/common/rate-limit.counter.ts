import type Redis from 'ioredis'

export type RateLimitHit = { hits: number; resetInMs: number }

/**
 * One hit against a fixed window, as `RateLimitGuard` has always counted it —
 * lifted out so the webhook worker's per-subscription cap is the same
 * counter (§7.3) rather than a second one that fails differently.
 *
 * One round trip. The `NX` keeps the window anchored to the first hit: a
 * plain `pexpire` would let a steady stream push the deadline out forever.
 * `pttl` is what a caller that has to wait — or send `Retry-After` — needs.
 *
 * Throws on every way the counter can be wrong: an aborted `MULTI`, a
 * per-command error, a value that is not a number. What "fail closed" means
 * is the caller's: the guard answers 503, the worker defers the delivery.
 */
export async function countHit(redis: Redis, key: string, windowMs: number): Promise<RateLimitHit> {
  const result = await redis.multi().incr(key).pexpire(key, windowMs, 'NX').pttl(key).exec()
  if (!result) throw new Error('the transaction was aborted')
  for (const [error] of result) if (error) throw error
  const hits = result[0][1]
  const ttl = result[2][1]
  if (typeof hits !== 'number') throw new Error(`INCR returned ${typeof hits}, not a number`)
  return { hits, resetInMs: typeof ttl === 'number' && ttl > 0 ? ttl : windowMs }
}
