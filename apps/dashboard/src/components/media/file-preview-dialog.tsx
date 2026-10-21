import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { Download, ExternalLink } from 'lucide-react'
import { variantUrl, type AssetView } from '@/api/hooks/assets'
import { qk } from '@/api/keys'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { formatBytes } from '@/lib/format-bytes'
import { AssetThumb } from './asset-tile'

/**
 * How much of a text file the dialog reads. A log or a data export can be
 * megabytes, and a `<pre>` holding all of it costs the tab more than anybody
 * glancing at a file gains — the head says what the file is, and the rest is
 * one click away in a new tab.
 */
const TEXT_CAP = 200 * 1024

/**
 * Image types the API stores and makes variants of but most browsers will not
 * draw: Chrome and Firefox have no TIFF decoder, and HEIC is Safari's alone.
 * Their variants are WebP or JPEG, which everything draws.
 */
const UNDRAWABLE = new Set(['image/tiff', 'image/heic', 'image/heif'])

/** The `application/*` types that are text under another name. */
const TEXT_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-yaml',
  'application/yaml',
])

/**
 * Whether a file is text a person could read in a `<pre>`: anything `text/*`
 * (Markdown and CSV among them), and the structured formats filed under
 * `application/` — JSON, XML, JavaScript, YAML, and the `+json` and `+xml`
 * dialects. Not an SVG, which is XML too, but a picture first.
 */
function isTextLike(mime: string): boolean {
  const type = mime.split(';')[0].trim().toLowerCase()
  if (type.startsWith('text/')) return true
  if (type.startsWith('image/')) return false
  return TEXT_TYPES.has(type) || type.endsWith('+json') || type.endsWith('+xml')
}

/**
 * The picture's address: the original, so the dialog shows the file itself
 * rather than the sheet's 960 WebP — except for a type no browser draws, where
 * the largest variant is the closest thing to the file a browser can show.
 */
function pictureUrl(asset: AssetView): string {
  if (!UNDRAWABLE.has(asset.mime)) return asset.url
  const formats = asset.variants?.formats ?? []
  const format = formats.includes('webp') ? 'webp' : formats[0]
  return format ? variantUrl(asset, Number.POSITIVE_INFINITY, format) : asset.url
}

/** What `readHead` hands back: the text, and whether there was more of it. */
interface Head {
  text: string
  cut: boolean
}

/**
 * The first `TEXT_CAP` bytes of a file, as text.
 *
 * Read off the stream and cancelled once there is enough, rather than asked
 * for with `Range`: a range is a header the delivery route has to answer
 * with a 206 for this to save anything, and a stream stops costing the
 * moment it is cancelled whatever the server did. A multi-byte character
 * the cap cuts in half is held back by the decoder (`stream: true`) rather
 * than drawn as a replacement mark.
 */
async function readHead(url: string, signal: AbortSignal): Promise<Head> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`The file answered ${response.status}.`)
  const reader = response.body?.getReader()
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    const cut = bytes.length > TEXT_CAP
    return { text: new TextDecoder().decode(bytes.subarray(0, TEXT_CAP), { stream: cut }), cut }
  }
  const chunks: Uint8Array[] = []
  let length = 0
  let done = false
  while (length <= TEXT_CAP) {
    const read = await reader.read()
    if (read.done) {
      done = true
      break
    }
    chunks.push(read.value)
    length += read.value.length
  }
  if (!done) void reader.cancel()
  const bytes = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.length
  }
  const cut = length > TEXT_CAP
  return { text: new TextDecoder().decode(bytes.subarray(0, TEXT_CAP), { stream: cut }), cut }
}

interface FilePreviewDialogProps {
  /** The file being looked at, or `null` for a closed dialog. */
  asset: AssetView | null
  onOpenChange: (open: boolean) => void
}

/**
 * One file at the size of the window (spec §5.4): the picture, the PDF, the
 * player or the text, as large as the screen allows, with the two ways to
 * take it elsewhere — a new tab and a download — in its header.
 *
 * A dialog rather than a route or the sheet grown wider: it is a look, not a
 * place, so it never touches `?asset=`, and the details sheet a person opened
 * it from is still there, unchanged, when it closes. Nothing in it is the
 * violet button: there is nothing here to confirm.
 *
 * Both links use the file's own `url`, which for a private file is already
 * signed — so a private file opens and downloads exactly as a public one does.
 */
export function FilePreviewDialog({ asset: opened, onOpenChange }: FilePreviewDialogProps) {
  // Held while the dialog closes, for the reason `AssetSheet` holds its file:
  // a frame whose contents went first fades out empty.
  const [held, setHeld] = useState(opened)
  if (opened !== null && opened !== held) setHeld(opened)
  const asset = opened ?? held
  // Whatever had focus when the dialog opened. Radix gives focus back to a
  // `DialogTrigger`, and this dialog has none — a tile, a row and the sheet
  // all open it — so without this, closing it left focus on the page's body.
  const opener = useRef<HTMLElement | null>(null)

  return (
    <Dialog open={opened !== null} onOpenChange={onOpenChange}>
      {asset ? (
        <DialogContent
          key={asset.id}
          // The window, less a margin, from 640 px; the whole screen below it,
          // where a margin is room the file could have had.
          className="h-dvh max-h-dvh w-full max-w-full rounded-none sm:h-[90vh] sm:max-h-[90vh] sm:w-[95vw] sm:max-w-6xl sm:rounded-xl"
          bodyClassName="flex flex-1 flex-col"
          onOpenAutoFocus={() => {
            opener.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (opener.current?.isConnected) opener.current.focus({ preventScroll: true })
            opener.current = null
          }}
        >
          {/* `pr-12` keeps the links clear of the frame's own close button,
              which sits over the header's top-right corner. */}
          <DialogHeader className="gap-3 pr-12 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-2">
              <DialogTitle className="truncate leading-snug">{asset.name}</DialogTitle>
              <DialogDescription className="tabular-nums">
                {`${asset.mime} · ${formatBytes(asset.size)}`}
              </DialogDescription>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <a href={asset.url} target="_blank" rel="noopener">
                  <ExternalLink aria-hidden="true" />
                  Open in new tab
                </a>
              </Button>
              <DownloadLink asset={asset} />
            </div>
          </DialogHeader>
          <PreviewBody asset={asset} />
        </DialogContent>
      ) : null}
    </Dialog>
  )
}

/**
 * The file, saved under its own name. `download` is honoured for a file on
 * the dashboard's own origin; a browser opens a cross-origin one instead,
 * which is still the file.
 */
function DownloadLink({ asset }: { asset: AssetView }) {
  return (
    <Button asChild variant="outline" size="sm">
      <a href={asset.url} download={asset.name}>
        <Download aria-hidden="true" />
        Download
      </a>
    </Button>
  )
}

/** The box every kind of file is drawn in: what is left of the dialog, on `bg-muted`. */
const STAGE =
  'flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-hidden rounded-lg bg-muted'

/**
 * The file itself, in the element made for its kind — the same choices
 * `AssetPreview` makes in the sheet, at the size of the window instead of a
 * strip above a form, and with text read rather than given up on.
 */
function PreviewBody({ asset }: { asset: AssetView }) {
  const label = `Preview of ${asset.name}`
  if (asset.mime.startsWith('image/')) {
    return (
      <div className={STAGE}>
        <img
          src={pictureUrl(asset)}
          alt={asset.alt || label}
          className="size-full object-contain"
        />
      </div>
    )
  }
  if (asset.mime === 'application/pdf') {
    return (
      <div className={STAGE}>
        <object data={asset.url} type="application/pdf" aria-label={label} className="size-full">
          {/* The sheet's fallback, pointed at what this dialog has instead of
              a URL printed under it. */}
          <p className="p-3 text-sm text-on-muted">Use Open in new tab to read it.</p>
        </object>
      </div>
    )
  }
  if (asset.mime.startsWith('video/')) {
    return (
      <div className={cn(STAGE, 'bg-black')}>
        <video src={asset.url} controls aria-label={label} className="size-full" />
      </div>
    )
  }
  if (asset.mime.startsWith('audio/')) {
    return (
      <div className={cn(STAGE, 'px-4')}>
        <audio src={asset.url} controls aria-label={label} className="w-full max-w-xl" />
      </div>
    )
  }
  if (isTextLike(asset.mime)) return <TextPreview asset={asset} />
  return (
    <div className={STAGE}>
      <div className="size-24">
        <AssetThumb asset={asset} />
      </div>
      {/* On `bg-muted`: the token rather than `text-muted-foreground`, as in
          the sheet and on the tile. */}
      <p className="text-sm text-on-muted">No preview for this type.</p>
      <DownloadLink asset={asset} />
    </div>
  )
}

/**
 * A text file's opening, fetched from its own address.
 *
 * Through the query cache, as every other read in the dashboard is: the
 * signal is TanStack's, so closing the dialog mid-read aborts the fetch, and
 * the bytes behind an address never change, so a second look is free.
 *
 * A failure is said in a sentence rather than as an error screen — the file
 * is fine, it is the fetch that is not (a delivery origin that sends no CORS
 * headers, a signed address that expired) — and the header's Open in new tab
 * is still the way to it.
 */
function TextPreview({ asset }: { asset: AssetView }) {
  const head = useQuery({
    queryKey: qk.assetText(asset.url),
    queryFn: ({ signal }) => readHead(asset.url, signal),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  if (head.isPending) {
    return (
      <div className={STAGE}>
        <p role="status" className="text-sm text-on-muted">
          Loading the file…
        </p>
      </div>
    )
  }
  if (head.isError) {
    return (
      <div className={cn(STAGE, 'px-4 text-center')}>
        <p role="alert" className="text-sm font-medium">
          This file could not be loaded here.
        </p>
        <p className="text-sm text-on-muted">Use Open in new tab to read it in the browser.</p>
      </div>
    )
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* A tab stop because it scrolls: a region only a mouse wheel can move
          is one a keyboard never reads past the first screen of. */}
      <pre
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto rounded-lg bg-muted p-4 font-mono text-xs break-words whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {head.data.text}
      </pre>
      {head.data.cut ? (
        <p className="text-xs text-muted-foreground">
          {`Showing the first ${formatBytes(TEXT_CAP)} of ${formatBytes(asset.size)}.`}
        </p>
      ) : null}
    </div>
  )
}
