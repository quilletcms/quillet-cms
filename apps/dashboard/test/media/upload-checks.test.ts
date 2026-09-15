import { describe, expect, it } from 'vitest'
import { overCapMessage, refuseUpload, rowName, UNNAMED } from '@/components/media/upload-checks'

const file = (name: string, type: string, size: number) => {
  const made = new File([new Uint8Array(1)], name, { type })
  Object.defineProperty(made, 'size', { value: size })
  return made
}

describe('refuseUpload', () => {
  it("answers the deployment's cap before the field's own bound", () => {
    const big = file('hero.png', 'image/png', 30_000_000)
    expect(refuseUpload(big, 'hero.png', { cap: 25_000_000, maxBytes: 1_000 })).toBe(
      overCapMessage(25_000_000),
    )
  })

  it("names the field's accept list when the declared type is not on it", () => {
    const pdf = file('terms.pdf', 'application/pdf', 10)
    expect(refuseUpload(pdf, 'terms.pdf', { accept: ['image/png', 'image/jpeg'] })).toBe(
      '"terms.pdf" is not one of: image/png, image/jpeg.',
    )
  })

  it("falls back to the widget's noun when there is no accept list", () => {
    const pdf = file('terms.pdf', 'application/pdf', 10)
    expect(refuseUpload(pdf, 'terms.pdf', { widget: 'image' })).toBe('"terms.pdf" is not an image.')
  })

  it("answers the field's own size bound in the field's own words", () => {
    const png = file('hero.png', 'image/png', 2_000)
    expect(refuseUpload(png, 'hero.png', { maxBytes: 1_000 })).toBe(
      '"hero.png" is 2 KB; this field allows at most 1000 B.',
    )
  })

  it('lets a file with no declared type through rather than guessing about it', () => {
    const blank = file('mystery', '', 10)
    expect(refuseUpload(blank, 'mystery', { accept: ['image/png'], widget: 'image' })).toBeNull()
  })

  it('accepts a family pattern', () => {
    const png = file('hero.png', 'image/png', 10)
    expect(refuseUpload(png, 'hero.png', { accept: ['image/*'] })).toBeNull()
  })
})

describe('rowName', () => {
  it('cleans a name the way §3.1 will', () => {
    expect(rowName(file('  a  b.png ', 'image/png', 1))).toBe('a b.png')
  })

  it('names a file whose own name says nothing', () => {
    expect(rowName(file('  ', 'image/png', 1))).toBe(UNNAMED)
  })
})
