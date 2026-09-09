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
 */
export function toProjectView(project: ProjectDocument): ProjectView {
  return {
    id: project._id.toString(),
    slug: project.slug,
    name: project.name,
    defaultLocale: project.defaultLocale,
    locales: project.locales,
    settings: project.settings,
    createdAt: project.createdAt,
  }
}
