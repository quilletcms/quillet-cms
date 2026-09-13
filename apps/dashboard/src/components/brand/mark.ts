/**
 * The Quillet mark, as numbers.
 *
 * One nib on a rounded tile. The tile is what makes it legible at 16 px in a
 * browser tab — a bare glyph that small is a smudge — and the nib is the only
 * thing inside it, because anything else disappears at the same size.
 *
 * The shape lives here rather than in the SVG files because there are five of
 * those: `favicon.svg`, an ICO, an Apple touch icon and two manifest icons are
 * all written by `scripts/make-icons.ts` from these constants, and
 * `logo.tsx` draws the same numbers for the screen. A logo that is a
 * different shape in the tab and in the sidebar is two logos.
 *
 * The design space is 24×24, the same box every Lucide icon in the dashboard
 * is drawn in, so the mark sits on the same optical grid as the rest of the
 * chrome.
 */

/** The side of the design space every coordinate below is in. */
export const MARK_SIZE = 24

/** The tile's corner radius — a quarter of its side, matching `--radius-xl`. */
export const TILE_RADIUS = 6

/**
 * The nib: a lens, which is the overlap of two circles of `NIB_RADIUS` whose
 * arcs meet at the tip and the shoulder.
 *
 * Expressed as a path for the browser and as two circles for the rasteriser —
 * `make-icons.ts` derives the centres from these three constants rather than
 * carrying its own copy, so the two can only agree.
 */
export const NIB_RADIUS = 10
export const NIB_TIP = { x: 6, y: 18 } as const
export const NIB_SHOULDER = { x: 18, y: 6 } as const
export const NIB_PATH = `M${NIB_TIP.x} ${NIB_TIP.y}A${NIB_RADIUS} ${NIB_RADIUS} 0 0 1 ${NIB_SHOULDER.x} ${NIB_SHOULDER.y}A${NIB_RADIUS} ${NIB_RADIUS} 0 0 1 ${NIB_TIP.x} ${NIB_TIP.y}Z`

/**
 * The slit, cut from the tip towards the vent. Its round cap overruns the nib
 * near the tip, which is what splits the point into the two tines a nib has;
 * outside the nib it is tile-coloured on a tile, so the overrun is invisible.
 */
export const SLIT = { x1: 7.6, y1: 16.4, x2: 11.1, y2: 12.9, width: 1.6 } as const

/** The vent hole the slit runs into. */
export const VENT = { x: 12, y: 12, r: 1.7 } as const

/**
 * The two colours the mark is made of, for the files that cannot read a CSS
 * variable: a favicon is loaded outside the document and an ICO has no
 * stylesheet at all. `--brand` and `--brand-foreground` in `styles.css` are
 * these same two colours, written in oklch; `logo.tsx` uses the variables so a
 * change to the palette reaches the screen, and a change here has to be made
 * in both places and the icons regenerated.
 *
 * White rather than `--background`'s near-white: at 16 px the nib is four
 * pixels across and every hundredth of contrast against the tile counts.
 */
export const BRAND_HEX = '#555de3'
export const PAPER_HEX = '#ffffff'
