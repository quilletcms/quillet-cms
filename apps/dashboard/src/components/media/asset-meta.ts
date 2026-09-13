import { formatBytes } from '@/lib/format-bytes'
import type { AssetView } from '@/api/hooks/assets'
import type { TypeFilter } from '@/lib/mime'

/** The width a tile's picture is asked at (spec §9.1). */
export const TILE_WIDTH = 320

/** `471 KB · 2400 × 1350`, or the size alone for a file with no dimensions. */
export function assetMeta(asset: AssetView): string {
  const size = formatBytes(asset.size)
  return asset.width !== null && asset.height !== null
    ? `${size} · ${asset.width} × ${asset.height}`
    : size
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
export function noMatchDescription(q: string, type: TypeFilter): string {
  const called = q ? ` called “${q}”` : ''
  const ofType = type === 'all' ? '' : ' of that type'
  return `Nothing here is${called}${ofType}.`
}
