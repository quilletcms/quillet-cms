import { describe, expect, it } from 'vitest'
import { decodeKey, encodeKey } from '@/api/encode'

describe('encodeKey', () => {
  it('leaves a plain slash path alone, so the folders survive', () => {
    expect(encodeKey('docs/guides/intro')).toBe('docs/guides/intro')
  })

  it('encodes everything a segment could otherwise smuggle into the URL', () => {
    expect(encodeKey('a b/ü')).toBe('a%20b/%C3%BC')
    expect(encodeKey('a?b/c#d')).toBe('a%3Fb/c%23d')
  })

  it('encodes a percent, so an already-encoded key cannot be decoded twice', () => {
    expect(encodeKey('a%2Fb')).toBe('a%252Fb')
  })

  it('keeps a single segment a single segment', () => {
    expect(encodeKey('landing')).toBe('landing')
  })
})

describe('decodeKey', () => {
  it('undoes encodeKey', () => {
    for (const key of ['docs/guides/intro', 'a b/ü', 'a%2Fb', 'landing']) {
      expect(decodeKey(encodeKey(key))).toBe(key)
    }
  })
})
