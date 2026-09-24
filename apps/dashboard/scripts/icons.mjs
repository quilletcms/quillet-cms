/**
 * Writes every fixed rendering of the Quillet mark that `public/` ships, from
 * the numbers in `src/components/brand/mark.ts`:
 *
 *     npm run icons -w apps/dashboard
 *
 *   favicon.svg           the mark itself, which is what every current browser takes
 *   favicon.ico           16, 32 and 48 px, for everything older and for the address bar
 *   apple-touch-icon.png  180 px, full-bleed, because iOS masks its own corners
 *   icon-192.png          the manifest's small launcher icon
 *   icon-512.png          the manifest's large one, and what a splash screen scales
 *
 * Its output is committed, so nothing has to run this to have a favicon — Vite
 * copies `public/` to the root of `dist` and the files are simply there. Run it
 * when a number in `mark.ts` changes, and commit what it writes.
 *
 * Not wired into `npm run build` on purpose: it redraws five small files that
 * change about as often as the company name, and a rasteriser on the critical
 * path of every build would be paid for daily to be used once. Forgetting to
 * run it is caught instead — `test/brand.test.tsx` compares the nib the
 * component draws against the nib in the committed `favicon.svg`, and both come
 * from `mark.ts`, so a shape that moved without being redrawn fails the suite
 * rather than shipping as a stale icon.
 *
 * Node reads the TypeScript module directly — type stripping, no build step —
 * so the numbers have exactly one home.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { MARK, markSvg } from '../src/components/brand/mark.ts'

const PUBLIC_DIR = join(import.meta.dirname, '..', 'public')

/** The sizes an ICO carries, smallest first: a tab, a bookmark, a shortcut. */
const ICO_SIZES = [16, 32, 48]

/** What iOS draws at, before it rounds the corners itself. */
const APPLE_SIZE = 180

const svg = `${markSvg()}\n`

/**
 * The same mark with square corners, and the only place anything departs from
 * `markSvg()`.
 *
 * iOS applies its own rounded mask to the touch icon. A tile with corners of
 * its own inside that mask is a smaller icon with a halo of whatever the home
 * screen happens to be behind it, so the gradient runs edge to edge instead and
 * the system's mask supplies the shape.
 */
const fullBleedSvg = svg.replace(`rx="${MARK.tileRadius}"`, 'rx="0"')

/** One PNG of the mark at `size` pixels square. */
async function png(source, size) {
  return await sharp(Buffer.from(source)).resize(size, size).png({ compressionLevel: 9 }).toBuffer()
}

/**
 * An ICO holding PNGs rather than the format's own bitmaps, which every browser
 * still asking for `/favicon.ico` has understood since Windows Vista. Written
 * here rather than taken from a package: the container is a six-byte header, a
 * sixteen-byte row per image and then the images, and `sharp` has already done
 * the part that is actually hard.
 */
function ico(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // an icon, not a cursor
  header.writeUInt16LE(images.length, 4)

  let offset = header.length + images.length * 16
  const entries = []
  for (const image of images) {
    const entry = Buffer.alloc(16)
    // A side is one byte, so 256 is written as 0 — the format's way of saying
    // "the largest size there is". Nothing here is that big, but the rule is
    // the format's and not this script's.
    entry[0] = image.size === 256 ? 0 : image.size
    entry[1] = image.size === 256 ? 0 : image.size
    entry[2] = 0 // palette colours: none, this is truecolour
    entry[3] = 0 // reserved
    entry.writeUInt16LE(1, 4) // colour planes
    entry.writeUInt16LE(32, 6) // bits per pixel
    entry.writeUInt32LE(image.png.length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += image.png.length
    entries.push(entry)
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)])
}

function out(name, contents) {
  writeFileSync(join(PUBLIC_DIR, name), contents)
  const size = typeof contents === 'string' ? Buffer.byteLength(contents) : contents.length
  process.stdout.write(`${name.padEnd(24)} ${size} bytes\n`)
}

out('favicon.svg', svg)
out(
  'favicon.ico',
  ico(await Promise.all(ICO_SIZES.map(async (size) => ({ size, png: await png(svg, size) })))),
)
out('apple-touch-icon.png', await png(fullBleedSvg, APPLE_SIZE))
out('icon-192.png', await png(svg, 192))
out('icon-512.png', await png(svg, 512))
