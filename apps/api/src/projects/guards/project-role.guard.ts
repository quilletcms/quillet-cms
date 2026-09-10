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
import type { Actor } from '../../auth/actor'
import { NOT_SIGNED_IN } from '../../auth/guards/session.guard'
import { SCOPE_MIN_ROLE, type Scope } from '../../keys/scopes'
import { MembershipsService } from '../memberships.service'
import { ProjectsService } from '../projects.service'
import { atLeast, type Role } from '../roles'
import type { MembershipDocument } from '../schemas/membership.schema'
import type { ProjectDocument } from '../schemas/project.schema'
import { REQUIRE_ROLE } from './require-role.decorator'
import { REQUIRE_SCOPE } from './require-scope.decorator'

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
 * means changing content, which is exactly what `content:write` is.
 */
const EDITOR_SCOPE: Scope = 'content:write'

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
 * The two actor kinds meet the same requirements by different means. A person
 * holds a role, and a role satisfies a scope through `SCOPE_MIN_ROLE`. A key
 * holds scopes, and its scopes satisfy a role through the rules below. Neither
 * is granted anything the other's ladder does not reach: a key can never be an
 * owner, and a viewer can never write.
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

    if (actor.kind === 'key') {
      // A key is issued for exactly one project. Pointed at another it hears
      // what a stranger hears, rather than anything that would confirm the
      // project exists.
      if (actor.projectId !== project._id.toString()) throw new NotFoundException(NO_SUCH_PROJECT)
      this.authoriseKey(actor, required, scopes)
      req.project = project
      // A key belongs to no person, so there is no membership to speak of.
      req.membership = null
      return true
    }

    const membership = await this.memberships.find(actor.userId, project._id.toString())
    // Deliberately the same exception as "no such project" above.
    if (!membership) throw new NotFoundException(NO_SUCH_PROJECT)

    // 403, not 404: the caller is a member, so the project is no secret from
    // them — the only thing left to say is that this action is above their role.
    if (required && !atLeast(membership.role, required)) {
      throw new ForbiddenException(`This needs the ${required} role.`)
    }
    for (const scope of scopes) {
      // A person holds no scopes, so their role has to answer for them, or
      // every scoped route would be shut to the dashboard.
      if (!atLeast(membership.role, SCOPE_MIN_ROLE[scope])) {
        throw new ForbiddenException(`This needs the ${scope} scope.`)
      }
    }

    req.project = project
    req.membership = membership
    return true
  }

  /** Throws unless the key satisfies the route's role and every scope on it. */
  private authoriseKey(
    actor: Extract<Actor, { kind: 'key' }>,
    required: Role | undefined,
    scopes: Scope[],
  ): void {
    // An allow-list, not a refusal of `delivery`: the management API belongs to
    // CLI keys, and a kind added later — an `mcp` key, say — has to be shut out
    // until somebody decides what it may do, rather than admitted by a check
    // that only ever named the one kind it was written against. 403 rather than
    // 404: the key is genuinely this project's, so the project is no secret
    // from it. (A CLI key bound to one environment is still a CLI key; which
    // environments it may touch is the environment guard's question, not this
    // one's.)
    if (actor.keyKind !== 'cli') throw new ForbiddenException(DELIVERY_KEY_ON_MANAGEMENT_API)

    if (required === 'owner') throw new ForbiddenException(OWNER_IS_A_PERSON)
    if (required === 'editor' && !actor.scopes.includes(EDITOR_SCOPE)) {
      throw new ForbiddenException(`This needs the ${EDITOR_SCOPE} scope.`)
    }

    // Literally, and every one of them: a key was minted with a list of the
    // things it may do, and that list is the whole of what it may do.
    for (const scope of scopes) {
      if (!actor.scopes.includes(scope)) {
        throw new ForbiddenException(`This needs the ${scope} scope.`)
      }
    }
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
