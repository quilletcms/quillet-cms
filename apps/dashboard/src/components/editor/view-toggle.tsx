import { useRef } from 'react'
import { Ban } from 'lucide-react'
import { cn } from 'cn'
import { VIEWS } from './use-view-choice'
import type { View } from './use-view-choice'

interface ViewToggleProps {
  view: View
  onChange: (view: View) => void
  /**
   * Why the form cannot be used, or `null` when it can.
   *
   * A sentence rather than a flag, because it is shown twice: beside the toggle
   * for anybody reading the screen, and on the tab itself for anybody who only
   * reaches it with the keyboard (spec §9.4). The JSON view is the escape hatch
   * and is never unavailable — going back to it always works.
   */
  unavailable: string | null
  /** The id of each view's panel, so a tab says what it controls. */
  panelIds: Record<View, string>
}

/**
 * Form or JSON, as a tablist (spec §9.4).
 *
 * A tablist and not two buttons, because that is what it is: two named views of
 * one document, only one on screen at a time. Which means the arrow keys have
 * to move between them and Tab has to leave — a roving `tabIndex`, which is the
 * one piece of plumbing the pattern cannot be had without.
 *
 * The Form tab stays *focusable* while it is unavailable: `aria-disabled` and
 * not `disabled`, so somebody arriving on it is told why rather than finding a
 * control that cannot be reached and never explains itself.
 */
export function ViewToggle({ view, onChange, unavailable, panelIds }: ViewToggleProps) {
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({})

  function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, at: number) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    // Wrapping, which is what a two-tab list makes obvious: either arrow from
    // either tab lands on the other one.
    const next = VIEWS[(at + step + VIEWS.length) % VIEWS.length]
    tabs.current[next.value]?.focus()
    if (next.value !== view && (next.value === 'json' || unavailable === null)) {
      onChange(next.value)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div role="tablist" aria-label="Document view" className="flex gap-1 rounded-lg border p-0.5">
        {VIEWS.map((tab, at) => {
          const blocked = tab.value === 'form' && unavailable !== null
          const selected = view === tab.value
          return (
            <button
              key={tab.value}
              ref={(element) => {
                tabs.current[tab.value] = element
              }}
              type="button"
              role="tab"
              id={`${panelIds[tab.value]}-tab`}
              aria-selected={selected}
              aria-controls={panelIds[tab.value]}
              aria-disabled={blocked || undefined}
              aria-description={blocked ? unavailable : undefined}
              // The roving part: one tab stop for the whole list, and the
              // selected tab is the one it lands on.
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => onKeyDown(event, at)}
              // Never for the tab that is already selected: the JSON view is
              // where a document with unparseable text has been *sent*, and
              // pressing JSON there would rewrite a remembered "form" into a
              // preference nobody chose.
              onClick={() => {
                if (!blocked && tab.value !== view) onChange(tab.value)
              }}
              // Not dimmed, and the same trade the builder's own tablist makes.
              // `text-muted-foreground` is 4.74:1 on this ground; half opacity
              // on top of it measured **1.98:1** in Chrome, and axe reports
              // clean because `opacity` on the element defeats its
              // computation entirely. The icon is the second carrier instead
              // (§9.4) — the thing colour alone was never allowed to be.
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                selected ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground',
              )}
            >
              {blocked ? <Ban aria-hidden="true" className="size-3.5" /> : null}
              {tab.label}
            </button>
          )
        })}
      </div>
      {unavailable === null ? null : <p className="text-xs text-muted-foreground">{unavailable}</p>}
    </div>
  )
}
