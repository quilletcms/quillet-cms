import { extensionFor, normaliseAssetName } from '../src/assets/asset-name'

describe('asset names', () => {
  it.each([
    ['hero.jpg', 'image/jpeg', 'hero.jpg'],
    ['/tmp/uploads/hero.jpg', 'image/jpeg', 'hero.jpg'],
    ['C:\\Users\\ada\\hero.jpg', 'image/jpeg', 'hero.jpg'],
    ['  spring   sale.png ', 'image/png', 'spring sale.png'],
    ['bad\u0000name\u001f.pdf', 'application/pdf', 'badname.pdf'],
    ['Cafe\u0301.png', 'image/png', 'Café.png'],
    ['', 'image/png', 'upload.png'],
    [undefined, 'application/pdf', 'upload.pdf'],
    ['\u0000\u0001', 'video/mp4', 'upload.mp4'],
    ['x', 'application/x-thing', 'x'],
    [undefined, 'application/x-thing', 'upload'],
  ])('normalises %p (%s) to %p', (raw, mime, expected) => {
    expect(normaliseAssetName(raw, mime)).toBe(expected)
  })

  it('cuts at 200 characters, counting characters rather than bytes', () => {
    expect(normaliseAssetName('é'.repeat(250) + '.png', 'image/png')).toHaveLength(200)
  })

  it.each([
    ['image/jpeg', '.jpg'],
    ['image/svg+xml', '.svg'],
    ['audio/mpeg', '.mp3'],
    ['font/woff2', '.woff2'],
    ['application/x-thing', ''],
  ])('extensionFor(%s) is %p', (mime, ext) => {
    expect(extensionFor(mime)).toBe(ext)
  })
})
