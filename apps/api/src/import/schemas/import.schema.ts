import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { ASSET_VISIBILITIES, type AssetVisibility } from '../../assets/visibility'

/** How long a staged import lives before it is swept (design §4). */
export const IMPORT_TTL_MS = 60 * 60_000

/**
 * How long after `expiresAt` Mongo's own TTL monitor removes the row.
 *
 * Deliberately *longer* than the expiry the sweeper works to, and this is the
 * one number here worth explaining. The bytes an import received are written
 * under the key the asset will have and are reachable from nothing but this
 * row — so a TTL that deleted the row on the stroke of the hour would take
 * away the only record of which bytes to remove, and orphan every one of them
 * in the store for good. The sweeper runs on a short interval and does the
 * real work; this index is the backstop for a process that was not running,
 * and it is given an hour's head start so that it never wins the race.
 */
export const IMPORT_TTL_GRACE_SECONDS = 3600

/**
 * How long a `committing` import is left alone before it is treated as
 * abandoned.
 *
 * `committing` is the state a commit claims the row into, and the sweeper and
 * `abort` both refuse to touch one — a restore in flight owns its bytes, and
 * pulling them out from under a live transaction is worse than leaving them.
 * But a process that dies mid-commit never puts the state back, and without
 * this the row would sit there until the TTL index removed it: the one record
 * of which bytes belonged to it, gone, and every one of them orphaned in the
 * store for good. So a claim that has not moved in half an hour is taken as a
 * process that is not coming back.
 *
 * Generous on purpose: a large restore is a long transaction, and the cost of
 * waiting too long is some bytes held for an extra half hour, while the cost of
 * being too eager is sweeping a commit that is still running. A constant rather
 * than configuration — it is a property of how long a transaction can take,
 * which is not something an operator tunes per instance.
 */
export const IMPORT_COMMIT_GRACE_MS = 30 * 60_000

/**
 * Where a staged import has got to.
 *
 * `committing` exists so a second commit of the same import cannot start while
 * the first is still inside its transactions: the two would write the same
 * `(projectId, envId, key, locale)` rows and one of them would lose on the
 * unique index half way through.
 */
export const IMPORT_STATES = ['staging', 'committing', 'done', 'aborted'] as const

export type ImportState = (typeof IMPORT_STATES)[number]

/**
 * One row of the archive's `assets/index.json`, with what staging decided
 * about it.
 *
 * The archived fields are copied rather than referenced because the asset row
 * they become is written at commit, an hour later at the outside, and the
 * archive is gone by then. `received` and `reused` are the two facts staging
 * adds: `reused` is an asset this project already holds with this id and these
 * bytes — nothing is asked for and nothing is written — and `received` is one
 * whose bytes have arrived.
 */
@Schema({ _id: false })
export class ImportAsset {
  /** The archived asset id, which is also the id the row is created with. */
  @Prop({ required: true })
  id!: string

  @Prop({ required: true })
  name!: string

  /**
   * The filename to serve in `Content-Disposition`.
   *
   * Absent from `AssetView`, so absent from the archive: format 1 carries the
   * editable `name` and not the immutable filename beside it. `name` is what
   * an upload sets both from, so a file nobody renamed round-trips exactly;
   * one that was renamed comes back with the new name in both places, which is
   * what delivery already serves for every row written before the field
   * existed. A later archive format that carries it is read here unchanged.
   */
  @Prop({ type: String, default: null })
  filename!: string | null

  @Prop({ required: true })
  mime!: string

  @Prop({ required: true })
  size!: number

  @Prop({ required: true })
  sha256!: string

  @Prop({ type: Number, default: null })
  width!: number | null

  @Prop({ type: Number, default: null })
  height!: number | null

  @Prop({ default: false })
  animated!: boolean

  @Prop({ type: String, default: null })
  alt!: string | null

  @Prop({ type: String, required: true, enum: ASSET_VISIBILITIES })
  visibility!: AssetVisibility

  /** The folder id *as the archive wrote it*, remapped at commit. */
  @Prop({ type: String, default: null })
  folderId!: string | null

  @Prop({ required: true })
  createdBy!: string

  @Prop({ type: Date, required: true })
  createdAt!: Date

  /** When the file's mutable half last moved; absent in an older archive. */
  @Prop({ type: Date, default: null })
  updatedAt!: Date | null

  /** This project already holds the id with these bytes; nothing is uploaded. */
  @Prop({ default: false })
  reused!: boolean

  /** The bytes have arrived and are stored under this import's own key. */
  @Prop({ default: false })
  received!: boolean

  /**
   * Whether this import moved the bytes to their final key. Set *before* the
   * move, so a crash between the two leaves an abort that removes the final
   * prefix (finding nothing) rather than one that leaves bytes nobody names.
   */
  @Prop({ default: false })
  promoted!: boolean
}

export const ImportAssetSchema = SchemaFactory.createForClass(ImportAsset)

/** One target environment: the archive's name for it, and the row it resolved to. */
@Schema({ _id: false })
export class ImportEnvironment {
  @Prop({ required: true })
  key!: string

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  envId!: Types.ObjectId
}

export const ImportEnvironmentSchema = SchemaFactory.createForClass(ImportEnvironment)

/**
 * A staged archive: everything the commit needs except the documents and the
 * bytes.
 *
 * The documents are in `import_documents`, one row each, because the metadata
 * of a real project — every version of every document, bodies included — is
 * tens of megabytes and Mongo's document limit is sixteen. The bytes are in
 * the asset store, under the key the asset will have, because they must not be
 * written twice and the row that names them does not exist until commit.
 *
 * `folders` and `manifest` are stored as they arrived. Nothing reads the
 * manifest except a human looking at a stuck import; the folders are matched to
 * the project's own by name path at commit, ids and all discarded.
 */
@Schema({ collection: 'imports', timestamps: false, minimize: false })
export class ProjectImport {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  /** `user:<id>` or `key:<id>` — who staged it, never who wrote the content. */
  @Prop({ required: true })
  actor!: string

  @Prop({ type: SchemaTypes.Mixed, required: true })
  manifest!: unknown

  /** The archive's `folders.json`, exactly as it arrived. */
  @Prop({ type: [SchemaTypes.Mixed], default: [] })
  folders!: unknown[]

  @Prop({ type: [ImportAssetSchema], default: [] })
  assets!: ImportAsset[]

  @Prop({ type: [ImportEnvironmentSchema], default: [] })
  environments!: ImportEnvironment[]

  @Prop({ type: String, required: true, enum: [...IMPORT_STATES], default: 'staging' })
  state!: ImportState

  /** The environment keys already written, so a retry skips them. */
  @Prop({ type: [String], default: [] })
  committed!: string[]

  /**
   * When a commit claimed this import, or `null` while nothing holds it.
   *
   * What tells a commit that is still running from one whose process died:
   * `state` alone cannot, because a dead process leaves exactly the row a live
   * one has. See `IMPORT_COMMIT_GRACE_MS`.
   */
  @Prop({ type: Date, default: null })
  committingSince!: Date | null

  @Prop({ type: Date, required: true })
  createdAt!: Date

  @Prop({ type: Date, required: true })
  expiresAt!: Date
}

export type ProjectImportDocument = HydratedDocument<ProjectImport>
export const ProjectImportSchema = SchemaFactory.createForClass(ProjectImport)

// Every read of an import is by id within a project, which `_id` already
// serves; this one is the sweeper's, and Mongo's own TTL monitor rides on it.
// See `IMPORT_TTL_GRACE_SECONDS` for why the two expiries differ.
ProjectImportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: IMPORT_TTL_GRACE_SECONDS })

// One import of a project commits at a time. The claim is per import, and two
// imports of one project may name the same asset id for different bytes: both
// would pass the commit's `held`/`sha256` check, both would move an object to
// the same final key, and one import's rows would end up naming the other's
// bytes. Partial, so only a `committing` row is in the index at all — a project
// may stage as many imports as it likes, and the index costs nothing until one
// of them is being written.
ProjectImportSchema.index(
  { projectId: 1 },
  { unique: true, partialFilterExpression: { state: 'committing' } },
)
