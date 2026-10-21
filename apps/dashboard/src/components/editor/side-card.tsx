import { useId, type ReactNode } from 'react'
import { cn } from 'cn'

interface SideCardProps {
  /** The card's heading, drawn as its header row. */
  title: ReactNode
  /**
   * The region's name, when the heading is not one: a heading that counts
   * ("2 fields inherited from en-US") changes under the reader, and a landmark
   * should be called the same thing every time it is reached.
   */
  label?: string
  /** Extra classes for the body, for a card whose contents sit tighter. */
  className?: string
  children: ReactNode
}

/**
 * One card of the editor's details column (spec §5.3): a header row naming
 * it, and its contents under a rule.
 *
 * A named region, as each of these panels was before it was a card: a reader
 * moving by landmarks reaches Translations or Change note by name. The
 * heading is an `h3`, under the column's own (`About this document`), so the
 * outline nests them where the eye does.
 */
export function SideCard({ title, label, className, children }: SideCardProps) {
  const headingId = useId()
  return (
    <section
      aria-label={label}
      aria-labelledby={label === undefined ? headingId : undefined}
      className="min-w-0 rounded-xl border bg-card"
    >
      <h3 id={headingId} className="border-b px-4 py-3 font-heading text-sm font-semibold">
        {title}
      </h3>
      <div className={cn('flex flex-col gap-4 p-4', className)}>{children}</div>
    </section>
  )
}
