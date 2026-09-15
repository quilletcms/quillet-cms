import { toAssetView, toInlinedAsset, type AssetRow } from '../src/assets/views'

const WIDTHS = [320, 640, 960]

function row(overrides: Partial<AssetRow> = {}): AssetRow {
  return {
    _id: 'a'.repeat(26),
    name: 'hero.jpg',
    mime: 'image/jpeg',
    size: 1024,
    sha256: 'f'.repeat(64),
    width: 1200,
    height: 800,
    animated: false,
    alt: 'A hero',
    visibility: 'public',
    folderId: null,
    createdBy: 'user:1',
    createdAt: new Date('2026-09-14T00:00:00.000Z'),
    updatedAt: new Date('2026-09-14T00:00:00.000Z'),
    ...overrides,
  }
}

describe('toInlinedAsset', () => {
  it('carries the reference, the dimensions and the privacy level', () => {
    const inlined = toInlinedAsset(row(), 'https://cms.test/d/v1/acme/assets/x', WIDTHS)
    expect(inlined.id).toBe('a'.repeat(26))
    expect(inlined.width).toBe(1200)
    expect(inlined.height).toBe(800)
    expect(inlined.visibility).toBe('public')
  })

  it('nulls the width and height of a file that is not an image', () => {
    const inlined = toInlinedAsset(
      row({ mime: 'application/pdf', width: null, height: null }),
      'https://cms.test/d/v1/acme/assets/x',
      WIDTHS,
    )
    expect(inlined.width).toBeNull()
    expect(inlined.height).toBeNull()
    expect(inlined.variants).toBeNull()
  })

  it('keeps every other field when the url is withheld', () => {
    const inlined = toInlinedAsset(row({ visibility: 'private' }), null, WIDTHS)
    expect(inlined.url).toBeNull()
    expect(inlined.visibility).toBe('private')
    expect(inlined.alt).toBe('A hero')
    expect(inlined.width).toBe(1200)
    expect(inlined.variants).toEqual({ widths: WIDTHS, formats: ['webp', 'avif', 'jpeg', 'png'] })
  })
})

describe('toAssetView', () => {
  it('carries the privacy level and a non-null url', () => {
    const view = toAssetView(
      row({ visibility: 'private' }),
      'https://cms.test/x?exp=1&sig=a',
      WIDTHS,
    )
    expect(view.visibility).toBe('private')
    expect(view.url).toBe('https://cms.test/x?exp=1&sig=a')
  })
})
