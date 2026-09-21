import { defaultUrlTransform } from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'

/**
 * A node of the sanitised tree, read structurally.
 *
 * Only the fields the normalisation touches are named; everything else a hast
 * node carries is compared as it comes, so a node type this file has never
 * heard of still takes part in the answer rather than being quietly ignored.
 */
interface Node {
  type: string
  tagName?: string
  value?: string
  children?: Node[]
  properties?: Record<string, unknown>
  [field: string]: unknown
}

/**
 * The preview's own pipeline, to the point where the page is decided.
 *
 * These are the five plugins `react-markdown` runs for `lib/preview/render.tsx`
 * and for the editor's preview pane — the same module instances, in the same
 * order, with `allowDangerousHtml` set exactly as react-markdown sets it (raw
 * HTML becomes `raw` nodes, which the default sanitize schema then drops).
 * Built once: a unified processor is frozen on first use and reused.
 */
const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeSanitize)

/**
 * The page a body makes, as a tree (§2, §3.3).
 *
 * It is here rather than in a test helper because the representability check
 * *is* this comparison: §2 defines a representable document as one that renders
 * the same after the round trip, and the only honest way to answer that is to
 * render it. A second copy of the pipeline would let the question the check
 * asks drift from the question the corpus asks.
 *
 * A tree rather than a string of HTML: stringifying would mean either
 * `rehype-stringify`, which is not installed, or `react-dom/server`, which cost
 * this chunk 201 kB raw / 61 kB gzip for the sake of a comparison that never
 * needed the markup. remark, rehype and the sanitizer are already in the chunk
 * — react-markdown put them there — so stopping at the tree adds no bytes at
 * all, and the answer is the same one: two bodies render the same page exactly
 * when the sanitised trees behind them agree.
 */
export function renderTree(markdown: string): Node {
  return normalise(processor.runSync(processor.parse(markdown)) as unknown as Node, false)
}

/** Whether two rendered trees are the same page. */
export function renderEqual(a: Node, b: Node): boolean {
  return same(a, b)
}

/**
 * The tree as the browser would lay it out, which is the question §2 asks.
 *
 * Three differences between the tree and the page are normalised away:
 *
 * - `position` and `data` record where a node came from in *this* source, so
 *   two spellings of the same page never match while they are there.
 * - react-markdown rewrites every URL-bearing attribute through
 *   `defaultUrlTransform` after its rehype plugins, so this runs it too, in the
 *   same place and over the four such attributes the default sanitize schema
 *   admits: `href`, `src`, `cite` and `longDesc`. It is fidelity rather than a
 *   fix: the schema already deletes a destination whose protocol it does not
 *   know, and for `href` its six protocols are exactly the six
 *   `defaultUrlTransform` allows, while for the other three it is stricter — so
 *   today the pass changes nothing. It is here so that if the two lists ever
 *   part — react-markdown's is a regular expression, the schema's a list — the
 *   check follows the page rather than the sanitizer.
 * - a soft wrap is a newline in the source and a space on the page, and the
 *   serialiser writes the paragraph on one line. HTML collapses runs of
 *   whitespace, so this does too — except inside `<pre>`, where it does not and
 *   neither does this.
 */
function normalise(node: Node, inPre: boolean): Node {
  const out: Node = { ...node }
  delete out.position
  delete out.data
  if (!inPre && node.type === 'text' && typeof node.value === 'string') {
    out.value = node.value.replace(WHITESPACE, ' ')
  }
  if (node.properties) out.properties = withSafeUrls(node.properties)
  if (node.children) {
    const pre = inPre || node.tagName === 'pre'
    out.children = node.children.map((child) => normalise(child, pre))
  }
  return out
}

/** The whitespace HTML shows as one space. */
const WHITESPACE = /[ \t\n\r\f]+/g

/**
 * The properties react-markdown hands to `defaultUrlTransform`.
 *
 * It walks all of `html-url-attributes`; these four are its intersection with
 * what the default sanitize schema lets through — `href` on a link, `src` on an
 * image, `cite` on a quote and `longDesc` on an image. Markdown alone reaches
 * only the first two; the other two are here because the schema would pass them
 * and react-markdown would transform them.
 */
const URL_PROPERTIES = ['href', 'src', 'cite', 'longDesc']

function withSafeUrls(properties: Record<string, unknown>): Record<string, unknown> {
  const out = { ...properties }
  for (const property of URL_PROPERTIES) {
    if (Object.hasOwn(out, property)) {
      // `|| ''` rather than `?? ''`, which is what react-markdown writes.
      out[property] = defaultUrlTransform(String(out[property] || ''))
    }
  }
  return out
}

/**
 * Deep equality over what the normalisation leaves.
 *
 * Written out rather than `JSON.stringify`d because key order is the pipeline's
 * business, not the page's: a tree that reaches `properties.href` before
 * `properties.className` draws the same anchor either way. An `undefined` field
 * is the absent field it would stringify as.
 */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => same(item, b[index]))
    )
  }
  if (!isRecord(a) || !isRecord(b)) return false
  const fields = present(a)
  return (
    fields.length === present(b).length &&
    fields.every((field) => Object.hasOwn(b, field) && same(a[field], b[field]))
  )
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const present = (value: Record<string, unknown>): string[] =>
  Object.keys(value).filter((field) => value[field] !== undefined)
