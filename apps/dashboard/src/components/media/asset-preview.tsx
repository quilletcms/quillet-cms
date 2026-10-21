import type { MouseEvent } from 'react'
import { Maximize2 } from 'lucide-react'
import { variantUrl, type AssetView } from '@/api/hooks/assets'
import { Button } from '@/components/ui/button'
import { previewKind } from './asset-meta'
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
 * With `onOpen`, it is also the way to the full-size view (`FilePreviewDialog`),
 * which is told which element opened it so focus can go back there.
 *
 * - A picture gets a button laid over it rather than wrapped round it: a
 *   button's contents are presentational, so a picture inside one stops being
 *   an image with a name to anybody listening — and the alt text above is the
 *   one thing here somebody wrote for them.
 * - A PDF, a video and an audio track keep their own controls — the viewer's
 *   scroll and zoom, Play — so they get a button beside them instead: laid
 *   over them, it would take every click meant for those.
 * - Text, which only the dialog reads, gets the button beside its icon.
 * - Anything else gets no button at all: the dialog would show the same icon.
 */
export function AssetPreview({
  asset,
  onOpen,
}: {
  asset: AssetView
  onOpen?: (opener: HTMLElement) => void
}) {
  const kind = previewKind(asset)
  const preview = <Preview asset={asset} />
  if (!onOpen || kind === 'none') return preview
  const name = `Open preview of ${asset.name}`
  const open = (event: MouseEvent<HTMLElement>) => onOpen(event.currentTarget)
  if (kind !== 'image') {
    return (
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">{preview}</div>
        <Button variant="outline" size="icon-sm" aria-label={name} onClick={open}>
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
        onClick={open}
        className="absolute inset-0 cursor-zoom-in rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {/* The corner mark that says the picture opens: drawn like the tiles'
            Preview chip, which does the same thing from the grid. */}
        <span className="absolute right-2 bottom-2 flex size-7 items-center justify-center rounded-md border bg-background/90 text-foreground shadow-sm backdrop-blur-sm">
          <Maximize2 aria-hidden="true" className="size-4" />
        </span>
      </button>
    </div>
  )
}

function Preview({ asset }: { asset: AssetView }) {
  const label = `Preview of ${asset.name}`
  switch (previewKind(asset)) {
    case 'image':
      return (
        <img
          src={variantUrl(asset, PREVIEW_WIDTH, 'webp')}
          alt={asset.alt || label}
          className="block max-h-80 w-full rounded-lg bg-muted object-contain"
        />
      )
    case 'pdf':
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
    case 'video':
      return (
        <video
          src={asset.url}
          controls
          aria-label={label}
          className="max-h-80 w-full rounded-lg bg-black"
        />
      )
    case 'audio':
      return <audio src={asset.url} controls aria-label={label} className="w-full" />
    case 'text':
    case 'none':
      return (
        <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-lg bg-muted">
          <div className="size-16">
            <AssetThumb asset={asset} />
          </div>
          {/* On `bg-muted`, so the token rather than `text-muted-foreground` —
              the same pairing, and the same measurement, as the tile's label.
              Text is read in the full-size view, which the button beside this
              opens; everything else has nothing more to show anywhere. */}
          <p className="text-sm text-on-muted">
            {previewKind(asset) === 'text'
              ? 'Open the preview to read it.'
              : 'No preview for this type.'}
          </p>
        </div>
      )
  }
}
