import { inUseRefusal } from '@/api/errors'
import { useReferences } from '@/api/hooks/references'
import { copy } from '@/lib/copy'
import { lakeNameOf } from '@/lib/key'

/**
 * The sentence the API answers a refused delete or rename with, spelled here
 * too so the dashboard can say it before asking.
 *
 * The server is still the one that refuses — this is the same courtesy
 * `lib/key.ts` pays the key grammar — so being told twice is not being told two
 * different things.
 */
export const IN_USE_MESSAGE =
  'This document is referenced by other documents; remove those references first.'

/** What a row knows about the documents pointing at it. */
export interface Referrers {
  /**
   * How many documents and data lakes point here — not how many places they
   * point from.
   */
  count: number
  /** Whether the action should be taken away before it is attempted. */
  blocked: boolean
  /** Why, in the one sentence the button says twice. `null` when it is free. */
  reason: string | null
  /**
   * The refusal a dialog shows, with the documents named.
   *
   * Word for word what `inUseMessage` builds out of the API's own 409, because
   * a dialog shows this one before an attempt and that one after: two spellings
   * of one fact, in one dialog, read as two different problems.
   */
  refusal: string | null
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
 *
 * `enabled` is not optional in practice: these hooks hang off rows, and a
 * folder of forty documents that asked on render would open forty requests
 * nobody had reached for. The caller turns it on when somebody opens the action
 * it would refuse — and what was learnt then stays in the cache, so the button
 * can say it from that point on without asking again.
 */
export function useReferrers(
  slug: string,
  env: string,
  key: string,
  locale: string,
  options: { enabled?: boolean } = {},
): Referrers {
  const { data } = useReferences(slug, env, key, locale, options)
  const keys = [...new Set((data?.usedBy ?? []).map((use) => use.key))]
  const count = keys.length
  // A lake holding a copy is counted like a document — it blocks the same
  // delete — but said apart, because it is fixed somewhere else (§8.3).
  const lakes = keys.filter((referrer) => lakeNameOf(referrer) !== null).length
  return {
    count,
    blocked: count > 0,
    reason: count === 0 ? null : copy.lakes.usedByReason(count - lakes, lakes),
    // The API's own sentence and the API's own way of naming the referrers —
    // `inUseMessage` builds exactly this out of a 409 — so the dialog reads the
    // same before an attempt and after one.
    refusal: count === 0 ? null : inUseRefusal(keys, IN_USE_MESSAGE),
  }
}
