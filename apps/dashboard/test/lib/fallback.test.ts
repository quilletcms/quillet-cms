import { describe, expect, it } from 'vitest'
import { fallbackPaths } from '@/lib/fallback'

describe('fallbackPaths', () => {
  it('lists fields the locale lacks, dotted', () => {
    expect(
      fallbackPaths(
        { title: 'A', hero: { sub: 'B', cta: 'C' } },
        { title: 'X', hero: { sub: 'Y' } },
      ),
    ).toEqual(['hero.cta'])
  })

  it('treats null and empty string as present', () => {
    expect(fallbackPaths({ a: 'x', b: 'y' }, { a: null, b: '' })).toEqual([])
  })

  it('treats a missing array as one path', () => {
    expect(fallbackPaths({ items: [1, 2] }, {})).toEqual(['items'])
  })

  it('returns every path when the locale content is empty', () => {
    expect(fallbackPaths({ a: 1, b: { c: 2 } }, {})).toEqual(['a', 'b'])
  })

  it('returns nothing for non-object content', () => {
    expect(fallbackPaths('# md', '# de-DE')).toEqual([])
  })
})
