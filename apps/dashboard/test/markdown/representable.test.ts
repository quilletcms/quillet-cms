import { describe, expect, it } from 'vitest'
import {
  representabilityOf,
  unrepresentableNotice,
  WOULD_CHANGE,
} from '@/lib/markdown/representable'
import { CANONICAL, REARRANGED, REFUSED } from './corpus'

describe('representability', () => {
  it.each([
    ['raw HTML block', '<div>hi</div>\n', 'raw HTML'],
    ['raw HTML inline', 'A <span>word</span>.\n', 'raw HTML'],
    ['an HTML comment', '<!-- a note -->\n', 'an HTML comment'],
    ['a footnote', 'Text[^1]\n\n[^1]: The note.\n', 'a footnote'],
    ['math', 'Let $x = 1$ be.\n', 'math'],
    ['display math', '$$\nx = 1\n$$\n', 'math'],
    ['a definition list', 'Term\n: The definition.\n', 'a definition list'],
    [
      'a mixed task list the other way round',
      '- a\n- [x] b\n',
      'a list that mixes tasks and plain items',
    ],
    // No rule here knows what a tilde is. These are refused because the check
    // rendered the body, rendered what the round trip would write, and got two
    // different pages — which is the definition §2 gives, asked literally.
    ['a lone tilde pair GFM strikes', '~x~\n', WOULD_CHANGE],
    ['a struck phrase', 'a ~b c~ d\n', WOULD_CHANGE],
    ['a pair over a soft wrap', 'a ~b\nc~ d\n', WOULD_CHANGE],
    ['two file paths GFM strikes between', 'path~1 and path~2\n', WOULD_CHANGE],
    ['a live pair behind an escaped tilde', '\\~~b c~\n', WOULD_CHANGE],
    ['a run of three or more tildes', '~~a~~~\n', WOULD_CHANGE],
    // Indented four spaces, but on the line *after* a paragraph opens — which
    // makes it that paragraph's second line rather than a code block, so it is
    // read as markup and refused exactly as it would be on one line.
    ['a footnote on a paragraph continuation line', 'Some prose.\n    x[^1]y\n', 'a footnote'],
    ['math on a paragraph continuation line', 'Some prose.\n    a $x = 1$ b\n', 'math'],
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

  it('reads four spaces under a blank line as code, and does not look for markup in it', () => {
    // The shapes this used to refuse: a shell snippet is not arithmetic and a
    // `[^1]` in a code block is not a footnote. Accepted, and not canonical —
    // an indented block comes back out as a fence, which is a spelling change
    // and not a change to the page.
    expect(representabilityOf('Run it:\n\n    export A=$X B=$Y\n')).toEqual({
      representable: true,
      canonical: false,
    })
    expect(representabilityOf('Look:\n\n    x[^1]y\n')).toEqual({
      representable: true,
      canonical: false,
    })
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
    // A fence inside a quote is still a fence, closed or not.
    ['math inside a quoted tilde fence', '> ~~~\n> $x = 1$\n> ~~~\n'],
    ['math inside a quoted fence nobody closed', '> ```\n> $x = 1$\n'],
    ['a comment inside a quoted fence', '> ~~~\n> <!-- n -->\n> ~~~\n'],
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

  it.each(Object.entries({ ...REFUSED, ...REARRANGED }))(
    'refuses the corpus entry %s',
    (_name, { markdown, what }) => {
      expect(representabilityOf(markdown)).toEqual({ representable: false, what })
    },
  )

  it.each([
    ['a tilde in a link destination', '[a](https://e.com/~bob/~alice)\n'],
    ['a tilde in a code span', 'Type `~x~` please.\n'],
    ['a doubled tilde inside a word', 'x~~y~~z\n'],
    ['a tilde the writer escaped', '~~x~~\\~y\n'],
    ['two tildes against one word inside a destination', '[a](https://e.com/~bob~alice)\n'],
    ['an item opening with a nested list', '- - a\n- b\n'],
  ])('leaves %s exactly as it found it', (_name, markdown) => {
    expect(representabilityOf(markdown)).toEqual({ representable: true, canonical: true })
  })

  it.each([
    ['a home directory', 'Look in ~/dir and ~/other today.\n'],
    ['an approximation', 'It costs approx ~5 and ~10 dollars.\n'],
    ['tildes with room around them', 'a ~ b ~ c\n'],
    ['a lone tilde inside a real strike', '~~a~ b~~\n'],
    ['a tilde standing on its own', 'Use ~ alone.\n'],
    ['a closer that comes before the opener', 'A file~ and ~another\n'],
    ['tildes on either side of a soft wrap', 'end~\n~start\n'],
    ['a pair split over two table cells', '| A | B |\n| --- | --- |\n| ~x | y~ |\n'],
    ['a pair split over two list items', '- a ~b\n- c~ d\n'],
    ['a live tilde behind one the writer escaped', 'a \\~x~ b\n'],
    // The shapes the four earlier rounds of guessing refused by mistake: a run
    // the writer spelled out, and tildes a block boundary keeps from meeting.
    ['a run of tildes the writer escaped', 'a \\~~~b\n'],
    ['a tilde in a heading and another below it', '# ~x\ny~\n'],
    ['a tilde in a paragraph and another in the quote below', 'a ~b\n> c~ d\n'],
    ['a tilde fence inside a nested item', '- a\n  - b\n\n    ~~~js\n    const a = 1\n    ~~~\n'],
    ['a tilde fence inside an indented code block', 'Text.\n\n    ~~~\n    x\n    ~~~\n'],
  ])('accepts %s, and only moves its spelling', (_name, markdown) => {
    // The round trip respells these — every `~` comes back escaped — and the
    // two renders are the same page, which is the whole of the question.
    expect(representabilityOf(markdown)).toEqual({ representable: true, canonical: false })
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
