import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useIsDark } from '@/lib/theme'
import previewCss from './preview.css?raw'

/** The three widths the preview offers, and how wide each one is. */
export type PreviewWidth = 'desktop' | 'tablet' | 'phone'

/**
 * `null` for desktop: it takes whatever room the pane has, which is the honest
 * answer for "the widest this will be drawn". The other two are the widths the
 * devices themselves report, not round numbers.
 */
export const PREVIEW_WIDTHS: readonly { value: PreviewWidth; label: string; px: number | null }[] =
  [
    { value: 'desktop', label: 'Desktop', px: null },
    { value: 'tablet', label: 'Tablet', px: 768 },
    { value: 'phone', label: 'Phone', px: 390 },
  ]

/**
 * The three device widths, as a radio group rather than a tablist: choosing
 * one narrows the same frame, it does not swap panels, so `Tabs` would
 * misdescribe the control — and there is no `ToggleGroup` primitive in this
 * dashboard to reach for instead. Modelled on `ModeToggle` in
 * `instances-list.tsx`, the pattern this codebase already uses for a small,
 * mutually exclusive choice.
 *
 * One control for both the builder's Preview tab and the document editor's
 * live pane: the two used to be pasted copies that quietly drifted apart
 * — the pane's had no roving `tabIndex` and no `onKeyDown`, so its three
 * buttons were all tab stops and its arrow keys did nothing, while the
 * identical-looking control in the builder was arrow-navigable.
 */
export function WidthPicker({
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
      {PREVIEW_WIDTHS.map((entry, index) => (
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
            const nextIndex = (index + step + PREVIEW_WIDTHS.length) % PREVIEW_WIDTHS.length
            onChange(PREVIEW_WIDTHS[nextIndex].value)
            // By position rather than by walking the DOM from the button that
            // was focused: the previous copy of this control (`preview-tab.tsx`,
            // before the two were unified) read `nextElementSibling`/
            // `previousElementSibling` off the button whose *value* had just
            // changed, which is `null` on the last button wrapping to the
            // first — the value wrapped but focus stayed behind on a
            // `tabIndex={-1}` element. Reading the sibling list itself instead
            // of the DOM's neighbour relation always has an entry at the
            // wrapped index.
            const group = event.currentTarget.parentElement
            const target = group?.children[nextIndex]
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

/**
 * An isolated document to draw a preview in (design §5.4).
 *
 * Three things the dashboard's own DOM cannot give: no Tailwind reaching in, a
 * width toggle that real media queries answer, and — the one that matters — a
 * document that **cannot execute script**. `sandbox="allow-same-origin"` with
 * no `allow-scripts` is what makes it safe to draw rich text from a draft the
 * API has never sanitised: an injected `<script>` or `onerror=` is inert.
 *
 * The parent's React still drives it, because a portal renders from the
 * parent's tree into the child's DOM and the code doing the rendering runs out
 * here, in a document that is not sandboxed.
 */
export function PreviewFrame({
  width,
  children,
}: {
  width: PreviewWidth
  children: ReactNode
}): ReactNode {
  const ref = useRef<HTMLIFrameElement>(null)
  const [body, setBody] = useState<HTMLElement | null>(null)
  // Read off the *dashboard's* document, not the frame's own: the frame is a
  // second document and starts every load with neither the `.dark` class nor
  // the choice behind it, so without this a Dark choice on a light OS drew a
  // white preview of somebody's own site.
  const dark = useIsDark()

  // A function rather than inline in the effect, because it has to run twice:
  // once for the document the iframe already has, and again on `onLoad` if
  // that document is ever replaced — `about:blank` on the way to its real
  // load, or a reload the browser decides to do on its own. Idempotent by the
  // same `qp-style` guard either way, so running it twice for one document
  // does no more work the second time.
  const setup = useCallback(() => {
    const doc = ref.current?.contentDocument
    if (doc === null || doc === undefined) return
    // Injected rather than linked: a `<link>` would be a request the sandbox
    // has to be allowed to make, and the stylesheet is small enough that one
    // string is cheaper than one round trip.
    if (doc.getElementById('qp-style') === null) {
      const style = doc.createElement('style')
      style.id = 'qp-style'
      style.textContent = previewCss
      doc.head.append(style)
    }
    doc.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
    setBody(doc.body)
  }, [dark])

  useEffect(() => {
    setup()
  }, [setup])

  const px = PREVIEW_WIDTHS.find((entry) => entry.value === width)?.px ?? null

  return (
    <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-muted/30 p-4">
      <iframe
        ref={ref}
        title="Preview"
        sandbox="allow-same-origin"
        onLoad={setup}
        className="h-full min-h-0 rounded-lg border bg-background shadow-sm"
        style={{ width: px === null ? '100%' : `${px}px` }}
      />
      {body === null ? null : createPortal(children, body)}
    </div>
  )
}
