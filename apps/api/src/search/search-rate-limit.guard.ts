import type { Request } from 'express'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { environmentOf } from '../documents/environment-param'
import { SEARCH_REINDEX_PER_HOUR } from './inputs'

/**
 * Five rebuilds an hour, per **environment** (§5.5).
 *
 * Keyed on the environment rather than on the credential, which is the point:
 * the cost belongs to the environment — a rebuild is a walk of its published
 * content — and two owners pressing the button must not buy ten passes between
 * them. It sits after `EnvironmentParamGuard`, which is what has already put
 * the environment on the request.
 */
export const SearchReindexRateLimitGuard = RateLimitGuard.with({
  keyOf: (req: Request) => `search-reindex:${environmentOf(req)._id.toString()}`,
  limit: () => SEARCH_REINDEX_PER_HOUR,
  windowMs: () => 60 * 60 * 1000,
})
