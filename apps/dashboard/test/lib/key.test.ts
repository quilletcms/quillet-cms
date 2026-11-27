import { describe, expect, it } from 'vitest'
import {
  folderOf,
  isCopyKey,
  isIndexKey,
  isLakeKey,
  isSchemaKey,
  isSingletonKey,
  isValidKey,
  isValidLakeName,
  isValidPrefix,
  KEY_MESSAGE,
  lakeKeyOf,
  lakeNameOf,
  singletonKeyOf,
} from '@/lib/key'

describe('isValidKey', () => {
  it('accepts a slash path of lowercase segments', () => {
    expect(isValidKey('landing/hero')).toBe(true)
    expect(isValidKey('docs/guides/getting-started')).toBe(true)
    expect(isValidKey('a')).toBe(true)
    expect(isValidKey('v1.2/notes_2024-01')).toBe(true)
  })

  it('refuses anything that is not the API grammar', () => {
    expect(isValidKey('')).toBe(false)
    expect(isValidKey('Docs/X')).toBe(false)
    expect(isValidKey('/docs')).toBe(false)
    expect(isValidKey('docs/')).toBe(false)
    expect(isValidKey('docs//intro')).toBe(false)
    expect(isValidKey('docs/ intro')).toBe(false)
    // A segment has to start on a letter or a number, which is what makes `..`
    // and `.hidden` unspellable rather than filtered out afterwards.
    expect(isValidKey('docs/../secrets')).toBe(false)
    expect(isValidKey('.hidden')).toBe(false)
    expect(isValidKey('_private/notes')).toBe(false)
  })

  it('allows _index only as the final segment', () => {
    expect(isValidKey('_index')).toBe(true)
    expect(isValidKey('docs/_index')).toBe(true)
    expect(isValidKey('docs/_index/intro')).toBe(false)
  })

  it('allows _schemas only as the root folder, and never as a document', () => {
    expect(isValidKey('_schemas/hero')).toBe(true)
    expect(isValidKey('_schemas/faq-item')).toBe(true)
    // The folder itself is not a document, and it is only ever at the root.
    expect(isValidKey('_schemas')).toBe(false)
    expect(isValidKey('docs/_schemas/hero')).toBe(false)
  })

  it('holds the API limits: 512 characters and 16 segments', () => {
    expect(isValidKey('a'.repeat(512))).toBe(true)
    expect(isValidKey('a'.repeat(513))).toBe(false)
    expect(isValidKey(Array(16).fill('a').join('/'))).toBe(true)
    expect(isValidKey(Array(17).fill('a').join('/'))).toBe(false)
  })

  it('says how a key may be spelled, in one sentence', () => {
    expect(KEY_MESSAGE).toMatch(/lowercase/)
  })
})

describe('folderOf', () => {
  it('is the folder a key lives in, slash-terminated, and empty at the root', () => {
    const cases: [string, string][] = [
      ['docs/guides/intro', 'docs/guides/'],
      ['docs/intro', 'docs/'],
      ['hero', ''],
      ['docs/_index', 'docs/'],
      ['', ''],
    ]
    for (const [key, folder] of cases) expect(folderOf(key)).toBe(folder)
  })

  it('answers with something isValidPrefix accepts, so it can be a ?prefix=', () => {
    expect(isValidPrefix(folderOf('docs/guides/intro'))).toBe(true)
    expect(isValidPrefix(folderOf('hero'))).toBe(true)
    // Including the reserved folder, which is a place to open and not a key.
    expect(isValidPrefix(folderOf('_schemas/hero'))).toBe(true)
  })
})

describe('isValidPrefix', () => {
  it('accepts the root and a folder path, and nothing shaped like a document', () => {
    expect(isValidPrefix('')).toBe(true)
    expect(isValidPrefix('docs/')).toBe(true)
    expect(isValidPrefix('docs/guides/')).toBe(true)
    expect(isValidPrefix('docs')).toBe(false)
    expect(isValidPrefix('/docs/')).toBe(false)
  })

  it('accepts _schemas/, which is a folder rather than a key', () => {
    expect(isValidPrefix('_schemas/')).toBe(true)
    expect(isValidPrefix('docs/_schemas/')).toBe(false)
    // A folder's settings are a document; there is no folder called `_index`.
    expect(isValidPrefix('_index/')).toBe(false)
  })
})

describe('isIndexKey', () => {
  it('is a folder’s settings, which is the last segment and only there', () => {
    expect(isIndexKey('_index')).toBe(true)
    expect(isIndexKey('landing/_index')).toBe(true)
    expect(isIndexKey('landing/spring/_index')).toBe(true)
  })

  it('is not a document that merely has the name inside it', () => {
    expect(isIndexKey('landing/hero')).toBe(false)
    expect(isIndexKey('_index/intro')).toBe(false)
    expect(isIndexKey('landing/_indexes')).toBe(false)
    expect(isIndexKey('')).toBe(false)
  })
})

describe('isSchemaKey', () => {
  it('is a body in the reserved folder, which comes first and never last', () => {
    expect(isSchemaKey('_schemas/hero')).toBe(true)
    expect(isSchemaKey('_schemas/cta')).toBe(true)
  })

  it('is not the folder itself, nor a folder of that name anywhere else', () => {
    expect(isSchemaKey('_schemas')).toBe(false)
    expect(isSchemaKey('docs/_schemas/hero')).toBe(false)
    expect(isSchemaKey('landing/hero')).toBe(false)
    expect(isSchemaKey('')).toBe(false)
  })
})

describe('the singleton folder', () => {
  it('accepts a key one segment deep and nothing deeper', () => {
    expect(isValidKey('_singletons/settings')).toBe(true)
    expect(isSingletonKey('_singletons/settings')).toBe(true)
    // The folder itself is a place, not a document; and a singleton is one
    // document, so there is nowhere under it for a second one to be.
    expect(isValidKey('_singletons')).toBe(false)
    expect(isValidKey('_singletons/site/settings')).toBe(false)
    expect(isSingletonKey('landing/hero')).toBe(false)
    expect(singletonKeyOf('settings')).toBe('_singletons/settings')
  })

  it('is a folder a listing may be filtered by, unlike a key', () => {
    expect(isValidPrefix('_singletons/')).toBe(true)
  })

  it('is reserved at the top and nowhere else', () => {
    expect(isValidKey('docs/_singletons/settings')).toBe(false)
  })
})

describe('the data lake folder', () => {
  it('takes _lakes as a third reserved root, exactly one segment deep', () => {
    expect(isValidKey('_lakes/checkout-errors')).toBe(true)
    expect(isValidKey('_lakes')).toBe(false)
    expect(isValidKey('_lakes/a/b')).toBe(false)
    expect(isValidKey('docs/_lakes/a')).toBe(false)
    expect(isValidPrefix('_lakes/')).toBe(true)
    expect(isLakeKey('_lakes/checkout-errors')).toBe(true)
    expect(isLakeKey('_lakes')).toBe(false)
    expect(lakeNameOf('_lakes/checkout-errors')).toBe('checkout-errors')
    expect(lakeNameOf('errors/expired')).toBeNull()
    expect(lakeKeyOf('onboarding')).toBe('_lakes/onboarding')
  })

  it('reads _lakes/_index as the folder’s settings, not a lake called _index', () => {
    // Under the folder, so every "not content" filter still drops it…
    expect(isLakeKey('_lakes/_index')).toBe(true)
    // …but no lake: the API stores it as folder settings and names no lake.
    expect(lakeNameOf('_lakes/_index')).toBeNull()
    expect(isValidLakeName('_index')).toBe(false)
  })

  it('knows a lake name is one segment', () => {
    expect(isValidLakeName('checkout-errors')).toBe(true)
    for (const bad of ['', 'Checkout', '-x', '_x', 'a/b', '.hidden']) {
      expect(isValidLakeName(bad)).toBe(false)
    }
    // The whole key is what the API measures, so the name has the folder's
    // seven characters less to spend.
    expect(isValidLakeName('a'.repeat(512 - '_lakes/'.length))).toBe(true)
    expect(isValidLakeName('a'.repeat(512 - '_lakes/'.length + 1))).toBe(false)
  })

  it('calls a copy anything delivery serves under content/', () => {
    expect(isCopyKey('common/done')).toBe(true)
    expect(isCopyKey('_singletons/settings')).toBe(true)
    for (const not of ['docs/_index', '_schemas/hero', '_lakes/x']) {
      expect(isCopyKey(not)).toBe(false)
    }
    expect(isCopyKey('Not a key')).toBe(false)
  })
})
