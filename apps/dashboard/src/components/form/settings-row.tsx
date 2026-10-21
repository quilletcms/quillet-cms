import { useId, type ReactNode } from 'react'

interface SettingsRowProps {
  title: string
  /** What the fields are for, said once here so no field's help has to repeat it. */
  description: string
  children: ReactNode
}

/**
 * One group of a long form: what it is on the left, its fields in a card on
 * the right (spec §5.2, §6.6).
 *
 * A `section` named by its own heading, so a screen reader's list of regions
 * reads as the form's table of contents. Below `md` the two columns stack and
 * the description sits above the card it describes. Rows draw the hairline
 * under themselves and the last one does not, so they want a parent of their
 * own: anything after them in the same parent turns the last row's line back on.
 */
export function SettingsRow({ title, description, children }: SettingsRowProps) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className="grid grid-cols-1 gap-4 border-b py-8 last:border-b-0 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10"
    >
      <div>
        <h2 id={titleId} className="text-sm font-semibold">
          {title}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-5 rounded-xl border bg-card p-5">{children}</div>
    </section>
  )
}
