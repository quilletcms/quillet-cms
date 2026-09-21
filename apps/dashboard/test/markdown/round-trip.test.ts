import { describe, expect, it } from 'vitest'
import { roundTrip } from '@/lib/markdown/round-trip'
import { ADVERSARIAL, CANONICAL } from './corpus'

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

  it('leaves no trailing whitespace on any line it writes', () => {
    const out = roundTrip(CANONICAL.everything)
    for (const line of out.split('\n')) expect(line).toBe(line.replace(/[ \t]+$/, ''))
  })

  it('keeps the trailing whitespace a fence is quoting', () => {
    // The one place the strip must not reach: whitespace at the end of a line
    // of code is the writer's, and a body the editor only opened must come back
    // out unchanged.
    expect(roundTrip('```\nkeep   \n```\n')).toBe('```\nkeep   \n```\n')
    expect(roundTrip('> ```\n> keep   \n> ```\n')).toBe('> ```\n> keep   \n> ```\n')
  })
})

describe('the round trip settles in one pass', () => {
  // The property the whole feature rests on: a body is rewritten once, on the
  // first edit, and never again. A spelling that oscillated between two forms
  // would invent a version on every save.
  for (const [name, markdown] of Object.entries({ ...CANONICAL, ...ADVERSARIAL })) {
    it(`is idempotent for ${name}`, () => {
      const once = roundTrip(markdown)
      expect(roundTrip(once)).toBe(once)
    })
  }
})
