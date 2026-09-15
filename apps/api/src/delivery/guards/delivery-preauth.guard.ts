import { RateLimitGuard } from '../../auth/guards/rate-limit.guard'
import type { Request } from 'express'

/**
 * The delivery API's budget for callers who have not proved anything yet.
 *
 * Mounted *first*, ahead of `DeliveryKeyGuard`, and that position is the whole
 * point of it. The per-key budget behind it cannot do this job: counting per key
 * means resolving a key first, and resolving one means an Argon2 verification —
 * paid even for a key that does not exist, because a miss is checked against a
 * decoy so it cannot be told apart from a wrong secret by how long it took. So
 * every attempt from a stranger bought them a password hash on shared CPU, and
 * the budget that was supposed to stop it only ever saw the requests that had
 * already paid.
 *
 * Per address, because before authentication the address is the only thing
 * there is to count against — a key id out of the `Authorization` header is
 * whatever the caller typed, and counting on that would hand out a fresh
 * allowance for every string they invented. **It is therefore only as accurate
 * as `TRUST_PROXY`**: left at 0 behind a load balancer every caller arrives as
 * the proxy and this becomes one shared global budget, which is the same
 * caveat the auth budget carries.
 *
 * Set high on purpose (see `DELIVERY_PREAUTH_RATE_LIMIT_DEFAULT`). It is not
 * shaping legitimate traffic — the per-key budget does that, with a limit a
 * site's operator can reason about. This one exists so that an endless stream
 * of invalid credentials stops being free.
 */
export const DeliveryPreAuthGuard = RateLimitGuard.with({
  keyOf: (req: Request) => `delivery-preauth:${req.ip ?? 'unknown'}`,
  limit: (config) => config.deliveryPreAuthRateLimit,
  windowMs: (config) => config.deliveryPreAuthRateLimitWindowMs,
})
