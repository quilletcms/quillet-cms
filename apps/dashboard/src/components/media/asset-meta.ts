import { formatBytes } from '@/lib/format-bytes'
import type { AssetView } from '@/api/hooks/assets'
import type { TypeFilter } from '@/lib/mime'

/** The width a tile's picture is asked at (spec §9.1). */
export const TILE_WIDTH = 320

/**
 * `471 KB · 2400 × 1350`, or the size alone for a file with no dimensions —
 * and `· Private` where it applies.
 *
 * The badge on the tile is a picture, and the tile is described by this string:
 * without the word here a screen reader hears every file the same.
 */
export function assetMeta(asset: AssetView): string {
  const size = formatBytes(asset.size)
  const measured =
    asset.width !== null && asset.height !== null
      ? `${size} · ${asset.width} × ${asset.height}`
      : size
  return asset.visibility === 'private' ? `${measured} · Private` : measured
}

/**
 * Whether a file wears a badge. Only private does: public is the norm, and a
 * badge on every row is a badge that says nothing.
 */
export function isPrivate(asset: AssetView): boolean {
  return asset.visibility === 'private'
}

/**
 * Image types the API will store when a deployment allows them, but that most
 * browsers cannot draw: Chrome and Firefox have no TIFF decoder, and HEIC is
 * Safari's alone. The API makes no variants of them either (`image-probe.ts`
 * makes them from JPEG, PNG, WebP, AVIF and GIF only), so there is no drawable
 * copy to fall back on — an `<img>` of one is a broken picture.
 */
const UNDRAWABLE = new Set(['image/tiff', 'image/heic', 'image/heif'])

/**
 * Whether the file can be drawn as a picture at all: an image of a type
 * browsers decode. The one rule every surface asks — the tile, the picker,
 * the form field (all through `AssetThumb`), the sheet and the full-size
 * dialog (through `previewKind`) — so none of them draws a broken picture
 * where another draws the glyph.
 *
 * "Or a usable variant exists" is not a second branch, because it cannot be
 * true here: the API makes variants from JPEG, PNG, WebP, AVIF and GIF only
 * (`image-probe.ts`, `variantsOf` in `views.ts`), every one of which a
 * browser draws, and answers `variants: null` for the rest. A branch for it
 * would be a URL path nothing feeds.
 */
export function hasPicture(asset: Pick<AssetView, 'mime'>): boolean {
  return asset.mime.startsWith('image/') && !UNDRAWABLE.has(asset.mime)
}

/** The `application/*` types that are text under another name. */
const TEXT_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-yaml',
  'application/yaml',
])

/**
 * Whether a file is text a person could read in a `<pre>`: anything `text/*`
 * (Markdown and CSV among them), and the structured formats filed under
 * `application/` — JSON, XML, JavaScript, YAML, and the `+json` and `+xml`
 * dialects. Not an SVG, which is XML too, but a picture first.
 */
function isTextLike(mime: string): boolean {
  const type = mime.split(';')[0].trim().toLowerCase()
  if (type.startsWith('text/')) return true
  if (type.startsWith('image/')) return false
  return TEXT_TYPES.has(type) || type.endsWith('+json') || type.endsWith('+xml')
}

/** How a file is shown at full size, or `none` for a type nothing here can show. */
export type PreviewKind = 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'none'

/**
 * Which element a file is drawn in. One answer for the sheet and the
 * full-size dialog, so the sheet never offers to open a preview the dialog
 * then cannot draw, and the two never disagree about the same file.
 */
export function previewKind(asset: Pick<AssetView, 'mime'>): PreviewKind {
  const { mime } = asset
  if (hasPicture(asset)) return 'image'
  // An image of a type nothing draws is shown the way any other type
  // without a preview is.
  if (mime.startsWith('image/')) return 'none'
  if (mime === 'application/pdf') return 'pdf'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return isTextLike(mime) ? 'text' : 'none'
}

/**
 * Why a filtered listing is empty, given which filters are set (spec §9.1).
 *
 * Shared by the Media page and the picker: both empty for the same reasons and
 * a person should not be told about it in two different sentences.
 */
export function noMatchDescription(
  q: string,
  type: TypeFilter,
  visibility: 'all' | 'public' | 'private' = 'all',
): string {
  const called = q ? ` called “${q}”` : ''
  const ofType = type === 'all' ? '' : ' of that type'
  // "that is private" reads fine after a clause ("called “x” … that is
  // private") but "Nothing here is that is private" does not: alone, the
  // word needs "is private", not "is that is private".
  const qualified = called !== '' || ofType !== ''
  const privacy = visibility === 'all' ? '' : qualified ? ` and ${visibility}` : ` ${visibility}`
  return `Nothing here is${called}${ofType}${privacy}.`
}

/**
 * Why a picker the *schema's* own filters emptied is empty (spec §9.4, §8.2).
 *
 * `accept` and `maxBytes` are filters nobody in the dialog set and nobody in
 * the dialog can clear, so a project full of files can open through a field
 * that takes none of them. Saying "No files in this project yet" there is
 * false twice over — about the project, and about what to do next.
 *
 * What it names is the cause rather than the limits: the dialog's own
 * description one line above already says "Showing PDF files up to 100 B.",
 * and a second copy of that sentence would read as a second constraint.
 */
export function fieldLimitDescription(
  widget: 'image' | 'video' | 'file',
  accept: string[] | undefined,
  maxBytes: number | undefined,
): string {
  // A widget that is not `file` pins a family on its own, with or without a
  // list: an `image` field is asking the API for `image/*` either way.
  const byType = widget !== 'file' || (accept !== undefined && accept.length > 0)
  const what = byType && maxBytes !== undefined ? 'type and size' : byType ? 'type' : 'size'
  return `Nothing in this project matches the ${what} this field takes, shown above.`
}
