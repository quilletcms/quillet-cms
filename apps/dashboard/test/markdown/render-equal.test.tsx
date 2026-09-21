import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'
import { representabilityOf } from '@/lib/markdown/representable'
import { roundTrip } from '@/lib/markdown/round-trip'
import { ADVERSARIAL, CANONICAL, REARRANGED, REFUSED } from './corpus'

/** The SDK's pipeline, which is also the preview's (§2, §3.3). */
const html = (markdown: string) =>
  collapse(
    renderToStaticMarkup(
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
        {markdown}
      </ReactMarkdown>,
    ),
  )

/**
 * The markup as the browser would lay it out, which is the question §2 asks.
 *
 * A soft wrap inside a paragraph is a newline in the source and a space on the
 * page; the serialiser writes the paragraph on one line, and comparing the
 * markup byte for byte would call that a difference the reader can see. HTML
 * collapses runs of whitespace, so this does too — except inside `<pre>`, where
 * it does not and neither does this.
 */
function collapse(markup: string): string {
  const blocks: string[] = []
  return markup
    .replace(/<pre[^]*?<\/pre>/g, (block) => `\uE000${blocks.push(block) - 1}\uE000`)
    .replace(/\s+/g, ' ')
    .replace(/\uE000(\d+)\uE000/g, (_, index: string) => blocks[Number(index)])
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
      expect(html(roundTrip(markdown))).toBe(html(markdown))
    })
  }

  // The canonical and adversarial corpora render the same too, which is the
  // other half of the guarantee: byte-identical *and* unchanged on the page.
  for (const [name, markdown] of Object.entries({ ...CANONICAL, ...ADVERSARIAL })) {
    it(`renders ${name} unchanged`, () => {
      expect(html(roundTrip(markdown))).toBe(html(markdown))
    })
  }

  it.each(Object.entries(REFUSED))('never round-trips %s', (_name, { markdown, what }) => {
    expect(representabilityOf(markdown)).toEqual({ representable: false, what })
    // The refusal earns itself: the round trip really would change the page.
    expect(html(roundTrip(markdown))).not.toBe(html(markdown))
  })

  it.each(Object.entries(REARRANGED))(
    'refuses %s although the page survives',
    (_name, { markdown, what }) => {
      expect(representabilityOf(markdown)).toEqual({ representable: false, what })
      expect(html(roundTrip(markdown))).toBe(html(markdown))
    },
  )
})
