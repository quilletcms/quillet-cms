import { SetMetadata, type CustomDecorator } from '@nestjs/common'
import type { Role } from '../roles'

export const REQUIRE_ROLE = 'quillet:require-role'

/**
 * The least role a handler behind `ProjectRoleGuard` will accept.
 *
 * Omit it and membership in any role is enough — the safe default, since the
 * guard's whole job is to refuse non-members. Ordering is `viewer < editor <
 * owner`, so `@RequireRole('editor')` also admits owners.
 */
export const RequireRole = (role: Role): CustomDecorator<string> => SetMetadata(REQUIRE_ROLE, role)
