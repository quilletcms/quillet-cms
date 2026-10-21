import type { ReactNode, Ref } from 'react'
import { Eye, Maximize2, Minimize2 } from 'lucide-react'

/**
 * The strip above an editor: what you can do to the text on the left, what the
 * editor has to say about it on the right.
 *
 * Above rather than below, and never in the page bar: the page bar is where the
 * *document's* actions live (spec §9.2) — saving it, publishing it — and a
 * button that only reformats the text in front of you is not one of those. One
 * component so a second editor cannot invent a second place to put them.
 */
export function EditorToolbar({
  children,
  message,
}: {
  children?: ReactNode
  message?: ReactNode
}) {
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-2">
      {children}
      {message ? <div className="min-w-0 flex-1">{message}</div> : null}
    </div>
  )
}

/** What the two toggles below look like, pressed and not. */
function toggleClass(pressed: boolean) {
  return [
    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
    pressed
      ? 'border-transparent bg-secondary text-secondary-foreground'
      : 'text-muted-foreground hover:text-foreground',
  ].join(' ')
}

/**
 * Hides the aside and gives the body the whole width (design §3.3).
 *
 * A pressed button rather than a mode: the aside is still what it was, and the
 * person is asking for room rather than for a different screen. The label is
 * the verb for what pressing it does, so it reads the same to somebody who
 * hears it as to somebody who sees the icon — and `aria-pressed` carries the
 * state, which is what a toggle owes a screen reader beyond its name.
 */
export function ExpandToggle({
  expanded,
  onToggle,
  ref,
}: {
  expanded: boolean
  onToggle: () => void
  /**
   * So `Escape` can hand focus back to the control that took the width away.
   * Collapsing from inside the editor leaves the keyboard nowhere sensible
   * otherwise: the button is what undid it, so it is where the person is.
   */
  ref?: Ref<HTMLButtonElement>
}) {
  const Icon = expanded ? Minimize2 : Maximize2
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={expanded}
      onClick={onToggle}
      className={toggleClass(expanded)}
    >
      <Icon aria-hidden="true" className="size-4" />
      {expanded ? 'Collapse' : 'Expand'}
    </button>
  )
}

/**
 * The rendered Markdown, alone and full width (design §3.3).
 *
 * Offered only in Source, where there are two panes to choose between. In
 * Visual the surface *is* the rendered document, and a button offering to show
 * it instead of itself would be a button that does nothing.
 */
export function PreviewOnlyToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-pressed={open} onClick={onToggle} className={toggleClass(open)}>
      <Eye aria-hidden="true" className="size-4" />
      Preview only
    </button>
  )
}
