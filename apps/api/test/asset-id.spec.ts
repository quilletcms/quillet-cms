import { ASSET_ID_PATTERN, isAssetId, newAssetId } from '../src/assets/asset-id'

describe('asset ids', () => {
  // The grammar, not a uniformity claim: 26 base32 characters hold 130 bits and
  // an id is 128, so the last one carries three and is always drawn from
  // `4aeimquy`. The entropy is the full 128 the spec asks for, and
  // `ASSET_ID_PATTERN` is deliberately a superset — the delivery route has to
  // refuse a bad segment without knowing how ids are minted.
  it('match the id grammar, and never look like anything else', () => {
    for (let n = 0; n < 200; n++) {
      const id = newAssetId()
      expect(id).toMatch(ASSET_ID_PATTERN)
      expect(id).toHaveLength(26)
      // Neither reserved delivery segment nor an ObjectId can be spelled in this alphabet at this length.
      expect(['list', 'content']).not.toContain(id)
      expect(/^[0-9a-f]{24}$/.test(id)).toBe(false)
    }
  })

  it('are random: two ids never collide across a thousand draws', () => {
    expect(new Set(Array.from({ length: 1000 }, newAssetId)).size).toBe(1000)
  })

  it.each([
    ['b7k2m3x4q5w7e5r3t6y2u2i6o4', true],
    // Upper case: the alphabet is lower case, and a URL segment is compared literally.
    ['B7K2M3X4Q5W7E5R3T6Y2U2I6O4', false],
    // One short, one long, and one character outside the alphabet — `0`, `1`,
    // `8` and `9` are not in it, which is what keeps an id unambiguous aloud.
    ['b7k2m3x4q5w7e5r3t6y2u2i6o', false],
    ['b7k2m3x4q5w7e5r3t6y2u2i6o41', false],
    ['b7k2m3x4q5w7e5r3t6y2u2i6o0', false],
    // A 24-hex ObjectId, which is the other id shape this API hands out.
    ['66f1c0b8a1b2c3d4e5f60718', false],
    [42, false],
    [null, false],
  ])('isAssetId(%p) is %s', (value, expected) => {
    expect(isAssetId(value)).toBe(expected)
  })
})
