import { describe, expect, it } from 'vitest'
import { relativeTime } from '@/lib/relative-time'

/** The instant every case is measured against, so none of them depend on today. */
const NOW = new Date('2026-09-10T12:00:00.000Z')

const ago = (iso: string) => relativeTime(iso, NOW)

describe('relativeTime', () => {
  it('says how long ago something happened, in the largest unit that fits', () => {
    expect(ago('2026-09-10T11:58:30.000Z')).toBe('1 minute ago')
    expect(ago('2026-09-10T10:00:00.000Z')).toBe('2 hours ago')
    expect(ago('2026-09-07T12:00:00.000Z')).toBe('3 days ago')
    expect(ago('2026-08-20T12:00:00.000Z')).toBe('3 weeks ago')
    expect(ago('2026-06-10T12:00:00.000Z')).toBe('3 months ago')
    expect(ago('2024-09-10T12:00:00.000Z')).toBe('2 years ago')
  })

  it('does not round a fresh version up to a minute', () => {
    expect(ago('2026-09-10T11:59:30.000Z')).toBe('just now')
    expect(ago('2026-09-10T12:00:00.000Z')).toBe('just now')
  })

  it('reads a clock that is ahead of ours the same way round', () => {
    expect(ago('2026-09-10T12:05:00.000Z')).toBe('in 5 minutes')
  })

  it('hands back anything it cannot read, rather than inventing a date', () => {
    expect(ago('not a date')).toBe('not a date')
  })
})
