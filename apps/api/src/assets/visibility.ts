/**
 * Who may read an asset's bytes.
 *
 * Its own module rather than a member of `views.ts`, which imports the Mongoose
 * schema for `AssetRow` and would therefore be a cycle the moment the schema
 * imported a *value* back. A string enum rather than an `isPublic` boolean
 * because a third state is plausible and widening a published boolean is a
 * breaking change where adding an enum member is not.
 */
export const ASSET_VISIBILITIES = ['public', 'private'] as const

export type AssetVisibility = (typeof ASSET_VISIBILITIES)[number]
