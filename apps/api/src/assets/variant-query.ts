import { z } from 'zod'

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
