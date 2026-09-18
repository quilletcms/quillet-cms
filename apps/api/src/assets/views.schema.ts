import { z } from 'zod'
import { isoDateTime } from '../openapi/wire'
import { ASSET_VISIBILITIES } from './visibility'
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
      'without knowing the deployment’s configuration. Append `?w=` and `?f=` with `&`, ' +
      'not a second `?`: a private asset’s `url` already carries `?exp=…&sig=…`.',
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
    visibility: z.enum(ASSET_VISIBILITIES),
    /** The folder this file sits in, or `null` for the project root. */
    folderId: z.string().nullable(),
    url: z.string(),
    /** Null for an SVG, an animated GIF and every non-image. */
    variants: assetVariantsSchema.nullable(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({
    description:
      'One file of a project. The bytes never change — `name`, `alt`, `visibility` and ' +
      '`folderId` are the only mutable fields, and none is versioned. A `public` file’s ' +
      '`url` is readable by anyone who has it; a `private` file’s is signed and expires.',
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
    url: z.string().nullable(),
    name: z.string(),
    mime: z.string(),
    size: z.number(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    /** This use's own description, the file's default where it gave none, `''` when decorative. */
    alt: z.string().nullable(),
    /** This use's caption; `null` where it has none. There is no file-level caption to inherit. */
    caption: z.string().nullable(),
    decorative: z.boolean(),
    visibility: z.enum(ASSET_VISIBILITIES),
    variants: assetVariantsSchema.nullable(),
  })
  .meta({
    description:
      'An asset as delivery inlines it: everything a page needs to draw an `<img>`, ' +
      'and nothing that describes the upload. `alt`, `caption` and `decorative` belong ' +
      'to *this* use of the file — the pointer’s own values, falling back to the file’s ' +
      'default description — so the same file reads differently in two documents. ' +
      '`url` is `null` on a private asset when ' +
      'the key does not hold the `assets:private` scope. A private `url` already carries ' +
      '`?exp=…&sig=…`; add `?w=`/`?f=` with `&`, not a second `?`.',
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
