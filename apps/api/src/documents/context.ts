import { UnauthorizedException } from '@nestjs/common'
import type { Request } from 'express'
import { Types, type QueryFilter } from 'mongoose'
import type { Actor } from '../auth/actor'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import type { IdLike } from '../common/id'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import { projectOf } from '../projects/guards/project-role.guard'
import type { Role } from '../projects/roles'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { environmentOf } from './environment-param'
import type { DocumentDocument } from './schemas/document.schema'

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
  /**
   * The role the actor holds in this project, or `null` for an API key — a key
   * holds scopes and no role at all.
   *
   * Carried because folder policy asks a question the scopes cannot answer:
   * only an owner may change a folder's own `syncSource`, and by the time a
   * service is looking at the folder the membership the guard loaded is the
   * only place that fact still exists.
   */
  role: Role | null
}

/** The context the guards left behind, or the error that says one is missing. */
export function contextOf(req: Request): ContentContext {
  const actor = req.actor
  // Unreachable behind `ActorGuard`; a 401 rather than a crash if a route ever
  // loses it in a refactor.
  if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  return {
    project: projectOf(req),
    environment: environmentOf(req),
    actor,
    // `undefined` is a route without `ProjectRoleGuard` and `null` is a key;
    // neither holds a role, so both answer the same to every question asked of
    // it, and collapsing them keeps that from having to be said twice.
    role: req.membership?.role ?? null,
  }
}

/**
 * Where to look for content: the project, the environment and the locale a
 * default-locale-only document lives in.
 *
 * The whole of what a *read* needs, as opposed to the actor and role a write
 * needs. `ResolveContext` in `resolver.service` is this type under its older
 * name, and delivery holds one of those rather than a `ContentContext` — which
 * is why the schema reads take a scope and the management surfaces convert.
 */
export type ContentScope = {
  projectId: IdLike
  envId: IdLike
  defaultLocale: string
}

/** A request's context as a scope. */
export function scopeOf(ctx: ContentContext): ContentScope {
  return {
    projectId: ctx.project._id,
    envId: ctx.environment._id,
    defaultLocale: ctx.project.defaultLocale,
  }
}

/**
 * The filter that names one live document: this project, this environment,
 * this key, this locale, not deleted.
 *
 * Five copies of the same five fields is five chances to forget
 * `deletedAt: null` and read a document somebody deleted — once for a schema,
 * which then binds every document that names it. `publishing.service`
 * keeps its own: a historical read (`?at=`) deliberately loads a deleted row so
 * it can compare the two instants, which is a different filter wearing the same
 * first four fields.
 */
export function documentFilter(
  ctx: ContentContext,
  key: string,
  locale: string,
): QueryFilter<DocumentDocument> {
  return documentFilterIn(scopeOf(ctx), key, locale)
}

/**
 * `documentFilter`, for a caller that holds a scope rather than a context.
 *
 * The two ids are cast rather than passed on as they arrived, which is what
 * `FoldersService` already does and for the same reason: `projectId` and
 * `envId` are declared with the BSON `ObjectId` class, which mongoose reads as
 * `Mixed`, so nothing casts a filter on the way to the driver. A scope that
 * carries them as text — which is every read on the delivery surface, where the
 * ids double as cache keys — would then be compared to a stored `ObjectId` as
 * a string and match no row at all, silently: a schema read that way answers
 * "no such schema", and every rule that read hangs off is simply not applied.
 */
export function documentFilterIn(
  scope: ContentScope,
  key: string,
  locale: string,
): QueryFilter<DocumentDocument> {
  return {
    projectId: new Types.ObjectId(scope.projectId),
    envId: new Types.ObjectId(scope.envId),
    key,
    locale,
    deletedAt: null,
  }
}
