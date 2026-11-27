import { useMemo } from 'react'
import { useAllDocuments } from '@/api/hooks/documents'
import { isIndexKey, isLakeKey, isSchemaKey } from '@/lib/key'

/** What `x-quillet.ref` says when any document at all will do. */
export const ANY = '*'

/** One document somebody could point at. */
export interface Candidate {
  key: string
  /** The document's own title, or `''` when it has none: then the key is it. */
  title: string
  /** Whether that title came from the default locale, which settles ties. */
  pinned: boolean
  /** The component it answers to, or `null` — what makes it an instance. */
  schema: string | null
}

/** What an option shows as its first line. */
export function nameOf(candidate: Candidate): string {
  return candidate.title || candidate.key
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
    const byKey = new Map<string, Candidate>()
    for (const item of documents.items) {
      if (item.type !== 'json') continue
      // Neither holds content a reference could resolve: an `_index` is a
      // folder's settings and a `_schemas/…` body is a rule.
      if (isIndexKey(item.key) || isSchemaKey(item.key)) continue
      // Nor a lake: its body is structure, not content (data lakes spec §5.3).
      if (isLakeKey(item.key)) continue
      if (target !== ANY && item.effectiveSchema !== target) continue
      // A body that pointed at itself would be inlined into itself until
      // delivery ran out of depth — the API cuts the cycle and does not refuse
      // it, so the offer is what has to stop.
      if (item.key === documentKey) continue
      // The listing is one row per locale and this is a list of documents: a
      // reference names no locale, so the same key must not be offered twice.
      // The name shown is the default locale's title where there is one — the
      // same document called `Hero` in English and `Held` in German is offered
      // under the name the project is written in — and any other locale's only
      // for a document that has not been titled there.
      const pinned = item.locale === defaultLocale
      const held = byKey.get(item.key)
      if (held === undefined) {
        byKey.set(item.key, {
          key: item.key,
          title: item.title ?? '',
          pinned,
          schema: item.effectiveSchema,
        })
        continue
      }
      if (held.pinned) continue
      // Pinned only by a title: the default locale having no title of its own
      // is exactly when another locale's is worth showing.
      if (pinned && item.title) {
        held.title = item.title
        held.pinned = true
      } else if (held.title === '' && item.title) held.title = item.title
    }
    return [...byKey.values()]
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
