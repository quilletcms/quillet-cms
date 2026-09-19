import { UnauthorizedException } from '@nestjs/common'
import { actorBudget } from '../auth/actor'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'

/**
 * Per credential — `user:<id>`, `key:<keyId>` or `token:<tokenId>` — because an
 * upload is an authenticated act, and per address would pool every editor
 * behind one office NAT into one budget. Mounted on the handler, after
 * `ActorGuard`, so a refused upload costs nothing: the body is never read
 * (§5.2 step 1).
 */
export const AssetUploadRateLimitGuard = RateLimitGuard.with({
  keyOf: (req) => {
    if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
    return `assets.upload:${actorBudget(req.actor)}`
  },
  limit: (config) => config.assets.uploadRateLimit,
  windowMs: (config) => config.assets.uploadRateLimitWindowMs,
})
