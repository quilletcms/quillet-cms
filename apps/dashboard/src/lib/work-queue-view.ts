import type { components } from '@/api/schema'

export type WorkQueueView = components['schemas']['WorkQueuePage']['view']

/**
 * The views, in the order an editor works through them.
 *
 * Here rather than beside the control, exactly as `KIND_LABEL` is: the heading,
 * the option and the empty state are three places that have to call a view the
 * same thing.
 *
 * "All content" is the *absence* of a `?view=`, not a fifth value of it: the
 * plain index is what that address has always meant, and a link somebody
 * already holds must not start selecting a view.
 */
export const VIEW_LABEL: Record<WorkQueueView, string> = {
  unpublished: 'Unpublished changes',
  missing: 'Missing translations',
  partial: 'Partial translations',
  'needs-review': 'Needs review',
}

/** A tuple, so it can also be a `z.enum`. */
export const VIEWS = Object.keys(VIEW_LABEL) as [WorkQueueView, ...WorkQueueView[]]

/** How each view reads in the sentence an empty one shows. */
export const VIEW_NOTHING: Record<WorkQueueView, string> = {
  unpublished: 'waiting to be published',
  missing: 'missing a translation',
  partial: 'a partial translation',
  'needs-review': 'waiting for a review',
}
