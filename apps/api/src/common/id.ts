import type { Types } from 'mongoose'

/**
 * An id as it arrives from a guard (a string) or from a loaded row (an
 * `ObjectId`).
 *
 * One home rather than one per service: a project id reaches a query from a
 * route parameter, from a document the guard loaded and from a scope a
 * background pass built itself, and mongoose casts all three the same way. The
 * three services that used to import it from each other now agree by
 * construction.
 */
export type IdLike = string | Types.ObjectId
