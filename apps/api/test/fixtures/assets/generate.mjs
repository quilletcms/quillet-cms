// Writes every binary fixture the asset suites read. Committed outputs, so a
// test never draws an image at run time; re-run this when one has to change.
// `Buffer` is imported rather than taken off the global: this is the one ESM
// script in the API workspace, and the shared ESLint config only hands the node
// globals to `.ts`, `.js` and `.cjs`.
import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const here = dirname(fileURLToPath(import.meta.url))
const out = (name, bytes) => writeFileSync(join(here, name), bytes)

const solid = (width, height, background) =>
  sharp({ create: { width, height, channels: 3, background } })

// A 2400×1350 PNG: the "2560 is above the image's width" case.
out('wide.png', await solid(2400, 1350, '#3366cc').png().toBuffer())
// A 1×1 PNG for anything that only needs a valid image.
out('pixel.png', await solid(1, 1, '#000000').png().toBuffer())
// 800×600 of noise: the one fixture guaranteed to be large (hundreds of KB), for the cap and quota suites.
const noise = await sharp(randomBytes(800 * 600 * 3), {
  raw: { width: 800, height: 600, channels: 3 },
})
  .jpeg({ quality: 90 })
  .toBuffer()
out('noise.jpg', noise)
// The first 2 KB of it: a header `sharp` reads happily and a decode it cannot
// finish, which is what a half-written photo looks like.
out('truncated.jpg', noise.subarray(0, 2048))
// 10000×6000 = 60 megapixels, over the 50 the upload accepts. A solid colour so
// the fixture is a couple of hundred KB rather than a couple of hundred MB.
out('huge.png', await solid(10_000, 6000, '#112233').png({ compressionLevel: 9 }).toBuffer())
// 800×600 JPEG carrying EXIF that must not survive the upload.
out(
  'photo.jpg',
  await solid(800, 600, '#cc6633')
    .jpeg({ quality: 90 })
    .withExif({ IFD0: { Make: 'Quillet Test Camera', Copyright: 'strip me' } })
    .toBuffer(),
)
// Stored 400×300, EXIF says "rotate 90°": a viewer sees 300×400, and so must the record.
// `withExif`/`withExifMerge` cannot write this one: sharp writes the orientation
// tag itself from the pipeline's own state and overwrites whatever IFD0 said, so
// it comes back as 1. `withMetadata({ orientation })` is the spelling that sets it.
out(
  'rotated.jpg',
  await solid(400, 300, '#33cc66')
    .jpeg({ quality: 90 })
    .withMetadata({ orientation: 6 })
    .toBuffer(),
)

// GIFs by hand: the smallest well-formed frames there are, one and two of them.
const gif = (frames, loop) =>
  Buffer.from([
    0x47,
    0x49,
    0x46,
    0x38,
    0x39,
    0x61,
    0x01,
    0x00,
    0x01,
    0x00,
    0x80,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0xff,
    0xff,
    0xff,
    ...(loop
      ? [
          0x21, 0xff, 0x0b, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03,
          0x01, 0x00, 0x00, 0x00,
        ]
      : []),
    ...frames.flatMap((index) => [
      0x21,
      0xf9,
      0x04,
      0x00,
      0x0a,
      0x00,
      0x00,
      0x00,
      0x2c,
      0x00,
      0x00,
      0x00,
      0x00,
      0x01,
      0x00,
      0x01,
      0x00,
      0x00,
      0x02,
      0x02,
      index === 0 ? 0x44 : 0x4c,
      0x01,
      0x00,
    ]),
    0x3b,
  ])
out('still.gif', gif([0], false))
out('animated.gif', gif([0, 1], true))

// The same two frames as an animated WebP, carrying EXIF. WebP is in the
// stripped set, so §7.3's pass has to reach this one and come back with both
// frames still in it — a still frame would not prove that.
out(
  'animated.webp',
  await sharp(gif([0, 1], true), { animated: true })
    .webp({ quality: 90 })
    .withExif({ IFD0: { Make: 'Quillet Test Camera', Copyright: 'strip me' } })
    .toBuffer(),
)
// The same animation again, tagged "rotate 90°". `sharp` cannot rotate a
// multi-page image at all — the strip pass throws on this one — so §7.3's pass
// has to stand aside and leave the bytes alone. `withMetadata` is the spelling
// that writes the orientation tag, as it is for `rotated.jpg`.
out(
  'animated-rotated.webp',
  await sharp(gif([0, 1], true), { animated: true })
    .webp({ quality: 90 })
    .withMetadata({ orientation: 6 })
    .toBuffer(),
)

out(
  'sample.pdf',
  Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  ),
)
// An executable renamed as an image: `MZ` is what the sniffer sees.
out('renamed.png', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(126, 0)]))
// No signature at all.
out('unknown.bin', Buffer.alloc(64, 0x7a))
out(
  'clean.svg',
  Buffer.from(
    '<?xml version="1.0"?>\n<!-- a logo -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#36c"/></svg>\n',
  ),
)
out(
  'scripted.svg',
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>\n'),
)
