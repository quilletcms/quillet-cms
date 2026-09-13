import { LayoutGrid, List } from 'lucide-react'
import { cn } from 'cn'
import type { Layout } from './use-layout-choice'

const OPTIONS: { value: Layout; label: string; Icon: typeof LayoutGrid }[] = [
  { value: 'grid', label: 'Grid', Icon: LayoutGrid },
  { value: 'list', label: 'List', Icon: List },
]

/**
 * Grid or list, as a radio group (spec §9.1): two mutually exclusive choices,
 * which is what a radio group *is*, and the one pattern a screen reader
 * announces as "Layout, Grid, selected, 1 of 2". Arrow keys move between the
 * two as the pattern requires; the roving tab stop is the checked one, so the
 * pair costs one stop on the way to the grid rather than two.
 */
export function LayoutToggle({
  value,
  onChange,
}: {
  value: Layout
  onChange: (next: Layout) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Layout"
      className="flex shrink-0 rounded-lg border border-input p-0.5"
    >
      {OPTIONS.map(({ value: option, label, Icon }) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          aria-label={label}
          tabIndex={value === option ? 0 : -1}
          onClick={() => onChange(option)}
          onKeyDown={(event) => {
            // Two options, so either arrow means "the other one" — and the
            // focus follows the selection, which is what the pattern asks for
            // when choosing is free.
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            const other = option === 'grid' ? 'list' : 'grid'
            onChange(other)
            const sibling =
              event.currentTarget[
                option === 'grid' ? 'nextElementSibling' : 'previousElementSibling'
              ]
            if (sibling instanceof HTMLElement) sibling.focus()
          }}
          className={cn(
            'rounded-md px-2 py-1 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
            value === option
              ? 'bg-muted text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon aria-hidden="true" className="size-4" />
        </button>
      ))}
    </div>
  )
}
