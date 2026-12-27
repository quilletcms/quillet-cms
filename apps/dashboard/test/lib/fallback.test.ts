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

  it('names a plural the locale has not supplied once, as one path', () => {
    const base = { title: 'Cart', items: { one: '{{ count }} item', other: '{{ count }} items' } }
    expect(fallbackPaths(base, { title: 'Кошик' }, new Set(), new Set(['items']))).toEqual([
      'items',
    ])
  })

  it('names nothing under a plural the locale holds, whichever forms the default has', () => {
    const base = { items: { one: '{{ count }} item', other: '{{ count }} items' } }
    const own = { items: { one: 'a', few: 'b', many: 'c', other: 'd' } }
    expect(fallbackPaths(base, own, new Set(), new Set(['items']))).toEqual([])
    // Both locales hold it, the translation with fewer forms than the default:
    // without the whole path the missing form would be listed on its own.
    expect(fallbackPaths(base, { items: { other: 'd' } }, new Set(), new Set(['items']))).toEqual(
      [],
    )
    expect(fallbackPaths(base, { items: { other: 'd' } })).toEqual(['items.one'])
  })
})
