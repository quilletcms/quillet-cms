import {
  INDEX_KEY,
  INDEX_SEGMENT,
  InvalidKeyError,
  ancestorFolders,
  isValidKey,
  parseKey,
} from '../src/documents/key.util'

describe('parseKey', () => {
  it.each([
    ['docs/guides/intro', { folder: 'docs/guides/', name: 'intro', isIndex: false }],
    ['home', { folder: '', name: 'home', isIndex: false }],
    ['blog/_index', { folder: 'blog/', name: '_index', isIndex: true }],
    ['_index', { folder: '', name: '_index', isIndex: true }],
    ['docs/v1.2/release-notes_final', { folder: 'docs/v1.2/', name: 'release-notes_final' }],
  ])('parses %s', (input, expected) => {
    expect(parseKey(input)).toMatchObject(expected)
  })

  it('returns the segments the key is made of', () => {
    expect(parseKey('docs/guides/intro').segments).toEqual(['docs', 'guides', 'intro'])
  })

  it.each([
    ['/docs/intro', 'leading slash'],
    ['docs/intro/', 'trailing slash'],
    ['docs//intro', 'empty segment'],
    ['docs/../intro', 'traversal'],
    ['../secrets', 'traversal at the root'],
    ['docs/./intro', 'single dot segment'],
    ['..', 'traversal alone'],
    ['Docs/Intro', 'uppercase'],
    ['docs/my intro', 'space'],
    [' docs/intro', 'leading space'],
    ['', 'empty'],
    ['docs\\intro', 'backslash'],
    ['docs/intro\u0000', 'null byte'],
    ['docs/intro%2f..%2fetc', 'percent encoding'],
    ['docs/-leading-dash', 'segment starting with a dash'],
    ['docs/.hidden', 'segment starting with a dot'],
    ['docs/_private', 'segment starting with an underscore'],
    ['docs/intro?x=1', 'query string'],
    ['docs/café', 'non-ascii'],
  ])('rejects %s (%s)', (input) => {
    expect(() => parseKey(input)).toThrow(InvalidKeyError)
  })

  it('rejects a non-string key', () => {
    expect(() => parseKey(undefined as unknown as string)).toThrow(InvalidKeyError)
    expect(() => parseKey(42 as unknown as string)).toThrow(InvalidKeyError)
  })

  it('rejects _index used anywhere but the final segment', () => {
    expect(() => parseKey('docs/_index/intro')).toThrow(/reserved/i)
    expect(() => parseKey('_index/intro')).toThrow(/reserved/i)
  })

  it('accepts _schemas only as the root folder of a longer key', () => {
    expect(parseKey('_schemas/hero')).toMatchObject({
      folder: '_schemas/',
      name: 'hero',
      isIndex: false,
    })
    expect(parseKey('_schemas/_index')).toMatchObject({ folder: '_schemas/', isIndex: true })
    // A document *called* `_schemas`, and the folder anywhere but the root.
    expect(() => parseKey('_schemas')).toThrow(/folder/i)
    expect(() => parseKey('docs/_schemas/hero')).toThrow(InvalidKeyError)
  })

  it.each([
    ['_singletons/settings', true],
    ['_singletons/site-config', true],
    ['_singletons', false],
    ['_singletons/a/b', true],
    ['_singletons/_index', true],
    ['pages/_singletons', false],
  ])('the grammar accepts %s: %s', (key, ok) => {
    expect(isValidKey(key)).toBe(ok)
  })

  it('names the folder’s reserved segment only at the root', () => {
    expect(() => parseKey('_singletons')).toThrow(InvalidKeyError)
    expect(() => parseKey('pages/_singletons/x')).toThrow(InvalidKeyError)
  })

  it.each([
    ['_lakes/checkout-errors', true],
    ['_lakes', false],
    // The grammar allows it; `assertLakeDocument` refuses it.
    ['_lakes/a/b', true],
    ['_lakes/_index', true],
    ['pages/_lakes', false],
  ])('the grammar accepts %s: %s', (key, ok) => {
    expect(isValidKey(key)).toBe(ok)
  })

  it('names the lakes folder in its refusal', () => {
    expect(() => parseKey('_lakes')).toThrow(
      '"_lakes" is a folder; a data lake lives at _lakes/<name>.',
    )
  })

  it('rejects a key longer than 512 characters', () => {
    const segment = 'a'.repeat(63)
    // 8 segments of 63 characters plus 7 slashes is 511 — one more character is
    // one too many.
    const atLimit = Array.from({ length: 8 }, () => segment).join('/') + 'b'
    expect(atLimit).toHaveLength(512)
    expect(() => parseKey(atLimit)).not.toThrow()
    expect(() => parseKey(atLimit + 'c')).toThrow(/512/)
  })

  it('rejects a key deeper than 16 segments', () => {
    const depth16 = Array.from({ length: 16 }, (_, i) => `s${i}`).join('/')
    expect(() => parseKey(depth16)).not.toThrow()
    expect(() => parseKey(depth16 + '/s16')).toThrow(/16/)
  })

  it('names the offending segment so the message can sit under the key field', () => {
    expect(() => parseKey('docs/My Intro')).toThrow(/"My Intro"/)
  })

  it('exports the reserved folder metadata segment', () => {
    expect(INDEX_SEGMENT).toBe('_index')
  })
})

describe('isValidKey', () => {
  it.each(['docs/guides/intro', 'home', 'blog/_index', '_index'])('accepts %s', (key) => {
    expect(isValidKey(key)).toBe(true)
  })

  it.each(['', '/docs', 'docs/', 'docs/../intro', 'Docs', 'docs/_index/intro'])(
    'rejects %s',
    (key) => {
      expect(isValidKey(key)).toBe(false)
    },
  )

  it('never throws, whatever it is handed', () => {
    expect(isValidKey(null as unknown as string)).toBe(false)
    expect(isValidKey({} as unknown as string)).toBe(false)
  })
})

describe('ancestorFolders', () => {
  it('lists ancestors outermost first, including the root', () => {
    expect(ancestorFolders('docs/guides/intro')).toEqual(['', 'docs/', 'docs/guides/'])
  })

  it('returns only the root for a top-level key', () => {
    expect(ancestorFolders('home')).toEqual([''])
  })

  it('treats an _index as living in the folder it describes', () => {
    // `docs/_index` is the metadata *of* `docs/`, so its own ancestors stop at
    // `docs/` — the folder it configures is one of the folders it inherits.
    expect(ancestorFolders('docs/_index')).toEqual(['', 'docs/'])
    expect(ancestorFolders('_index')).toEqual([''])
  })

  it('rejects an invalid key rather than inventing ancestors for it', () => {
    expect(() => ancestorFolders('docs/../etc')).toThrow(InvalidKeyError)
  })
})

describe('INDEX_KEY', () => {
  it('matches a folder settings key at any depth and nothing else', () => {
    for (const key of ['_index', 'docs/_index', 'docs/guides/_index', '_schemas/_index']) {
      expect(INDEX_KEY.test(key)).toBe(true)
    }
    for (const key of ['index', 'docs/_indexes', 'docs/_index/child', 'my_index']) {
      expect(INDEX_KEY.test(key)).toBe(false)
    }
  })
})
