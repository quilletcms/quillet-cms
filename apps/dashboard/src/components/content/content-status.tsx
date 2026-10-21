import { cn } from 'cn'

/** Where a document stands against what its sites are reading (spec §5.2). */
export type ContentState = 'live' | 'changed' | 'draft'

/**
 * The state, from the two numbers every listing row already carries.
 *
 * Published when the published version is the current one, Changed when it is
 * behind, Draft when nothing has been published. The API publishes a version
 * that exists, so a published version ahead of the current one cannot happen;
 * it reads as Published rather than as a fourth state nobody would see.
 */
export function contentStatus(row: {
  version: number | null
  publishedVersion: number | null
}): ContentState {
  if (row.publishedVersion === null || row.version === null) return 'draft'
  return row.publishedVersion < row.version ? 'changed' : 'live'
}

/** The word for each state, which is what carries the meaning (spec §4). */
export const CONTENT_STATE_LABEL: Record<ContentState, string> = {
  live: 'Published',
  changed: 'Changed',
  draft: 'Draft',
}

/**
 * A draft is hollow: it has no status colour because there is nothing live to
 * compare it with, and its word is muted for the same reason.
 */
const DOT: Record<ContentState, string> = {
  live: 'bg-status-live',
  changed: 'bg-status-changed',
  draft: 'border border-muted-foreground',
}

/**
 * A state as a 6 px dot and its word (spec §4, §5.2).
 *
 * The word always carries the meaning and the dot is a second cue, so the dot
 * is hidden from the accessibility tree: a screen reader hears "Changed" once,
 * and nobody needs to tell amber from green to read the column. The status
 * colours are for content state and nothing else.
 */
export function ContentStatus({ status }: { status: ContentState }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs whitespace-nowrap',
        status === 'draft' && 'text-muted-foreground',
      )}
    >
      <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', DOT[status])} />
      {CONTENT_STATE_LABEL[status]}
    </span>
  )
}
