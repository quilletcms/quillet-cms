import type { SubscribableEvent, WebhookEventType } from './events'
import type {
  DeliveryLogEntry,
  DeliveryStatus,
  WebhookDeliveryDocument,
} from './schemas/webhook-delivery.schema'
import type {
  SubscriptionStatus,
  WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { VERIFY_SNIPPET } from './verify-snippet'

export type WebhookPause = { at: Date; reason: string }
export type WebhookLastDelivery = { at: Date; status: SubscriptionStatus; code: number | null }

/**
 * Everything a client may see of a subscription, and nothing else (§9.1).
 *
 * Built field by field like `KeyView`: `secretEnc` and its previous are
 * absent by construction, so no future column reaches a response by accident.
 */
export type WebhookView = {
  id: string
  name: string
  url: string
  events: SubscribableEvent[]
  /** Environment keys, or `null` for every environment. */
  envs: string[] | null
  active: boolean
  /** The worker's pause, or `null` — an owner turning it off leaves this null. */
  paused: WebhookPause | null
  /** The most recent attempt on any delivery, or `null` before any. */
  lastDelivery: WebhookLastDelivery | null
  consecutiveFailures: number
  /** The §4.3 text, on every view, so the dashboard shows the one the server tested. */
  verifySnippet: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

/** The `POST` and `rotate-secret` responses: the view, plus the one sight of the secret. */
export type CreatedWebhookView = WebhookView & { secret: string }

export type DeliveryView = {
  id: string
  event: WebhookEventType
  env: string | null
  status: DeliveryStatus
  attempts: number
  maxAttempts: number
  lastCode: number | null
  lastError: string | null
  lastAttemptAt: Date | null
  nextAttemptAt: Date | null
  redeliveredFrom: string | null
  createdAt: Date
  completedAt: Date | null
}

export type DeliveryAttempt = DeliveryLogEntry

/** What the sheet's expanded row reads: the stored payload, every attempt, the excerpt. */
export type DeliveryDetailView = DeliveryView & {
  payload: { occurredAt: Date; data: unknown }
  log: DeliveryAttempt[]
  response: string | null
}

export type DeliveryPage = { items: DeliveryView[]; nextCursor: string | null }

/** `envKeys` maps environment id to key; only the project's own list can name one. */
export function toWebhookView(
  subscription: WebhookSubscriptionDocument,
  envKeys: Map<string, string>,
): WebhookView {
  return {
    id: subscription._id.toString(),
    name: subscription.name,
    url: subscription.url,
    events: subscription.events,
    envs:
      subscription.envIds === null
        ? null
        : subscription.envIds
            .map((id) => envKeys.get(id.toString()))
            .filter((key): key is string => key !== undefined),
    active: subscription.active,
    paused:
      subscription.pausedAt && subscription.pausedReason
        ? { at: subscription.pausedAt, reason: subscription.pausedReason }
        : null,
    lastDelivery:
      subscription.lastDeliveryAt && subscription.lastStatus
        ? {
            at: subscription.lastDeliveryAt,
            status: subscription.lastStatus,
            code: subscription.lastCode,
          }
        : null,
    consecutiveFailures: subscription.consecutiveFailures,
    verifySnippet: VERIFY_SNIPPET,
    createdBy: subscription.createdBy,
    createdAt: subscription.createdAt,
    updatedAt: subscription.updatedAt,
  }
}

export function toDeliveryView(
  row: WebhookDeliveryDocument,
  envKeys: Map<string, string>,
): DeliveryView {
  return {
    id: row._id,
    event: row.event,
    env: row.envId ? (envKeys.get(row.envId.toString()) ?? null) : null,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    lastCode: row.lastCode,
    lastError: row.lastError,
    lastAttemptAt: row.lastAttemptAt,
    nextAttemptAt: row.nextAttemptAt,
    redeliveredFrom: row.redeliveredFrom,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  }
}

export function toDeliveryDetailView(
  row: WebhookDeliveryDocument,
  envKeys: Map<string, string>,
): DeliveryDetailView {
  return {
    ...toDeliveryView(row, envKeys),
    payload: { occurredAt: row.payload.occurredAt, data: row.payload.data },
    log: row.log.map((entry) => ({
      at: entry.at,
      code: entry.code,
      error: entry.error,
      durationMs: entry.durationMs,
    })),
    response: row.response,
  }
}
