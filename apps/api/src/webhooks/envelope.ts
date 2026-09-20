import type { WebhookEventType } from './events'

/** Every delivery is one of these (§4.1); only `type` and `data` vary. */
export type WebhookEnvelope = {
  id: string
  type: WebhookEventType
  project: string
  env: string | null
  occurredAt: string
  attempt: number
  data: unknown
}

/**
 * The bytes on the wire, and the bytes that are signed.
 *
 * Built from an object literal in the documented key order and serialised
 * with no whitespace, once per attempt: the signature is over exactly this
 * string, so anything that re-serialised it — a logger, a proxy — would be
 * signing something else.
 */
export function serialiseEnvelope(envelope: WebhookEnvelope): string {
  return JSON.stringify({
    id: envelope.id,
    type: envelope.type,
    project: envelope.project,
    env: envelope.env,
    occurredAt: envelope.occurredAt,
    attempt: envelope.attempt,
    data: envelope.data,
  })
}
