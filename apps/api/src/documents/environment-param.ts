import {
  Injectable,
  NotFoundException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common'
import type { Request } from 'express'
import { EnvironmentsService } from '../environments/environments.service'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import { projectOf } from '../projects/guards/project-role.guard'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- the shape Express's own types are declared in.
  namespace Express {
    interface Request {
      /** Set by `EnvironmentParamGuard`, from the `:env` key in the path. */
      environment?: EnvironmentDocument
    }
  }
}

/**
 * Resolves `:env` to one of the project's environments, or answers 404.
 *
 * A guard rather than a line in each handler: every content route is addressed
 * as `/projects/:project/envs/:env/...`, and four handlers repeating the lookup
 * would be four chances for one of them to forget it and read another
 * environment's content. It runs after `ProjectRoleGuard`, which is what proves
 * the caller may see the project at all — an environment lookup before that
 * check would confirm which projects exist.
 */
@Injectable()
export class EnvironmentParamGuard implements CanActivate {
  constructor(private readonly environments: EnvironmentsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>()
    const project = projectOf(req)

    // Express 5 types a param as `string | string[]`; a repeated segment is not
    // a key we could have issued, so it gets the same answer as a typo.
    const key: unknown = req.params.env
    if (typeof key !== 'string' || !key) throw new NotFoundException('No such environment.')

    req.environment = await this.environments.byKey(project._id.toString(), key)
    return true
  }
}

/**
 * The environment the guard resolved.
 *
 * Throws rather than returning `undefined` so a handler that lost its guard in
 * a refactor fails as a 404 instead of reading content from `undefined`.
 */
export function environmentOf(req: Request): EnvironmentDocument {
  if (!req.environment) throw new NotFoundException('No such environment.')
  return req.environment
}
