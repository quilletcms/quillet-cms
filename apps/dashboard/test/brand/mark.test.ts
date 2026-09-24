import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MARK, MARK_INK, gradientLine, markSvg } from '@/components/brand/mark'

/**
 * `test/fixtures/brand-mark.json` is a byte-for-byte copy of the same file in
 * `quillet-docs`, and both repositories assert their `MARK` against it. That is
 * the whole mechanism keeping the dashboard's logo and the documentation site's
 * logo one shape: neither can move a coordinate without changing the fixture,
 * and changing the fixture fails the other repository's suite until it is
 * copied across.
 */
const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'brand-mark.json'), 'utf8'),
) as typeof MARK

describe('the mark, as numbers', () => {
  it('is the geometry the documentation site draws', () => {
    expect(MARK).toEqual(fixture)
  })

  it('runs the gradient corner to corner at 135°', () => {
    // CSS reads 0° as up and 90° as right, so 135° points down-right, and a
    // square box's projected endpoints land exactly on two opposite corners.
    // Anything else here means the angle was read as an SVG rotation instead.
    expect(gradientLine()).toEqual({ x1: '0', y1: '0', x2: '64', y2: '64' })
  })
})

describe('the mark, as markup', () => {
  const svg = markSvg()

  it('rounds the tile by the fixture radius', () => {
    expect(svg).toContain(`rx="${fixture.tileRadius}"`)
  })

  it('draws the nib the fixture spells', () => {
    expect(svg).toContain(`d="${fixture.nib}"`)
  })

  it('spends both ends of the gradient', () => {
    // The hex pair is the reason `mark.ts` is allowed a colour literal at all:
    // a favicon is fetched with no stylesheet, so the file cannot reach
    // `--brand` and `--brand-2`. If a stop ever silently became one colour,
    // every generated icon would go flat and nothing else would notice.
    expect(svg).toContain(`stop-color="${fixture.gradient.from}"`)
    expect(svg).toContain(`stop-color="${fixture.gradient.to}"`)
  })

  it('cuts the slit with the tile rather than with ink', () => {
    // The slit is stroked with the gradient in the tile's own coordinates, so
    // it picks up the tile's colour at that point and the cut disappears into
    // the nib's background. Painted in `MARK_INK` it would be invisible; given
    // its own flat colour it would be a stripe.
    expect(svg).toContain('stroke="url(#q-grad)"')
    expect(svg).toContain('gradientUnits="userSpaceOnUse"')
    expect(svg).toContain(`stroke="${MARK_INK}"`)
  })

  it('names its gradient where a page shows the mark twice', () => {
    expect(markSvg({ id: 'second' })).toContain('id="second"')
    expect(markSvg({ id: 'second' })).not.toContain('q-grad')
  })
})
