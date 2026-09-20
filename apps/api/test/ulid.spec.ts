import { isUlid, newUlid, ULID_PATTERN } from '../src/common/ulid'

describe('ulid', () => {
  it('is 26 upper-case Crockford base32 characters', () => {
    for (let i = 0; i < 100; i++) {
      const id = newUlid()
      expect(id).toHaveLength(26)
      expect(id).toMatch(ULID_PATTERN)
      expect(id).toBe(id.toUpperCase())
    }
  })

  it('sorts by the millisecond it was made in, whatever the random half says', () => {
    // Two ids one millisecond apart, a thousand times: the later one always
    // sorts after the earlier one, which is what makes `_id` the listing keyset.
    const base = Date.parse('2026-09-12T09:14:05.000Z')
    for (let i = 0; i < 1000; i++) {
      const earlier = newUlid(base + i)
      const later = newUlid(base + i + 1)
      expect(earlier < later).toBe(true)
    }
  })

  it('carries the timestamp in its first ten characters', () => {
    // 2026-09-12T09:14:05.000Z is 1789204445000 ms, which is 01M2AEADT8 in
    // Crockford base32 — a vector, so a change to the alphabet cannot pass.
    expect(newUlid(1789204445000).slice(0, 10)).toBe('01M2AEADT8')
  })

  it('never repeats', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 10_000; i++) seen.add(newUlid(1))
    expect(seen.size).toBe(10_000)
  })

  it('recognises only its own grammar', () => {
    expect(isUlid(newUlid())).toBe(true)
    expect(isUlid('01J7QZ3M8T5V9X2K4N6P8R0S2T')).toBe(true)
    expect(isUlid('01j7qz3m8t5v9x2k4n6p8r0s2t')).toBe(false) // lower case
    expect(isUlid('01J7QZ3M8T5V9X2K4N6P8R0S2')).toBe(false) // 25
    expect(isUlid('01J7QZ3M8T5V9X2K4N6P8R0S2TI')).toBe(false) // 27, and I is not in the alphabet
    expect(isUlid('01J7QZ3M8T5V9X2K4N6P8R0S2L')).toBe(false) // L is not either
    expect(isUlid(null)).toBe(false)
    expect(isUlid(42)).toBe(false)
  })
})
