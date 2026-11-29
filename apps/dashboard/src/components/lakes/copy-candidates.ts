import { useMemo } from 'react'
import { useAllDocuments } from '@/api/hooks/documents'
import { nameOf, onePerKey, type Candidate } from '@/components/schema-form/ref-candidates'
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
 * Titled by the reference picker's own rule (`onePerKey`): the default
 * locale's title where it has one, another locale's only for a copy untitled
 * there. Sorted by what an
 * option shows first, then by key, so two copies with one title keep a fixed
 * order.
 */
export function useCopyCandidates(slug: string, env: string, defaultLocale: string) {
  const documents = useAllDocuments(slug, env, '')

  const candidates = useMemo(() => {
    const copies = documents.items.filter((item) => isCopyKey(item.key))
    return onePerKey(copies, defaultLocale).sort(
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

/** A folder Add copies can add whole, and how many of its copies it would add. */
export interface CopyFolder {
  prefix: string
  count: number
}

/**
 * Every folder that holds a candidate, at any depth (`general/`,
 * `general/buttons/`, …), with how many candidates sit anywhere under it,
 * sorted by prefix.
 *
 * Read from the candidates alone, so a folder holding only what the picker
 * never offers — `_schemas/`, `_lakes/`, a folder with nothing but its
 * `_index` — never appears. `_singletons/` does: its copies are offered.
 */
export function foldersOf(candidates: readonly Candidate[]): CopyFolder[] {
  const counts = new Map<string, number>()
  for (const { key } of candidates) {
    const segments = key.split('/')
    for (let depth = 1; depth < segments.length; depth++) {
      const prefix = `${segments.slice(0, depth).join('/')}/`
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
    }
  }
  return [...counts]
    .map(([prefix, count]) => ({ prefix, count }))
    .sort((a, b) => a.prefix.localeCompare(b.prefix))
}

/** The candidates anywhere under the folder `prefix` (ending in `/`), sorted by key. */
export function underFolder(candidates: readonly Candidate[], prefix: string): Candidate[] {
  return candidates
    .filter((candidate) => candidate.key.startsWith(prefix))
    .sort((a, b) => a.key.localeCompare(b.key))
}
