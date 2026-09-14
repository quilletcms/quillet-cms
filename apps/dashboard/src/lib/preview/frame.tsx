import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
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

  useEffect(() => {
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
    setBody(doc.body)
  }, [])

  const px = PREVIEW_WIDTHS.find((entry) => entry.value === width)?.px ?? null

  return (
    <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-muted/30 p-4">
      <iframe
        ref={ref}
        title="Preview"
        sandbox="allow-same-origin"
        className="h-full min-h-0 rounded-lg border bg-background shadow-sm"
        style={{ width: px === null ? '100%' : `${px}px` }}
      />
      {body === null ? null : createPortal(children, body)}
    </div>
  )
}
