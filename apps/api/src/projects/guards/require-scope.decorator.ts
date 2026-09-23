import { ForbiddenException, UnauthorizedException } from '@nestjs/common'
import type { Request } from 'express'
import { NOT_SIGNED_IN } from '../../auth/guards/session.guard'
import { SCOPE_MIN_ROLE, type Scope } from '../../keys/scopes'
import { atLeast } from '../roles'

export const REQUIRE_SCOPE = 'quillet:require-scope'

/**
 * The scopes a handler behind `ProjectRoleGuard` needs, on top of its role.
 *
 * A key must hold every one of them literally; a person satisfies them through
 * their role (see `SCOPE_MIN_ROLE`), because people hold roles and not scopes.
 * `@RequireRole` alone is the coarse answer — "may this caller touch the
 * project at all" — and this is the fine one: a CI key with `content:write`
 * should be able to save a draft without also being able to publish it.
 *
 * Takes several at once, and repeating it accumulates rather than overwrites —
 * a decorator that silently dropped the requirement above it would fail open,
 * which is the one way an authorisation helper must never be wrong. Class-level
 * and handler-level requirements are merged by the guard, so a scope declared
 * on the controller applies to every route in it.
 */
export function RequireScope(...scopes: Scope[]): MethodDecorator & ClassDecorator {
  return ((target: object, _key?: string | symbol, descriptor?: PropertyDescriptor) => {
    // For a method the metadata belongs on the function itself, which is what
    // Nest's `Reflector` reads back from `context.getHandler()`.
    const holder: object = (descriptor?.value as object | undefined) ?? target
    const existing = (Reflect.getMetadata(REQUIRE_SCOPE, holder) as Scope[] | undefined) ?? []
    Reflect.defineMetadata(REQUIRE_SCOPE, [...new Set([...existing, ...scopes])], holder)
    return descriptor ?? target
  }) as MethodDecorator & ClassDecorator
}

/**
 * The scope rule as a statement rather than a decoration, for a handler whose
 * requirement depends on what the caller sent.
 *
 * `@RequireScope` answers a question a route asks of every request; some routes
 * ask it of only some — `POST …/promote` needs `content:publish` when and only
 * when the body carries `publish: true` (§5.5). Rather than a second reading of
 * the rule in the handler, this is the rule, and `ProjectRoleGuard` calls it
 * too: one place decides what a scope means for a key and for a person, and
 * there is no way for the two callers to drift apart.
 *
 * Reads `req.actor` and `req.membership`, both settled by `ProjectRoleGuard`,
 * so a handler calling it is asking about a caller that guard has already
 * resolved.
 */
export function assertScope(req: Request, scope: Scope): void {
  const actor = req.actor
  // No actor means this ran without an authenticating guard in front of it. A
  // 401 says so; without it this would read `undefined.kind`.
  if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)

  // Literally, and every one of them: a key was minted with a list of the
  // things it may do, and that list is the whole of what it may do.
  if (actor.kind === 'key') {
    if (!actor.scopes.includes(scope)) {
      throw new ForbiddenException(`This needs the ${scope} scope.`)
    }
    return
  }

  // A person holds no scopes, so their role has to answer for them, or every
  // scoped route would be shut to the dashboard.
  const membership = req.membership
  if (!membership || !atLeast(membership.role, SCOPE_MIN_ROLE[scope])) {
    throw new ForbiddenException(`This needs the ${scope} scope.`)
  }
}
