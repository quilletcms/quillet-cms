import { z } from 'zod'
import { FieldValidationException } from '../common/errors/field-error'
import { COULD_NOT_READ } from '../delivery/inputs'
import { VARIANT_FORMATS, type VariantFormat } from './views'

/**
 * What `?w=` and `?f=` are, for the document.
 *
 * The schema alone, and in the assets module rather than in the delivery one,
 * because the bytes route documents these parameters from the moment it exists
 * while the machinery that acts on them arrives with variants (§7): until then
 * every query answers the original, which is also the permanent answer for an
 * SVG, an animated GIF and anything that is not a raster image.
 */
export const variantQuerySchema = z.object({
  w: z
    .string()
    .optional()
    .meta({
      description:
        'One of the configured widths (`ASSET_IMAGE_WIDTHS`). At or above the image’s ' +
        'own width serves the image’s width — never an upscale.',
    }),
  f: z
    .string()
    .optional()
    .meta({
      description:
        'One of `webp`, `avif`, `jpeg`, `png`. Absent keeps the original’s format; a ' +
        'GIF becomes `png`.',
    }),
})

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
 * The message names every width, so the person reading it can fix the URL
 * without going to look for the configuration.
 */
export function parseVariantQuery(raw: unknown, widths: number[]): VariantRequest {
  const parsed = variantQuerySchema.safeParse(raw)
  const data = parsed.success ? parsed.data : {}
  const w = data.w === undefined || data.w === '' ? null : Number(data.w)
  if (w !== null && !widths.includes(w)) {
    throw new FieldValidationException({ w: `Use one of: ${widths.join(', ')}.` }, COULD_NOT_READ)
  }
  const f = data.f === undefined || data.f === '' ? null : data.f
  if (f !== null && !(VARIANT_FORMATS as readonly string[]).includes(f)) {
    throw new FieldValidationException(
      { f: `Use one of: ${VARIANT_FORMATS.join(', ')}.` },
      COULD_NOT_READ,
    )
  }
  return { width: w, format: f as VariantFormat | null }
}
