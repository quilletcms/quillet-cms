import { deliveredFilename, extensionFor, normaliseAssetName } from '../src/assets/asset-name'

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

/**
 * Which of the two names the bytes go out under (§6.1).
 *
 * `name` is editable and the delivery answer is `immutable` for a year under a
 * tag that is the sha256 of the bytes — so a rename can never reach a cache
 * that already holds the URL, and the mutable field has no business inside
 * that answer.
 */
describe('deliveredFilename', () => {
  it('serves the upload’s own filename, whatever the display name became', () => {
    expect(deliveredFilename({ filename: 'hero.jpg', name: 'Spring campaign hero' })).toBe(
      'hero.jpg',
    )
  })

  it('falls back to the display name for a row written before the field existed', () => {
    expect(deliveredFilename({ filename: null, name: 'hero.jpg' })).toBe('hero.jpg')
    expect(deliveredFilename({ name: 'hero.jpg' })).toBe('hero.jpg')
  })
})
