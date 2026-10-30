import type { Scope } from '../../keys/scopes'

/**
 * The scopes an MCP client may ask for, by the names the approval page shows
 * as **Read**, **Write** and **Publish** (design §5.5).
 *
 * The names a client sees, in `scopes_supported` and in `scope`; what a token
 * stores is the API's own `content:*` value for each, so nothing new has to be
 * reconciled with roles.
 */
export const USER_SCOPES = ['read', 'write', 'publish'] as const

export type UserScope = (typeof USER_SCOPES)[number]

/**
 * What each user-facing scope is stored as on the token (design §5.5): the
 * API's own scope values, which `ProjectRoleGuard` and `assertScope` already
 * know how to hold a person's role to.
 */
export const USER_SCOPE_TO_SCOPE: Record<UserScope, Scope> = {
  read: 'content:read',
  write: 'content:write',
  publish: 'content:publish',
}

/** Whether `name` is one of the three, as a type guard. */
export function isUserScope(name: string): name is UserScope {
  return (USER_SCOPES as readonly string[]).includes(name)
}

/**
 * The scopes an authorization request's `scope` parameter asks for, as the
 * approval page pre-ticks them.
 *
 * Space-separated (RFC 6749 §3.3), in the order the client sent them, each
 * once. A name this server does not know is dropped rather than refused:
 * clients ask for `openid` or `offline_access` out of habit, and turning the
 * whole request away for it would turn the client away. When nothing known is
 * left — or nothing was asked — the answer is Read alone, the least the page
 * offers, so a person who approves without looking grants the least.
 */
export function parseScopeParam(scope: string | undefined): UserScope[] {
  const asked = (scope ?? '').split(/\s+/).filter(isUserScope)
  const unique = [...new Set(asked)]
  return unique.length > 0 ? unique : ['read']
}

/**
 * Ticked scopes in the one order every answer uses — read, write, publish —
 * each once, so a token's `scope` string and its stored list never depend on
 * the order a form happened to send them in.
 */
export function inScopeOrder(ticked: readonly UserScope[]): UserScope[] {
  return USER_SCOPES.filter((scope) => ticked.includes(scope))
}

/** The user-facing name of a stored scope, or `null` for one the page never offers. */
export function userScopeOf(scope: Scope): UserScope | null {
  return USER_SCOPES.find((name) => USER_SCOPE_TO_SCOPE[name] === scope) ?? null
}
