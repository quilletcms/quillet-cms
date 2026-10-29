import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import { NOT_SIGNED_IN } from '../../auth/guards/session.guard'
import type { Scope } from '../../keys/scopes'
import { MembershipsService } from '../memberships.service'
import { ProjectsService } from '../projects.service'
import type { Role } from '../roles'
import type { MembershipDocument } from '../schemas/membership.schema'
import type { ProjectDocument } from '../schemas/project.schema'
import { authoriseActor, NO_SUCH_PROJECT } from './authorise'
import { REQUIRE_ROLE } from './require-role.decorator'
import { REQUIRE_SCOPE } from './require-scope.decorator'

// The sentences live beside the rule that throws them, in `authorise.ts`, and
// are re-exported here, where every caller has always imported them from.
export { DELIVERY_KEY_ON_MANAGEMENT_API, NO_SUCH_PROJECT, OWNER_IS_A_PERSON } from './authorise'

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
 * `@RequireRole` and `@RequireScope`.
 *
 * Runs *after* `ActorGuard` and reads `req.actor`, never the cookie or the
 * `Authorization` header: authorising against the actor is what lets one guard
 * answer for both a signed-in person and an API key, and means adding a third
 * way to authenticate never means revisiting this file.
 *
 * The actor kinds meet the same requirements by different means. A person
 * holds a role, and a role satisfies a scope through `SCOPE_MIN_ROLE`. A key
 * holds scopes, and its scopes satisfy a role. A scoped token is a person held
 * to a key's ladder. Neither is granted anything the other's ladder does not
 * reach: a key can never be an owner, and a viewer can never write. All of that
 * is `authoriseActor`'s, which the MCP tools call too; this guard only finds
 * the project and the membership to ask it about.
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

    const required = this.reflector.getAllAndOverride<Role | undefined>(REQUIRE_ROLE, [
      context.getHandler(),
      context.getClass(),
    ])
    // Merged rather than overridden: a scope on the controller and one on the
    // handler are both requirements, and dropping either would fail open.
    const scopes = this.reflector.getAllAndMerge<Scope[]>(REQUIRE_SCOPE, [
      context.getHandler(),
      context.getClass(),
    ])

    // A key is issued for exactly one project. Pointed at another it hears what
    // a stranger hears, rather than anything that would confirm the project
    // exists. Asked here rather than in `authoriseActor`, because this is where
    // the project is in hand; a person's equivalent is the membership lookup.
    if (actor.kind === 'key' && actor.projectId !== project._id.toString()) {
      throw new NotFoundException(NO_SUCH_PROJECT)
    }
    // A key belongs to no person, so there is no membership to speak of.
    const membership =
      actor.kind === 'key'
        ? null
        : await this.memberships.find(actor.userId, project._id.toString())

    authoriseActor(actor, membership, { role: required, scopes })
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
