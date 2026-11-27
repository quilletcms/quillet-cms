import { useMemo } from 'react'
import { useAllDocuments } from '@/api/hooks/documents'
import { nameOf, type Candidate } from '@/components/schema-form/ref-candidates'
import { isCopyKey } from '@/lib/key'

/**
 * Every copy a data lake could point a field at (design §8.2): any type, from
 * any folder, one per key.
 *
 * Not `useRefCandidates`, whose rule is a reference's — json only, narrowed
 * by schema. A lake field takes any copy at all, text and markdown included,
 * and refuses only what is not content: a folder's `_index`, a rule under
 * `_schemas/` and another lake (`isCopyKey`). The listing is the same one the
 * content tree holds, so the picker costs no round trip of its own.
 *
 * Titled as the reference picker titles: the default locale's title where it
 * has one, another locale's only for a copy untitled there. Sorted by what an
 * option shows first, then by key, so two copies with one title keep a fixed
 * order.
 */
export function useCopyCandidates(slug: string, env: string, defaultLocale: string) {
  const documents = useAllDocuments(slug, env, '')

  const candidates = useMemo(() => {
    const byKey = new Map<string, Candidate>()
    for (const item of documents.items) {
      if (!isCopyKey(item.key)) continue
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
      if (pinned && item.title) {
        held.title = item.title
        held.pinned = true
      } else if (held.title === '' && item.title) held.title = item.title
    }
    return [...byKey.values()].sort(
      (a, b) => nameOf(a).localeCompare(nameOf(b)) || a.key.localeCompare(b.key),
    )
  }, [documents.items, defaultLocale])

  return {
    candidates,
    isPending: documents.isPending,
    isError: documents.isError,
    error: documents.error,
    refetch: () => void documents.refetch(),
  }
}
