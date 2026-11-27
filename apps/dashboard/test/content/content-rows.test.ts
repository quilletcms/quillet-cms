import { describe, expect, it } from 'vitest'
import {
  contentRows,
  DEFAULT_DIR,
  DEFAULT_SORT,
  narrow,
  order,
  type ContentRow,
} from '@/components/content/content-rows'
import { fx } from '../msw/fixtures'
import { seedLakeWorld, state } from '../msw/state'

const EN = fx.documentView({
  key: 'landing/hero',
  locale: 'en-US',
  title: 'Hero',
  version: 3,
  publishedVersion: 2,
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-10T00:00:00.000Z',
})
const DE = fx.documentView({
  key: 'landing/hero',
  locale: 'de-DE',
  title: 'Held',
  version: 1,
  publishedVersion: 1,
  createdAt: '2026-09-02T00:00:00.000Z',
  updatedAt: '2026-09-12T00:00:00.000Z',
})

const NO_PAGES = new Set<string>()
/** The seeded project's locales: what a row's `missing` is measured against. */
const LOCALES = ['en-US', 'de-DE']

describe('contentRows', () => {
  it('is one row per document, numbered by the default locale', () => {
    const rows = contentRows([DE, EN], 'en-US', NO_PAGES, LOCALES)
    expect(rows).toHaveLength(1)
    const [row] = rows
    expect(row?.title).toBe('Hero')
    // The default locale's numbers, even though de-DE was edited later — the
    // known understatement of spec §5.1, asserted so it stays deliberate.
    expect(row?.version).toBe(3)
    // And its published version from the same row, so the two numbers the
    // Status column compares are one locale's (spec §5.2's ruling): de-DE is
    // published at its head, and the row still says the default is behind.
    expect(row?.publishedVersion).toBe(2)
    expect(row?.updatedAt).toBe('2026-09-10T00:00:00.000Z')
    expect(row?.locales).toEqual(['de-DE', 'en-US'])
  })

  it('leaves lakes out: a lake is structure, not content (spec §5.3)', () => {
    seedLakeWorld()
    const items = [...state.documents.values()]
    expect(items.some((item) => item.key === '_lakes/checkout-errors')).toBe(true)

    const rows = contentRows(items, 'en-US', NO_PAGES, LOCALES)
    expect(rows.filter((row) => row.key.startsWith('_lakes/'))).toEqual([])
    // The copies the lakes point at are content like any other.
    expect(rows.map((row) => row.key)).toContain('errors/card-declined')
  })

  it('falls back to whichever locale exists when the default does not', () => {
    const rows = contentRows([DE], 'en-US', NO_PAGES, LOCALES)
    expect(rows[0]?.title).toBe('Held')
    expect(rows[0]?.version).toBe(1)
    expect(rows[0]?.publishedVersion).toBe(1)
  })

  it('takes the published version from the default locale when it arrives first, too', () => {
    const [row] = contentRows([EN, DE], 'en-US', NO_PAGES, LOCALES)
    expect(row?.version).toBe(3)
    expect(row?.publishedVersion).toBe(2)
  })

  it('carries the kind and the component an instance answers to', () => {
    const rows = contentRows(
      [fx.documentView({ key: 'landing/spring', schema: 'page', effectiveSchema: 'page' })],
      'en-US',
      NO_PAGES,
      LOCALES,
    )
    expect(rows[0]?.kind).toBe('instance')
    expect(rows[0]?.component).toBe('page')
  })

  it('carries the component for a page row too, not only a plain instance', () => {
    // A page is a component instance too (design §3.5): losing the component
    // name the moment a row becomes a page would be a silent regression, not
    // a loud one — nothing else would fail.
    const rows = contentRows(
      [
        fx.documentView({
          key: 'pages/about',
          schema: 'landing-page',
          effectiveSchema: 'landing-page',
        }),
      ],
      'en-US',
      new Set(['landing-page']),
      LOCALES,
    )
    expect(rows[0]?.kind).toBe('page')
    expect(rows[0]?.component).toBe('landing-page')
  })

  it('names the project locales a document does not exist in', () => {
    const rows = contentRows(
      [fx.documentView({ key: 'docs/intro', locale: 'en-US' })],
      'en-US',
      new Set(),
      ['en-US', 'de-DE', 'fr-FR'],
    )
    expect(rows[0]?.missing).toEqual(['de-DE', 'fr-FR'])
  })
})

// Typed, not `as const`: `as const` would make `locales` a readonly tuple,
// which is not assignable to `ContentRow['locales']`.
const rows: ContentRow[] = [
  {
    key: 'home_page',
    title: 'Home page',
    kind: 'document',
    component: null,
    version: 1,
    publishedVersion: null,
    locales: ['en-US'],
    missing: [],
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  },
  {
    key: 'landing/spring',
    title: 'Spring',
    kind: 'instance',
    component: 'hero',
    version: 3,
    publishedVersion: 3,
    locales: ['en-US'],
    missing: [],
    createdAt: '2026-09-02T00:00:00.000Z',
    updatedAt: '2026-09-12T00:00:00.000Z',
  },
  {
    key: '_schemas/hero',
    title: null,
    kind: 'schema',
    component: null,
    version: 2,
    publishedVersion: 1,
    locales: ['en-US'],
    missing: [],
    createdAt: '2026-09-03T00:00:00.000Z',
    updatedAt: '2026-09-05T00:00:00.000Z',
  },
]

describe('narrow', () => {
  it('searches the title and the key, and takes everything for an empty needle', () => {
    expect(narrow(rows, '', null)).toHaveLength(3)
    expect(narrow(rows, 'spring', null).map((r) => r.key)).toEqual(['landing/spring'])
    // By key: `_schemas/hero` has no title at all, so the key is the only
    // thing there is to search.
    expect(narrow(rows, '_schemas/', null).map((r) => r.key)).toEqual(['_schemas/hero'])
  })

  it('narrows to one kind, and combines with the search', () => {
    expect(narrow(rows, '', 'instance').map((r) => r.key)).toEqual(['landing/spring'])
    expect(narrow(rows, 'home', 'instance')).toEqual([])
  })

  it('narrows to one status, and combines with the kind', () => {
    expect(narrow(rows, '', null, 'draft').map((r) => r.key)).toEqual(['home_page'])
    expect(narrow(rows, '', null, 'published').map((r) => r.key)).toEqual(['landing/spring'])
    expect(narrow(rows, '', null, 'changed').map((r) => r.key)).toEqual(['_schemas/hero'])
    expect(narrow(rows, '', 'document', 'changed')).toEqual([])
  })
})

describe('order', () => {
  it('puts the most recently updated first by default', () => {
    expect(order(rows, DEFAULT_SORT, DEFAULT_DIR).map((r) => r.key)).toEqual([
      'landing/spring',
      '_schemas/hero',
      'home_page',
    ])
  })

  it('sorts by key, and by title with the untitled last', () => {
    expect(order(rows, 'key', 'asc').map((r) => r.key)).toEqual([
      '_schemas/hero',
      'home_page',
      'landing/spring',
    ])
    // An untitled row sorts last whichever way the column points: it has no
    // title, rather than one that sorts early.
    expect(
      order(rows, 'title', 'asc')
        .map((r) => r.key)
        .at(-1),
    ).toBe('_schemas/hero')
    expect(
      order(rows, 'title', 'desc')
        .map((r) => r.key)
        .at(-1),
    ).toBe('_schemas/hero')
  })

  it('leaves the rows it was given alone', () => {
    const before = rows.map((r) => r.key)
    order(rows, 'key', 'asc')
    expect(rows.map((r) => r.key)).toEqual(before)
  })
})
