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

/** Whether a tile can draw the file itself: an image the browser can show. */
export function hasPicture(asset: AssetView): boolean {
  return asset.mime.startsWith('image/')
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
