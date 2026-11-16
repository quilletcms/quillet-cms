import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SeoCards } from '@/components/preview/seo-cards'
import { PreviewFrame, WidthPicker, type PreviewWidth } from '@/lib/preview/frame'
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
  /**
   * Called with a block's key (`blockKey` in `render.tsx`) when its `.qp-block`
   * is clicked in the preview — the form's side of the click-through scrolls to
   * it and highlights it. Omitted where there is no form beside this pane to
   * point at.
   */
  onBlockClick?: (key: string) => void
  /**
   * The `data-block` key to outline in the preview, driven by hovering the
   * matching block on the form; `null` or omitted outlines nothing.
   */
  highlightBlock?: string | null
  /**
   * Closes the pane, from the pane: the menu that opened it is a row and a
   * click away, and a column somebody wants gone should say how where it is.
   */
  onClose?: () => void
}

/**
 * The block key a click landed on, or `null` for a click that missed every
 * `.qp-block`.
 *
 * `event.target` is a node of the *iframe's* document, not this one — a
 * separate realm with its own `Element` constructor, so `instanceof Element`
 * against this document's global would misreport it as not an element at
 * all. Duck-typing `closest` sidesteps that entirely.
 */
function blockKeyAt(target: EventTarget | null): string | null {
  const element = target as { closest?: (selector: string) => Element | null } | null
  const block = element?.closest?.('.qp-block')
  if (block === null || block === undefined) return null
  return block.getAttribute('data-block')
}

/** How long a keystroke waits before the preview redraws. */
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

/**
 * What the page looks like, beside the form that is writing it (design §7.2).
 *
 * Offered for any document with a component — the renderer does not care
 * whether the schema happens to be a page's, and withholding it elsewhere
 * would be a line drawn for no reason. `SeoCards` draws above the page itself
 * whenever `readSeo` finds a group, on any component that has one — not only
 * a page's.
 *
 * Draws the whole field list through one `RenderedPreview` call, exactly as
 * the builder's own Preview tab does (`preview-tab.tsx`) — the two used to
 * diverge here, each field drawn through its own `RenderedPreview` behind a
 * memo boundary, which reset `rolesIn`'s "first plain string is the heading"
 * rule per field instead of over the whole list: three plain strings in a row
 * drew three `h1`s instead of one. `render.tsx`'s own `Fields` now does that
 * per-field memoisation internally, so calling it once here costs nothing and
 * keeps the two previews structurally identical.
 */
export function PreviewPane({
  fields,
  body,
  slug,
  documentKey,
  onBlockClick,
  highlightBlock,
  onClose,
}: PreviewPaneProps): ReactNode {
  const debounced = useDebounced(body, DEBOUNCE_MS)
  const [width, setWidth] = useState<PreviewWidth>('desktop')
  const seo = readSeo(fields, debounced)
  const rootRef = useRef<HTMLDivElement>(null)

  // The other half of the click-through: a plain React `onClick`, not a
  // manually attached native listener. `.qp-block` is drawn by a portal into
  // the iframe's document, but a portal stays part of the *React* tree it was
  // created from, so React still delegates the event here — confirmed in real
  // Chromium; nothing about the sandbox forbids it, because the code that runs
  // is this component's, not the frame's own.
  function onClick(event: MouseEvent<HTMLDivElement>): void {
    if (onBlockClick === undefined) return
    const key = blockKeyAt(event.target)
    if (key !== null) onBlockClick(key)
  }

  // Outlining a hovered block (the click-through's other direction) is done by
  // toggling a class on the frame's own DOM rather than by threading the key
  // through `RenderedPreview`: the renderer memoises each field's own slice of
  // the body (`render.tsx`), and a highlight that came and went with every
  // hover would have to bust that memo for the whole document on every mouse
  // move. Direct DOM manipulation from outside is exactly what the sandbox
  // still allows — it is script *inside* the frame that is forbidden, not the
  // parent reaching in.
  useEffect(() => {
    const root = rootRef.current
    if (root === null) return
    for (const block of root.querySelectorAll<HTMLElement>('.qp-block')) {
      const active =
        highlightBlock !== null && highlightBlock !== undefined
          ? block.dataset.block === highlightBlock
          : false
      block.classList.toggle('qp-block-active', active)
    }
  }, [highlightBlock, debounced])

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <WidthPicker value={width} onChange={setWidth} />
        {onClose ? (
          <Button variant="ghost" size="icon-sm" aria-label="Close preview" onClick={onClose}>
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      <PreviewFrame width={width}>
        <div ref={rootRef} onClick={onClick}>
          {seo === null ? null : <SeoCards seo={seo} documentKey={documentKey} slug={slug} />}
          <RenderedPreview fields={fields} body={debounced} mode="content" slug={slug} />
        </div>
      </PreviewFrame>
    </div>
  )
}
