import { formatBytes } from '@/lib/format-bytes'
import type { AssetView } from '@/api/hooks/assets'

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
