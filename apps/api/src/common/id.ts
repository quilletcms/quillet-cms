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
 * A query may treat the two forms as one, and that is a property of the
 * *schemas* rather than of this type: every id path is declared
 * `SchemaTypes.ObjectId` (`object-id-paths.spec.ts` asserts each of them), so
 * mongoose casts a filter built from either form before it reaches the driver.
 * It was not always so — declaring a path with the BSON `ObjectId` class makes
 * mongoose read it as `Mixed`, which casts nothing, and a string compared to a
 * stored `ObjectId` then matches no row with no error to say so. The filters
 * that cast explicitly (`documentFilterIn`, `FoldersService`, `versionAtByKey`,
 * `bodiesIn`) do it to say what they mean, not because they must.
 */
export type IdLike = string | Types.ObjectId
