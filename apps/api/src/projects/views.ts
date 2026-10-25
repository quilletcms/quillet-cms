import type { Role } from './roles'
import type { ProjectDocument } from './schemas/project.schema'

/**
 * The configured caps a client should check before it sends (§5.6).
 *
 * On the project rather than on a route of its own: the dashboard already has
 * the project when it draws the upload form, and a number it hard-coded would
 * disagree with any operator who changed `ASSET_MAX_BYTES`.
 */
export type ProjectLimits = { assetMaxBytes: number }

/** Everything a client may see of a project, and nothing else. */
export type ProjectView = {
  id: string
  slug: string
  /** Old slugs that still answer for this project, oldest first. */
  previousSlugs: string[]
  name: string
  defaultLocale: string
  locales: string[]
  settings: Record<string, unknown>
  createdAt: Date
  /**
   * The role the *caller* holds in this project, or `null` for an API key.
   *
   * On the project rather than in a `me` block of its own: every route that
   * answers a project has already loaded the membership to authorise the
   * request, so this costs nothing, and a client that has the project has the
   * one fact it needs to decide what to offer. `null` is honest rather than a
   * gap — a key holds scopes and no role at all, and guessing one from its
   * scopes would invent a membership that does not exist.
   */
  role: Role | null
  /** Not a fact about the project either: what this deployment is configured to accept. */
  limits: ProjectLimits
}

/** One row of the member list, joined with the person it refers to. */
export type MemberView = {
  userId: string
  email: string
  name: string
  role: Role
}

/**
 * Built field by field rather than by spreading the document: a spread would
 * carry `_id`, `__v` and anything a later migration adds straight out to the
 * client, and the leak would be silent.
 *
 * `role` is passed in rather than read off the project, because it is not a
 * fact about the project: it is a fact about who is asking.
 */
export function toProjectView(
  project: ProjectDocument,
  role: Role | null,
  limits: ProjectLimits,
): ProjectView {
  return {
    id: project._id.toString(),
    slug: project.slug,
    previousSlugs: project.previousSlugs,
    name: project.name,
    defaultLocale: project.defaultLocale,
    locales: project.locales,
    settings: project.settings,
    createdAt: project.createdAt,
    role,
    limits,
  }
}
