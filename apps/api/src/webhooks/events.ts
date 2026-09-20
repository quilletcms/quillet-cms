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

/** Only ever sent by the test route; not subscribable. */
export const PING_EVENT = 'ping'
export const WEBHOOK_EVENTS = [...SUBSCRIBABLE_EVENTS, PING_EVENT] as const
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number]
