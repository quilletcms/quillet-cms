import { describe, expect, it } from 'vitest'
import { renderEqual, renderTree } from '@/lib/markdown/render'
import { representabilityOf } from '@/lib/markdown/representable'
import { roundTrip } from '@/lib/markdown/round-trip'
import { ADVERSARIAL, CANONICAL, REARRANGED, REFUSED } from './corpus'

/**
 * The pipeline itself, not a copy of it.
 *
 * The check under test answers §2 by rendering both sides and comparing the
 * sanitised trees, so this corpus has to ask the question with the same two
 * functions — a second helper here would be a second definition of "renders the
 * same", free to agree with the editor about a document while disagreeing about
 * the reason.
 *
 * `renderEqual` gives the verdict; `toEqual` is reached only when it says no,
 * and only so a failure prints which node differs instead of `false`.
 */
function expectSamePage(a: string, b: string): void {
  if (renderEqual(renderTree(a), renderTree(b))) return
  expect(renderTree(a)).toEqual(renderTree(b))
  throw new Error('renderEqual says these render differently, but the trees compare equal')
}

function expectDifferentPage(a: string, b: string): void {
  expect(renderEqual(renderTree(a), renderTree(b))).toBe(false)
}

/**
 * The wider corpus: Markdown that is *not* how the serialiser writes it.
 *
 * Byte equality is the wrong question for these — the round trip is meant to
 * normalise them — so the question is the one §2 actually asks: does it still
 * render the same thing?
 */
const WIDER = [
  '* One\n* Two\n',
  '+ One\n+ Two\n',
  '1) One\n2) Two\n',
  'Setext\n======\n',
  '_italic_ and __bold__\n',
  '  - indented item\n',
  'A | B\n--- | ---\n1 | 2\n',
  '- [ ]  Extra space after the box\n',
  '~~~js\nconst a = 1\n~~~\n',
  'Trailing spaces  \nhard break\n',
  // A loose list is a different page from a tight one — each item's text in a
  // paragraph of its own — so the tightness has to survive the round trip.
  '- One\n\n- Two\n',
  '1. One\n\n2. Two\n',
  '> - One\n>\n> - Two\n',
  '- One\n\n  - One a\n\n- Two\n',
  // A soft wrap is a space on the page, and the serialiser writes one line.
  'One sentence\nwrapped over two lines.\n',
  // Tildes that pair with nothing: the serialiser escapes them and the page is
  // the same prose it was. The pairs that *would* strike are in `REFUSED`.
  'Look in ~/dir and ~/other today.\n',
  'It costs approx ~5 and ~10 dollars.\n',
  '~ x ~\n',
  'x~~y~~z\n',
  '~~a~ b~~\n',
]

/**
 * The shapes the editor declines, pinned here so the reason stays visible: they
 * are not in `WIDER` because there is no round trip to compare — the schema has
 * no node for them, and a normalised body would be a *different* page.
 */
describe('a normalised body renders the same as the body it came from', () => {
  for (const markdown of WIDER) {
    it(JSON.stringify(markdown), () => {
      expectSamePage(roundTrip(markdown), markdown)
    })
  }

  // The canonical and adversarial corpora render the same too, which is the
  // other half of the guarantee: byte-identical *and* unchanged on the page.
  for (const [name, markdown] of Object.entries({ ...CANONICAL, ...ADVERSARIAL })) {
    it(`renders ${name} unchanged`, () => {
      expectSamePage(roundTrip(markdown), markdown)
    })
  }

  it.each(Object.entries(REFUSED))('never round-trips %s', (_name, { markdown, what }) => {
    expect(representabilityOf(markdown)).toEqual({ representable: false, what })
    // The refusal earns itself: the round trip really would change the page.
    expectDifferentPage(roundTrip(markdown), markdown)
  })

  it.each(Object.entries(REARRANGED))(
    'refuses %s although the page survives',
    (_name, { markdown, what }) => {
      expect(representabilityOf(markdown)).toEqual({ representable: false, what })
      expectSamePage(roundTrip(markdown), markdown)
    },
  )
})

/**
 * What the tree comparison normalises, and what it must not.
 *
 * These four are the whole of the difference between "the same tree" and "the
 * same page", so each is pinned from both sides: the collapse that makes a soft
 * wrap a space, the one place that collapse may not reach, the URL rewrite
 * react-markdown does after its rehype plugins, and a break that is not a space
 * however the whitespace falls.
 */
describe('the page, not the tree', () => {
  it('reads a soft wrap as the space it draws', () => {
    expectSamePage(
      'One sentence\nwrapped over two lines.\n',
      'One sentence wrapped over two lines.\n',
    )
  })

  it('keeps the whitespace inside a code block', () => {
    expectDifferentPage('```\na  b\n```\n', '```\na b\n```\n')
  })

  it('blanks a javascript: destination on both sides alike', () => {
    // The sanitizer deletes the destination and `defaultUrlTransform` would
    // blank whatever it left, so both sides lose it the same way: a link that
    // goes nowhere, and not a different page from the other link that goes
    // nowhere — but a different page from one that is drawn.
    expectSamePage('[a](javascript:alert(1))\n', '[a](javascript:other())\n')
    expectDifferentPage('[a](javascript:alert(1))\n', '[a](https://example.com)\n')
  })

  it('keeps a hard break apart from a space', () => {
    expectDifferentPage('a  \nb\n', 'a b\n')
  })
})
