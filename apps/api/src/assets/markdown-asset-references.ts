/**
 * Finding the assets a *string* body names, which the JSON walk cannot see.
 *
 * The twin of `asset-references.ts`: that one looks for `{ "$asset" }` in a
 * tree, and an `md` or `text` body has no tree — it names a file the only way
 * a writer can, by writing its URL. Same `AssetReference`, same `assets[]`,
 * so the delete guard, the references route and delivery needed no second
 * notion of what a used asset is.
 */
import { ASSET_ID_PATTERN } from './asset-id'
import type { AssetReference } from './asset-references'

/** The document types whose body is a string an author can put a URL in. */
export const MARKDOWN_TYPES: ReadonlySet<string> = new Set(['md', 'text'])

/** What a private file's URL in a Markdown body is refused with (§3.2, §4). */
export const PRIVATE_IN_MARKDOWN =
  "Private files can't be used in Markdown; make it public or use a component field."

/** Everything a regular expression would otherwise read as syntax. */
const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * What may sit immediately before the origin-less form for it to be ours.
 *
 * `https://other.example/d/v1/acme/assets/<id>` *ends* with the path this
 * project's pictures are written as, and it is another host's picture. A
 * look-behind rather than a consumed character, so the match still starts at
 * the path itself — `extractJson` anchors this very pattern with `^…$` to ask
 * whether a leaf *is* an asset reference, and a consumed delimiter would make
 * that question unanswerable for the one leaf that matters.
 *
 * The list is what a body actually puts before a path: the start of the body,
 * whitespace, a Markdown link's `(`, either quote, `<` for an autolink, and
 * `=` for an attribute. Everything else — a letter, a dot, a colon, another
 * slash — is the tail of somebody else's address.
 */
const BOUNDARY = `(?<=^|[\\s("'<=])`

/**
 * The URLs this deployment emits for this project's assets, as a pattern.
 *
 * Built from *prefixes* the caller derives from `AssetUrls.urlOf` and
 * `AssetUrls.pathOf`, never from `BASE_URL` read a second time: those two are
 * where the shape is decided — the CDN origin or the base URL, the trailing
 * slash, `/d/v1/<slug>/assets/` — and a regular expression assembled from the
 * same ingredients by different hands is a regular expression that will one day
 * disagree with it.
 *
 * Two prefixes, because a body may name a picture either way. The absolute one
 * is what the API itself writes and what every body written before this rule
 * holds. The origin-less one is what the editor writes now (design §3.2): a
 * body that names its images by path keeps rendering them when the CMS moves
 * host or a backup is restored somewhere else, and — because it is matched here
 * — keeps being tracked by "Used by" and the delete guard across that move.
 * Only the relative half carries `BOUNDARY`; the absolute half begins with a
 * scheme and needs no help telling itself apart from a suffix.
 *
 * Each of them in two forms, which is all the API ever writes: bare, and with a
 * query (`?exp=&sig=` on a signed one, `?w=` on a variant). The id grammar is
 * `ASSET_ID_PATTERN` without its anchors, and the look-ahead is why
 * `…/assets/<id>extra` is a different path rather than a match — 26 characters
 * followed by a 27th is not an id that happens to be long.
 *
 * The query stops at whitespace, `)`, `]`, a quote or an angle bracket, so a
 * Markdown image's closing parenthesis is not swallowed into it.
 */
export function assetUrlMatcher(
  absolutePrefix: string | readonly string[],
  relativePrefix: string | readonly string[],
): RegExp {
  const id = ASSET_ID_PATTERN.source.replace(/^\^/, '').replace(/\$$/, '')
  const either = (prefixes: string | readonly string[]) =>
    (typeof prefixes === 'string' ? [prefixes] : prefixes).map(escape).join('|')
  const prefix = `(?:(?:${either(absolutePrefix)})|${BOUNDARY}(?:${either(relativePrefix)}))`
  return new RegExp(`${prefix}(${id})(?![A-Za-z0-9_-])(?:\\?[^\\s)\\]"'<>]*)?`, 'g')
}

/**
 * Every asset this deployment owns that a string body names, once each.
 *
 * `path: ''` for all of them — a Markdown body is one string and has no paths,
 * and `referenceField('')` is `content`, which is the field a refusal has to
 * be keyed by and the field the editor shows it under. Deduplicated by id in
 * walk order, so a photo used three times is one reference: "Used by" is a
 * question about documents, and three identical rows would be three copies of
 * one answer.
 *
 * One linear pass, bounded by the body size the upsert already caps. A URL on
 * another host or in another project does not match the prefix and is left
 * exactly as written — it is a link, and nothing here is entitled to an
 * opinion about somebody else's.
 */
export function collectMarkdownAssetReferences(
  content: unknown,
  matcher: RegExp,
): AssetReference[] {
  if (typeof content !== 'string' || content === '') return []
  const seen = new Set<string>()
  const found: AssetReference[] = []
  for (const match of content.matchAll(matcher)) {
    const id = match[1]
    if (seen.has(id)) continue
    seen.add(id)
    found.push({ path: '', segments: [], id, use: {}, raw: { $asset: id } })
  }
  return found
}
