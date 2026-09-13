/**
 * Draws every raster the dashboard's `public/` folder ships, from the numbers
 * in `src/components/brand/mark.ts`.
 *
 *     node --experimental-strip-types scripts/make-icons.ts
 *
 * Its output is committed, so nothing has to run this to have a favicon — Vite
 * copies `public/` to the root of `dist` and the files are simply there. Run it
 * when the mark changes, and commit what it writes.
 *
 * Not wired into `npm run build` on purpose: it redraws five small files that
 * change about as often as the company name, and a rasteriser on the critical
 * path of every build would be paid for daily to be used once. Forgetting to
 * run it is caught instead — `test/brand.test.tsx` compares the path the
 * component draws against the path in the committed `favicon.svg`, and both
 * come from `mark.ts`, so a shape that moved without being regenerated fails
 * the suite rather than shipping as a stale icon.
 *
 * It draws the shapes itself rather than rasterising the SVG. The mark is a
 * rounded rectangle, two circles, a capsule and a disc — every one of them a
 * distance function four lines long — so sampling those directly costs a page
 * of arithmetic, while rasterising SVG costs a native dependency, a
 * `postinstall`, and a build that breaks on a machine it was not installed on.
 *
 * Edges are 8×8 supersampled: each pixel counts how many of its 64 samples land
 * on the tile and how many on the nib, which gives the coverage its alpha and
 * the mix of the two colours its RGB. That is ordinary straight-alpha
 * antialiasing, and at 16 px it is the difference between a nib and a smudge.
 */
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BRAND_HEX,
  MARK_SIZE,
  NIB_RADIUS,
  NIB_SHOULDER,
  NIB_TIP,
  PAPER_HEX,
  SLIT,
  TILE_RADIUS,
  VENT,
} from '../src/components/brand/mark.ts'

const PUBLIC_DIR = join(import.meta.dirname, '..', 'public')

/** Samples per pixel along each axis. */
const SUPERSAMPLE = 8

type Rgb = [number, number, number]

function rgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

const BRAND = rgb(BRAND_HEX)
const PAPER = rgb(PAPER_HEX)

/**
 * The nib as two circles.
 *
 * A lens is the overlap of two discs whose boundaries cross at the lens's two
 * points, so the centres sit on the perpendicular bisector of the tip-to-
 * shoulder chord, one on each side, `sqrt(r² - half²)` away from its middle.
 */
function nibCentres(): [Rgb2, Rgb2] {
  const mx = (NIB_TIP.x + NIB_SHOULDER.x) / 2
  const my = (NIB_TIP.y + NIB_SHOULDER.y) / 2
  const dx = NIB_SHOULDER.x - NIB_TIP.x
  const dy = NIB_SHOULDER.y - NIB_TIP.y
  const chord = Math.hypot(dx, dy)
  const offset = Math.sqrt(NIB_RADIUS * NIB_RADIUS - (chord / 2) ** 2)
  // The chord's unit normal.
  const nx = -dy / chord
  const ny = dx / chord
  return [
    [mx + nx * offset, my + ny * offset],
    [mx - nx * offset, my - ny * offset],
  ]
}

type Rgb2 = [number, number]
const [NIB_A, NIB_B] = nibCentres()

function insideRoundedSquare(x: number, y: number, side: number, radius: number): boolean {
  // The rounded box's signed distance, by the usual trick: fold the point into
  // one quadrant, measure from the corner circle's centre. `max(q, 0)` is what
  // makes a point beside the shape measure against the nearest edge rather than
  // against the corner, and the `min(..., 0)` term is the inside, where the
  // distance is the smaller of the two gaps rather than a diagonal.
  const qx = Math.abs(x - side / 2) - (side / 2 - radius)
  const qy = Math.abs(y - side / 2) - (side / 2 - radius)
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
  const inside = Math.min(Math.max(qx, qy), 0)
  return outside + inside - radius <= 0
}

function insideNib(x: number, y: number): boolean {
  return (
    Math.hypot(x - NIB_A[0], y - NIB_A[1]) <= NIB_RADIUS &&
    Math.hypot(x - NIB_B[0], y - NIB_B[1]) <= NIB_RADIUS
  )
}

function insideSlit(x: number, y: number): boolean {
  // A capsule: the set of points within half the stroke width of the segment.
  const dx = SLIT.x2 - SLIT.x1
  const dy = SLIT.y2 - SLIT.y1
  const t = Math.max(
    0,
    Math.min(1, ((x - SLIT.x1) * dx + (y - SLIT.y1) * dy) / (dx * dx + dy * dy)),
  )
  return Math.hypot(x - (SLIT.x1 + t * dx), y - (SLIT.y1 + t * dy)) <= SLIT.width / 2
}

function insideVent(x: number, y: number): boolean {
  return Math.hypot(x - VENT.x, y - VENT.y) <= VENT.r
}

/** What one sample of the design space is: the tile, the nib, or nothing. */
function sample(x: number, y: number, fullBleed: boolean): Rgb | null {
  if (!fullBleed && !insideRoundedSquare(x, y, MARK_SIZE, TILE_RADIUS)) return null
  if (insideNib(x, y) && !insideSlit(x, y) && !insideVent(x, y)) return PAPER
  return BRAND
}

/** RGBA bytes for the mark drawn at `size` pixels square. */
function render(size: number, fullBleed: boolean): Uint8Array {
  const pixels = new Uint8Array(size * size * 4)
  const scale = MARK_SIZE / size
  const step = scale / SUPERSAMPLE
  const samples = SUPERSAMPLE * SUPERSAMPLE

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let brand = 0
      let paper = 0
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const x = (px * SUPERSAMPLE + sx + 0.5) * step
          const y = (py * SUPERSAMPLE + sy + 0.5) * step
          const hit = sample(x, y, fullBleed)
          if (hit === PAPER) paper++
          else if (hit === BRAND) brand++
        }
      }
      const covered = brand + paper
      const at = (py * size + px) * 4
      if (covered === 0) continue
      for (let channel = 0; channel < 3; channel++) {
        pixels[at + channel] = Math.round(
          (BRAND[channel] * brand + PAPER[channel] * paper) / covered,
        )
      }
      pixels[at + 3] = Math.round((covered / samples) * 255)
    }
  }
  return pixels
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Buffer): number {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** An 8-bit RGBA PNG, every scanline filtered with `None`. */
function png(size: number, pixels: Uint8Array): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // colour type: truecolour with alpha
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    Buffer.from(pixels.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * An ICO holding PNGs rather than the format's own bitmaps, which every
 * browser still asking for `/favicon.ico` has understood since Windows Vista.
 */
function ico(images: { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // an icon, not a cursor
  header.writeUInt16LE(images.length, 4)
  let offset = 6 + images.length * 16
  const entries: Buffer[] = []
  for (const image of images) {
    const entry = Buffer.alloc(16)
    entry[0] = image.size === 256 ? 0 : image.size
    entry[1] = image.size === 256 ? 0 : image.size
    entry.writeUInt16LE(1, 4) // colour planes
    entry.writeUInt16LE(32, 6) // bits per pixel
    entry.writeUInt32LE(image.png.length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += image.png.length
    entries.push(entry)
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)])
}

function svg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MARK_SIZE} ${MARK_SIZE}" width="${MARK_SIZE}" height="${MARK_SIZE}">
  <title>Quillet</title>
  <rect width="${MARK_SIZE}" height="${MARK_SIZE}" rx="${TILE_RADIUS}" fill="${BRAND_HEX}"/>
  <path d="M${NIB_TIP.x} ${NIB_TIP.y}A${NIB_RADIUS} ${NIB_RADIUS} 0 0 1 ${NIB_SHOULDER.x} ${NIB_SHOULDER.y}A${NIB_RADIUS} ${NIB_RADIUS} 0 0 1 ${NIB_TIP.x} ${NIB_TIP.y}Z" fill="${PAPER_HEX}"/>
  <path d="M${SLIT.x1} ${SLIT.y1}L${SLIT.x2} ${SLIT.y2}" stroke="${BRAND_HEX}" stroke-width="${SLIT.width}" stroke-linecap="round"/>
  <circle cx="${VENT.x}" cy="${VENT.y}" r="${VENT.r}" fill="${BRAND_HEX}"/>
</svg>
`
}

function out(name: string, contents: Buffer | string): void {
  writeFileSync(join(PUBLIC_DIR, name), contents)
  const size = typeof contents === 'string' ? Buffer.byteLength(contents) : contents.length
  process.stdout.write(`${name.padEnd(24)} ${size} bytes\n`)
}

const tile = (size: number) => png(size, render(size, false))

out('favicon.svg', svg())
out('favicon.ico', ico([16, 32, 48].map((size) => ({ size, png: tile(size) }))))
// Full-bleed: iOS draws its own rounded mask over this one, and a tile with
// corners of its own inside that mask is a smaller icon with a halo.
out('apple-touch-icon.png', png(180, render(180, true)))
out('icon-192.png', tile(192))
out('icon-512.png', tile(512))
