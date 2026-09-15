import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'

/**
 * One folder of a project's media library.
 *
 * `AssetFolder`, not `Folder`: a *document* folder already exists in this
 * codebase and is a different thing entirely — derived from a key prefix,
 * never stored, configured by a reserved `_index` document. These are rows,
 * made by a person, and nothing derives them.
 *
 * Project-scoped like the assets in them: a logo is the same file on every
 * environment, so the folder holding it is too.
 */
@Schema({ collection: 'asset_folders', timestamps: true })
export class AssetFolder {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  /** The display name, normalised. Unique among its siblings, not project-wide. */
  @Prop({ required: true })
  name!: string

  /**
   * The folder this one sits in, or `null` for the project root.
   *
   * An adjacency list rather than a materialised path: every operation here is
   * either local (list one folder's contents) or bounded by the depth cap
   * (walk to the root for a breadcrumb, check a move for a cycle). A path
   * string would buy subtree queries nothing asks for — a non-empty delete is
   * refused rather than recursing — and would cost a rewrite of every
   * descendant on a rename, which is the operation this shape makes free.
   */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  parentId!: Types.ObjectId | null

  /** `user:<userId>` or `key:<keyId>`, as `Asset.createdBy`. */
  @Prop({ required: true })
  createdBy!: string

  createdAt!: Date
  updatedAt!: Date
}

export type AssetFolderDocument = HydratedDocument<AssetFolder>
export const AssetFolderSchema = SchemaFactory.createForClass(AssetFolder)

// Two folders may not share a name in one place. Mongo treats nulls as equal
// for a unique index, so the root is covered by the same rule as any folder.
//
// The only index this collection declares, and it serves every read that is
// not a lookup by `_id` — `assertExists` and the delete both go by id, which
// the implicit `_id_` index serves and which `test/migrate.spec.ts` filters
// out of what it counts. A
// separate `{projectId, parentId}` sat here until the drift review: it is a
// strict prefix of this one, so the emptiness check a delete performs
// (`{projectId, parentId}`) and the whole-tree read (`{projectId}`) both use
// this index and nothing else, with the same ascending order. `list`'s
// `sort({name: 1})` is a blocking sort under either index — an equality on
// `projectId` alone cannot reach the third key past an unconstrained
// `parentId` — so the prefix bought that nothing either. It was an index
// every folder write had to maintain for no read, which is exactly the
// objection `test/migrate.spec.ts` raises to a sixth index on `assets`.
AssetFolderSchema.index({ projectId: 1, parentId: 1, name: 1 }, { unique: true })
