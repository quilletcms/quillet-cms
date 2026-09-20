import { describe, expect, it } from 'vitest'
import { roundTrip } from '@/lib/markdown/round-trip'
import { CANONICAL } from './corpus'

describe('the Markdown round trip', () => {
  for (const [name, markdown] of Object.entries(CANONICAL)) {
    it(`is byte-identical for ${name}`, () => {
      expect(roundTrip(markdown)).toBe(markdown)
    })
  }

  it('is idempotent on a body it has already normalised', () => {
    // A non-canonical spelling settles in one pass, never oscillating between
    // two — which is what makes "rewritten once, on the first edit" true.
    const once = roundTrip('* One\n* Two\n\n_italic_\n')
    expect(roundTrip(once)).toBe(once)
    expect(once).toBe('- One\n- Two\n\n*italic*\n')
  })

  it('ends every document in exactly one newline, however it arrived', () => {
    expect(roundTrip('Text')).toBe('Text\n')
    expect(roundTrip('Text\n\n\n')).toBe('Text\n')
  })

  it('leaves no trailing whitespace on any line', () => {
    const out = roundTrip(CANONICAL.everything)
    for (const line of out.split('\n')) expect(line).toBe(line.replace(/[ \t]+$/, ''))
  })
})
