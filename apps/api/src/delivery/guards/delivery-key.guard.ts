import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request } from 'express'
import type { Types } from 'mongoose'
import { EnvironmentsService } from '../../environments/environments.service'
import type { EnvironmentDocument } from '../../environments/schemas/environment.schema'
import { INVALID_KEY, basicCredentials } from '../../keys/guards/api-key.guard'
import { KeysService } from '../../keys/keys.service'
import type { Scope } from '../../keys/scopes'
import type { ProjectDocument } from '../../projects/schemas/project.schema'
import { ProjectsService } from '../../projects/projects.service'

/**
 * What every way of holding the wrong key is told.
 *
 * One message, and a 403 rather than a 404: the credential *authenticated*, so
 * there is nothing left to hide from its holder — but naming which half was
 * wrong ("that is a CLI key", "that project exists but is not yours") would
 * turn a key found in a bundle into a way to enumerate the installation.
 */
export const NOT_FOR_THIS_SURFACE = 'This key cannot read that environment.'

/** What the guard leaves behind for the delivery handlers. */
export type DeliveryContext = {
  project: ProjectDocument
  environment: EnvironmentDocument
  /** The public half of the credential — what the rate limit counts against. */
  keyId: string
  /** What this key may do. `assets:private` is what makes delivery sign a private asset. */
  scopes: Scope[]
  /**
   * The access group this key reads as, or `null` for none.
   *
   * `null` too when the row names a group the project no longer has, or has no
   * `groupId` at all: such a key reads public content only, and a limit is
   * never opened by a group that is not there.
   */
  groupId: string | null
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- the shape Express's own types are declared in.
  namespace Express {
    interface Request {
      /** Set by `DeliveryKeyGuard`. Never set on the management API. */
      delivery?: DeliveryContext
    }
  }
}

/**
 * The only way onto `/d/v1`: a delivery key, for this project, for this
 * environment.
 *
 * Deliberately not `ActorGuard`. A delivery key is public — it ships inside a
 * website's bundle where anyone can read it out — so the surface it opens has
 * to be the narrowest thing that works: one environment, published content,
 * reads only. Sharing a guard with the management API would mean every future
 * relaxation there quietly applied here too, and there is no `req.actor` on
 * this side for a management route to find its way onto.
 *
 * The three checks are separate on purpose. Authentication answers 401 and is
 * the same 401 the management API gives, because it is the same question. Being
 * the wrong *kind* of key, or the right key for another project or another
 * environment, answers 403 — the caller proved who it is and simply may not
 * read this.
 */
@Injectable()
export class DeliveryKeyGuard implements CanActivate {
  constructor(
    private readonly keys: KeysService,
    private readonly projects: ProjectsService,
    private readonly environments: EnvironmentsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()

    const credentials = basicCredentials(req.headers.authorization)
    if (!credentials) throw new UnauthorizedException(INVALID_KEY)
    const key = await this.keys.verify(credentials.keyId, credentials.secret)
    if (!key) throw new UnauthorizedException(INVALID_KEY)

    // A CLI key is a person's hands: it can write, bound to an environment or
    // not. It is a real credential, so this is a 403 rather than a 401 — and it
    // is the same 403 as every other mismatch, so nothing about the
    // installation is confirmed by which one you get.
    if (key.kind !== 'delivery') throw new ForbiddenException(NOT_FOR_THIS_SURFACE)

    const project = await this.projects.bySlug(paramOf(req, 'project'))
    if (!project || !key.projectId.equals(project._id)) {
      throw new ForbiddenException(NOT_FOR_THIS_SURFACE)
    }

    const environment = await this.environmentOf(project, paramOf(req, 'env'))
    if (!environment || !key.envId?.equals(environment._id)) {
      throw new ForbiddenException(NOT_FOR_THIS_SURFACE)
    }

    req.delivery = {
      project,
      environment,
      keyId: key.keyId,
      scopes: key.scopes,
      groupId: groupOf(project, key.groupId),
    }
    return true
  }

  /**
   * The named environment, or `null`.
   *
   * `EnvironmentsService` answers an unknown key with a 404, which is right for
   * the management API — a signed-in member has already been shown the project.
   * Here it would say "that environment does not exist" to a stranger holding
   * somebody's public key, so it becomes the same 403 as every other mismatch.
   */
  private async environmentOf(
    project: ProjectDocument,
    key: string,
  ): Promise<EnvironmentDocument | null> {
    try {
      return await this.environments.byKey(project._id.toString(), key)
    } catch (err) {
      if (err instanceof NotFoundException) return null
      throw err
    }
  }
}

/**
 * The delivery context the guard resolved.
 *
 * Throws rather than returning `undefined`, so a handler that lost its guard in
 * a refactor fails shut instead of reading `undefined.project`.
 */
export function deliveryOf(req: Request): DeliveryContext {
  if (!req.delivery) throw new UnauthorizedException(INVALID_KEY)
  return req.delivery
}

/**
 * The key's group as the access rules take it: its id as a string, or `null`.
 *
 * Read off the project row the guard already loaded, field by field, because
 * either row may come from a release before access groups and lack the field.
 */
function groupOf(
  project: ProjectDocument,
  groupId: Types.ObjectId | null | undefined,
): string | null {
  if (!groupId) return null
  const groups = project.accessGroups ?? []
  return groups.some((group) => group._id.equals(groupId)) ? groupId.toString() : null
}

/**
 * One path parameter as a string. Express 5 types a param as
 * `string | string[]`; a repeated segment is not a slug or a key we could ever
 * have issued, so it gets the same answer as a typo.
 */
function paramOf(req: Request, name: string): string {
  const value: unknown = req.params[name]
  return typeof value === 'string' ? value : ''
}
