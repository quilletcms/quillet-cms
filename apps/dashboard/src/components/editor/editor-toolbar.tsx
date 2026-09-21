import type { ReactNode, Ref } from 'react'
import { Eye, Maximize2, Minimize2 } from 'lucide-react'
import { copy } from '@/lib/copy'

/**
 * The strip above an editor: what you can do to the text on the left, what the
 * editor has to say about it on the right.
 *
 * Above rather than below, and never in the top bar: the top bar is where the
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

/**
 * Opens and closes the live pane (design §7.2).
 *
 * A plain toggle button rather than a third tab on `ViewToggle`: Form and
 * JSON are two views of the *same* body, where only one can be on screen —
 * that is what a tablist is for. The preview is a second, independent thing
 * to look at beside whichever of those is open, so it is a button with a
 * pressed state, not a third stop on that tablist.
 *
 * Named *Content preview* rather than *Preview* since the editor also offers
 * **Preview on website**: one draws the body from its schema here, the other
 * opens the real site, and a person choosing between them has to be able to
 * tell which is which (draft-preview §7).
 */
export function PreviewToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={open}
      onClick={onToggle}
      className={[
        'rounded-lg border px-3 py-1 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        open
          ? 'border-transparent bg-secondary text-secondary-foreground'
          : 'text-muted-foreground hover:text-foreground',
      ].join(' ')}
    >
      {copy.contentPreview}
    </button>
  )
}

/**
 * What the two toggles below look like, pressed and not.
 *
 * `PreviewToggle` spells the same pair inline and is deliberately left alone:
 * it is one control, and lifting it would be a change to a shipped button for
 * the sake of a second one. Two of them is where a constant starts paying.
 */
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
