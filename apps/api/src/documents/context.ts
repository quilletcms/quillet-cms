import { UnauthorizedException } from '@nestjs/common'
import type { Request } from 'express'
import type { Actor } from '../auth/actor'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import { projectOf } from '../projects/guards/project-role.guard'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { environmentOf } from './environment-param'

/**
 * Who is asking, for which project, in which environment.
 *
 * Every content route needs all three and nothing else about the request, so
 * they travel together: a service taking a `Request` would be reaching into the
 * transport, and one taking three loose arguments would eventually be called
 * with the project of one request and the environment of another.
 */
export type ContentContext = {
  project: ProjectDocument
  environment: EnvironmentDocument
  actor: Actor
}

/** The context the guards left behind, or the error that says one is missing. */
export function contextOf(req: Request): ContentContext {
  const actor = req.actor
  // Unreachable behind `ActorGuard`; a 401 rather than a crash if a route ever
  // loses it in a refactor.
  if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  return { project: projectOf(req), environment: environmentOf(req), actor }
}
