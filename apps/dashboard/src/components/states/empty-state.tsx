import type { ReactNode } from 'react'
import { cn } from 'cn'

interface EmptyStateProps {
  title: string
  description: ReactNode
  /** The one thing to do from here — usually the button that fills the void. */
  action?: ReactNode
  className?: string
}

/**
 * Nothing here yet, said in a way that tells the person what "here" is for.
 *
 * Not an error and not a failure: no `role="alert"`, no red. An empty list is
 * an ordinary state of a new project, and the description exists to explain the
 * thing that is missing rather than apologise for its absence.
 */
export function EmptyState({ title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-12 text-center',
        className,
      )}
    >
      <h3 className="font-heading text-base font-medium">{title}</h3>
      <p className="max-w-prose text-sm text-balance text-muted-foreground">{description}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  )
}
