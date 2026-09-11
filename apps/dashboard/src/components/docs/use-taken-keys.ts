import { useMemo } from 'react'
import { useAllDocuments } from '@/api/hooks/documents'

/**
 * Every key already in use in an environment, and whether that answer is one
 * the dialogs are allowed to act on yet.
 *
 * `useAllDocuments` returns `items: []` both while it is draining and when it
 * failed, so a guard written as `!taken.has(key)` passes in exactly the two
 * cases where nothing was checked. `ready` is the missing half: the dialogs
 * refuse to submit until it is true, and their schemas refuse the key rather
 * than waving it through with an empty set behind them.
 *
 * An infinite query refetches *every* page when it goes stale, so a zero
 * `staleTime` made each open of this dialog a full drain of the environment.
 * Thirty seconds is long enough that opening, closing and reopening costs
 * nothing, and short enough that a key created in another tab is refused
 * rather than waved through.
 */
export function useTakenKeys(slug: string, env: string): TakenKeys {
  const query = useAllDocuments(slug, env, '', { staleTime: 30_000 })
  const taken = useMemo(() => new Set(query.items.map((item) => item.key)), [query.items])

  return {
    taken,
    ready: !query.isPending && !query.isError,
    isPending: query.isPending,
    isError: query.isError,
    refetch: () => void query.refetch(),
  }
}

export interface TakenKeys {
  taken: Set<string>
  /** The listing is loaded, so `taken` is the whole of it. */
  ready: boolean
  isPending: boolean
  isError: boolean
  refetch: () => void
}
