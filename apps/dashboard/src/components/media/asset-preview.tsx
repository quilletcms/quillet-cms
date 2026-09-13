import { variantUrl, type AssetView } from '@/api/hooks/assets'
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
 */
export function AssetPreview({ asset }: { asset: AssetView }) {
  const label = `Preview of ${asset.name}`
  if (asset.mime.startsWith('image/')) {
    return (
      <img
        src={variantUrl(asset, PREVIEW_WIDTH, 'webp')}
        alt={asset.alt || label}
        className="max-h-80 w-full rounded-lg bg-muted object-contain"
      />
    )
  }
  if (asset.mime === 'application/pdf') {
    return (
      <object
        data={asset.url}
        type="application/pdf"
        aria-label={label}
        className="h-80 w-full rounded-lg border"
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
      {/* `text-foreground/70` rather than `text-muted-foreground`, for the
          reason the tile's extension label carries the same class: muted on
          muted measures 4.34:1, which axe refuses and a person reads with
          effort. */}
      <p className="text-sm text-foreground/70">No preview for this type.</p>
    </div>
  )
}
