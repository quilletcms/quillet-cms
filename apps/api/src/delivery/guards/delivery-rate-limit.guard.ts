import { RateLimitGuard } from '../../auth/guards/rate-limit.guard'
import { deliveryOf } from './delivery-key.guard'

/**
 * The delivery API's budget: one counter per key, not per address.
 *
 * A key rather than an address because the caller is usually a server rendering
 * a site — one machine making every request — and limiting that address would
 * throttle the site rather than whoever lifted its key out of the bundle. The
 * key is the thing that was handed out, so the key is the thing that is spent.
 *
 * Mounted *after* `DeliveryKeyGuard`, which is what puts `req.delivery` there:
 * counting before authentication would let an anonymous caller spend somebody
 * else's allowance, and there would be no key to spend it against.
 */
export const DeliveryRateLimitGuard = RateLimitGuard.with({
  keyOf: (req) => `delivery:${deliveryOf(req).keyId}`,
  limit: (config) => config.deliveryRateLimit,
  windowMs: (config) => config.deliveryRateLimitWindowMs,
})
