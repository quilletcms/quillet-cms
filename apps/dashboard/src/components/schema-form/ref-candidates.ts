import { useMemo } from 'react'
import { useAllDocuments } from '@/api/hooks/documents'
import { isIndexKey, isLakeKey, isSchemaKey } from '@/lib/key'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/** What `x-quillet.ref` says when any document at all will do. */
export const ANY = '*'

/** One document somebody could point at. */
export interface Candidate {
  key: string
  /** The document's own title, or `''` when it has none: then the key is it. */
  title: string
  /** Whether that title is the default locale's own, which no other locale's replaces. */
  pinned: boolean
  /** The component it answers to, or `null` — what makes it an instance. */
  schema: string | null
}

/** What an option shows as its first line. */
export function nameOf(candidate: Candidate): string {
  return candidate.title || candidate.key
}

/** What `onePerKey` reads off a listing row. */
type ListedRow = Pick<DocumentView, 'key' | 'locale' | 'title' | 'effectiveSchema'>

/**
 * A listing's rows as one candidate per key, in the order each key first
 * appears.
 *
 * The listing is one row per locale and a candidate is a document: a
 * reference, or a lake field, names no locale, so the same key must not be
 * offered twice. Its title is the default locale's where that has one — the
 * same document called `Hero` in English and `Held` in German is offered under
 * the name the project is written in — then any other locale's, and only then
 * none. A key is pinned by a default-locale *title*, not by a default-locale
 * row: an untitled default row is exactly when another locale's title is
 * worth showing, and the result must not depend on which row arrived first.
 *
 * Shared by the reference picker and the lake's Add copies, which filter the
 * rows differently and title them the same way.
 */
export function onePerKey(items: readonly ListedRow[], defaultLocale: string): Candidate[] {
  const byKey = new Map<string, Candidate>()
  for (const item of items) {
    const title = item.title ?? ''
    const pinned = item.locale === defaultLocale && title !== ''
    const held = byKey.get(item.key)
    if (held === undefined) {
      byKey.set(item.key, { key: item.key, title, pinned, schema: item.effectiveSchema })
      continue
    }
    if (held.pinned) continue
    if (pinned) {
      held.title = title
      held.pinned = true
    } else if (held.title === '') held.title = title
  }
  return [...byKey.values()]
}

interface Options {
  slug: string
  env: string
  /** The project's default locale, which is the one a title is read from. */
  defaultLocale: string
  /** The document being edited, which is the one document it may not point at. */
  documentKey: string
  /** The schema the target must answer to, or `*` for any document at all. */
  target: string
}

/**
 * Every document a `{ "$ref": … }` in this document could resolve to.
 *
 * One rule, because two screens ask it: the form field's picker, which has an
 * `x-quillet.ref` target to narrow by, and the JSON view's "Insert component…",
 * which has none and passes `ANY`. Two copies would drift, and the drift would
 * be two controls in one editor disagreeing about what a reference can point
 * at.
 *
 * The listing is the same one the tree already holds, filtered here rather than
 * asked for, so a picker costs no round trip of its own.
 */
export function useRefCandidates({ slug, env, defaultLocale, documentKey, target }: Options) {
  const documents = useAllDocuments(slug, env, '')

  const candidates = useMemo(() => {
    const offered = documents.items.filter((item) => {
      if (item.type !== 'json') return false
      // Neither holds content a reference could resolve: an `_index` is a
      // folder's settings and a `_schemas/…` body is a rule.
      if (isIndexKey(item.key) || isSchemaKey(item.key)) return false
      // Nor a lake: its body is structure, not content (data lakes spec §5.3).
      if (isLakeKey(item.key)) return false
      if (target !== ANY && item.effectiveSchema !== target) return false
      // A body that pointed at itself would be inlined into itself until
      // delivery ran out of depth — the API cuts the cycle and does not refuse
      // it, so the offer is what has to stop.
      return item.key !== documentKey
    })
    return onePerKey(offered, defaultLocale)
  }, [documents.items, defaultLocale, documentKey, target])

  return {
    candidates,
    isPending: documents.isPending,
    isError: documents.isError,
    error: documents.error,
    refetch: documents.refetch,
  }
}

/** The candidates whose key or title holds what was typed, all of them for ''. */
export function matching(candidates: readonly Candidate[], typed: string): Candidate[] {
  const needle = typed.trim().toLowerCase()
  if (needle === '') return [...candidates]
  return candidates.filter(
    (candidate) =>
      candidate.key.toLowerCase().includes(needle) ||
      candidate.title.toLowerCase().includes(needle),
  )
}
