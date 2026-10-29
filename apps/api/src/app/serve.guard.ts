import { Injectable, NotFoundException, type CanActivate, type Type } from '@nestjs/common'
import { ConfigService } from '../config/config.module'
import { API_NOT_SERVED, MCP_NOT_SERVED } from './roles'

export { API_NOT_SERVED, MCP_NOT_SERVED }

/** The roles a route outside `/api` and `/d` can belong to. */
type GatedRole = 'api' | 'mcp'

/** One class per role, so `ServeGuard('mcp')` is the same guard wherever it is named. */
const guards = new Map<GatedRole, Type<CanActivate>>()

/**
 * A guard that answers 404 when this instance does not serve `role` (§8).
 *
 * For the routes `RoleGateMiddleware` cannot see because they sit outside its
 * prefixes: `/mcp` and its protected-resource metadata belong to MCP, and the
 * authorization server's `/.well-known` document belongs to the API that
 * issues the tokens. A guard is enough there, unlike under `/api`, because
 * these are fixed paths with no misses to cover.
 *
 * Built the way `RateLimitGuard.with` builds its variants — a class per
 * argument, resolved by Nest like any other injectable — and memoised, so
 * two controllers naming the same role share one class and one instance. The
 * switch is read on each request rather than captured, for the reason the rate
 * limits are: a suite booting with another environment gets what it asked for.
 *
 * `NotFoundException` with the sentence alone: `FieldErrorFilter` rewrites the
 * framework's body into `{ error: 'not_found', message }`, the same envelope
 * the middleware's refusal comes out in.
 */
export function ServeGuard(role: GatedRole): Type<CanActivate> {
  const existing = guards.get(role)
  if (existing) return existing

  @Injectable()
  class RoleServedGuard implements CanActivate {
    constructor(private readonly config: ConfigService) {}

    canActivate(): boolean {
      if (this.config.get().serve[role]) return true
      throw new NotFoundException(role === 'api' ? API_NOT_SERVED : MCP_NOT_SERVED)
    }
  }
  guards.set(role, RoleServedGuard)
  return RoleServedGuard
}
