import { cn } from 'cn'
import { Skeleton } from '@/components/ui/skeleton'

interface LoadingStateProps {
  /** What is loading, as a sentence — it is the region's accessible name. */
  label: string
  /** How many placeholder rows to draw. */
  rows?: number
  className?: string
}

/**
 * The wait, drawn as the shape of what is coming.
 *
 * Skeletons say nothing to a screen reader, so the region carries the label and
 * announces politely: a person who cannot see the shimmer still hears that the
 * page is working rather than empty.
 */
export function LoadingState({ label, rows = 3, className }: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label}
      className={cn('flex flex-col gap-2', className)}
    >
      {Array.from({ length: rows }, (_, row) => (
        <Skeleton key={row} className="h-8 w-full" />
      ))}
    </div>
  )
}
