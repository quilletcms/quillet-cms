import type { VariantFormat } from '../assets/views'

/**
 * The headers the public bytes route answers with, as pure functions.
 *
 * Separate from the controller because every one of them is a small piece of
 * RFC prose — a range grammar, two spellings of a filename, the list of types a
 * browser may render in place — and because a route that streams bytes is the
 * hardest place there is to assert on the rules it applied.
 */

/** A year, and never revalidated: the bytes at an asset URL are the bytes (§6.1). */
export const ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'

/**
 * What a private asset's bytes may be cached as: exactly as long as the token
 * that opened them, and never by a shared cache.
 *
 * `private` rather than `public` even though the token is in the URL, so a
 * URL-keyed cache would in fact be safe: an edge that ignored the expiry would
 * be serving bytes nobody may read any more, and an edge is the one copy this
 * API cannot reach. No `immutable`, because the URL demonstrably does change.
 */
export function privateCacheControl(exp: number, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.floor(exp - now.getTime() / 1000))
  return `private, max-age=${seconds}`
}

/** Even an SVG that slipped past the scanner cannot run script, load a remote resource, or reach this origin (§7.5). */
export const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

const INLINE_FAMILIES = ['image/', 'video/', 'audio/']

/**
 * Whether a browser may render this in place.
 *
 * Images, video, audio and PDFs; everything else is downloaded, so a font or a
 * type nobody has thought of yet is saved rather than handed to a renderer
 * whose behaviour on it is unknown.
 */
export const isInline = (mime: string): boolean =>
  mime === 'application/pdf' || INLINE_FAMILIES.some((family) => mime.startsWith(family))

/** What a file is called when nothing it was called survives. */
const FALLBACK_NAME = 'file'

/**
 * RFC 8187's ext-value: `attr-char` and percent escapes, and nothing else.
 *
 * `encodeURIComponent` is close but not the same set — it leaves `'`, `(`, `)`
 * and `*` unescaped, and none of the four is an `attr-char`. `'` is the
 * damaging one, because it is the delimiter the ext-value itself is built from:
 * a strict parser reading `filename*=UTF-8''it's.png` takes the name as `it`
 * and reads what follows as some other parameter. Escaping more than the
 * grammar demands is always legal, so the four are percent-encoded afterwards
 * rather than the whole encoder being rewritten.
 */
const extValue = (name: string): string =>
  encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )

/**
 * Both spellings of the filename: an ASCII fallback and the RFC 8187 form every
 * current browser reads.
 *
 * The fallback is stripped rather than escaped — a quote or a backslash in
 * `filename="…"` ends the parameter early, and what follows would be read as
 * another one — and falls back to a word when nothing ASCII is left, because
 * `filename=""` is a header that names no file at all. `filename*=UTF-8''`
 * names no file either, so an empty name falls back in *both* spellings rather
 * than in one.
 */
export function dispositionFor(mime: string, name: string): string {
  const ascii =
    name
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/["\\]/g, '')
      .trim() || FALLBACK_NAME
  const encoded = extValue(name.trim()) || FALLBACK_NAME
  return `${isInline(mime) ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

/**
 * One `bytes=` range, clamped to the size.
 *
 * `null` means "serve the whole thing": an unparseable header, a unit this
 * route does not speak, or *two* ranges — a multipart/byteranges answer is
 * something no client here asks for and every cache in front would have to
 * understand. `'unsatisfiable'` is the 416 case, and it is kept apart from
 * `null` because the two answers differ in status and in body.
 */
export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null
  const [, from, to] = match
  if (from === '' && to === '') return null
  if (from === '') {
    // A suffix: the last `to` bytes. Longer than the object is the whole
    // object; zero of them names nothing, which is the one suffix that is a 416.
    const suffix = Number(to)
    if (suffix === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(from)
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1)
  if (start >= size || start > end) return 'unsatisfiable'
  return { start, end }
}

/**
 * The `Content-Type` to answer with.
 *
 * Only SVG differs from what was sniffed: it is text, and a browser handed one
 * with no charset guesses — which is how a document that says it is UTF-8
 * renders as something else.
 */
export const contentTypeOf = (mime: string): string =>
  mime === 'image/svg+xml' ? 'image/svg+xml; charset=utf-8' : mime

/** The extension each output format downloads under; `jpeg` is spelled `.jpg`. */
const VARIANT_EXTENSIONS: Record<VariantFormat, string> = {
  webp: '.webp',
  avif: '.avif',
  jpeg: '.jpg',
  png: '.png',
}

/**
 * What a variant is called once it is saved.
 *
 * A `hero.png` served as WebP has to arrive as `hero.webp`: the extension is
 * what an operating system picks an application by, and the one thing certain
 * about a variant is that it is no longer the format the name promised. A name
 * with no extension gains one rather than having a dot invented for it.
 */
export const nameForVariant = (name: string, format: VariantFormat): string =>
  name.replace(/\.[^.]+$/, '') + VARIANT_EXTENSIONS[format]
