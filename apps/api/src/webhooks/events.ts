/**
 * The catalogue (§4.2). The order here is the order the 422 sentence lists
 * them in and the order the dashboard draws them, so it is not alphabetical.
 */
export const SUBSCRIBABLE_EVENTS = [
  'content.published',
  'content.unpublished',
  'content.deleted',
  'schema.published',
  'asset.created',
  'asset.updated',
  'asset.deleted',
  'environment.created',
  'environment.deleted',
] as const
export type SubscribableEvent = (typeof SUBSCRIBABLE_EVENTS)[number]

/** Only ever sent by the test route (§9.5); not subscribable. */
export const PING_EVENT = 'ping'
export const WEBHOOK_EVENTS = [...SUBSCRIBABLE_EVENTS, PING_EVENT] as const
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number]

/**
 * One document of a publish or unpublish batch: `version` is what is (or was)
 * served. `null` only for a pointer at a version that had gone, which the
 * unpublish still clears.
 */
export type ContentItem = { key: string; locale: string; version: number | null }

/** One deleted document: `wasPublished` lets a consumer skip a draft that was never live. */
export type DeletedItem = { key: string; locale: string; wasPublished: boolean }

/**
 * The `data` of each type. Identifiers only — never a body, a title, a tag or
 * a setting (§2): the worst a wrong URL can leak is that a key called
 * `landing/hero` was published to `main`.
 */
export type WebhookEventData = {
  'content.published': { items: ContentItem[] }
  'content.unpublished': { items: ContentItem[] }
  'content.deleted': { items: DeletedItem[] }
  /** An unpublished schema has `version: null`. */
  'schema.published': { items: { name: string; version: number | null }[] }
  'asset.created': { asset: { id: string; mime: string; size: number } }
  'asset.updated': { asset: { id: string }; changed: ('name' | 'alt' | 'visibility')[] }
  'asset.deleted': { asset: { id: string } }
  'environment.created': { environment: { key: string; name: string } }
  'environment.deleted': { environment: { key: string } }
  ping: { subscription: { id: string; name: string }; message: 'Hello from Quillet.' }
}

export const PING_MESSAGE = 'Hello from Quillet.'
