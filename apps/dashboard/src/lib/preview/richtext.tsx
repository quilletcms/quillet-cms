import { createElement, type ReactNode } from 'react'

/**
 * The tags the API's sanitiser keeps, and so the tags a preview may show.
 *
 * Copied from `apps/api/src/schemas/sanitise.ts` deliberately rather than
 * imported: the dashboard cannot import from the API workspace, and the two
 * lists answer different questions. The API's decides what is *stored*; this
 * one decides what is *drawn* before anything is stored. They are equal today,
 * and where they drift the API is right — this one showing a tag the API strips
 * is a preview that lies, which is a bug, not a breach.
 */
const ALLOWED = new Set([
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
])

/** The tags that take no children, which React insists on knowing about. */
const VOID_TAGS = new Set(['br', 'hr'])

/**
 * The tags whose text the sanitiser discards along with the tag itself.
 *
 * `sanitise.ts`'s `nonTextTags` names exactly these five. Every other tag not
 * on `ALLOWED` still loses its markup but keeps its words — this handful is
 * the exception, because for them the "text" is either code that must never
 * run (`script`), styling with no business in prose (`style`), or content a
 * browser already treats as inert when its wrapping element is gone
 * (`textarea`, `option`, `noscript`).
 */
const TEXTLESS_TAGS = new Set(['script', 'style', 'textarea', 'option', 'noscript'])

/** The schemes a link may use, as the API allows them (case-insensitive). */
const SCHEMES = ['http:', 'https:', 'mailto:', 'tel:']

/**
 * Whether a prose link's destination is one the API will keep.
 *
 * Mirrors `keepsThisSite` in `sanitise.ts` exactly: a strict prefix test on
 * the raw attribute, not a resolved URL. `new URL(href, origin)` would accept
 * `../up` by resolving it against the page — but the API rejects it, because
 * where a bare relative path lands depends on the URL the prose is rendered
 * at, which neither the API nor this preview knows. So this deliberately does
 * not trim, normalise or resolve `href` first: a padded or oddly-cased scheme
 * loses its destination rather than being repaired, exactly as it does there.
 *
 * Exported so `render.tsx` can run the same check on a `link` field's `href`
 * and on a string field's `action` role: those are the only other places the
 * preview turns author-controlled text into a live navigation target, and a
 * second copy of this list is exactly how the two would quietly drift.
 */
export function keepsThisSite(href: string): boolean {
  const lower = href.toLowerCase()
  if (SCHEMES.some((scheme) => lower.startsWith(scheme))) return true
  if (href.startsWith('#') || href.startsWith('?')) return true
  return href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/\\')
}

/** One DOM node as React, or `null` for one with nothing to show. */
function convert(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent
  if (node.nodeType !== Node.ELEMENT_NODE) return null

  const element = node as Element
  const tag = element.tagName.toLowerCase()

  // The one case where even the *text* does not survive: a script's source
  // text, a stylesheet, or content a browser only shows with its wrapper gone.
  if (TEXTLESS_TAGS.has(tag)) return null

  const children = [...element.childNodes].map(convert)

  // Not on the list: the element goes and its text stays, which is what the
  // API does for everything except the textless tags handled above.
  if (!ALLOWED.has(tag)) return <span key={key}>{children}</span>

  if (VOID_TAGS.has(tag)) return createElement(tag, { key })

  if (tag === 'a') {
    const href = element.getAttribute('href')
    const title = element.getAttribute('title')
    // A refused destination keeps the `<a>` and drops only `href`, matching
    // `keepOnlyThisSite`: the tag survives with its `title`, so the author's
    // words — and the fact that they were once a link — stay on the page.
    const safeHref = href !== null && keepsThisSite(href) ? href : undefined
    return (
      // `rel="noreferrer"` is not in `RICH_TEXT_ATTRIBUTES` and never stored —
      // it is added fresh on every render because this `<a>` sits in a live
      // document (unlike the API's sanitised string), so it is this file's
      // own business to keep a preview link from leaking a referrer.
      <a key={key} href={safeHref} title={title ?? undefined} rel="noreferrer">
        {children}
      </a>
    )
  }

  // Every other allowed tag takes no attributes at all. That is stricter than
  // the API, which keeps none on these either — and it is what makes an
  // `onclick`, a `style` or a `srcset` impossible to write here by omission
  // rather than by a deny-list somebody has to keep current.
  return createElement(tag, { key }, ...children)
}

/**
 * Stored rich text, drawn as React elements against an allow-list.
 *
 * A walk rather than `dangerouslySetInnerHTML`, and the difference is the whole
 * point: there is no string of HTML anywhere in this path, so there is nothing
 * for a `<script>` or an `onerror=` to be smuggled through. The frame it draws
 * into cannot execute script either (design §5.4); this is the layer that makes
 * the preview *truthful*, and that one is what makes it safe.
 */
export function RichText({ html }: { html: string }): ReactNode {
  if (html === '') return null
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  return <>{[...parsed.body.childNodes].map(convert)}</>
}
