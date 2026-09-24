/**
 * The Quillet mark: a Q whose tail is a quill nib, white on a gradient tile.
 *
 * Every rendering of the mark — `logo.tsx` for the screen, and `favicon.svg`,
 * the ICO, the Apple touch icon and the two manifest icons that
 * `scripts/icons.mjs` writes for the browser — comes out of these numbers, so
 * the dashboard's logo and its tab icon cannot be two different shapes.
 *
 * The numbers are also the documentation site's. `quillet-docs` carries the
 * same module at `lib/brand/mark.ts`, and both repositories assert against the
 * same `test/fixtures/brand-mark.json`, so neither can drift by a pixel
 * without a failing test saying so.
 *
 * The design space is 64×64 rather than the 24×24 every Lucide icon in the
 * chrome is drawn in: the ring, the nib and the slit that cuts it need the
 * room, and the component scales the box down to whatever `size-*` the caller
 * asks for.
 *
 * The colours are spelled as hex literals because the mark has to travel to
 * places that have never heard of a CSS variable — a favicon is fetched with
 * no stylesheet, and an ICO has no stylesheet at all. `--brand` and
 * `--brand-2` in `styles.css` are the same two values to the byte, so the
 * tile in the sidebar and the tile in the browser tab are one colour pair;
 * this file is where they are decided and that one is the copy.
 */
export const MARK = {
  size: 64,
  tileRadius: 16,
  gradient: { from: '#5559E6', to: '#22B8D6', angle: 135 },
  ring: { cx: 30, cy: 29, r: 15, stroke: 7 },
  nib: 'M36 39 L44 33 L52 53 Z',
  slit: { x1: 44.5, y1: 41, x2: 48.5, y2: 49, width: 1.8 },
} as const

/**
 * The mark's ink. Not part of `MARK` — the shared fixture holds the geometry
 * the two repositories must agree on, and white is not a number to drift on —
 * but it lives here beside the two colours it is drawn against.
 *
 * White rather than `--background`'s near-white: at 16 px the nib is a few
 * pixels across and every hundredth of contrast against the tile counts.
 */
export const MARK_INK = '#ffffff'

/** Trim the float noise a rotation leaves behind: `0.5000000000000001` → `0.5`. */
function round(n: number): string {
  return String(Number(n.toFixed(4)))
}

/**
 * The gradient's two endpoints in the box's own coordinates, from
 * `MARK.gradient.angle` read the CSS way: 0° points up, 90° right, so 135°
 * runs top-left to bottom-right. The line is scaled the way CSS scales it —
 * its ends are where the box's corners project onto it — so for a square tile
 * at 135° they land exactly on the two corners.
 */
export function gradientLine(
  width: number = MARK.size,
  height: number = width,
  angle: number = MARK.gradient.angle,
) {
  const rad = (angle * Math.PI) / 180
  const dx = Math.sin(rad)
  const dy = -Math.cos(rad)
  const length = Math.abs(width * dx) + Math.abs(height * dy)
  const cx = width / 2
  const cy = height / 2
  return {
    x1: round(cx - (dx * length) / 2),
    y1: round(cy - (dy * length) / 2),
    x2: round(cx + (dx * length) / 2),
    y2: round(cy + (dy * length) / 2),
  }
}

/**
 * The whole mark as standalone `<svg>` markup, for the files that cannot
 * import React: `public/favicon.svg`, and the rasters `scripts/icons.mjs`
 * renders from it.
 *
 * The gradient is declared in user space rather than over each shape's
 * bounding box on purpose — the slit is stroked with the same gradient, and
 * only a shared coordinate space makes it pick up the tile's colour *at that
 * point*, so the cut disappears into the nib's background instead of drawing a
 * line of its own.
 */
export function markSvg(opts: { id?: string } = {}): string {
  const id = opts.id ?? 'q-grad'
  const { size, tileRadius, gradient, ring, nib, slit } = MARK
  const line = gradientLine()
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `<defs>`,
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${line.x1}" y1="${line.y1}" x2="${line.x2}" y2="${line.y2}">`,
    `<stop offset="0" stop-color="${gradient.from}"/>`,
    `<stop offset="1" stop-color="${gradient.to}"/>`,
    `</linearGradient>`,
    `</defs>`,
    `<rect width="${size}" height="${size}" rx="${tileRadius}" fill="url(#${id})"/>`,
    `<circle cx="${ring.cx}" cy="${ring.cy}" r="${ring.r}" fill="none" stroke="${MARK_INK}" stroke-width="${ring.stroke}"/>`,
    `<path d="${nib}" fill="${MARK_INK}"/>`,
    `<line x1="${slit.x1}" y1="${slit.y1}" x2="${slit.x2}" y2="${slit.y2}" stroke="url(#${id})" stroke-width="${slit.width}" stroke-linecap="round"/>`,
    `</svg>`,
  ].join('\n')
}
