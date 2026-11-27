import {
  classifyHead,
  decodeCursor,
  encodeCursor,
  metadataDiffers,
  missingRefsOf,
  promotionOrder,
  type HeadFacts,
} from '../src/promotion/compare'

/** One head, with only the fields a test cares about spelled out. */
function head(overrides: Partial<HeadFacts> = {}): HeadFacts {
  return {
    key: 'landing/hero',
    locale: 'en',
    type: 'json',
    title: 'Hero',
    order: 0,
    tags: [],
    searchable: null,
    schemaName: null,
    refs: [],
    version: 1,
    hash: 'a'.repeat(64),
    ...overrides,
  }
}

describe('classifyHead', () => {
  it('calls a key the source has and the target does not added', () => {
    expect(classifyHead(head(), null)).toBe('added')
  })

  it('calls two different bodies changed', () => {
    expect(classifyHead(head(), head({ hash: 'b'.repeat(64), version: 3 }))).toBe('changed')
  })

  it('calls two equal bodies unchanged, whatever their version numbers', () => {
    // The hash decides, never the number: the same body promoted twice is the
    // same body, and the target counts its own versions.
    expect(classifyHead(head({ version: 7 }), head({ version: 3 }))).toBe('unchanged')
  })

  it('calls a key only the target has removed', () => {
    expect(classifyHead(null, head())).toBe('removed')
  })

  it('refuses to classify two absences', () => {
    // Unreachable from the query — a `key@locale` reaches the classifier only
    // because one side holds it — and a silent `unchanged` would be the wrong
    // answer to a bug.
    expect(() => classifyHead(null, null)).toThrow('Nothing to compare')
  })
})

describe('metadataDiffers', () => {
  it('is false for two heads whose metadata agrees', () => {
    expect(metadataDiffers(head(), head())).toBe(false)
  })

  it.each([
    ['title', { title: 'Other' }],
    ['order', { order: 3 }],
    ['tags', { tags: ['x'] }],
    ['searchable', { searchable: false }],
    ['schema', { schemaName: 'hero' }],
  ])('is true when %s differs', (_name, overrides) => {
    expect(metadataDiffers(head(), head(overrides))).toBe(true)
  })

  it('ignores the order tags were written in', () => {
    // `tags` is stored as the caller sent it; two environments holding the same
    // set in a different order are not a metadata difference somebody has to
    // act on.
    expect(metadataDiffers(head({ tags: ['a', 'b'] }), head({ tags: ['b', 'a'] }))).toBe(false)
  })

  it('is false against nothing at all', () => {
    // An `added` row has no target metadata to differ from.
    expect(metadataDiffers(head(), null)).toBe(false)
  })
})

describe('the cursor', () => {
  it('round-trips a key and a locale', () => {
    const cursor = encodeCursor({ key: 'landing/hero', locale: 'de' })
    expect(decodeCursor(cursor)).toEqual({ key: 'landing/hero', locale: 'de' })
  })

  it('round-trips a key with the separator in it', () => {
    // Keys may not contain a `\u0000`, which is why it is the separator — but
    // the test is what says so.
    const cursor = encodeCursor({ key: 'a/b:c@d', locale: 'en' })
    expect(decodeCursor(cursor)).toEqual({ key: 'a/b:c@d', locale: 'en' })
  })

  it('refuses a cursor this API did not issue', () => {
    expect(decodeCursor('not-base64url!!')).toBeNull()
    expect(decodeCursor(Buffer.from('no separator').toString('base64url'))).toBeNull()
    expect(decodeCursor('')).toBeNull()
  })
})

describe('missingRefsOf', () => {
  const scope = [{ prefix: 'landing/' }]

  it('names a reference that is neither live in the target nor in the scope', () => {
    expect(missingRefsOf(['components/hero'], new Set(), scope)).toEqual(['components/hero'])
  })

  it('says nothing about a reference the target already holds', () => {
    expect(missingRefsOf(['components/hero'], new Set(['components/hero']), scope)).toEqual([])
  })

  it('says nothing about a reference this compare covers', () => {
    // It is not missing: the person can promote it in the same call, which is
    // what "Add to scope" exists to make true.
    expect(missingRefsOf(['landing/aside'], new Set(), scope)).toEqual([])
  })

  it('answers each key once, sorted', () => {
    expect(missingRefsOf(['b/2', 'a/1', 'b/2'], new Set(), scope)).toEqual(['a/1', 'b/2'])
  })

  it('treats an empty prefix as covering everything', () => {
    expect(missingRefsOf(['anything/at/all'], new Set(), [{ prefix: '' }])).toEqual([])
  })
})

describe('promotionOrder', () => {
  const entries = [
    { key: 'landing/spring', locale: 'de' },
    { key: '_schemas/hero', locale: 'en' },
    { key: 'landing/hero', locale: 'de' },
    { key: 'landing/_index', locale: 'de' },
    { key: 'landing/hero', locale: 'en' },
    { key: 'landing/_index', locale: 'en' },
  ]

  it('puts every _index first, then every schema, then the rest', () => {
    expect(promotionOrder(entries, 'en').map((entry) => entry.key)).toEqual([
      'landing/_index',
      'landing/_index',
      '_schemas/hero',
      'landing/hero',
      'landing/hero',
      'landing/spring',
    ])
  })

  it('puts the default locale first within each group', () => {
    const ordered = promotionOrder(entries, 'en')
    expect(ordered.slice(0, 2).map((entry) => entry.locale)).toEqual(['en', 'de'])
    // And in the third group: `en` before every locale that falls back to it.
    expect(ordered.slice(3).map((entry) => entry.locale)).toEqual(['en', 'de', 'de'])
  })

  it('writes a data lake after every copy the same promotion carries', () => {
    const ordered = promotionOrder(
      [
        { key: '_lakes/a', locale: 'en-US' },
        { key: 'common/done', locale: 'en-US' },
        { key: '_schemas/hero', locale: 'en-US' },
        { key: 'docs/_index', locale: 'en-US' },
      ],
      'en-US',
    )
    expect(ordered.map((entry) => entry.key)).toEqual([
      'docs/_index',
      '_schemas/hero',
      'common/done',
      '_lakes/a',
    ])
  })

  it('is stable within a locale, so the request order survives', () => {
    // The response is built by request index, but the *writes* happen in this
    // order and a schema landing before a page that names it is the point.
    const ordered = promotionOrder(
      [
        { key: 'b', locale: 'en' },
        { key: 'a', locale: 'en' },
      ],
      'en',
    )
    expect(ordered.map((entry) => entry.key)).toEqual(['b', 'a'])
  })
})
