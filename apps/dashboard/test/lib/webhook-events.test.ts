import { describe, expect, it } from 'vitest'
import {
  eventLabel,
  PING_EVENT,
  SUBSCRIBABLE_EVENTS,
  type SubscribableEvent,
} from '@/lib/webhook-events'

describe('the webhook event catalogue', () => {
  it('holds the nine subscribable events of the design, in its order', () => {
    expect(SUBSCRIBABLE_EVENTS.map((event) => event.value)).toEqual([
      'content.published',
      'content.unpublished',
      'content.deleted',
      'schema.published',
      'asset.created',
      'asset.updated',
      'asset.deleted',
      'environment.created',
      'environment.deleted',
    ])
  })

  it('does not offer `ping`, which only the test route sends', () => {
    expect(SUBSCRIBABLE_EVENTS.map((event) => event.value)).not.toContain(PING_EVENT)
  })

  it('words each one the way the tab and the dialog do', () => {
    expect(eventLabel('content.published')).toBe('Published')
    expect(eventLabel('content.unpublished')).toBe('Unpublished')
    expect(eventLabel('content.deleted')).toBe('Deleted')
    expect(eventLabel('schema.published')).toBe('Schema published')
    expect(eventLabel('asset.created')).toBe('Asset created')
    expect(eventLabel('environment.deleted')).toBe('Environment deleted')
  })

  it('names the test event, which is the one a delivery row shows and no form offers', () => {
    expect(eventLabel(PING_EVENT)).toBe('Test event')
  })

  // A catalogue the API grew and this dashboard has not: the row still says
  // something a person can read back to us, rather than nothing at all.
  it('falls back to the wire name for an event it has never heard of', () => {
    expect(eventLabel('release.created')).toBe('release.created')
  })

  it('says what each event is, and warns about the one nothing raises yet', () => {
    const descriptionOf = (value: SubscribableEvent) =>
      SUBSCRIBABLE_EVENTS.find((event) => event.value === value)!.description
    expect(descriptionOf('content.published')).toBe('A publish batch went live.')
    expect(descriptionOf('asset.updated')).toBe('Its name or alt text changed.')
    expect(descriptionOf('environment.deleted')).toBe('An environment was removed. Not sent yet.')
  })
})
