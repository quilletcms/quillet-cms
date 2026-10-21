import { cn } from 'cn'
import { Maximize2 } from 'lucide-react'
import type { AssetView } from '@/api/hooks/assets'
import { Button } from '@/components/ui/button'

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
 * The way to the full-size view from a tile or a row (`FilePreviewDialog`).
 *
 * Its own button beside the tile's, never inside it: the tile is already a
 * button — it opens the details — and a button nested in a button is one that
 * neither a keyboard nor a screen reader can reach. Named "Preview ‹name›" so
 * the two read apart: the file's name alone is the tile's.
 *
 * Outline and solid, so it reads on any picture in either theme, and never the
 * violet one: the page's primary is Upload files.
 */
export function PreviewFileButton({
  asset,
  onPreview,
  className,
}: {
  asset: AssetView
  onPreview: (asset: AssetView) => void
  className?: string
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon-sm"
      aria-label={`Preview ${asset.name}`}
      onClick={(event) => {
        // Nothing above it opens anything today; this keeps it that way if a
        // row or a card ever learns to.
        event.stopPropagation()
        onPreview(asset)
      }}
      className={cn(
        REVEAL,
        'bg-background shadow-sm dark:bg-background dark:hover:bg-muted',
        className,
      )}
    >
      <Maximize2 aria-hidden="true" />
    </Button>
  )
}
