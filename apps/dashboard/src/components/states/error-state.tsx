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
 */
export function ErrorState({ error, onRetry, action, className }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center',
        className,
      )}
    >
      <p className="max-w-prose text-sm text-balance">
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
