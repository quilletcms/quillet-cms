import { actorBudget } from '../auth/actor'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'

/**
 * `MCP_RATE_LIMIT` calls per `MCP_RATE_LIMIT_WINDOW_MS`, per token (§6.2).
 *
 * `actorBudget`, so each connected app spends its own allowance — two
 * assistants of one person do not starve each other, and neither eats into
 * what the person has left in the browser. Over the line is the delivery
 * budget's answer: an HTTP 429 with `Retry-After`, never a JSON-RPC error,
 * because a client backs off on the status and would read an error result as
 * the tool's own answer.
 *
 * Mounted after `McpAuthGuard`, which is what puts the actor there: a request
 * with no token is challenged before it is counted, so a stranger cannot spend
 * anybody's budget. An actor missing here is a route wired without that guard,
 * and is a 500 rather than a 401 with no challenge on it.
 */
export const McpRateLimitGuard = RateLimitGuard.with({
  keyOf: (req) => {
    if (!req.actor) throw new Error('McpRateLimitGuard needs McpAuthGuard in front of it')
    return `mcp:${actorBudget(req.actor)}`
  },
  limit: (config) => config.mcp.rateLimit,
  windowMs: (config) => config.mcp.rateLimitWindowMs,
})
