import { actorRef } from '../auth/actor'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'

/**
 * One budget per actor across compare, promote and clone (§10).
 *
 * One rather than three, and per actor rather than per address: the three
 * routes are one operation seen from three angles, and a key that has spent its
 * compares must not be able to go on promoting. `actorRef` is `user:<id>` or
 * `key:<keyId>`, the same identity the promotion record stores, so a log line
 * and a refusal name the same thing.
 *
 * No handler or class in the key, deliberately — that is what makes it one
 * budget — and no IP: a signed-in person moving between networks is one actor.
 */
export const PromotionRateLimitGuard = RateLimitGuard.with({
  keyOf: (req) => `promotion:${req.actor ? actorRef(req.actor) : 'anonymous'}`,
  limit: (config) => config.promotionRateLimit,
  windowMs: (config) => config.promotionRateLimitWindowMs,
})
