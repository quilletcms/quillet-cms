import { cn } from 'cn'
import { Maximize2 } from 'lucide-react'
import type { AssetView } from '@/api/hooks/assets'

/**
 * Hidden until the file it belongs to is pointed at or holds focus, and shown
 * for good where nothing can point (`hover: none`, a phone): a grid of
 * pictures each wearing a button is a grid of buttons, and a phone that hid
 * this until a hover would never show it at all.
 *
 * The group is `file` — the tile's wrapper and the table's row both declare
 * it, so the one string serves both layouts.
 */
const REVEAL =
  'opacity-0 transition-opacity group-hover/file:opacity-100 group-focus-within/file:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'

/**
 * A solid chip rather than a quiet icon: it sits on whatever the picture is —
 * dark, light or busy — and has to read on all of them, in both themes. The
 * popover's own surface at 90%, a hairline border and a shadow lift it off a
 * picture of the same colour as the page.
 */
const CHIP =
  'inline-flex size-7 items-center justify-center rounded-md border bg-background/90 text-foreground shadow-sm backdrop-blur-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50'

/**
 * The way to the full-size view from a tile or a row (`FilePreviewDialog`).
 *
 * Its own button beside the tile's, never inside it: the tile is already a
 * button — it opens the details — and a button nested in a button is one that
 * neither a keyboard nor a screen reader can reach. Named "Preview ‹name›" so
 * the two read apart: the file's name alone is the tile's.
 *
 * Never the violet one: the page's primary is Upload files.
 *
 * It hands its own element over with the file, so the dialog can give focus
 * back to it on closing — in Safari and Firefox a clicked button never had
 * focus to give back.
 */
export function PreviewFileButton({
  asset,
  onPreview,
  className,
}: {
  asset: AssetView
  onPreview: (asset: AssetView, opener: HTMLElement) => void
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={`Preview ${asset.name}`}
      onClick={(event) => {
        // Nothing above it opens anything today; this keeps it that way if a
        // row or a card ever learns to.
        event.stopPropagation()
        onPreview(asset, event.currentTarget)
      }}
      className={cn(CHIP, REVEAL, className)}
    >
      <Maximize2 aria-hidden="true" className="size-4" />
    </button>
  )
}
