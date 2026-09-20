import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'
import { roundTrip } from '@/lib/markdown/round-trip'
import { CANONICAL } from './corpus'

/** The SDK's pipeline, which is also the preview's (§2, §3.3). */
const html = (markdown: string) =>
  renderToStaticMarkup(
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
      {markdown}
    </ReactMarkdown>,
  )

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
]

describe('a normalised body renders the same as the body it came from', () => {
  for (const markdown of WIDER) {
    it(JSON.stringify(markdown), () => {
      expect(html(roundTrip(markdown))).toBe(html(markdown))
    })
  }

  // The canonical corpus renders the same too, which is the other half of the
  // guarantee: byte-identical *and* unchanged on the page.
  for (const [name, markdown] of Object.entries(CANONICAL)) {
    it(`renders ${name} unchanged`, () => {
      expect(html(roundTrip(markdown))).toBe(html(markdown))
    })
  }
})
