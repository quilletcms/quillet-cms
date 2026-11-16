import type { ReactNode } from 'react'
import { useStoredChoice } from '@/lib/use-stored-choice'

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

/** Which of its two panes the Markdown source shows (§3.3). */
export type SourceLayout = 'editor' | 'split' | 'preview'

export const SOURCE_LAYOUTS: readonly { value: SourceLayout; label: string }[] = [
  { value: 'editor', label: 'Editor' },
  { value: 'split', label: 'Split' },
  { value: 'preview', label: 'Preview' },
]

/**
 * Where the choice is remembered: one answer for every Markdown body in the
 * dashboard, because it is a habit of the writer's — markup alone, or beside
 * what it renders as — rather than a fact about one document.
 */
const SOURCE_LAYOUT_KEY = 'quillet.markdown.layout'

/** Split until somebody says otherwise: the preview beside the text is what Source is for. */
export function useSourceLayout(): [SourceLayout, (next: SourceLayout) => void] {
  return useStoredChoice(
    SOURCE_LAYOUT_KEY,
    SOURCE_LAYOUTS.map((entry) => entry.value),
    'split',
  )
}

/**
 * The text, the rendered document, or both side by side (§3.3).
 *
 * A radio group rather than tabs, for the reason `WidthPicker` gives: the three
 * are arrangements of the same two panes, not three panels. Offered only where
 * there are two panes to arrange — in Visual the surface *is* the rendered
 * document, and below the breakpoint Source is already Write and Preview tabs.
 */
export function SourceLayoutPicker({
  value,
  onChange,
}: {
  value: SourceLayout
  onChange: (next: SourceLayout) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Source layout"
      className="flex w-fit rounded-lg border p-0.5"
    >
      {SOURCE_LAYOUTS.map((entry, index) => (
        <button
          key={entry.value}
          type="button"
          role="radio"
          aria-checked={value === entry.value}
          tabIndex={value === entry.value ? 0 : -1}
          onClick={() => onChange(entry.value)}
          onKeyDown={(event) => {
            const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
            if (step === 0) return
            event.preventDefault()
            const nextIndex = (index + step + SOURCE_LAYOUTS.length) % SOURCE_LAYOUTS.length
            onChange(SOURCE_LAYOUTS[nextIndex].value)
            // By position in the group, as `WidthPicker` does it, so the wrap
            // from the last to the first takes focus with it.
            const target = event.currentTarget.parentElement?.children[nextIndex]
            if (target instanceof HTMLElement) target.focus()
          }}
          className={[
            'rounded-md px-3 py-1 text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
            value === entry.value
              ? 'bg-muted font-medium text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          ].join(' ')}
        >
          {entry.label}
        </button>
      ))}
    </div>
  )
}
