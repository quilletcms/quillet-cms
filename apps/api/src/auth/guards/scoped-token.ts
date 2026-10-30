import type { Scope } from '../../keys/scopes'
import type { Actor } from '../actor'

/**
 * The one sentence a scoped token hears wherever its scopes do not reach: a
 * route that has not named itself open to a connected app, and the owner role,
 * which no scope grants (design §5.5).
 *
 * One sentence rather than one per refusal, because what a connected app can do
 * about either is the same — nothing, short of the person signing in — and an
 * app that relays it to its user has an honest thing to say. "Connection"
 * rather than "token" because that is what the person approved: they named an
 * app on the approval page, not a credential.
 */
export const SCOPES_DO_NOT_COVER = "This connection's scopes do not cover that."

/**
 * Whether `actor` is a person speaking through a scoped token — a connected
 * app — rather than through a session or an unrestricted terminal token.
 *
 * The test is the list itself, not `via`: an unscoped token is the person
 * everywhere a session is, and only a token minted with scopes is held to
 * them. A narrowing guard so a caller that asked can read `scopes` without a
 * second check.
 */
export function isScopedToken(
  actor: Actor,
): actor is Extract<Actor, { kind: 'user' }> & { scopes: Scope[] } {
  return actor.kind === 'user' && Array.isArray(actor.scopes)
}
