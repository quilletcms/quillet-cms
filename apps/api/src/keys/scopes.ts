import type { Role } from '../projects/roles'

/**
 * What an API key is allowed to do.
 *
 * Scopes exist because a key is not a person: a CI job that publishes needs
 * exactly one capability, and handing it a role would hand it everything that
 * role can ever do, including whatever a later release adds to it.
 *
 * Roles stay the model for people and scopes for machines, and the two are
 * reconciled in two places that answer opposite questions: `SCOPE_MIN_ROLE`
 * below says which role satisfies a scope, for a person on a `@RequireScope`
 * route; `authoriseActor` says which scope satisfies a role, for a key — or a
 * person's scoped token — on a `@RequireRole` one. Neither is the inverse of the other, which is
 * why both exist.
 */
export const SCOPES = [
  'content:read',
  'content:write',
  'content:publish',
  'assets:private',
] as const

export type Scope = (typeof SCOPES)[number]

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
  // A project member can already see private files on the Media page, so a
  // signed-in viewer satisfies it — consistent with every other scope, which
  // reconciles with roles rather than shutting the dashboard out.
  'assets:private': 'viewer',
}

/** The two kinds of key: one for the management API, one for delivery. */
export const KEY_KINDS = ['cli', 'delivery'] as const

export type KeyKind = (typeof KEY_KINDS)[number]

/**
 * The scopes a delivery key may hold.
 *
 * A delivery key is embedded in a website or an app, where anyone can read it
 * out of a bundle. It is bound to one environment and can only read published
 * content; anything else would make a public string into a way to change the
 * project.
 *
 * `assets:private` is the one relaxation, and it is never granted by default:
 * with it, delivery signs the private assets a document points at, and without
 * it the same answer carries their metadata and a null url. Off by default is
 * what makes `private` mean something — a scope every bundle key held would be
 * worth little more than the 128 random bits of an asset id already are.
 */
export const DELIVERY_SCOPES: readonly Scope[] = ['content:read', 'assets:private']
