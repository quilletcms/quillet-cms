import { toString as mdastToString } from 'mdast-util-to-string'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { headingSlugs } from '../heading-slug'
import {
  MAX_DOCUMENT_TEXT_BYTES,
  MAX_SECTIONS_PER_DOCUMENT,
  MAX_SECTION_TEXT_BYTES,
  collapse,
  truncateBytes,
  type ExtractedEntry,
} from '../plain-text'

/** What `remark-parse` answers, in the shape this file walks. */
type MdastNode = { type: string; depth?: number; children?: MdastNode[] }

/**
 * The parser, built once.
 *
 * `remark-parse` + `remark-gfm` and nothing else, which is §2's Markdown
 * contract spelled as code: what the index reads has to be what the SDK
 * renders, and two parsers in one system are two dialects. `unified()` freezes
 * on its first use, so one processor is safe to share — `parse` runs no
 * transformers and holds no per-document state.
 */
/**
 * `MarkdownParser` is inferred from the chain rather than named as the bare
 * `Processor` type: `.use(remarkParse).use(remarkGfm)` narrows unified's
 * parse-tree type parameter to `Root`, and a bare `Processor` (every type
 * parameter defaulted to `undefined`) is not the same type.
 */
function buildParser() {
  return unified().use(remarkParse).use(remarkGfm)
}
type MarkdownParser = ReturnType<typeof buildParser>

let processor: MarkdownParser | null = null
function parser(): MarkdownParser {
  processor ??= buildParser()
  return processor
}

/** The plain text of one node, with image alt text left out. */
function textOf(node: MdastNode): string {
  // Excluded to agree with the site, whose `plainText` strips tags and so never
  // sees an `alt` attribute. Including it would make a page findable by words
  // no reader can read on it.
  return collapse(mdastToString(node, { includeImageAlt: false }))
}

/** A heading that closes the open section and opens a new one (spec §4.1). */
function isBoundary(node: MdastNode): boolean {
  // Depth 1 is the page's own heading and its anchor is the page, which is the
  // document entry. Depth 4 and below are not boundaries either: a site's table
  // of contents stops at `h3`, so an `h4` anchor is a link to a place the
  // reader's page has no entry for.
  return node.type === 'heading' && (node.depth === 2 || node.depth === 3)
}

/**
 * One Markdown body as the entries it produces: the document's own, then one
 * per `##`/`###` section, in document order (spec §4.1).
 *
 * Parsed rather than stripped with a regular expression. A stripper has to be
 * correct about everything it does not recognise, and every failure is silent:
 * a fenced code block becomes prose so every page matches `const`, a table's
 * pipes become words, a link becomes `[text](https://…)` so every page matches
 * `https`. Each of those is a relevance bug nobody can see from outside.
 *
 * The **document entry holds all of the text** — every section's heading and
 * body concatenated, not the first paragraph. A query whose terms live in two
 * different sections (`"revalidate webhook"`) matches no section and would
 * otherwise find nothing, and the document entry is the only one carrying the
 * title at its full weight. The headings are in it as well as on their own
 * entries, so a query straddling a heading and the paragraph under it matches
 * the page. The cost is that a page's text is stored roughly twice, which the
 * caps bound.
 */
export function extractMarkdown(markdown: string): ExtractedEntry[] {
  const source = typeof markdown === 'string' ? markdown : ''
  const root = parser().parse(source) as unknown as MdastNode
  const children = root.children ?? []

  // Two passes, because a duplicate suffix is a fact about the whole document:
  // the second "Overview" is `overview-1` only once the first has been seen.
  const headings = children.filter(isBoundary).map(textOf)
  const slugs = headingSlugs(headings)

  type OpenSection = { sectionId: string; heading: string; parts: string[] }
  const sections: OpenSection[] = []
  const lead: string[] = []
  let open: OpenSection | null = null
  let next = 0

  for (const node of children) {
    // Raw HTML is outside §2's contract and `rehype-sanitize` drops most of it
    // on the page, so indexing it would make a document findable by markup its
    // readers never see.
    if (node.type === 'html') continue
    if (isBoundary(node)) {
      open = { sectionId: slugs[next], heading: headings[next], parts: [] }
      next += 1
      sections.push(open)
      continue
    }
    const text = textOf(node)
    if (text === '') continue
    ;(open ? open.parts : lead).push(text)
  }

  const whole = [
    ...lead,
    ...sections.map((section) => `${section.heading} ${section.parts.join(' ')}`),
  ].join(' ')

  const entries: ExtractedEntry[] = [
    { sectionId: '', heading: '', text: truncateBytes(collapse(whole), MAX_DOCUMENT_TEXT_BYTES) },
  ]
  for (const section of sections.slice(0, MAX_SECTIONS_PER_DOCUMENT)) {
    entries.push({
      sectionId: section.sectionId,
      heading: section.heading,
      text: truncateBytes(collapse(section.parts.join(' ')), MAX_SECTION_TEXT_BYTES),
    })
  }
  return entries
}
