import type { ReactNode } from 'react'

interface ActionBarProps {
  /** A line about the form as a whole, for the screens wide enough to hold it. */
  note?: string
  /** The form's buttons, submit last. */
  children: ReactNode
}

/**
 * A long form's buttons, kept in view at the bottom of the window however far
 * down the form somebody is (spec §5.3, §6.6).
 *
 * Only the bar: it is placed inside the `<form>` by its caller, so a submit
 * button in it is still the form's own and Enter still submits. The note is
 * the first thing to go on a phone, where the buttons need the width.
 */
export function ActionBar({ note, children }: ActionBarProps) {
  return (
    <div className="sticky bottom-0 flex h-16 items-center gap-2 border-t bg-background/90 backdrop-blur">
      {note ? <p className="hidden text-sm text-muted-foreground sm:block">{note}</p> : null}
      <div className="ml-auto flex items-center gap-2">{children}</div>
    </div>
  )
}
