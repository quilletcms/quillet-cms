import { describe, expect, it } from 'vitest'
import { representabilityOf, unrepresentableNotice } from '@/lib/markdown/representable'
import { CANONICAL } from './corpus'

describe('representability', () => {
  it.each([
    ['raw HTML block', '<div>hi</div>\n', 'raw HTML'],
    ['raw HTML inline', 'A <span>word</span>.\n', 'raw HTML'],
    ['an HTML comment', '<!-- a note -->\n', 'an HTML comment'],
    ['a footnote', 'Text[^1]\n\n[^1]: The note.\n', 'a footnote'],
    ['math', 'Let $x = 1$ be.\n', 'math'],
  ])('refuses %s', (_name, markdown, what) => {
    const answer = representabilityOf(markdown)
    expect(answer.representable).toBe(false)
    if (!answer.representable) expect(answer.what).toBe(what)
  })

  it('accepts every construct of the contract, canonically', () => {
    const answer = representabilityOf(CANONICAL.everything)
    expect(answer).toEqual({ representable: true, canonical: true })
  })

  it('accepts each canonical entry of the corpus', () => {
    for (const [name, markdown] of Object.entries(CANONICAL)) {
      expect({ name, ...representabilityOf(markdown) }).toEqual({
        name,
        representable: true,
        canonical: true,
      })
    }
  })

  it('accepts another spelling of the same document, and says it is not canonical', () => {
    // `*` bullets and `_` emphasis render identically and are not what the
    // serialiser writes: Visual is offered, and the writer is told the spelling
    // moves the first time they edit.
    expect(representabilityOf('* One\n* Two\n\n_italic_\n')).toEqual({
      representable: true,
      canonical: false,
    })
  })

  it('leaves arithmetic and prose alone', () => {
    // The refusals above are shapes, not characters: a `<` before a space is a
    // comparison and an ordinary sentence is not a document to be declined.
    expect(representabilityOf('3 < 4 and 5 > 4.\n')).toEqual({
      representable: true,
      canonical: true,
    })
  })

  it('words the notice as the spec does', () => {
    expect(unrepresentableNotice('raw HTML')).toBe(
      "This document uses Markdown the visual editor can't represent (raw HTML), so it opens in Source to keep it intact.",
    )
  })
})
