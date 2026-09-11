import type { ReactNode } from 'react'
import { cn } from 'cn'
import { isApiError } from '@/api/errors'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'

interface ErrorStateProps {
  /** Whatever the query threw. Only an `ApiError` has a message for a person. */
  error: unknown
  onRetry: () => void
  /**
   * Somewhere else to go when trying again is not the answer — a project that
   * does not exist will not start existing on a second attempt, and a screen
   * whose only offer is a button that changes nothing is a dead end.
   */
  action?: ReactNode
  className?: string
}

/**
 * A screen that could not load.
 *
 * The API writes its `message` for the person who will read it — "Folder blog/
 * accepts changes only from the CLI" says more than any generic sentence could
 * — so it is shown verbatim. Anything else is a `TypeError` from a dropped
 * connection or a bug, whose message is written for a developer; that gets the
 * generic copy instead, because a stack-shaped string in the middle of a page
 * is worse than an honest shrug.
 *
 * `role="alert"` is on the sentence and not on the box. A live region is read
 * out whole every time it appears, and a box that held its own buttons would
 * announce "Try again, button, All projects, link" after the one thing worth
 * interrupting for (spec §9.4). The controls sit beside it, reached the
 * ordinary way.
 */
export function ErrorState({ error, onRetry, action, className }: ErrorStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center',
        className,
      )}
    >
      <p role="alert" className="max-w-prose text-sm text-balance">
        {isApiError(error) ? error.message : copy.somethingWentWrong}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="outline" onClick={onRetry}>
          {copy.tryAgain}
        </Button>
        {action}
      </div>
    </div>
  )
}
