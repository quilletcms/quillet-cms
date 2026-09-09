import type { Scope } from '../../keys/scopes'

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
