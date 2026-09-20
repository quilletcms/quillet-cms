/**
 * The events a webhook may subscribe to, in the words this dashboard uses for
 * them (spec §4.2, §10.1, §10.2).
 *
 * One table read three times — the chip in a table row, the checkbox in the
 * dialog and the chip on a delivery — so a person who learns what "Schema
 * published" means on one screen has learnt it on all three. The wire names
 * stay wire names: they are what the API answers with and what a consumer
 * switches on, and they are shown verbatim in the dialog's 422 sentence.
 */
export const SUBSCRIBABLE_EVENTS = [
  {
    value: 'content.published',
    label: 'Published',
    description: 'A publish batch went live.',
  },
  {
    value: 'content.unpublished',
    label: 'Unpublished',
    description: 'Documents were taken out of delivery.',
  },
  { value: 'content.deleted', label: 'Deleted', description: 'Documents were deleted.' },
  {
    value: 'schema.published',
    label: 'Schema published',
    description: 'A schema was published or unpublished.',
  },
  { value: 'asset.created', label: 'Asset created', description: 'A file was uploaded.' },
  { value: 'asset.updated', label: 'Asset updated', description: 'Its name or alt text changed.' },
  { value: 'asset.deleted', label: 'Asset deleted', description: 'It was removed.' },
  {
    value: 'environment.created',
    label: 'Environment created',
    description: 'An environment was added.',
  },
  {
    // Reserved in the catalogue: no route deletes an environment today, so
    // nothing raises it (§4.2). Promised signals that never arrive are worse
    // than absent ones, so the checkbox says so where it is ticked.
    value: 'environment.deleted',
    label: 'Environment deleted',
    description: 'An environment was removed. Not sent yet.',
  },
] as const

export type SubscribableEvent = (typeof SUBSCRIBABLE_EVENTS)[number]['value']

/** Sent by the test route only, and never subscribable (§4.2, §9.5). */
export const PING_EVENT = 'ping'

/** How many event chips a table row draws before "+N more" (spec §10.1). */
export const MAX_CHIPS = 4

const LABELS = new Map<string, string>([
  ...SUBSCRIBABLE_EVENTS.map((event) => [event.value, event.label] as const),
  [PING_EVENT, 'Test event'],
])

/**
 * The chip text for one event.
 *
 * An unknown event is shown as its wire name rather than dropped: a delivery
 * log that silently omitted a row would be a log nobody can trust, and an API
 * that has grown an event this build has not heard of is exactly when somebody
 * is reading it.
 */
export function eventLabel(event: string): string {
  return LABELS.get(event) ?? event
}
