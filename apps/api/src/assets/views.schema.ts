import { z } from 'zod'
import { isoDateTime } from '../openapi/wire'
import { VARIANT_FORMATS } from './views'

/** `AssetVariants`: what a consumer may ask the delivery route for. */
export const assetVariantsSchema = z
  .strictObject({
    /** The configured widths not above the image's own — never an upscale. */
    widths: z.array(z.number()),
    formats: z.array(z.enum(VARIANT_FORMATS)),
  })
  .meta({
    description:
      'The scaled copies this image can be asked for: the configured widths that are ' +
      'not above its own, and the four output formats. Enough to build a `srcset` ' +
      'without knowing the deployment’s configuration.',
  })

/** `AssetView`, as it arrives on the wire. */
export const assetViewSchema = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    /** What the bytes are, as sniffed — never what the client declared. */
    mime: z.string(),
    size: z.number(),
    /** Of the *stored* bytes, which for a raster image are the stripped ones. */
    sha256: z.string(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    animated: z.boolean(),
    alt: z.string().nullable(),
    url: z.string(),
    /** Null for an SVG, an animated GIF and every non-image. */
    variants: assetVariantsSchema.nullable(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({
    description:
      'One file of a project. The bytes never change — `name` and `alt` are the only ' +
      'mutable fields, and neither is versioned. `url` is public to anyone who has it.',
  })

/** `AssetUsage`: how much of its quota a project has spent. */
export const assetUsageSchema = z
  .strictObject({
    bytes: z.number(),
    /** Null when the deployment sets no quota. */
    quotaBytes: z.number().nullable(),
  })
  .meta({
    description:
      'What this project’s files add up to, against its quota. On every page rather ' +
      'than on a route of its own: the Media page shows both together, and one ' +
      'request is one loading state.',
  })

/** `AssetPage`: one page of the listing, and where to resume. */
export const assetPageSchema = z
  .strictObject({
    items: z.array(assetViewSchema),
    /** Opaque, and `null` when this page was the last one. */
    nextCursor: z.string().nullable(),
    usage: assetUsageSchema,
  })
  .meta({ description: 'A page of a project’s files, newest first, and the project’s usage.' })

/** `InlinedAsset`: what delivery puts where a `{ "$asset": … }` pointer stood. */
export const inlinedAssetSchema = z
  .strictObject({
    id: z.string(),
    url: z.string(),
    name: z.string(),
    mime: z.string(),
    size: z.number(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    alt: z.string().nullable(),
    variants: assetVariantsSchema.nullable(),
  })
  .meta({
    description:
      'An asset as delivery inlines it: everything a page needs to draw an `<img>`, ' +
      'and nothing that describes the upload.',
  })

/** `AssetReferenceUse`: one place in one document that points at the asset. */
export const assetReferenceUseSchema = z
  .strictObject({
    env: z.string(),
    key: z.string(),
    locale: z.string(),
    /** A dotted path into the document's content; `''` when the body *is* the pointer. */
    path: z.string(),
  })
  .meta({ description: 'One place, in one document of one environment, that names the asset.' })

/** `AssetReferencesView`: everywhere the asset is used. */
export const assetReferencesViewSchema = z
  .strictObject({ usedBy: z.array(assetReferenceUseSchema) })
  .meta({
    description:
      'Every live document in every environment whose current version points at the ' +
      'asset, once per place, capped at 200 and sorted by environment, key, locale and path.',
  })
