import { deepMergeWithFallbacks, isPlainObject } from '../src/documents/merge'

describe('deepMergeWithFallbacks', () => {
  it('takes present fields from the override and missing ones from the base', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks(
      { title: 'Hello', body: 'Text', cta: 'Get started' },
      { title: 'Hallo', body: 'Text DE' },
    )
    expect(merged).toEqual({ title: 'Hallo', body: 'Text DE', cta: 'Get started' })
    expect(fallbacks).toEqual(['cta'])
  })

  it('reports nested fallbacks with dotted paths', () => {
    const { fallbacks } = deepMergeWithFallbacks(
      { hero: { title: 'A', sub: 'B' } },
      { hero: { title: 'A-DE' } },
    )
    expect(fallbacks).toEqual(['hero.sub'])
  })

  it('replaces arrays wholesale rather than merging element by element', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks({ items: ['a', 'b', 'c'] }, { items: ['x'] })
    expect(merged).toEqual({ items: ['x'] })
    expect(fallbacks).toEqual([])
  })

  it('treats an explicit empty string as a translation, not a missing field', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks({ note: 'EN' }, { note: '' })
    expect(merged).toEqual({ note: '' })
    expect(fallbacks).toEqual([])
  })

  it('keeps fields the override adds that the base does not have', () => {
    const { merged } = deepMergeWithFallbacks({ a: 1 }, { a: 1, b: 2 })
    expect(merged).toEqual({ a: 1, b: 2 })
  })

  it('treats null in the override as a deliberate value', () => {
    // The same argument as the empty string, one step further: a translator
    // blanking a field writes `null`, and falling back over it would make the
    // field impossible to remove in one locale.
    const { merged, fallbacks } = deepMergeWithFallbacks(
      { badge: 'New', hero: { sub: 'B' } },
      { badge: null, hero: { sub: null } },
    )
    expect(merged).toEqual({ badge: null, hero: { sub: null } })
    expect(fallbacks).toEqual([])
  })

  it('falls back for a key the override left explicitly undefined', () => {
    // `in` would say the key is present; only the value can decide, because a
    // JSON body cannot carry `undefined` and an object built in code can.
    const { merged, fallbacks } = deepMergeWithFallbacks(
      { cta: 'Get started' },
      { cta: undefined },
    )
    expect(merged).toEqual({ cta: 'Get started' })
    expect(fallbacks).toEqual(['cta'])
  })

  it('descends as deep as the objects go', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks(
      { a: { b: { c: { d: 'EN', e: 'EN' } } } },
      { a: { b: { c: { d: 'DE' } } } },
    )
    expect(merged).toEqual({ a: { b: { c: { d: 'DE', e: 'EN' } } } })
    expect(fallbacks).toEqual(['a.b.c.e'])
  })

  it('reports the whole subtree once when the override omits an object entirely', () => {
    // One path per field the caller asked about, not one per leaf underneath a
    // branch nobody translated — `hero` is the field that is missing.
    const { merged, fallbacks } = deepMergeWithFallbacks(
      { hero: { title: 'A', sub: 'B' }, cta: 'C' },
      { cta: 'C-DE' },
    )
    expect(merged).toEqual({ hero: { title: 'A', sub: 'B' }, cta: 'C-DE' })
    expect(fallbacks).toEqual(['hero'])
  })

  it('replaces rather than merges when the two sides disagree about the shape', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks(
      { hero: { title: 'A' }, list: ['a'] },
      { hero: 'just a string', list: { n: 1 } },
    )
    expect(merged).toEqual({ hero: 'just a string', list: { n: 1 } })
    expect(fallbacks).toEqual([])
  })

  it('handles empty objects on either side', () => {
    expect(deepMergeWithFallbacks({}, {})).toEqual({ merged: {}, fallbacks: [] })
    expect(deepMergeWithFallbacks({ a: 1 }, {})).toEqual({ merged: { a: 1 }, fallbacks: ['a'] })
    expect(deepMergeWithFallbacks({}, { a: 1 })).toEqual({ merged: { a: 1 }, fallbacks: [] })
    expect(deepMergeWithFallbacks({ a: {} }, { a: {} })).toEqual({ merged: { a: {} }, fallbacks: [] })
  })

  it('merges non-objects by taking the override unless it is absent', () => {
    expect(deepMergeWithFallbacks('# EN', '# DE')).toEqual({ merged: '# DE', fallbacks: [] })
    expect(deepMergeWithFallbacks('# EN', undefined)).toEqual({ merged: '# EN', fallbacks: [] })
  })

  it('mutates neither input', () => {
    // The inputs are the `content` of two Mongoose documents; writing through
    // the merge would corrupt whatever the caller does with them next, and a
    // cached version document would carry the other locale's copy forever.
    const base = { hero: { title: 'A', sub: 'B' }, items: ['a', 'b'] }
    const override = { hero: { title: 'A-DE' } }
    const { merged } = deepMergeWithFallbacks(base, override)

    expect(base).toEqual({ hero: { title: 'A', sub: 'B' }, items: ['a', 'b'] })
    expect(override).toEqual({ hero: { title: 'A-DE' } })
    expect(merged).not.toBe(base)
    expect(merged).not.toBe(override)
    expect((merged as { hero: unknown }).hero).not.toBe(base.hero)
  })

  it('prefixes every path with the one it was called under', () => {
    const { fallbacks } = deepMergeWithFallbacks({ a: 1 }, {}, 'hero.inner')
    expect(fallbacks).toEqual(['hero.inner.a'])
  })
})

describe('isPlainObject', () => {
  it('accepts an object literal and nothing else', () => {
    expect(isPlainObject({})).toBe(true)
    expect(isPlainObject({ a: 1 })).toBe(true)
    expect(isPlainObject([])).toBe(false)
    expect(isPlainObject(null)).toBe(false)
    expect(isPlainObject(undefined)).toBe(false)
    expect(isPlainObject('a')).toBe(false)
    expect(isPlainObject(1)).toBe(false)
    expect(isPlainObject(new Date())).toBe(false)
  })
})
