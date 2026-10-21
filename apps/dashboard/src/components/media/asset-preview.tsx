import { Maximize2 } from 'lucide-react'
import { variantUrl, type AssetView } from '@/api/hooks/assets'
import { Button } from '@/components/ui/button'
import { AssetThumb } from './asset-tile'

/** The width the sheet's picture is asked at (spec §9.3). */
const PREVIEW_WIDTH = 960

/**
 * The file, as far as a browser can show it: a picture, a PDF, a video or an
 * audio track in the element made for it — and for anything else the same
 * icon the tile draws, with a sentence saying why there is nothing more.
 *
 * The picture's alternative text is the asset's own `alt` where there is
 * one: that is what the alt text is *for*, and the sheet is where it is
 * written. Until there is one the name stands in, so the image is never
 * nameless.
 *
 * With `onOpen`, it is also the way to the full-size view (`FilePreviewDialog`).
 * A button laid over the preview rather than wrapped round it: a button's
 * contents are presentational, so a picture inside one stops being an image
 * with a name to anybody listening — and the alt text above is the one thing
 * here somebody wrote for them. A player keeps its own controls, so it gets a
 * button beside it instead: laid over it, the button would take every click
 * meant for Play.
 */
export function AssetPreview({ asset, onOpen }: { asset: AssetView; onOpen?: () => void }) {
  const preview = <Preview asset={asset} />
  if (!onOpen) return preview
  const name = `Open preview of ${asset.name}`
  if (asset.mime.startsWith('video/') || asset.mime.startsWith('audio/')) {
    return (
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">{preview}</div>
        <Button variant="outline" size="icon-sm" aria-label={name} onClick={onOpen}>
          <Maximize2 aria-hidden="true" />
        </Button>
      </div>
    )
  }
  return (
    <div className="relative">
      {preview}
      <button
        type="button"
        aria-label={name}
        onClick={onOpen}
        className="absolute inset-0 cursor-zoom-in rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {/* The corner mark that says the picture opens: drawn like the tiles'
            Preview button, which does the same thing from the grid. */}
        <span className="absolute right-2 bottom-2 flex size-7 items-center justify-center rounded-md border bg-background text-foreground shadow-sm">
          <Maximize2 aria-hidden="true" className="size-4" />
        </span>
      </button>
    </div>
  )
}

function Preview({ asset }: { asset: AssetView }) {
  const label = `Preview of ${asset.name}`
  if (asset.mime.startsWith('image/')) {
    return (
      <img
        src={variantUrl(asset, PREVIEW_WIDTH, 'webp')}
        alt={asset.alt || label}
        className="block max-h-80 w-full rounded-lg bg-muted object-contain"
      />
    )
  }
  if (asset.mime === 'application/pdf') {
    return (
      <object
        data={asset.url}
        type="application/pdf"
        aria-label={label}
        className="block h-80 w-full rounded-lg border"
      >
        {/* Every browser that cannot draw a PDF inline falls through to this,
            and the address it names is on screen a few lines below. */}
        <p className="p-3 text-sm text-muted-foreground">Open the URL below to read it.</p>
      </object>
    )
  }
  if (asset.mime.startsWith('video/')) {
    return (
      <video
        src={asset.url}
        controls
        aria-label={label}
        className="max-h-80 w-full rounded-lg bg-black"
      />
    )
  }
  if (asset.mime.startsWith('audio/')) {
    return <audio src={asset.url} controls aria-label={label} className="w-full" />
  }
  return (
    <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-lg bg-muted">
      <div className="size-16">
        <AssetThumb asset={asset} />
      </div>
      {/* On `bg-muted`, so the token rather than `text-muted-foreground` —
          the same pairing, and the same measurement, as the tile's label. */}
      <p className="text-sm text-on-muted">No preview for this type.</p>
    </div>
  )
}
