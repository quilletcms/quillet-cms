import { ForbiddenException, NotFoundException } from '@nestjs/common'
import type { Actor } from '../../auth/actor'
import { isScopedToken, SCOPES_DO_NOT_COVER } from '../../auth/guards/scoped-token'
import { SCOPE_MIN_ROLE, type Scope } from '../../keys/scopes'
import { atLeast, type Role } from '../roles'
import type { MembershipDocument } from '../schemas/membership.schema'

/**
 * The single answer for "no such project" and "not your project".
 *
 * A 403 on a project the caller is not in would confirm the project exists,
 * and slugs are global and guessable, so 403 would hand out a directory of
 * every customer on the installation. 403 is reserved for the case where the
 * caller is already a member: they can see the project, so the only thing left
 * to tell them is that this particular action is above their role.
 */
export const NO_SUCH_PROJECT = 'No such project.'

/**
 * A delivery key is public by design — it ships inside a website's bundle — so
 * it is confined to the delivery API, where the only thing it can do is read
 * published content from the one environment it names.
 */
export const DELIVERY_KEY_ON_MANAGEMENT_API = 'A delivery key can only be used on the delivery API.'

/**
 * Ownership is a thing a *person* holds. Renaming a project, changing who may
 * see it, minting the next key: those are decisions with somebody accountable
 * for them, and a credential in a CI job is nobody. A key that could mint keys
 * could also mint itself a replacement, which would make revoking one
 * pointless.
 */
export const OWNER_IS_A_PERSON = 'This needs the owner role, which an API key never has.'

/**
 * The scope a key must hold to act as an editor.
 *
 * `@RequireRole` is the coarse question — is this caller allowed near the
 * project at all — and a key answers it with scopes, because scopes are all it
 * has. `viewer` asks for nothing beyond being a key of this project; `editor`
 * means changing content, which is exactly what `content:write` is. A scoped
 * token answers it the same way.
 */
const EDITOR_SCOPE: Scope = 'content:write'

/**
 * What an action asks of whoever attempts it: the coarse role, if any, and the
 * scopes on top of it — `@RequireRole` and `@RequireScope`, as data.
 */
export type Need = { role?: Role; scopes: readonly Scope[] }

/**
 * Whether `actor` may do something that needs `need` in a project it reaches
 * through `membership`, as a statement: returns, or throws the answer.
 *
 * The one implementation of the rule (design §5.5). `ProjectRoleGuard` calls it
 * for every project route, `assertScope` for a handler whose requirement
 * depends on its body, and the MCP tools for every call — so the dashboard, the
 * CLI and a connected app cannot be held to three readings of the same rule
 * that drift apart.
 *
 * Three ladders, one per kind of caller:
 *
 * - A **key** holds scopes and no role. Its scopes answer for a role — never
 *   `owner`, `content:write` for `editor` — and every scope must be held
 *   literally. `membership` is ignored: a key belongs to no person. Which
 *   project the key is for is the caller's question, not this one's, because
 *   only the caller has the project in hand.
 * - A **person** — a session, or a token minted without scopes — holds a role,
 *   and the role answers for every scope through `SCOPE_MIN_ROLE`.
 * - A **scoped token** is a person who approved an app for less than they may
 *   do. The person's membership still decides which projects exist for it; past
 *   that it is held to the key ladder, *and* each scope it uses must be one its
 *   person's role reaches — a viewer who approved "write" has not become an
 *   editor. Never an owner: ownership is a person at a keyboard, and no scope
 *   on the approval page grants it.
 *
 * `membership` is `null` for a key, and for a person who is not a member —
 * which is the same answer as a project that does not exist, for the reason
 * `NO_SUCH_PROJECT` gives.
 */
export function authoriseActor(
  actor: Actor,
  membership: MembershipDocument | null,
  need: Need,
): void {
  if (actor.kind === 'key') {
    // An allow-list, not a refusal of `delivery`: the management API belongs to
    // CLI keys, and a kind added later — an `mcp` key, say — has to be shut out
    // until somebody decides what it may do, rather than admitted by a check
    // that only ever named the one kind it was written against. 403 rather than
    // 404: the key is genuinely this project's, so the project is no secret
    // from it. (A CLI key bound to one environment is still a CLI key; which
    // environments it may touch is the environment guard's question, not this
    // one's.)
    if (actor.keyKind !== 'cli') throw new ForbiddenException(DELIVERY_KEY_ON_MANAGEMENT_API)
    if (need.role === 'owner') throw new ForbiddenException(OWNER_IS_A_PERSON)
    if (need.role === 'editor') requireHeld(actor.scopes, EDITOR_SCOPE)
    // Literally, and every one of them: a key was minted with a list of the
    // things it may do, and that list is the whole of what it may do.
    for (const scope of need.scopes) requireHeld(actor.scopes, scope)
    return
  }

  // Deliberately the same exception as "no such project": a person who is not a
  // member hears what a stranger to the whole installation hears, scoped token
  // or not.
  if (!membership) throw new NotFoundException(NO_SUCH_PROJECT)

  if (isScopedToken(actor)) {
    // The sentence a route the app may not reach gives, rather than the key's
    // `OWNER_IS_A_PERSON` — which names an API key, and this is a person's
    // connection. The owner routes are closed to a scoped token by
    // `ActorGuard` before this is asked; the MCP tools ask it directly.
    if (need.role === 'owner') throw new ForbiddenException(SCOPES_DO_NOT_COVER)
    const needed: Scope[] = need.role === 'editor' ? [EDITOR_SCOPE] : []
    for (const scope of [...needed, ...need.scopes]) {
      // Both, and one sentence for either failing: the app was not approved for
      // it, or its person could not do it themselves. Which one is no business
      // of the app's — it asked for something its connection does not carry.
      requireHeld(actor.scopes, scope)
      if (!atLeast(membership.role, SCOPE_MIN_ROLE[scope])) throw scopeRefusal(scope)
    }
    return
  }

  // 403, not 404: the caller is a member, so the project is no secret from
  // them — the only thing left to say is that this action is above their role.
  if (need.role && !atLeast(membership.role, need.role)) {
    throw new ForbiddenException(`This needs the ${need.role} role.`)
  }
  // A person holds no scopes, so their role has to answer for them, or every
  // scoped route would be shut to the dashboard.
  for (const scope of need.scopes) {
    if (!atLeast(membership.role, SCOPE_MIN_ROLE[scope])) throw scopeRefusal(scope)
  }
}

function requireHeld(held: readonly Scope[], scope: Scope): void {
  if (!held.includes(scope)) throw scopeRefusal(scope)
}

function scopeRefusal(scope: Scope): ForbiddenException {
  return new ForbiddenException(`This needs the ${scope} scope.`)
}
