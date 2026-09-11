import type { Role } from './roles'
import type { ProjectDocument } from './schemas/project.schema'

/** Everything a client may see of a project, and nothing else. */
export type ProjectView = {
  id: string
  slug: string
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
export function toProjectView(project: ProjectDocument, role: Role | null): ProjectView {
  return {
    id: project._id.toString(),
    slug: project.slug,
    name: project.name,
    defaultLocale: project.defaultLocale,
    locales: project.locales,
    settings: project.settings,
    createdAt: project.createdAt,
    role,
  }
}
