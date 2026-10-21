import { cn } from 'cn'
import { CONTENT_STATE_LABEL, type ContentState } from './content-status-state'

export type { ContentState }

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
 *
 * `label` is for a screen with room to say more than the index's one word —
 * the editor's "Changed since published" (spec §5.3). The state, and so the
 * dot, is the same either way.
 */
export function ContentStatus({ status, label }: { status: ContentState; label?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs whitespace-nowrap',
        status === 'draft' && 'text-muted-foreground',
      )}
    >
      <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', DOT[status])} />
      {label ?? CONTENT_STATE_LABEL[status]}
    </span>
  )
}
