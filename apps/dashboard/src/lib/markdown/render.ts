import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'

/**
 * The page a body makes: `remark-parse` + `remark-gfm` → `remark-rehype` →
 * `rehype-sanitize`'s default schema, which is the SDK's `renderMarkdown` and
 * the preview's own pipeline (§2, §3.3, `lib/preview/render.tsx`).
 *
 * It is here rather than in a test helper because the representability check
 * *is* this comparison: §2 defines a representable document as one that renders
 * the same after the round trip, and the only honest way to answer that is to
 * render it. A second copy of the pipeline would let the question the check
 * asks drift from the question the corpus asks.
 *
 * `renderToStaticMarkup` rather than `rehype-stringify` because react-markdown
 * is what the preview already runs and what the dependency tree already holds;
 * nothing here needs a DOM, so the static renderer is enough.
 */
export const renderMarkdown = (markdown: string): string =>
  collapse(
    renderToStaticMarkup(
      createElement(
        ReactMarkdown,
        { remarkPlugins: [remarkGfm], rehypePlugins: [rehypeSanitize] },
        markdown,
      ),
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
    .replace(/<pre[^]*?<\/pre>/g, (block) => `${blocks.push(block) - 1}`)
    .replace(/\s+/g, ' ')
    .replace(/(\d+)/g, (_, index: string) => blocks[Number(index)])
}
