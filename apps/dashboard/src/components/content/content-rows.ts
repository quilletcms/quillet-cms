import { kindOf, type ContentKind } from '@/lib/content-kind'
import { isLakeKey } from '@/lib/key'
import type { IndexSearch } from '@/lib/index-address'
import type { components } from '@/api/schema'
import { contentStatus, type ContentState } from './content-status-state'

type DocumentView = components['schemas']['DocumentView']

/** One document in the index, whatever locales it exists in. */
export interface ContentRow {
  key: string
  title: string | null
  /** Every locale it exists in, sorted. */
  locales: string[]
  /** Every project locale it does not exist in, in the project's order. */
  missing: string[]
  kind: ContentKind
  /** The component an instance or a page answers to, or `null`. */
  component: string | null
  version: number | null
  /**
   * What delivery serves, from the same locale as `version` — the Status
   * column compares the two, and two locales' numbers would compare nothing.
   */
  publishedVersion: number | null
  createdAt: string
  updatedAt: string
}

/**
 * The listing as one row per document (spec §5.1).
 *
 * `version`, `createdAt` and `updatedAt` are per locale in the API, so a
 * collapsed row has to choose one: the project's default locale, or the first
 * locale that exists when there is no default-locale row at all — a document
 * written only as a translation is still a document.
 *
 * The known cost is in the spec: a translation edited more recently than its
 * default locale makes the row understate its Updated time. The Locales column
 * is what says so; a cleverer rule would make two columns describe two
 * different locales, which is worse. Status is the same locale's for the same
 * reason (spec §5.2's ruling): a translation's own unpublished edits are the
 * editor's Translations card's to show.
 *
 * `missing` is the same column's other half, and what the feature review calls
 * finding incomplete translations without opening every document: a locale the
 * project has and this key does not. Only *missing*, never *partial* — a
 * partial translation is a merge of two bodies, which costs a read per key, so
 * that measure stays in the editor's own Translations panel.
 */
export function contentRows(
  items: DocumentView[],
  defaultLocale: string,
  pages: ReadonlySet<string>,
  locales: readonly string[],
): ContentRow[] {
  const byKey = new Map<string, { row: ContentRow; pinned: boolean }>()
  for (const item of items) {
    /** A lake is structure with a screen of its own, not content (spec §5.3). */
    if (isLakeKey(item.key)) continue
    const pinned = item.locale === defaultLocale
    const held = byKey.get(item.key)
    if (held === undefined) {
      const kind = kindOf(item, pages)
      byKey.set(item.key, {
        pinned,
        row: {
          key: item.key,
          title: item.title,
          locales: [item.locale],
          // Filled once every locale of every key is in, below.
          missing: [],
          kind,
          // A page is a component instance too (design §3.5): the moment
          // `kindOf` can answer `'page'`, a row of that kind still answers to
          // a component and must not lose it from the table's Type column.
          component: kind === 'instance' || kind === 'page' ? item.effectiveSchema : null,
          version: item.version,
          publishedVersion: item.publishedVersion,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        },
      })
      continue
    }
    held.row.locales = [...held.row.locales, item.locale].sort()
    if (held.pinned || !pinned) continue
    // The default locale arrived second: its numbers replace the stand-in's.
    held.pinned = true
    held.row.title = item.title
    held.row.version = item.version
    held.row.publishedVersion = item.publishedVersion
    held.row.createdAt = item.createdAt
    held.row.updatedAt = item.updatedAt
  }
  // After the loop, because a locale is only missing once every row the
  // listing holds for that key has been seen.
  const rows = [...byKey.values()].map((held) => held.row)
  for (const row of rows) {
    row.missing = locales.filter((locale) => !row.locales.includes(locale))
  }
  return rows
}

export type SortKey = 'title' | 'key' | 'version' | 'createdAt' | 'updatedAt'
export type SortDir = 'asc' | 'desc'

/**
 * What the Sort by select calls each sort.
 *
 * All five, though only Title and Updated are still columns: the select is
 * where every `?sort=` the index has ever written stays reachable.
 */
export const SORT_LABEL: Record<SortKey, string> = {
  title: 'Title',
  key: 'Key',
  version: 'Version',
  createdAt: 'Created',
  updatedAt: 'Updated',
}

/** The order the Sort by select offers them in: the two columns first. */
export const SORTS: readonly SortKey[] = ['updatedAt', 'title', 'key', 'version', 'createdAt']

/** An index is read to find what changed (spec §5.4). */
export const DEFAULT_SORT: SortKey = 'updatedAt'
export const DEFAULT_DIR: SortDir = 'desc'

/** The Status filter's values, as the address spells them. */
export type StatusFilter = NonNullable<IndexSearch['status']>

/**
 * Which state each filter value keeps: the address says "published", the
 * state "live". In the order a document moves through them, which is the
 * order the Status select offers them in.
 */
export const STATE_FOR: Record<StatusFilter, ContentState> = {
  published: 'live',
  changed: 'changed',
  draft: 'draft',
}

/** The Status select's options, read off `STATE_FOR` so the two cannot drift. */
export const STATUS_FILTERS = Object.keys(STATE_FOR) as StatusFilter[]

/**
 * The rows a search, a kind and a status leave, in the order they came.
 *
 * Client-side like the other two: the rows are the listing the panel already
 * drains, and each carries both numbers its state is read from.
 */
export function narrow(
  rows: readonly ContentRow[],
  q: string,
  type: ContentKind | null,
  status: StatusFilter | null = null,
): ContentRow[] {
  const needle = q.trim().toLowerCase()
  return rows.filter((row) => {
    if (type !== null && row.kind !== type) return false
    if (status !== null && contentStatus(row) !== STATE_FOR[status]) return false
    if (needle === '') return true
    return (
      row.key.toLowerCase().includes(needle) || (row.title ?? '').toLowerCase().includes(needle)
    )
  })
}

/**
 * The rows in one column's order, as a new array — the caller's is left alone,
 * because it is a memo everything else on the screen is reading.
 *
 * An untitled row sorts last whichever way the Title column points: it has no
 * title, rather than one that happens to sort early, and flipping the column
 * must not make emptiness the answer to "which is first".
 */
export function order(rows: readonly ContentRow[], sort: SortKey, dir: SortDir): ContentRow[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    if (sort === 'title') {
      const left = a.title ?? ''
      const right = b.title ?? ''
      if (left === '' || right === '') {
        if (left === '' && right === '') return a.key.localeCompare(b.key)
        return left === '' ? 1 : -1
      }
      return sign * left.localeCompare(right)
    }
    if (sort === 'key') return sign * a.key.localeCompare(b.key)
    if (sort === 'version') return sign * ((a.version ?? 0) - (b.version ?? 0))
    return sign * a[sort].localeCompare(b[sort])
  })
}
