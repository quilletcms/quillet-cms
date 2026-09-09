import type { Role } from '../projects/roles'

/**
 * What an API key is allowed to do.
 *
 * Scopes exist because a key is not a person: a CI job that publishes needs
 * exactly one capability, and handing it a role would hand it everything that
 * role can ever do, including whatever a later release adds to it. Roles stay
 * the model for people, scopes for machines, and `SCOPE_MIN_ROLE` below is the
 * one place the two are reconciled.
 */
export const SCOPES = ['content:read', 'content:write', 'content:publish'] as const

export type Scope = (typeof SCOPES)[number]

/** Narrows an arbitrary string — a database value, say — to a known scope. */
export function isScope(value: unknown): value is Scope {
  return typeof value === 'string' && (SCOPES as readonly string[]).includes(value)
}

/**
 * The least project role that satisfies a scope for a *person*.
 *
 * A signed-in member holds no scopes, so a `@RequireScope` route would be shut
 * to the dashboard unless roles map onto scopes. Deliberately not the inverse
 * of the key rules: `content:publish` needs only `editor` because publishing is
 * editorial work, not project administration.
 */
export const SCOPE_MIN_ROLE: Record<Scope, Role> = {
  'content:read': 'viewer',
  'content:write': 'editor',
  'content:publish': 'editor',
}

/** The two kinds of key: one for the management API, one for delivery. */
export const KEY_KINDS = ['cli', 'delivery'] as const

export type KeyKind = (typeof KEY_KINDS)[number]

/**
 * The only scope a delivery key may hold.
 *
 * A delivery key is embedded in a website or an app, where anyone can read it
 * out of a bundle. It is bound to one environment and can only read published
 * content; anything else would make a public string into a way to change the
 * project.
 */
export const DELIVERY_SCOPES: readonly Scope[] = ['content:read']
