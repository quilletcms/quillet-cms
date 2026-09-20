import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { SUBSCRIBABLE_EVENTS, type SubscribableEvent } from '../events'

/** The outcome of the most recent attempt on any delivery of the subscription. */
export const SUBSCRIPTION_STATUSES = ['delivered', 'failed'] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]

/** How many subscriptions one project may hold (§3.1, §9.2). */
export const MAX_SUBSCRIPTIONS = 20

/**
 * One endpoint an owner asked to be told about a project's events (§3.1).
 *
 * The secret is here *encrypted*, not hashed, because the server signs with it
 * on every delivery — see `SecretBox`. Nothing reaches a view by spreading this
 * class; `WebhookView` is built field by field.
 */
@Schema({ collection: 'webhook_subscriptions', timestamps: true })
export class WebhookSubscription {
  // `SchemaTypes.ObjectId`, not the BSON class: a path declared with the class
  // is stored loosely and never cast, so a filter built from a wire string
  // silently matches nothing. The same defect the asset rows carried.
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ required: true })
  name!: string

  /** As typed, after `new URL` — at most 2048 characters, validated by the egress guard. */
  @Prop({ required: true })
  url!: string

  // `enum` on the array: a type no release ever defined cannot be written even
  // by something that bypasses the controller.
  @Prop({ type: [String], required: true, enum: SUBSCRIBABLE_EVENTS })
  events!: SubscribableEvent[]

  /** Environment ids, or `null` for every environment in the project. */
  @Prop({ type: [SchemaTypes.ObjectId], default: null })
  envIds!: Types.ObjectId[] | null

  /** `false` stops new rows being written; set by the owner or by the pause. */
  @Prop({ default: true })
  active!: boolean

  /** Non-null only for the worker's pause (§6.5); an owner turning it off leaves them null. */
  @Prop({ type: Date, default: null })
  pausedAt!: Date | null

  @Prop({ type: String, default: null })
  pausedReason!: string | null

  /** `v1.<base64>` — see `SecretBox`. */
  @Prop({ required: true })
  secretEnc!: string

  /** The secret before the last rotate, signing alongside for 24 hours (§4.3). */
  @Prop({ type: String, default: null })
  previousSecretEnc!: string | null

  @Prop({ type: Date, default: null })
  previousSecretExpiresAt!: Date | null

  /** Failed attempts since the last 2xx, across deliveries. Twenty is the pause. */
  @Prop({ type: Number, default: 0 })
  consecutiveFailures!: number

  @Prop({ type: Date, default: null })
  lastDeliveryAt!: Date | null

  @Prop({ type: String, default: null, enum: [...SUBSCRIPTION_STATUSES, null] })
  lastStatus!: SubscriptionStatus | null

  @Prop({ type: Number, default: null })
  lastCode!: number | null

  /** `user:<userId>`, as `Document.createdBy`; the routes are session-only. */
  @Prop({ required: true })
  createdBy!: string

  /** Added by `timestamps: true`; declared so callers can see they exist. */
  createdAt!: Date
  updatedAt!: Date
}

export type WebhookSubscriptionDocument = HydratedDocument<WebhookSubscription>
export const WebhookSubscriptionSchema = SchemaFactory.createForClass(WebhookSubscription)

// The listing, oldest first; also what the outbox reads a project's subscriptions by.
WebhookSubscriptionSchema.index({ projectId: 1, createdAt: 1 })
