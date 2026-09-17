import { isVariantSource } from './image-probe'
import type { AssetUse } from './asset-references'
import type { Asset } from './schemas/asset.schema'
import type { AssetVisibility } from './visibility'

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
  /** Who may read the bytes. `private` is served only against a signed URL. */
  visibility: AssetVisibility
  /** The folder this file sits in, or `null` for the project root. */
  folderId: string | null
  url: string
  /** Present for a raster image a variant can be made of; `null` for SVG, animated GIF and non-images. */
  variants: AssetVariants | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

/**
 * `AssetView` minus what describes the upload: what a page needs to draw an
 * `<img>`, plus what it needs to decide whether it can.
 *
 * `url` is `null` when the asset is private and the caller's key does not hold
 * `assets:private`. Every other field is present either way, so a page reads
 * `visibility: "private"` beside the null and can draw a deliberate placeholder
 * at the right size with the right alt text, instead of inferring a failure
 * from an absence.
 */
export type InlinedAsset = Pick<
  AssetView,
  'id' | 'name' | 'mime' | 'size' | 'width' | 'height' | 'variants' | 'visibility'
> & {
  url: string | null
  /**
   * The description for *this* use: the pointer's own when it gave one, the
   * file's default when it did not, and `''` when the use is decorative.
   *
   * Still nullable, and `null` still means the same thing it always did —
   * nobody has described this file — because a page that draws a placeholder
   * for a missing description is reading that `null`. A decorative use is not
   * that case: it is a description of nothing, deliberately, and it is `''`.
   */
  alt: string | null
  /** This use's caption, and `null` when it has none. A file has no caption to inherit. */
  caption: string | null
  /** Whether this use announces no description at all. */
  decorative: boolean
}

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
  | 'visibility'
  | 'folderId'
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

/** What both views say about the file itself, before either adds what is its own. */
function fileFields(
  asset: AssetRow,
  url: string | null,
  widths: number[],
): Omit<InlinedAsset, 'alt' | 'caption' | 'decorative'> {
  return {
    id: asset._id,
    url,
    name: asset.name,
    mime: asset.mime,
    size: asset.size,
    width: asset.width,
    height: asset.height,
    visibility: asset.visibility,
    variants: variantsOf(asset, widths),
  }
}

/**
 * The description this use resolves to (§1).
 *
 * `decorative` wins over everything, including an `alt` the pointer still
 * holds: keeping the text in the body is what lets the choice be undone, and
 * announcing it anyway would make the choice a lie. Then the use's own `alt`,
 * read with `!== undefined` and never for truthiness, because `''` is the
 * decision this use made and not an absence. Only then the file's default.
 */
export function effectiveAlt(use: AssetUse, asset: Pick<AssetRow, 'alt'>): string | null {
  if (use.decorative === true) return ''
  if (use.alt !== undefined) return use.alt
  return asset.alt
}

export function toInlinedAsset(
  asset: AssetRow,
  url: string | null,
  widths: number[],
  use: AssetUse = {},
): InlinedAsset {
  return {
    ...fileFields(asset, url, widths),
    alt: effectiveAlt(use, asset),
    caption: use.caption ?? null,
    decorative: use.decorative === true,
  }
}

export function toAssetView(asset: AssetRow, url: string, widths: number[]): AssetView {
  return {
    // Not built on `toInlinedAsset`: `caption` and `decorative` belong to a
    // *use* of the file, and a management view of the file itself has no use
    // to speak for.
    ...fileFields(asset, url, widths),
    // Narrows the nullable `url` above: a management answer always has one.
    url,
    alt: asset.alt,
    // Deliberately not on `InlinedAsset`: a folder is an authoring concept, and
    // putting it on the delivered payload would let a site branch on it, which
    // would make renaming a folder a breaking change for that site.
    folderId: asset.folderId === null ? null : String(asset.folderId),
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
