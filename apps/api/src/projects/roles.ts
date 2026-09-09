/**
 * What a member may do in a project.
 *
 * Three levels rather than a permission matrix: the three cover every question
 * v1 actually asks — may I read, may I write content, may I change the project
 * itself — and a matrix nobody needs yet is a migration waiting to happen.
 */
export const ROLES = ['viewer', 'editor', 'owner'] as const

export type Role = (typeof ROLES)[number]

/**
 * Rank, low to high. `ROLES` is declared in ascending order so the index *is*
 * the rank: there is no second list to keep in step with the first.
 */
function rank(role: Role): number {
  return ROLES.indexOf(role)
}

/** Whether `held` satisfies a requirement of `required` — `viewer < editor < owner`. */
export function atLeast(held: Role, required: Role): boolean {
  return rank(held) >= rank(required)
}

/** Narrows an arbitrary string — a database value, say — to a known role. */
export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value)
}
