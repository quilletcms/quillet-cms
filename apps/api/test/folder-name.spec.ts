import { MAX_NAME_LENGTH } from '../src/assets/asset-name'
import { normaliseFolderName } from '../src/assets/folders/folder-name'

describe('normaliseFolderName', () => {
  it('trims and collapses whitespace', () => {
    expect(normaliseFolderName('  Brand   logos  ')).toBe('Brand logos')
  })

  it('normalises to NFC, so two spellings of one name are one name', () => {
    // "e" plus a combining acute, against the single precomposed code point.
    const decomposed = 'cafe' + String.fromCharCode(0x0301)
    const precomposed = 'caf' + String.fromCharCode(0x00e9)
    expect(normaliseFolderName(decomposed)).toBe(normaliseFolderName(precomposed))
  })

  it('strips control characters', () => {
    const withNul = 'Bra' + String.fromCharCode(0) + 'nd'
    expect(normaliseFolderName(withNul)).toBe('Brand')
  })

  it('answers null for a name that survives as nothing', () => {
    expect(normaliseFolderName('   ')).toBeNull()
    expect(normaliseFolderName('')).toBeNull()
    expect(normaliseFolderName(String.fromCharCode(0))).toBeNull()
  })

  it('answers null for a name holding a slash, rather than stripping it', () => {
    // A slash would read as a path, and this model has no paths — accepting
    // "brand/logos" as one folder's name makes the tree lie about its shape.
    expect(normaliseFolderName('brand/logos')).toBeNull()
    expect(normaliseFolderName('brand\\logos')).toBeNull()
  })

  it('answers null past the length bound rather than truncating', () => {
    expect(normaliseFolderName('a'.repeat(MAX_NAME_LENGTH))).toBe('a'.repeat(MAX_NAME_LENGTH))
    expect(normaliseFolderName('a'.repeat(MAX_NAME_LENGTH + 1))).toBeNull()
  })
})
