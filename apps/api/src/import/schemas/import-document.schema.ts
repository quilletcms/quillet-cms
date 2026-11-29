import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { IMPORT_TTL_GRACE_SECONDS } from './import.schema'

/**
 * One archived document of one environment, staged for its commit.
 *
 * A row per `(importId, env, key, locale)` rather than an array on the import,
 * for the reason the import's own docblock gives: a project's metadata is
 * bodies, every version of them, and sixteen megabytes is a small project. The
 * commit reads them one environment at a time, which is also the unit it writes
 * in — so the shape the storage needs and the shape the transaction needs are
 * the same shape.
 *
 * A history too large for one row — Mongo holds at most 16 MB in one, and a
 * lake of 10,000 fields is about a megabyte a version — is staged as several
 * rows of the same document, numbered by `part`, each holding the next stretch
 * of versions; `ImportsService.stagedOf` joins them back into one history.
 *
 * `document` and `versions` are `Mixed` and kept exactly as the archive wrote
 * them. Validation happened at staging and produced a refusal or nothing; what
 * is stored here is the archive, not an interpretation of it, so a commit an
 * hour later writes what the backup said rather than what a parser made of it.
 */
@Schema({ collection: 'import_documents', timestamps: false, minimize: false })
export class ImportDocument {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  importId!: Types.ObjectId

  /** The environment key as the archive names it. */
  @Prop({ required: true })
  env!: string

  @Prop({ required: true })
  key!: string

  @Prop({ required: true })
  locale!: string

  /** The archived `DocumentView`. */
  @Prop({ type: SchemaTypes.Mixed, required: true })
  document!: unknown

  /** The version number that was live, or `null`. */
  @Prop({ type: Number, default: null })
  published!: number | null

  /**
   * Which stretch of the history this row holds, from `0`. Every part carries
   * the same `document` and `published`; only `versions` differ.
   */
  @Prop({ type: Number, default: 0 })
  part!: number

  /**
   * This part's archived versions, **oldest first** — staging reverses the
   * archive's order — and every one of them older than the next part's.
   */
  @Prop({ type: [SchemaTypes.Mixed], default: [] })
  versions!: unknown[]

  /** Copied from the import so the TTL and the sweeper cover both collections. */
  @Prop({ type: Date, required: true })
  expiresAt!: Date
}

export type ImportDocumentDocument = HydratedDocument<ImportDocument>

/** One staged document with its whole history, its parts joined: what the commit reads. */
export type StagedDocument = Pick<
  ImportDocument,
  'key' | 'locale' | 'document' | 'published' | 'versions'
>
export const ImportDocumentSchema = SchemaFactory.createForClass(ImportDocument)

// What the commit reads: one environment of one import, in key order — schema
// documents are written before everything else and that is decided on the key
// — and a document's parts in order, so they are joined without a sort in memory.
ImportDocumentSchema.index({ importId: 1, env: 1, key: 1, locale: 1, part: 1 })
// The backstop, an hour behind the sweeper — see `IMPORT_TTL_GRACE_SECONDS`.
ImportDocumentSchema.index({ expiresAt: 1 }, { expireAfterSeconds: IMPORT_TTL_GRACE_SECONDS })
