import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { ASSET_VISIBILITIES, type AssetVisibility } from '../visibility'

/**
 * One immutable binary of a project, and the words around it.
 *
 * Project-scoped, not environment-scoped (§2): a logo is the same file on
 * `main` and `staging`, and a promotion must not copy binaries. The bytes never
 * change; `name`, `alt`, `visibility` and `folderId` are the only mutable
 * fields and none is versioned.
 */
@Schema({ collection: 'assets', timestamps: true })
export class Asset {
  /** The asset id — `newAssetId()` — which is also `id` on the wire. */
  @Prop({ type: String, required: true })
  _id!: string

  /**
   * `SchemaTypes.ObjectId`, the schema *path*, and never `Types.ObjectId`, the
   * BSON class — Mongoose stores the latter loosely and then casts nothing, so
   * a filter built from the string id this API hands out and takes back
   * silently matched no row at all and reported that as an empty result.
   */
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  /** The display name and the dashboard's label. Mutable (§5.4), not versioned. */
  @Prop({ required: true })
  name!: string

  /**
   * The filename this upload arrived under, normalised (§3.1) and never changed.
   *
   * What `Content-Disposition` serves (§6.1), separately from `name`, because
   * the bytes URL is `immutable` for a year while `name` is editable: a rename
   * cannot move the strong `ETag` — that is the sha256 of the bytes, and the
   * dedup key — so a cache would have gone on handing out the old filename for
   * twelve months and a client that revalidated would have been told 304. An
   * immutable answer may only carry immutable fields.
   *
   * `null` on a row written before this field existed; delivery falls back to
   * `name` for those, which is what they were being served anyway.
   */
  @Prop({ type: String, default: null })
  filename!: string | null

  /** What the bytes *are*, as sniffed — never what the client declared. */
  @Prop({ required: true })
  mime!: string

  @Prop({ required: true })
  size!: number

  /** Lower-case hex of the stored bytes; the dedup key within a project. */
  @Prop({ required: true })
  sha256!: string

  /** Pixels, orientation applied, for `image/*` only. */
  @Prop({ type: Number, default: null })
  width!: number | null

  @Prop({ type: Number, default: null })
  height!: number | null

  /** A GIF with more than one frame. Served as uploaded, never resized. */
  @Prop({ default: false })
  animated!: boolean

  @Prop({ type: String, default: null })
  alt!: string | null

  /**
   * Who may read the bytes. `public` is the keyless, immutable URL every asset
   * has had; `private` is served only against a token this API minted.
   *
   * Mutable like `name` and `alt`, and like them not versioned — the bytes are
   * immutable, and this says who may see them rather than what they are. A row
   * written before this field existed has no value and reads as `public`, which
   * is exactly what it is: its URL is already embedded in published content.
   */
  @Prop({ type: String, required: true, enum: ASSET_VISIBILITIES, default: 'public' })
  visibility!: AssetVisibility

  /**
   * The folder this asset sits in, or `null` for the project root.
   *
   * Mutable like `name`, `alt` and `visibility`, and like them not versioned.
   * The cheapest kind of mutable field: content points at an asset by id and
   * never by path, so moving one cannot break a reference, invalidate a
   * delivery cache entry, or change a byte any site receives.
   */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  folderId!: Types.ObjectId | null

  /** Where the adapter keeps the original. Stored so the layout may change under future assets. */
  @Prop({ required: true })
  storageKey!: string

  /** `user:<userId>` or `key:<keyId>`, as `Document.createdBy`. */
  @Prop({ required: true })
  createdBy!: string

  createdAt!: Date
  updatedAt!: Date
}

export type AssetDocument = HydratedDocument<Asset>
export const AssetSchema = SchemaFactory.createForClass(Asset)

// The dedup rule, and what settles two simultaneous uploads of one file.
AssetSchema.index({ projectId: 1, sha256: 1 }, { unique: true })
// The listing's keyset, plain and filtered by type.
AssetSchema.index({ projectId: 1, createdAt: 1, _id: 1 })
AssetSchema.index({ projectId: 1, mime: 1, createdAt: 1, _id: 1 })
// The Media page's visibility filter, within a project, on the listing's own order.
AssetSchema.index({ projectId: 1, visibility: 1, createdAt: 1, _id: 1 })
// The Media page's folder listing, within a project, on the listing's own order.
AssetSchema.index({ projectId: 1, folderId: 1, createdAt: 1, _id: 1 })
