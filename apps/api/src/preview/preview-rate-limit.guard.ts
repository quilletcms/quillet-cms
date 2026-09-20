import type { Request } from 'express'
import { actorBudget } from '../auth/actor'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { PREVIEW_MINTS_PER_MINUTE } from './inputs'

/**
 * Thirty mints a minute per credential (§5).
 *
 * `actorBudget` rather than `actorRef`: a personal access token spends its own
 * allowance rather than eating into what its owner has left in the browser,
 * which is the rule every other budget in this API follows. It sits behind
 * `ActorGuard`, which is what has already put an actor on the request; a
 * request with none never reaches this.
 */
export const PreviewMintRateLimitGuard = RateLimitGuard.with({
  keyOf: (req: Request) =>
    `preview-mint:${req.actor ? actorBudget(req.actor) : (req.ip ?? 'unknown')}`,
  limit: () => PREVIEW_MINTS_PER_MINUTE,
  windowMs: () => 60_000,
})
