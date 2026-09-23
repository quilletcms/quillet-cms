import { Injectable, type ExecutionContext } from '@nestjs/common'
import type { Request } from 'express'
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

/**
 * The same budget, spent only when the create route is cloning (§10).
 *
 * `POST …/environments` is one route with two jobs: creating an empty
 * environment writes a single row and has never been limited, while a clone
 * walks up to twenty thousand documents and is a promotion seen from another
 * angle. A guard cannot be applied conditionally, so the condition lives here —
 * read off the same field the handler branches on, so the two can never
 * disagree about which call this was.
 */
@Injectable()
export class CloneRateLimitGuard extends PromotionRateLimitGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    const body = req.body as { cloneFrom?: unknown } | undefined
    if (body?.cloneFrom === undefined) return true
    return super.canActivate(context)
  }
}
