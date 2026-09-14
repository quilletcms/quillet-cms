import { z } from 'zod'
import { FieldValidationException } from '../common/errors/field-error'
import { COULD_NOT_READ } from '../delivery/inputs'
import { VARIANT_FORMATS, type VariantFormat } from './views'

/**
 * What `?w=`, `?f=`, `?exp=` and `?sig=` are, for the document.
 *
 * The schema alone, and in the assets module rather than in the delivery one,
 * because the bytes route documents these parameters from the moment it exists
 * while the machinery that acts on them arrives with variants (§7): until then
 * every query answers the original, which is also the permanent answer for an
 * SVG, an animated GIF and anything that is not a raster image. `exp`/`sig`
 * are minted by the API and read directly off the raw query by
 * `AssetSigner.verify`, never through `parseVariantQuery` below — they are
 * declared here only so a generated client can see them at all.
 */
export const variantQuerySchema = z.object({
  w: z
    .string()
    .optional()
    .meta({
      description:
        'One of the configured widths (`ASSET_IMAGE_WIDTHS`). At or above the image’s ' +
        'own width serves the image’s width — never an upscale. A private asset’s `url` ' +
        'already carries `?exp=…&sig=…`; append this with `&`, not a second `?`.',
    }),
  f: z
    .string()
    .optional()
    .meta({
      description:
        'One of `webp`, `avif`, `jpeg`, `png`. Absent keeps the original’s format; a ' +
        'GIF becomes `png`.',
    }),
  exp: z
    .string()
    .optional()
    .meta({
      description:
        'Minted by the API as part of a private asset’s `url`. Required to read a ' +
        'private file; ignored on a public one. Never construct this yourself.',
    }),
  sig: z
    .string()
    .optional()
    .meta({
      description:
        'Minted by the API as part of a private asset’s `url`. Required to read a ' +
        'private file; ignored on a public one. Never construct this yourself.',
    }),
})

/**
 * A whole number, written the one way a whole number is written.
 *
 * `Number()` alone accepts `0x280`, `6.4e2`, `640.0` and ` 640` as 640. The
 * bytes would be identical and the cache key the same, but each is a distinct
 * URL a CDN stores separately — here that is what the allow-list is supposed
 * to bound; on `asset-signer.ts`'s `exp` it is a distinct cache entry per
 * spelling of the same token, for a value that never has more than one form.
 */
export const WHOLE_NUMBER = /^\d+$/

/** What a caller asked for, before the image itself has a say (§7.1). */
export type VariantRequest = { width: number | null; format: VariantFormat | null }

/**
 * `?w=&f=`, each against its allow-list; absent or empty is unset.
 *
 * The allow-lists are the whole point, and they are checked here rather than
 * left to `sharp`: they are what bounds how many variants of one asset can ever
 * exist — `(widths + 1) × 4` — on a route anybody may call as often as they
 * like. A width off the list is refused rather than rounded to the nearest one,
 * because rounding would answer a question nobody asked with a body a `srcset`
 * then caches under the wrong URL.
 *
 * Each field is read off the raw query and judged on its own, rather than
 * handed to a schema whose failure discards the whole object. Express 5's
 * `simple` parser gives `?w=320&w=640` an *array*, and parsing the object as a
 * unit meant one unreadable field threw away the valid one beside it: the
 * request then looked like "no variant asked for" and was answered with the
 * full-size original, under the original's strong `ETag`, cached `immutable`
 * for a year. A repeated field is the field, given twice — §7.1's "anything
 * else is 422 on that field" covers it, and a silent fall-back to the original
 * is the one answer it must never get.
 *
 * An unknown *name* (`?w[]=`, `?W=`) is left alone: that really is a query this
 * route does not read.
 *
 * The message names every width, so the person reading it can fix the URL
 * without going to look for the configuration.
 */
export function parseVariantQuery(raw: unknown, widths: number[]): VariantRequest {
  const query: Record<string, unknown> =
    typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const badWidth = `Use one of: ${widths.join(', ')}.`
  const badFormat = `Use one of: ${VARIANT_FORMATS.join(', ')}.`
  // Both fields at once, so a caller fixing the URL is not sent back twice.
  const fields: Record<string, string> = {}

  let width: number | null = null
  const askedWidth = query.w
  if (askedWidth !== undefined && typeof askedWidth !== 'string') {
    fields.w = badWidth
  } else if (askedWidth !== undefined && askedWidth !== '') {
    const asked = Number(askedWidth)
    if (!WHOLE_NUMBER.test(askedWidth) || !widths.includes(asked)) fields.w = badWidth
    else width = asked
  }

  let format: VariantFormat | null = null
  const askedFormat = query.f
  if (askedFormat !== undefined && typeof askedFormat !== 'string') {
    fields.f = badFormat
  } else if (askedFormat !== undefined && askedFormat !== '') {
    if (!(VARIANT_FORMATS as readonly string[]).includes(askedFormat)) fields.f = badFormat
    else format = askedFormat as VariantFormat
  }

  if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_READ)
  return { width, format }
}
