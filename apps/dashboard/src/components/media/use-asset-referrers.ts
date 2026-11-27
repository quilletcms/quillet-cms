import { nameKeys } from '@/lib/name-keys'
import { useAssetReferences } from '@/api/hooks/assets'

/** The API's own sentence for a refused delete, said here before the attempt. */
export const ASSET_IN_USE_MESSAGE = 'This file is used by documents; remove it from them first.'

export interface AssetReferrers {
  /** How many documents — `env · key` pairs — point at the file. */
  count: number
  blocked: boolean
  /** `Used by N documents`, or `null`. */
  reason: string | null
  /** The refusal with the documents named, as `assetInUseMessage` would build it from a 409. */
  refusal: string | null
}

/**
 * The delete gate for a file, on the same terms as `useReferrers` for a
 * document: a courtesy, never the rule. The 409 is what refuses; a count
 * still loading or failed leaves the button exactly as it was, so a request
 * that has not come back cannot take an action away.
 *
 * Documents rather than places, and a document here is an `env · key` pair:
 * the same file in the same page in three locales is one page to go and edit,
 * while the same key on `main` and on `staging` is two.
 */
export function useAssetReferrers(
  slug: string,
  id: string,
  options: { enabled?: boolean } = {},
): AssetReferrers {
  const { data } = useAssetReferences(slug, id, options)
  const places = [...new Set((data?.usedBy ?? []).map((use) => `${use.env} · ${use.key}`))]
  const count = places.length
  return {
    count,
    blocked: count > 0,
    reason: count === 0 ? null : `Used by ${count} document${count === 1 ? '' : 's'}`,
    // The API's own sentence and the API's own way of naming the documents —
    // `assetInUseMessage` builds exactly this out of a 409 — so the dialog
    // reads the same before an attempt and after one.
    refusal: count === 0 ? null : `${ASSET_IN_USE_MESSAGE} ${nameKeys(places)}.`,
  }
}
