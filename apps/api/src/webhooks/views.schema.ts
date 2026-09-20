import { z } from 'zod'
import { isoDateTime, nullableIsoDateTime } from '../openapi/wire'
import { SUBSCRIBABLE_EVENTS, WEBHOOK_EVENTS } from './events'
import { DELIVERY_STATUSES } from './schemas/webhook-delivery.schema'
import { SUBSCRIPTION_STATUSES } from './schemas/webhook-subscription.schema'

export const webhookPauseSchema = z.strictObject({ at: isoDateTime, reason: z.string() }).meta({
  description:
    'Why the worker turned a webhook off, and when. Resume with `PATCH { "active": true }`.',
})

export const webhookLastDeliverySchema = z
  .strictObject({
    at: isoDateTime,
    status: z.enum(SUBSCRIPTION_STATUSES),
    code: z.number().nullable(),
  })
  .meta({ description: 'The outcome of the most recent attempt on any delivery of the webhook.' })

/**
 * `WebhookView`, as it arrives on the wire. Strict, and without `secretEnc`,
 * for the reasons `keyViewSchema` gives.
 */
export const webhookViewSchema = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    url: z.string(),
    events: z.array(z.enum(SUBSCRIBABLE_EVENTS)),
    /** Environment keys, or null for every environment. */
    envs: z.array(z.string()).nullable(),
    active: z.boolean(),
    paused: webhookPauseSchema.nullable(),
    lastDelivery: webhookLastDeliverySchema.nullable(),
    consecutiveFailures: z.number(),
    /** The verification function, as TypeScript, to paste into a consumer. */
    verifySnippet: z.string(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({ description: 'A webhook subscription, without its secret.' })

export const createdWebhookViewSchema = webhookViewSchema.extend({ secret: z.string() }).meta({
  description:
    'A freshly created or rotated webhook. The `secret` appears in this response and nowhere ' +
    'else, ever — store it now or rotate the webhook for a new one.',
})

export const deliveryViewSchema = z
  .strictObject({
    /** A ULID: also the envelope’s `id` and the `Quillet-Delivery` header. */
    id: z.string(),
    event: z.enum(WEBHOOK_EVENTS),
    /** The environment’s key, or null for a project-wide event. */
    env: z.string().nullable(),
    status: z.enum(DELIVERY_STATUSES),
    attempts: z.number(),
    maxAttempts: z.number(),
    lastCode: z.number().nullable(),
    lastError: z.string().nullable(),
    lastAttemptAt: nullableIsoDateTime,
    nextAttemptAt: nullableIsoDateTime,
    redeliveredFrom: z.string().nullable(),
    createdAt: isoDateTime,
    completedAt: nullableIsoDateTime,
  })
  .meta({ description: 'One delivery: the outbox row and its log, as the listing shows it.' })

export const deliveryAttemptSchema = z
  .strictObject({
    at: isoDateTime,
    code: z.number().nullable(),
    error: z.string().nullable(),
    durationMs: z.number(),
  })
  .meta({ description: 'One attempt of a delivery.' })

export const deliveryPayloadSchema = z
  .strictObject({ occurredAt: isoDateTime, data: z.unknown() })
  .meta({ description: 'What was sent, as stored: `attempt` is added at send time.' })

export const deliveryDetailViewSchema = deliveryViewSchema
  .extend({
    payload: deliveryPayloadSchema,
    log: z.array(deliveryAttemptSchema),
    /** The first 4 KB of the last response body, or null. Text, never rendered. */
    response: z.string().nullable(),
  })
  .meta({ description: 'A delivery with its payload, every attempt and the response excerpt.' })

export const deliveryPageSchema = z
  .strictObject({ items: z.array(deliveryViewSchema), nextCursor: z.string().nullable() })
  .meta({
    description: 'A page of deliveries, newest first; `nextCursor` is the last id, or null.',
  })
