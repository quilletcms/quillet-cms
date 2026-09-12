import type { Types } from 'mongoose'

/**
 * An id as it arrives from a guard (a string) or from a loaded row (an
 * `ObjectId`).
 *
 * One home rather than one per service: a project id reaches a query from a
 * route parameter, from a document the guard loaded and from a scope a
 * background pass built itself. The three services that used to import it from
 * each other now agree by construction.
 *
 * A query does **not** get to treat the two forms as one. `projectId` and
 * `envId` are declared with the BSON `ObjectId` class, which mongoose reads as
 * `Mixed` — so no filter built from one of these is cast on the way to the
 * driver, and a string compared to a stored `ObjectId` matches nothing, with no
 * error to say so. Every filter turns one into an `ObjectId` first
 * (`documentFilterIn`, `FoldersService`, `versionAtByKey`).
 */
export type IdLike = string | Types.ObjectId
