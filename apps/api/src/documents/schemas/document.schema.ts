import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { DOCUMENT_TYPES } from '../folder-settings'

/**
 * One translation of one piece of content, in one environment.
 *
 * The row holds only the metadata that has to be queryable — the body lives in
 * `DocumentVersion`, which is append-only. `currentVersionId` is the draft head
 * and `publishedVersionId` is what delivery serves; keeping them as two
 * pointers is what lets an editor keep working while the site stays on the last
 * published copy.
 */
@Schema({ collection: 'documents', timestamps: true })
export class Document {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  envId!: Types.ObjectId

  /** A path-like key, validated by `parseKey`. Unique per locale and env. */
  @Prop({ required: true })
  key!: string

  @Prop({ required: true })
  locale!: string

  @Prop({ required: true, enum: [...DOCUMENT_TYPES] })
  type!: string

  @Prop({ type: String, default: null })
  title!: string | null

  @Prop({ default: 0 })
  order!: number

  @Prop({ type: [String], default: [] })
  tags!: string[]

  /**
   * `null` means *inherit from the folder*, which is why this is nullable
   * rather than defaulting to a boolean: an explicit `false` is a decision
   * about this document, and a folder's `_index` must not be able to override
   * it. `FoldersService.effectiveSettings` supplies the value when it is null.
   */
  @Prop({ type: Boolean, default: null })
  searchable!: boolean | null

  /**
   * The schema this document's body is checked against, or `null` to inherit
   * the folder's `defaultSchema`. A name rather than an id: a schema is a
   * document of its own, and binding by name is what lets the two arrive in
   * the same push. Only `json` documents may carry one.
   *
   * Stored as `schemaName` although the API calls it `schema`: a Mongoose path
   * of that name shadows `Document.prototype.schema`, and every internal that
   * reaches for a document's own schema — applying defaults included — then
   * reads the string instead.
   */
  @Prop({ type: String, default: null })
  schemaName!: string | null

  /**
   * The component this row's **stored body was written under**, stamped on
   * every save, or `null` for a body that was written under none.
   *
   * A copy of a fact, not the mechanism. `effectiveSchemaOf` resolves a binding
   * the four documented ways — the singleton key, the row's own `schemaName`,
   * the key's default-locale row, the folder's `defaultSchema` — and falls
   * through to this only when all four say nothing. So changing a folder
   * default still rebinds the documents under it and changing a key's
   * default-locale row still rebinds its translations, which is what keeps the
   * two locales of one key measured against the same component; what this adds
   * is that a row which *had* a binding can never end up with none.
   *
   * It exists because taking a binding away is how a `<script>` reaches the
   * public API: a bound body is sanitised on the way in and again at publish,
   * an unbound one is stored exactly as it was sent and delivered the same way.
   * Seven routes to that state were closed one at a time, every one of them the
   * same shape — the binding lives somewhere other than the row it governs.
   * The refusals are the first layer and they are where the rule is enforced;
   * this is the second, and it holds for a route nobody has found yet.
   *
   * Back-filled by `apps/api/scripts/migrate.ts` for every row stored before
   * the field existed, because a second layer that covers only new content
   * protects nothing that is already there.
   */
  @Prop({ type: String, default: null })
  boundSchema!: string | null

  /**
   * The keys this document's *current* version points at with
   * `{ "$ref": … }`, distinct and sorted.
   *
   * Derived on every save rather than settable: it is the body, read a second
   * way. Two questions need it as an index instead of a scan — "may this
   * document be deleted" and "what does the dashboard show under Used by" —
   * and both are asked about a key nobody can enumerate the referrers of
   * without one.
   */
  @Prop({ type: [String], default: [] })
  refs!: string[]

  /**
   * The keys the *published* version points at — `refs` as it stood when that
   * version went live, copied by the publish and cleared by the unpublish.
   *
   * `refs` follows the draft; a reader is served this. The publish-impact
   * summary and the delivery cache both find referrers through it, so a draft
   * that dropped a reference stops hiding the page that still serves it.
   */
  @Prop({ type: [String], default: [] })
  publishedRefs!: string[]

  /**
   * The distinct, sorted asset ids the *current* version points at with
   * `{ "$asset": … }`. Derived on every save exactly as `refs` is; never
   * settable; empty for a schema document. The index below carries no `envId`
   * on purpose: "may this asset be deleted" is asked across every environment.
   */
  @Prop({ type: [String], default: [] })
  assets!: string[]

  /**
   * The label this document's *current* body gives it, or `null`.
   *
   * Derived on every save from the effective schema's `x-quillet.preview`, the
   * way `refs` is derived from the same body: a listing carries no bodies, and
   * shipping one per row to draw a tree is exactly what `refs` exists to
   * avoid. Not indexed — it is read out of rows a listing already has, never
   * filtered on.
   *
   * The body as written rather than the merge a translation resolves to, for
   * the reason `refs` is: it is a fact about this row. A translation that does
   * not carry the preview field has none, and the dashboard's label falls back
   * to the title and then to the key.
   */
  @Prop({ type: String, default: null })
  preview!: string | null

  /** The draft head — the version an editor sees. */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  currentVersionId!: Types.ObjectId | null

  /** What delivery serves. Lags `currentVersionId` until someone publishes. */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  publishedVersionId!: Types.ObjectId | null

  /**
   * Who created it, as `user:<userId>` or `key:<keyId>` — a string rather than
   * an ObjectId reference because a CLI key writes content and is not a person.
   * Two collections could be pointed at, so the discriminator travels with the
   * id instead of being guessed from it.
   */
  @Prop({ required: true })
  createdBy!: string

  /** Set instead of removing the row, so a delete is recoverable. */
  @Prop({ type: Date, default: null })
  deletedAt!: Date | null

  /** Added by `timestamps: true`; declared so callers can see they exist. */
  createdAt!: Date
  updatedAt!: Date
}

export type DocumentDocument = HydratedDocument<Document>
export const DocumentSchema = SchemaFactory.createForClass(Document)

// The identity of a document: one row per key per locale per environment. The
// same key in `staging` and in `main` are different documents, and so are the
// `en` and `de` translations of one page.
DocumentSchema.index({ projectId: 1, envId: 1, key: 1, locale: 1 }, { unique: true })
// Every locale of a key at once — what a prefix listing and a key lookup that
// has not picked a translation yet both scan.
DocumentSchema.index({ projectId: 1, envId: 1, key: 1 })
// Tag filters in the dashboard and in delivery.
DocumentSchema.index({ projectId: 1, envId: 1, tags: 1 })
// Who points at a key: the deletion guard, the references endpoint, and the
// cache invalidation that has to follow a publish through a reference.
DocumentSchema.index({ projectId: 1, envId: 1, refs: 1 })
// Who points at a key *in what is live*: the publish-impact summary and the
// cache invalidation a publish runs, both of which answer for readers.
DocumentSchema.index({ projectId: 1, envId: 1, publishedRefs: 1 })
// Which documents use an asset: the deletion guard and the Used by panel, both
// of which ask about the project rather than about one environment of it.
DocumentSchema.index({ projectId: 1, assets: 1 })
