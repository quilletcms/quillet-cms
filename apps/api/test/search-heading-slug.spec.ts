import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { headingSlug, headingSlugs } from '../src/search/heading-slug'

/**
 * The same vector `quillet-js/test/fixtures/heading-slugs.json` asserts, and
 * the same file byte for byte (spec §4.2).
 *
 * The API may not depend on `@quillet/sdk` — the SDK is generated *from* this
 * API's OpenAPI document — so twelve lines of slugging live in both, and this
 * file is the thing that makes the duplication safe rather than merely
 * convenient. A change to the algorithm is a change to the vector, which fails
 * on the other side.
 */
const vector = JSON.parse(
  readFileSync(resolve(__dirname, 'fixtures/heading-slugs.json'), 'utf8'),
) as {
  pairs: { text: string; slug: string }[]
  duplicates: { texts: string[]; slugs: string[] }
}

describe('headingSlug', () => {
  it.each(vector.pairs)('slugs $text', ({ text, slug }) => {
    expect(headingSlug(text)).toBe(slug)
  })

  it('never answers an empty string', () => {
    // A heading of pure punctuation has no slug, and an empty fragment would
    // link to the top of the page rather than to the section.
    expect(headingSlug('—')).toBe('section')
    expect(headingSlug('')).toBe('section')
  })
})

describe('headingSlugs', () => {
  it('suffixes duplicates in document order', () => {
    expect(headingSlugs(vector.duplicates.texts)).toEqual(vector.duplicates.slugs)
  })

  it('counts each base separately, and leaves distinct headings alone', () => {
    expect(headingSlugs(['Setup', 'Usage', 'Setup', 'Usage', 'Usage'])).toEqual([
      'setup',
      'usage',
      'setup-1',
      'usage-1',
      'usage-2',
    ])
  })
})
