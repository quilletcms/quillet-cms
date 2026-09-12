import { isVariantSource } from './image-probe'
import type { Asset } from './schemas/asset.schema'

/** The output formats a variant may be asked for (§7.1). Fixed, not configurable. */
export const VARIANT_FORMATS = ['webp', 'avif', 'jpeg', 'png'] as const
export type VariantFormat = (typeof VARIANT_FORMATS)[number]

export type AssetVariants = { widths: number[]; formats: string[] }

export type AssetView = {
  id: string
  name: string
  mime: string
  size: number
  sha256: string
  width: number | null
  height: number | null
  animated: boolean
  alt: string | null
  url: string
  /** Present for a raster image a variant can be made of; `null` for SVG, animated GIF and non-images. */
  variants: AssetVariants | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

/** `AssetView` minus what describes the upload: what a page needs to draw an `<img>` (§6.2). */
export type InlinedAsset = Pick<
  AssetView,
  'id' | 'url' | 'name' | 'mime' | 'size' | 'width' | 'height' | 'alt' | 'variants'
>

/** The row fields a view reads; structural so a lean row and a hydrated one both fit. */
export type AssetRow = Pick<
  Asset,
  | '_id'
  | 'name'
  | 'mime'
  | 'size'
  | 'sha256'
  | 'width'
  | 'height'
  | 'animated'
  | 'alt'
  | 'createdBy'
  | 'createdAt'
  | 'updatedAt'
>

/**
 * The configured widths not above the image's own, so a consumer builds a
 * `srcset` without knowing the configuration and never asks for an upscale.
 */
export function variantsOf(
  asset: Pick<AssetRow, 'mime' | 'animated' | 'width'>,
  widths: number[],
): AssetVariants | null {
  if (!isVariantSource(asset.mime) || asset.animated || asset.width === null) return null
  const own = asset.width
  return { widths: widths.filter((w) => w <= own), formats: [...VARIANT_FORMATS] }
}

export function toInlinedAsset(asset: AssetRow, url: string, widths: number[]): InlinedAsset {
  return {
    id: asset._id,
    url,
    name: asset.name,
    mime: asset.mime,
    size: asset.size,
    width: asset.width,
    height: asset.height,
    alt: asset.alt,
    variants: variantsOf(asset, widths),
  }
}

export function toAssetView(asset: AssetRow, url: string, widths: number[]): AssetView {
  return {
    ...toInlinedAsset(asset, url, widths),
    sha256: asset.sha256,
    animated: asset.animated,
    createdBy: asset.createdBy,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
  }
}

export type AssetPage = {
  items: AssetView[]
  nextCursor: string | null
  usage: { bytes: number; quotaBytes: number | null }
}

export type AssetReferenceUse = { env: string; key: string; locale: string; path: string }
export type AssetReferencesView = { usedBy: AssetReferenceUse[] }
