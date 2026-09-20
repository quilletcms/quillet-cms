import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { WEBHOOK_EVENTS, type WebhookEventType } from '../events'

export const DELIVERY_STATUSES = ['pending', 'delivering', 'delivered', 'failed'] as const
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]

/** Thirty days, after which Mongo removes the row on its own (§3.2). A constant, not a knob. */
export const DELIVERY_TTL_SECONDS = 30 * 24 * 60 * 60

/** `occurredAt` and `data` exactly as they will be sent; `attempt` is added at send time. */
export type DeliveryPayload = { occurredAt: Date; data: unknown }

/** One attempt, as the sheet shows it. */
export type DeliveryLogEntry = {
  at: Date
  code: number | null
  error: string | null
  durationMs: number
}

/**
 * The outbox and the log in one collection (§3.2): a row is written `pending`
 * inside the transaction that made the change, and stays as the record of
 * what happened to it until the TTL takes it.
 *
 * `_id` is a ULID string rather than an ObjectId: it is the envelope's `id`,
 * time-ordered so the listing's keyset is the id alone.
 */
@Schema({ collection: 'webhook_deliveries', timestamps: false, minimize: false })
export class WebhookDelivery {
  @Prop({ type: String, required: true })
  _id!: string

  // `SchemaTypes.ObjectId` on every id path, not the BSON class: the listing
  // and the sheet filter by ids that arrived as strings, and a path declared
  // with the class is stored loosely and never cast.
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  subscriptionId!: Types.ObjectId

  @Prop({ type: String, required: true, enum: WEBHOOK_EVENTS })
  event!: WebhookEventType

  /** `null` for a project-wide event — assets, and `ping`. */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  envId!: Types.ObjectId | null

  @Prop({ type: Object, required: true })
  payload!: DeliveryPayload

  @Prop({ type: String, required: true, enum: DELIVERY_STATUSES })
  status!: DeliveryStatus

  /** How many attempts have been *claimed*: a crashed worker has spent one. */
  @Prop({ type: Number, default: 0 })
  attempts!: number

  @Prop({ type: Number, required: true })
  maxAttempts!: number

  /** When the worker may next claim it; `null` once terminal. */
  @Prop({ type: Date, default: null })
  nextAttemptAt!: Date | null

  /** Set on claim to `now + 60 s`; a `delivering` row past it is a crashed worker's. */
  @Prop({ type: Date, default: null })
  lockedUntil!: Date | null

  @Prop({ type: Number, default: null })
  lastCode!: number | null

  /** One sentence for a person (§6.4). */
  @Prop({ type: String, default: null })
  lastError!: string | null

  @Prop({ type: Date, default: null })
  lastAttemptAt!: Date | null

  /** The first 4 KB of the last response body, or `null`. */
  @Prop({ type: String, default: null })
  response!: string | null

  @Prop({ type: [Object], default: [] })
  log!: DeliveryLogEntry[]

  /** The delivery this one re-sends (§9.6), or `null`. */
  @Prop({ type: String, default: null })
  redeliveredFrom!: string | null

  /** Written explicitly (no `timestamps`): the TTL index counts from it. */
  @Prop({ type: Date, required: true })
  createdAt!: Date

  @Prop({ type: Date, default: null })
  completedAt!: Date | null
}

export type WebhookDeliveryDocument = HydratedDocument<WebhookDelivery>
export const WebhookDeliverySchema = SchemaFactory.createForClass(WebhookDelivery)

// The worker's claim: what is due, and what a crashed worker left locked.
WebhookDeliverySchema.index({ status: 1, nextAttemptAt: 1 })
// The listing's keyset, newest first by walking the ULID descending.
WebhookDeliverySchema.index({ subscriptionId: 1, _id: 1 })
// The filtered listing.
WebhookDeliverySchema.index({ subscriptionId: 1, status: 1, _id: 1 })
// Thirty days. A pending row cannot reach it: the whole retry schedule is under
// sixteen hours, so the TTL only ever removes finished rows.
WebhookDeliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: DELIVERY_TTL_SECONDS })
