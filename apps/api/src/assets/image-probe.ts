import { randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

/** The most pixels an upload may hold, and the most a variant will ever decode (§5.2, §7.6). */
export const MAX_PIXELS = 50_000_000

/** Two transforms per process at once; the queue in `VariantsService` bounds the rest. */
sharp.concurrency(2)

/** Raster types stored after one orientation-and-strip pass (§7.3). */
const STRIPPED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/tiff'])
/** Raster types a variant can be made of (§7.1); an animated GIF is excluded by the row. */
const VARIANT_SOURCES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
])

export const isStrippable = (mime: string): boolean => STRIPPED.has(mime)
export const isVariantSource = (mime: string): boolean => VARIANT_SOURCES.has(mime)
export const isProbed = (mime: string): boolean =>
  mime.startsWith('image/') && mime !== 'image/svg+xml'

export type Probe =
  | { outcome: 'ok'; width: number; height: number; animated: boolean }
  | { outcome: 'unreadable' }
  | { outcome: 'too-large' }

/**
 * Dimensions as a viewer sees them: EXIF orientation 5–8 swaps the axes.
 *
 * `limitInputPixels: false` here and `MAX_PIXELS` on `stripRaster`, which is
 * where the decode is. With the limit set, `metadata()` *throws* on an
 * over-limit image rather than reporting one, so the `too-large` arm below
 * could never run and a 60-megapixel photo was told it could not be read —
 * where §5.2 step 4 words a sentence about megapixels. Reading a header
 * decodes nothing, so there is nothing here for the limit to guard.
 */
export async function probeImage(path: string): Promise<Probe> {
  let meta: sharp.Metadata
  try {
    meta = await sharp(path, { limitInputPixels: false }).metadata()
  } catch {
    return { outcome: 'unreadable' }
  }
  if (!meta.width || !meta.height) return { outcome: 'unreadable' }
  if (meta.width * meta.height > MAX_PIXELS) return { outcome: 'too-large' }
  const swap = (meta.orientation ?? 1) >= 5
  return {
    outcome: 'ok',
    width: swap ? meta.height : meta.width,
    height: swap ? meta.width : meta.height,
    animated: (meta.pages ?? 1) > 1,
  }
}

/** How many frames a file holds, as `sharp` counts them. */
async function framesOf(path: string): Promise<number> {
  return (await sharp(path, { limitInputPixels: false, animated: true }).metadata()).pages ?? 1
}

/** The EXIF orientation the file declares; 1 when it declares none. */
async function orientationOf(path: string): Promise<number> {
  return (await sharp(path, { limitInputPixels: false }).metadata()).orientation ?? 1
}

/**
 * One pass: orientation applied, every metadata block gone, the same format
 * back (§7.3). Writes beside the input and returns the new path; the caller
 * owns both files.
 *
 * `animated` reads every frame rather than the first, and writes every frame
 * back. Without it an animated WebP or AVIF skipped the pass altogether and
 * kept the metadata §7.3 exists to remove — neither is one of the three things
 * §7.3 names as stored byte for byte. The answer is `null` when the encoder
 * could not write back what it was given: this build's AVIF encoder writes a
 * single page whatever it reads, and a flattened animation is a worse asset
 * than one carrying an EXIF block. The caller then keeps the original bytes.
 * `null` is also the answer when the pass cannot run at all — see the
 * orientation guard below — and never a throw the caller would read as an
 * image it could not decode.
 */
export async function stripRaster(
  path: string,
  mime: string,
  animated = false,
): Promise<string | null> {
  // `sharp` refuses `.rotate()` on a multi-page pipeline outright — "Rotate is
  // not supported for multi-page images" — and only the axis-swapping tags
  // (5–8) ask it to. There is nothing to fall back to: the whole pass is one
  // rotate-and-re-encode, and the frames matter more than the metadata block,
  // exactly as they do for the AVIF case below. So the original stands. It is
  // the same answer as `null` further down and for the same reason; what it
  // must not be is a refusal, which is what the throw became once the caller
  // started catching a `sharp` error as an image it could not read.
  if (animated && (await orientationOf(path)) >= 5) return null
  const out = join(tmpdir(), `quillet-strip-${randomBytes(8).toString('hex')}`)
  const image = sharp(path, { limitInputPixels: MAX_PIXELS, animated }).rotate()
  switch (mime) {
    case 'image/jpeg':
      image.jpeg({ quality: 92, mozjpeg: true })
      break
    case 'image/png':
      image.png()
      break
    case 'image/webp':
      image.webp({ quality: 90 })
      break
    case 'image/avif':
      image.avif({ quality: 60 })
      break
    case 'image/tiff':
      image.tiff()
      break
  }
  await image.toFile(out)
  if (animated && (await framesOf(out)) < (await framesOf(path))) {
    await rm(out, { force: true })
    return null
  }
  return out
}
