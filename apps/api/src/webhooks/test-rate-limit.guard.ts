import type { Request } from 'express'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { TEST_EVENTS_PER_MINUTE } from './inputs'

/**
 * Ten test events a minute per subscription (§7.3), so a stuck "Send test
 * event" button cannot be a way to hammer somebody else's server. Counted
 * against the path's id: an id that is not a webhook is refused by the
 * handler either way, and a counter on it costs nothing.
 */
export const WebhookTestRateLimitGuard = RateLimitGuard.with({
  keyOf: (req: Request) => `webhook-test:${String(req.params.id)}`,
  limit: () => TEST_EVENTS_PER_MINUTE,
  windowMs: () => 60_000,
})
