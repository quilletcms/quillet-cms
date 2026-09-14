import { memo, useEffect, useState, type ReactNode } from 'react'
import { SeoCards } from '@/components/preview/seo-cards'
import { PreviewFrame, PREVIEW_WIDTHS, type PreviewWidth } from '@/lib/preview/frame'
import { readSeo } from '@/lib/preview/seo'
import { RenderedPreview } from '@/lib/preview/render'
import type { FieldSpec } from '@/lib/schema-form/field-spec'

export interface PreviewPaneProps {
  /** What the fields of this document are, from the same closure the form draws them from. */
  fields: FieldSpec[]
  /** The draft body, parsed — the same one the form and the JSON editor both feed. */
  body: Record<string, unknown>
  slug: string
  /** The document's own key: `readSeo`'s fallback title, and the Google card's fallback URL. */
  documentKey: string
}

/** How long a keystroke waits before the preview redraws (Task 6). */
const DEBOUNCE_MS = 150

/**
 * `value`, a beat behind — so the preview redraws a moment after typing stops
 * rather than on every keystroke.
 *
 * A `setTimeout` rather than `useDeferredValue`: the brief is a fixed wait,
 * and `useDeferredValue` makes no promise about how long "a beat" is — it
 * yields to whatever else React has queued, which is the right tool for
 * keeping a *list* responsive and the wrong one for a specific number of
 * milliseconds.
 */
function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms)
    return () => window.clearTimeout(timer)
  }, [value, ms])
  return debounced
}

/** Whether two JSON-shaped values hold the same content. Cheap enough for one field's slice. */
function sameContent(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/**
 * One root field, drawn on its own — the memoisation boundary.
 *
 * `fields` is the closure the form draws against and stays referentially
 * stable across a keystroke (it only changes when the schema itself does), so
 * `field` compares by identity; the value at that field is re-parsed JSON on
 * every keystroke anywhere in the document, so it compares by content. A page
 * of twenty blocks types into one field at a time — this is what keeps the
 * other nineteen from being asked to redraw for it.
 */
const MemoField = memo(
  function MemoField({
    field,
    value,
    slug,
  }: {
    field: FieldSpec
    value: unknown
    slug: string
  }): ReactNode {
    return (
      <RenderedPreview fields={[field]} body={{ [field.name]: value }} mode="content" slug={slug} />
    )
  },
  (prev, next) =>
    prev.field === next.field && prev.slug === next.slug && sameContent(prev.value, next.value),
)

/**
 * The three device widths, as a radio group (`preview-tab.tsx`'s own control,
 * repeated here because it is not exported: this pane and the builder's
 * Preview tab are two different screens that happen to want the same three
 * buttons).
 */
function WidthPicker({
  value,
  onChange,
}: {
  value: PreviewWidth
  onChange: (next: PreviewWidth) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Preview width"
      className="flex w-fit rounded-lg border p-0.5"
    >
      {PREVIEW_WIDTHS.map((entry) => (
        <button
          key={entry.value}
          type="button"
          role="radio"
          aria-checked={value === entry.value}
          onClick={() => onChange(entry.value)}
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

/**
 * What the page looks like, beside the form that is writing it (design §7.2).
 *
 * Offered for any document with a component (RULING 25) — the renderer does
 * not care whether the schema happens to be a page's, and withholding it
 * elsewhere would be a line drawn for no reason. `SeoCards` draws above the
 * page itself whenever `readSeo` finds a group, on any component that has one
 * — not only a page's.
 */
export function PreviewPane({ fields, body, slug, documentKey }: PreviewPaneProps): ReactNode {
  const debounced = useDebounced(body, DEBOUNCE_MS)
  const [width, setWidth] = useState<PreviewWidth>('desktop')
  const seo = readSeo(fields, debounced)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <WidthPicker value={width} onChange={setWidth} />
      <PreviewFrame width={width}>
        {seo === null ? null : <SeoCards seo={seo} documentKey={documentKey} slug={slug} />}
        {fields.map((field) => (
          <MemoField key={field.name} field={field} value={debounced[field.name]} slug={slug} />
        ))}
      </PreviewFrame>
    </div>
  )
}
