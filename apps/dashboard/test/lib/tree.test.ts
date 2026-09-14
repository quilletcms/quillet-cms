import { describe, expect, it } from 'vitest'
import { buildTree, documentPath, leafName, parentPrefix, prefixSegments } from '@/lib/tree'
import { fx } from '../msw/fixtures'

const d = (key: string, locale = 'en-US', order = 0) => fx.documentView({ key, locale, order })

describe('buildTree', () => {
  it('derives one level of folders and documents under a prefix', () => {
    const { folders, documents } = buildTree(
      [d('docs/intro'), d('docs/guides/a'), d('docs/guides/b'), d('landing/hero')],
      'docs/',
    )
    expect(folders).toEqual([{ path: 'docs/guides/', name: 'guides', count: 2 }])
    expect(documents.map((x) => x.key)).toEqual(['docs/intro'])
  })

  it('collapses locale sets into one document carrying its locales', () => {
    const { documents } = buildTree(
      [d('landing/hero', 'en-US'), d('landing/hero', 'de-DE')],
      'landing/',
    )
    expect(documents).toHaveLength(1)
    expect(documents[0].locales).toEqual(['de-DE', 'en-US'])
  })

  it('sorts documents by order then key', () => {
    const { documents } = buildTree(
      [d('a/z', 'en-US', 0), d('a/y', 'en-US', 1), d('a/x', 'en-US', 0)],
      'a/',
    )
    expect(documents.map((x) => x.key)).toEqual(['a/x', 'a/z', 'a/y'])
  })

  it('ignores _index documents as items', () => {
    const { documents } = buildTree([d('docs/_index'), d('docs/intro')], 'docs/')
    expect(documents.map((x) => x.key)).toEqual(['docs/intro'])
  })

  it('counts a folder once per locale set, not once per row', () => {
    const { folders } = buildTree(
      [d('docs/guides/a', 'en-US'), d('docs/guides/a', 'de-DE')],
      'docs/',
    )
    expect(folders).toEqual([{ path: 'docs/guides/', name: 'guides', count: 1 }])
  })

  it('reads the root prefix as everything at the top level', () => {
    const { folders, documents } = buildTree([d('docs/intro'), d('hero')], '')
    expect(folders.map((f) => f.path)).toEqual(['docs/'])
    expect(documents.map((x) => x.key)).toEqual(['hero'])
  })
})

describe('leafName', () => {
  it('is what a document is called inside its own folder', () => {
    expect(leafName('docs/guides/intro')).toBe('intro')
    expect(leafName('hero')).toBe('hero')
  })
})

describe('parentPrefix', () => {
  it('climbs one folder at a time and stops at the root', () => {
    expect(parentPrefix('docs/guides/')).toBe('docs/')
    expect(parentPrefix('docs/')).toBe('')
    expect(parentPrefix('')).toBe('')
  })
})

describe('prefixSegments', () => {
  it('names every folder on the way down, with the prefix that opens it', () => {
    expect(prefixSegments('docs/guides/')).toEqual([
      { name: 'docs', prefix: 'docs/' },
      { name: 'guides', prefix: 'docs/guides/' },
    ])
    expect(prefixSegments('')).toEqual([])
  })
})

describe('documentPath', () => {
  it('addresses a document under the project', () => {
    expect(documentPath('acme', 'docs/getting-started')).toBe(
      '/p/acme/content/docs/getting-started',
    )
  })

  it('escapes what is inside a segment and never the separators', () => {
    expect(documentPath('acme', 'docs/a b')).toBe('/p/acme/content/docs/a%20b')
  })
})
