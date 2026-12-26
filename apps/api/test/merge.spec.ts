import {
  deepMergeWithFallbacks,
  isPlainObject,
  NO_SHARED_PATHS,
  sharedField,
  sharedIn,
} from '../src/documents/merge'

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
    const { merged, fallbacks } = deepMergeWithFallbacks(
      { items: ['a', 'b', 'c'] },
      { items: ['x'] },
    )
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
    const { merged, fallbacks } = deepMergeWithFallbacks({ cta: 'Get started' }, { cta: undefined })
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
    expect(deepMergeWithFallbacks({ a: {} }, { a: {} })).toEqual({
      merged: { a: {} },
      fallbacks: [],
    })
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

  it('carries a literal __proto__ field through as data, and pollutes nothing', () => {
    // `JSON.parse` is the only way to spell this: an object literal's
    // `__proto__` sets the prototype, while the parser stores an ordinary
    // field. A document body arrives from `JSON.parse`, so a field with this
    // name is content somebody wrote and has to survive the merge.
    const override = JSON.parse('{"__proto__":{"x":1},"b":2}') as Record<string, unknown>
    const { merged } = deepMergeWithFallbacks({ b: 1, c: 3 }, override)

    // Still a plain object, so the resolver keeps merging into it.
    expect(isPlainObject(merged)).toBe(true)
    const result = merged as Record<string, unknown>
    expect(Object.hasOwn(result, '__proto__')).toBe(true)
    expect(result['__proto__']).toEqual({ x: 1 })
    expect(result.b).toBe(2)
    expect(result.c).toBe(3)

    // The field went nowhere near the prototype chain, in either direction.
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
    expect((Object.prototype as unknown as { x?: unknown }).x).toBeUndefined()
    expect(({} as { x?: unknown }).x).toBeUndefined()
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

describe('shared paths', () => {
  it('takes the base at a shared path, whatever the override holds', () => {
    const shared = new Set(['sku'])
    expect(
      deepMergeWithFallbacks(
        { sku: 'A-1', name: 'Chair' },
        { sku: 'B-2', name: 'Stuhl' },
        '',
        shared,
      ),
    ).toEqual({ merged: { sku: 'A-1', name: 'Stuhl' }, fallbacks: [] })
  })

  it('does not call a shared path a fallback: it is not untranslated, it is shared', () => {
    const shared = new Set(['sku'])
    expect(
      deepMergeWithFallbacks({ sku: 'A-1', name: 'Chair' }, { name: 'Stuhl' }, '', shared),
    ).toEqual({
      merged: { sku: 'A-1', name: 'Stuhl' },
      fallbacks: [],
    })
    // The same body without the flag *is* a fallback: the difference between
    // "nobody has translated this" and "this is not translated at all".
    expect(deepMergeWithFallbacks({ sku: 'A-1', name: 'Chair' }, { name: 'Stuhl' })).toEqual({
      merged: { sku: 'A-1', name: 'Stuhl' },
      fallbacks: ['sku'],
    })
  })

  it('works at a path inside a group and an embedded component', () => {
    const shared = new Set(['specs.weight', 'cta.href'])
    expect(
      deepMergeWithFallbacks(
        { specs: { weight: '4kg', note: 'EN' }, cta: { label: 'Shop', href: '/shop' } },
        { specs: { weight: '9kg', note: 'DE' }, cta: { label: 'Kaufen', href: '/kaufen' } },
        '',
        shared,
      ),
    ).toEqual({
      merged: { specs: { weight: '4kg', note: 'DE' }, cta: { label: 'Kaufen', href: '/shop' } },
      fallbacks: [],
    })
  })

  it('keeps the base\u2019s absence: a shared path the base does not hold is absent', () => {
    expect(deepMergeWithFallbacks({}, { sku: 'B-2' }, '', new Set(['sku']))).toEqual({
      merged: {},
      fallbacks: [],
    })
  })

  it('is inert inside an array, because an array merges whole (\u00a75)', () => {
    // `sections.*.sku` is never in the set — `sharedPathsOf` drops wildcards —
    // and a path that names the array itself replaces the whole thing.
    expect(
      deepMergeWithFallbacks(
        { sections: [{ sku: 'A-1' }] },
        { sections: [{ sku: 'B-2' }, { sku: 'C-3' }] },
        '',
        new Set(['sections.0.sku']),
      ),
    ).toEqual({ merged: { sections: [{ sku: 'B-2' }, { sku: 'C-3' }] }, fallbacks: [] })
  })

  it('takes a whole object from the base at a shared pointer path', () => {
    // A `link`, an `image` and an `x-quillet.ref` are each *one* path whose
    // value is an object — the only shared paths that are not scalars — so the
    // base wins the whole of it rather than field by field. Merged, this would
    // be the base's `href` under the translation's `label`.
    expect(
      deepMergeWithFallbacks(
        { more: { label: 'Shop', href: 'https://shop.test' } },
        { more: { label: 'Kaufen' } },
        '',
        new Set(['more']),
      ),
    ).toEqual({
      merged: { more: { label: 'Shop', href: 'https://shop.test' } },
      fallbacks: [],
    })
  })

  it('names the paths an override holds that it may not', () => {
    expect(sharedIn({ sku: 'B-2', name: 'Stuhl' }, new Set(['sku']))).toEqual(['sku'])
    expect(sharedIn({ specs: { weight: '9kg' } }, new Set(['specs.weight']))).toEqual([
      'specs.weight',
    ])
    expect(sharedIn({ name: 'Stuhl' }, new Set(['sku']))).toEqual([])
    // A blank is a value a translator chose, so it is still a refusal.
    expect(sharedIn({ sku: '' }, new Set(['sku']))).toEqual(['sku'])
  })

  it('words the refusal with the locale to go and fix it in', () => {
    expect(sharedField('en-US')).toBe('This field is shared across locales; edit it in `en-US`.')
  })
})

describe('whole paths', () => {
  const whole = new Set(['items'])
  const base = { title: 'Cart', items: { one: '{{ count }} item', other: '{{ count }} items' } }

  it('takes the base whole at a whole path the override leaves out, named once', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks(
      base,
      { title: 'Кошик' },
      '',
      NO_SHARED_PATHS,
      whole,
    )
    expect((merged as typeof base).items).toEqual(base.items)
    expect(fallbacks).toEqual(['items'])
  })

  it('takes the override whole at a whole path it holds, with nothing of the base in it', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks(
      base,
      { items: { one: 'a', few: 'b', many: 'c', other: 'd' } },
      '',
      NO_SHARED_PATHS,
      whole,
    )
    expect(Object.keys((merged as { items: object }).items)).toEqual([
      'one',
      'few',
      'many',
      'other',
    ])
    expect((merged as typeof base).items).toEqual({ one: 'a', few: 'b', many: 'c', other: 'd' })
    expect(fallbacks).toEqual(['title'])
  })

  it('never mixes the base’s forms into the override’s, even where the base has more', () => {
    const arabic = {
      items: { zero: 'z', one: 'o', two: 't', few: 'f', many: 'm', other: 'x' },
    }
    const { merged, fallbacks } = deepMergeWithFallbacks(
      arabic,
      { items: { one: '{{ count }} item', other: '{{ count }} items' } },
      '',
      NO_SHARED_PATHS,
      whole,
    )
    expect(merged).toEqual({ items: { one: '{{ count }} item', other: '{{ count }} items' } })
    expect(fallbacks).toEqual([])
  })

  it('keeps the override whole where it holds fewer forms than the base, recording no fallback', () => {
    expect(
      deepMergeWithFallbacks(base, { items: { other: 'd' } }, '', NO_SHARED_PATHS, whole),
    ).toEqual({ merged: { title: 'Cart', items: { other: 'd' } }, fallbacks: ['title'] })
  })

  it('works at a whole path inside a group', () => {
    expect(
      deepMergeWithFallbacks(
        { cart: { title: 'Cart', items: { one: 'a', other: 'b' } } },
        { cart: { title: 'Кошик', items: { other: 'd' } } },
        '',
        NO_SHARED_PATHS,
        new Set(['cart.items']),
      ),
    ).toEqual({ merged: { cart: { title: 'Кошик', items: { other: 'd' } } }, fallbacks: [] })
  })

  it('without the path, merges the two objects form by form, as before', () => {
    // An object the override omits entirely was already one fallback path:
    // the difference is only ever in an object both bodies hold.
    expect(
      deepMergeWithFallbacks(base, { title: 'Кошик' }, '', NO_SHARED_PATHS, new Set()),
    ).toEqual({ merged: { title: 'Кошик', items: base.items }, fallbacks: ['items'] })
    expect(
      deepMergeWithFallbacks(base, { items: { other: 'd' } }, '', NO_SHARED_PATHS, new Set()),
    ).toEqual({
      merged: { title: 'Cart', items: { one: '{{ count }} item', other: 'd' } },
      fallbacks: ['title', 'items.one'],
    })
  })

  it('lets a shared path win over a whole one', () => {
    expect(
      deepMergeWithFallbacks(
        base,
        { items: { one: 'a', other: 'b' } },
        '',
        new Set(['items']),
        whole,
      ),
    ).toEqual({ merged: base, fallbacks: ['title'] })
  })
})
