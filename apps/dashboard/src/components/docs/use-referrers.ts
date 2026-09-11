import { useReferences } from '@/api/hooks/references'

/** What a row knows about the documents pointing at it. */
export interface Referrers {
  /** How many *documents* point here — not how many places they point from. */
  count: number
  /** Whether the action should be taken away before it is attempted. */
  blocked: boolean
  /** Why, in the one sentence the button says twice. `null` when it is free. */
  reason: string | null
}

/**
 * Whether anything points at this document, for the actions that would break it.
 *
 * A courtesy rather than the rule: the API refuses a delete or a rename of a
 * referenced document with a 409, and that refusal is the one that counts — it
 * is made against the environment at the moment of the write, where this is a
 * count that arrived a second ago. So a count that is still loading, or one
 * that failed to load, leaves the action exactly where it was. Disabling a
 * button because a request has not come back yet is how a person ends up
 * unable to delete a document nothing points at.
 *
 * Documents rather than places, because that is what somebody has to go and
 * open: a page pointing here from three slots is one document to edit.
 */
export function useReferrers(slug: string, env: string, key: string, locale: string): Referrers {
  const { data } = useReferences(slug, env, key, locale)
  const count = new Set((data?.usedBy ?? []).map((use) => use.key)).size
  return {
    count,
    blocked: count > 0,
    reason: count === 0 ? null : `Used by ${count} document${count === 1 ? '' : 's'}`,
  }
}
