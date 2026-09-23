import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'

/** A promotion and a clone are one record, because they are one list (§3.1). */
export const PROMOTION_KINDS = ['promote', 'clone'] as const
export type PromotionKind = (typeof PROMOTION_KINDS)[number]

/** What one entry of a promotion did. `sync/bulk`'s five, unchanged (§5.3). */
export const PROMOTION_STATUSES = [
  'created',
  'updated',
  'unchanged',
  'deleted',
  'not-found',
] as const
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number]

/**
 * One folder of the scope the call was made under, stored as it arrived.
 *
 * A copy rather than a reference to `syncScopeSchema`: this is a record of what
 * somebody asked for on a particular afternoon, and it must not start reading
 * differently because the input grammar was widened afterwards.
 */
@Schema({ _id: false })
export class PromotionScope {
  @Prop({ required: true })
  prefix!: string

  /** Absent means every locale, exactly as it does in the request. */
  @Prop({ type: [String], default: null })
  locales!: string[] | null
}

export const PromotionScopeSchema = SchemaFactory.createForClass(PromotionScope)

/** One entry of the request, and what became of it. At most 500 per record. */
@Schema({ _id: false })
export class PromotionEntry {
  @Prop({ required: true })
  key!: string

  @Prop({ required: true })
  locale!: string

  @Prop({ type: String, required: true, enum: [...PROMOTION_STATUSES] })
  status!: PromotionStatus

  /** The number the target holds now; `null` after a deletion. */
  @Prop({ type: Number, default: null })
  version!: number | null

  /** Whether *this call* made it live. */
  @Prop({ default: false })
  published!: boolean
}

export const PromotionEntrySchema = SchemaFactory.createForClass(PromotionEntry)

/** The totals the listing shows without reading `entries` (§3.1). */
@Schema({ _id: false })
export class PromotionCounts {
  @Prop({ default: 0 })
  created!: number

  @Prop({ default: 0 })
  updated!: number

  @Prop({ default: 0 })
  unchanged!: number

  @Prop({ default: 0 })
  deleted!: number

  @Prop({ default: 0 })
  notFound!: number

  /** `0` when `publish` was false. */
  @Prop({ default: 0 })
  published!: number
}

export const PromotionCountsSchema = SchemaFactory.createForClass(PromotionCounts)

/**
 * The record of every promotion and clone that committed (§3.1).
 *
 * A refused call — 409, 422, 403 — writes nothing, because nothing was applied
 * and there is nothing to record. `timestamps: false`: `at` is the
 * transaction's own `now`, the instant every published version of the batch
 * carries, and an `updatedAt` on an immutable record would be a contradiction.
 */
@Schema({ collection: 'promotions', timestamps: false })
export class Promotion {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ type: String, required: true, enum: [...PROMOTION_KINDS] })
  kind!: PromotionKind

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  fromEnvId!: Types.ObjectId

  /**
   * The environment keys as strings, beside the ids.
   *
   * Keys are immutable and an environment may be deleted; a record that named
   * only an id would show "(unknown)" the day after a `staging` was retired and
   * recreated. `toEnvId` is what the listing is indexed on; these are what it
   * shows.
   */
  @Prop({ required: true })
  fromKey!: string

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  toEnvId!: Types.ObjectId

  @Prop({ required: true })
  toKey!: string

  /** `user:<userId>` or `key:<keyId>`, as `Document.createdBy`. */
  @Prop({ required: true })
  actor!: string

  @Prop({ type: Date, required: true })
  at!: Date

  /** The compare scope the call was made under, or `null` when it named none. */
  @Prop({ type: [PromotionScopeSchema], default: null })
  scope!: PromotionScope[] | null

  @Prop({ default: false })
  publish!: boolean

  /** The version message that was written, defaulted (§5.1). */
  @Prop({ required: true })
  message!: string

  @Prop({ type: PromotionCountsSchema, required: true })
  counts!: PromotionCounts

  /**
   * One per entry of the request, in request order. A clone's is empty —
   * twenty thousand rows describing "created" would be a copy of the
   * environment — and its `counts.created` says how many documents it wrote.
   */
  @Prop({ type: [PromotionEntrySchema], default: [] })
  entries!: PromotionEntry[]
}

export type PromotionDocument = HydratedDocument<Promotion>
export const PromotionSchema = SchemaFactory.createForClass(Promotion)

// The listing's keyset: the promotions into one environment, newest first by
// walking the ObjectId descending.
PromotionSchema.index({ toEnvId: 1, _id: -1 })
// A project-wide sweep. Read by the environment deletion, which drops the
// records of an environment it removes (R11).
PromotionSchema.index({ projectId: 1, _id: -1 })
