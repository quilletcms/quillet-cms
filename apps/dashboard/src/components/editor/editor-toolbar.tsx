import type { ReactNode } from 'react'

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
