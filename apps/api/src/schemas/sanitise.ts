import sanitizeHtml from 'sanitize-html'
import { matchesPattern } from './schema-paths'

/**
 * The tags a rich text field may hold.
 *
 * The dashboard's TipTap configuration is the same list (§8.2) and the API is
 * the authority: the editor is a convenience and the sanitiser is the rule, so
 * a body pushed by the CLI, pasted into the JSON tab or written by a script
 * survives exactly as much as one typed into the editor.
 *
 * What is absent is the point. No `img`, `iframe`, `script`, `svg`, `style`,
 * `table` or `form`: rich text is prose a site renders inside its own layout,
 * and every one of those is either a resource the asset fields exist for or a
 * way to put somebody else's code on the page.
 */
export const RICH_TEXT_TAGS = [
  'p',
  'br',
  'strong',
  'em',
  'u',
  's',
  'a',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'hr',
] as const

/**
 * The attributes each tag may keep: a link's destination and its tooltip.
 *
 * No `style`, `class` or `id` anywhere — those belong to the site's stylesheet
 * rather than to a content field — and no `target` or `rel`, which are the
 * reader's client's decision and not the author's.
 */
export const RICH_TEXT_ATTRIBUTES = { a: ['href', 'title'] } as const

/** The schemes a link in prose may use. */
export const RICH_TEXT_SCHEMES = ['http', 'https', 'mailto', 'tel'] as const

/** The one configuration, so the allow-list has a single home. */
export const RICH_TEXT_ALLOWLIST: sanitizeHtml.IOptions = {
  allowedTags: [...RICH_TEXT_TAGS],
  allowedAttributes: { a: [...RICH_TEXT_ATTRIBUTES.a] },
  allowedSchemes: [...RICH_TEXT_SCHEMES],
  allowProtocolRelative: false,
  allowedSchemesAppliedToAttributes: ['href'],
  // A relative or protocol-relative `href` is dropped rather than kept, and
  // that takes a transform: `allowedSchemes` refuses a scheme it does not
  // know, and `allowProtocolRelative` refuses `//host`, but neither says
  // anything about `/local` — which sanitize-html reads as a same-site link
  // and keeps. The four schemes are the rule (§8.2), and a site that wants an
  // internal link has a Link field with a `ref` (§8.4), whose target the API
  // checks. Named rather than filtered: the tag survives with its `title`, so
  // the author's words stay on the page and only the destination goes.
  transformTags: { a: keepOnlyAbsoluteHref },
  // Text survives a tag that does not, except where the text *is* the payload.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript'],
  allowedClasses: {},
  disallowedTagsMode: 'discard',
}

/**
 * An `<a>` whose `href` names one of the four schemes, or one with no `href`.
 *
 * A prefix test on the raw attribute, deliberately strict: anything the four
 * schemes do not start is dropped, so a padded or oddly cased spelling loses
 * its destination rather than being repaired. Idempotent either way — a link
 * that has already lost its `href` has nothing left to drop.
 */
function keepOnlyAbsoluteHref(
  tagName: string,
  attribs: Record<string, string>,
): { tagName: string; attribs: Record<string, string> } {
  const href = attribs.href
  const absolute =
    typeof href === 'string' &&
    RICH_TEXT_SCHEMES.some((scheme) => href.toLowerCase().startsWith(`${scheme}:`))
  if (absolute) return { tagName, attribs }
  const kept = { ...attribs }
  delete kept.href
  return { tagName, attribs: kept }
}

/**
 * One rich text value, as the API will store it.
 *
 * Idempotent, which is what makes a pull after a push converge (§8.2): the
 * output is already inside the allow-list, so sanitising it again is the
 * identity. `maxLength` is measured afterwards by ajv, because the length that
 * matters is the one that will be served.
 */
export function sanitiseRichText(html: string): string {
  return sanitizeHtml(html, RICH_TEXT_ALLOWLIST)
}

/**
 * A body with every string at one of `patterns` sanitised.
 *
 * Structural sharing: a body with nothing to change comes back as the very
 * same object, so a save of a document whose rich text is already clean pays a
 * walk and no allocation — and `contentHash` sees the one body either way. A
 * non-string at a rich text path is left alone; that is ajv's refusal a step
 * later, and rewriting it here would hide the mistake.
 */
export function sanitiseAt(content: unknown, patterns: readonly string[]): unknown {
  if (patterns.length === 0) return content
  return rewrite(content, [], patterns)
}

function rewrite(node: unknown, path: string[], patterns: readonly string[]): unknown {
  if (typeof node === 'string') {
    const dotted = path.join('.')
    if (!patterns.some((pattern) => matchesPattern(dotted, pattern))) return node
    const clean = sanitiseRichText(node)
    return clean === node ? node : clean
  }
  if (Array.isArray(node)) {
    let changed = false
    const next = node.map((item, index) => {
      const value = rewrite(item, [...path, String(index)], patterns)
      if (value !== item) changed = true
      return value
    })
    return changed ? next : node
  }
  if (node === null || typeof node !== 'object') return node

  let changed = false
  const next: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
    const rewritten = rewrite(value, [...path, name], patterns)
    if (rewritten !== value) changed = true
    // `defineProperty` for the reason `merge.ts` gives: a literal `__proto__`
    // field is ordinary data to `JSON.parse`, and a plain assignment would
    // drop it through `Object.prototype`'s accessor instead of copying it.
    Object.defineProperty(next, name, {
      value: rewritten,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return changed ? next : node
}
