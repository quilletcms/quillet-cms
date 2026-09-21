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
    ['display math', '$$\nx = 1\n$$\n', 'math'],
    ['a definition list', 'Term\n: The definition.\n', 'a definition list'],
    ['a mixed task list', '- [ ] a\n- b\n', 'a list that mixes tasks and plain items'],
    [
      'a mixed task list the other way round',
      '- a\n- [x] b\n',
      'a list that mixes tasks and plain items',
    ],
    ['a numbered task list', '1. [ ] a\n2. [x] b\n', 'a numbered task list'],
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

  it('names a comment a comment, even when there is a tag inside it', () => {
    // A comment is raw HTML too; the comment is the more useful half of that
    // truth to put in front of a writer, so it is asked first.
    const answer = representabilityOf('<!-- <div> -->\n')
    expect(answer).toEqual({ representable: false, what: 'an HTML comment' })
  })

  it.each([
    ['a shell fence full of dollars', '```sh\n$ npm run build\n$ echo $HOME\n```\n'],
    ['a footnote inside a fence', '```\nText[^1]\n```\n'],
    ['a tag inside a fence', '```html\n<div>hi</div>\n```\n'],
    ['a comment inside a fence', '```\n<!-- a note -->\n```\n'],
    ['a definition-shaped line inside a fence', '```yaml\nkey\n: value\n```\n'],
    ['math inside a code span', 'Type `$x = 1$` to try it.\n'],
    ['a tag inside a code span', 'Type `<div>` to try it.\n'],
  ])('reads %s as code, not as markup', (_name, markdown) => {
    expect(representabilityOf(markdown).representable).toBe(true)
  })

  it.each([
    ['a price list', 'It costs $5 and then $10 more.\n'],
    ['one amount', 'It costs $5.\n'],
    ['a dollar before a space', 'Pay $ 5 today.\n'],
    ['an escaped dollar', 'Pay \\$5 today.\n'],
  ])('reads %s as prose, not as math', (_name, markdown) => {
    expect(representabilityOf(markdown).representable).toBe(true)
  })

  it('accepts a colon line that defines nothing', () => {
    expect(representabilityOf('A paragraph.\n\n: not under a term\n').representable).toBe(true)
  })

  it('accepts single-tilde strikethrough, and says it is not canonical', () => {
    // remark-gfm reads `~x~` as `<del>`; the serialiser writes `~~x~~`, so the
    // page is unchanged and the spelling moves on the first edit.
    expect(representabilityOf('A ~struck~ word.\n')).toEqual({
      representable: true,
      canonical: false,
    })
  })

  it('accepts a loose list, canonically', () => {
    expect(representabilityOf('- One\n\n- Two\n')).toEqual({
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
