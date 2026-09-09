import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import { NOT_SIGNED_IN } from '../../auth/guards/session.guard'
import { MembershipsService } from '../memberships.service'
import { ProjectsService } from '../projects.service'
import { atLeast, type Role } from '../roles'
import type { MembershipDocument } from '../schemas/membership.schema'
import type { ProjectDocument } from '../schemas/project.schema'
import { REQUIRE_ROLE } from './require-role.decorator'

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

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- the shape Express's own types are declared in.
  namespace Express {
    interface Request {
      /** Set by `ProjectRoleGuard`, from the `:project` slug in the path. */
      project?: ProjectDocument
      /** The caller's membership, or `null` when the actor is an API key. */
      membership?: MembershipDocument | null
    }
  }
}

/**
 * Resolves `:project` to a project the caller may see, and enforces
 * `@RequireRole`.
 *
 * Runs *after* `SessionGuard` and reads `req.actor`, never the cookie: an API
 * key is bound to one project, and the delivery API authenticates with one
 * rather than a session. Authorising against the actor means adding a way to
 * authenticate never means revisiting this file.
 */
@Injectable()
export class ProjectRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly projects: ProjectsService,
    private readonly memberships: MembershipsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    const actor = req.actor
    // No actor means this guard was mounted without an authenticating guard in
    // front of it. A 401 says so; without this it would be a crash.
    if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)

    // Express 5 types a param as `string | string[]`; a repeated segment is not
    // a slug we could ever have issued, so it gets the same answer as a typo.
    const slug: unknown = req.params.project
    if (typeof slug !== 'string' || !slug) throw new NotFoundException(NO_SUCH_PROJECT)
    const project = await this.projects.bySlug(slug)
    if (!project) throw new NotFoundException(NO_SUCH_PROJECT)

    if (actor.kind !== 'user') {
      // TASK 6 — API keys. A key is issued for exactly one project, so the
      // check becomes `actor.projectId === project._id.toString()`, the role
      // comes from the key's own scopes, and `req.membership` stays `null`
      // because a key belongs to no person. Until keys exist, a key actor
      // reaches no project, and hears exactly what a stranger hears.
      throw new NotFoundException(NO_SUCH_PROJECT)
    }

    const membership = await this.memberships.find(actor.userId, project._id.toString())
    // Deliberately the same exception as "no such project" above.
    if (!membership) throw new NotFoundException(NO_SUCH_PROJECT)

    const required = this.reflector.getAllAndOverride<Role | undefined>(REQUIRE_ROLE, [
      context.getHandler(),
      context.getClass(),
    ])
    // 403, not 404: the caller is a member, so the project is no secret from
    // them — the only thing left to say is that this action is above their role.
    if (required && !atLeast(membership.role, required)) {
      throw new ForbiddenException(`This needs the ${required} role.`)
    }

    req.project = project
    req.membership = membership
    return true
  }
}

/**
 * The project `ProjectRoleGuard` resolved, for a handler that sits behind it.
 *
 * Throws rather than returning `undefined` so a handler that lost its guard in
 * a refactor fails as a 404 instead of reading `undefined.slug`.
 */
export function projectOf(req: Request): ProjectDocument {
  if (!req.project) throw new NotFoundException(NO_SUCH_PROJECT)
  return req.project
}
