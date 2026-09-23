import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'

/** Which side of the record a version's origin is. Mirrors `PromotionKind`. */
export const VERSION_ORIGIN_KINDS = ['promote', 'clone'] as const

/**
 * Where a version was copied from, for the versions a promotion or a clone
 * wrote (§3.2). `null` for every version a save writes.
 *
 * `fromEnvKey` as a string for the reason `promotions.fromKey` is one: the
 * source environment may be deleted, and "Promoted from (unknown)" is not a
 * history entry. Immutable like the rest of the row. No index: it is read with
 * the version, never searched.
 */
@Schema({ _id: false })
export class VersionOrigin {
  @Prop({ type: String, required: true, enum: [...VERSION_ORIGIN_KINDS] })
  kind!: 'promote' | 'clone'

  @Prop({ required: true })
  fromEnvKey!: string

  /** The source's version number at the moment of the copy. */
  @Prop({ required: true })
  fromVersion!: number

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  promotionId!: Types.ObjectId
}

export const VersionOriginSchema = SchemaFactory.createForClass(VersionOrigin)

/**
 * One immutable snapshot of a document's body.
 *
 * Versions are only ever appended: an edit writes a new row and moves the
 * document's `currentVersionId`, so history is a fact rather than an audit log
 * that could disagree with the content. `timestamps: false` because `createdAt`
 * is set once here and `updatedAt` would be a contradiction in terms — nothing
 * about a version changes after it is written, apart from the publish markers.
 *
 * `minimize: false` because `content` is `Mixed` and `{}` is a body somebody
 * meant: an empty JSON document is how a translation starts, and every field of
 * it is then reported as inherited. Mongoose's default would drop the key on
 * save — and drop every empty object nested inside a body too — leaving a
 * version whose `contentHash` says `{}` and whose content says nothing at all.
 */
@Schema({ collection: 'document_versions', timestamps: false, minimize: false })
export class DocumentVersion {
  // No index of its own: `{ documentId: 1, number: -1 }` below is a prefix
  // match for every query that filters on `documentId` alone, and a second
  // single-field index is one more thing every append has to write.
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  documentId!: Types.ObjectId

  /** Denormalised from the document so a project-wide sweep needs no join. */
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  envId!: Types.ObjectId

  /** Per document, starting at 1. */
  @Prop({ required: true })
  number!: number

  /** The body: an object for `json`, a string for `md` and `text`. */
  @Prop({ type: SchemaTypes.Mixed, required: true })
  content!: unknown

  /** Canonical-JSON sha256, so a no-op save does not create a version. */
  @Prop({ required: true })
  contentHash!: string

  @Prop({ type: String, default: null })
  message!: string | null

  /** `user:<userId>` or `key:<keyId>` — see `Document.createdBy`. */
  @Prop({ required: true })
  createdBy!: string

  @Prop({ type: Date, default: () => new Date() })
  createdAt!: Date

  @Prop({ type: Date, default: null })
  publishedAt!: Date | null

  @Prop({ type: Date, default: null })
  unpublishedAt!: Date | null

  /** Set only by a promotion or a clone; `null` by absence for everything else. */
  @Prop({ type: VersionOriginSchema, default: null })
  origin!: VersionOrigin | null
}

export type DocumentVersionDocument = HydratedDocument<DocumentVersion>
export const DocumentVersionSchema = SchemaFactory.createForClass(DocumentVersion)

// Unique because two writers must not be able to append the same number: the
// loser of that race has to retry rather than fork the history. Descending
// because every read of this index wants the newest version first.
DocumentVersionSchema.index({ documentId: 1, number: -1 }, { unique: true })
// The publish timeline of a document — what "what was live on Tuesday" reads.
DocumentVersionSchema.index({ documentId: 1, publishedAt: -1 })
