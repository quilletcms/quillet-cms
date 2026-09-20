import type { ReactNode } from 'react'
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
