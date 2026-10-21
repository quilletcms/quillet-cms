import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { Download, ExternalLink } from 'lucide-react'
import type { AssetView } from '@/api/hooks/assets'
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
import { previewKind } from './asset-meta'
import { AssetThumb } from './asset-tile'

/**
 * How much of a text file the dialog reads. A log or a data export can be
 * megabytes, and a `<pre>` holding all of it costs the tab more than anybody
 * glancing at a file gains — the head says what the file is, and the rest is
 * a download away.
 */
const TEXT_CAP = 200 * 1024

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
  /**
   * The control that opened it, which gets focus back on the way out. Handed
   * over by the caller from the click's `currentTarget` rather than read off
   * `document.activeElement`: Safari, and Firefox on macOS, do not focus a
   * button that is clicked, so there the active element is the page's body.
   */
  opener?: HTMLElement | null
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
export function FilePreviewDialog({
  asset: opened,
  opener: given = null,
  onOpenChange,
}: FilePreviewDialogProps) {
  // Held while the dialog closes, for the reason `AssetSheet` holds its file:
  // a frame whose contents went first fades out empty.
  const [held, setHeld] = useState(opened)
  if (opened !== null && opened !== held) setHeld(opened)
  const asset = opened ?? held
  // Where focus goes back to. Radix gives it back to a `DialogTrigger`, and
  // this dialog has none — a tile, a row and the sheet all open it — so
  // without this, closing it left focus on the page's body.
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
          onOpenAutoFocus={(event) => {
            opener.current =
              given ??
              (document.activeElement instanceof HTMLElement ? document.activeElement : null)
            // Close rather than the first link: Radix would land on "Open in
            // new tab", one Enter away from a new tab nobody asked for, and a
            // screen reader would start on a link instead of in the dialog.
            event.preventDefault()
            const close =
              event.currentTarget instanceof HTMLElement
                ? event.currentTarget.querySelector<HTMLElement>('[data-slot="dialog-close"]')
                : null
            close?.focus()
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
 * What the dialog says when the file did not arrive — a signed address that
 * expired, a network that dropped, an origin that refused the read — rather
 * than a broken-image icon or a player that never starts. The file itself is
 * probably fine, so the sentence after it names the way that still reaches it.
 */
function LoadFailure({ hint }: { hint: string }) {
  return (
    <div className={cn(STAGE, 'px-4 text-center')}>
      <p role="alert" className="text-sm font-medium">
        This file could not be loaded here.
      </p>
      <p className="text-sm text-on-muted">{hint}</p>
    </div>
  )
}

/**
 * For a picture or a player, which delivery serves inline: a new tab is the
 * browser trying again on its own, and the download is the bytes regardless.
 */
const INLINE_HINT = 'Try Open in new tab, or Download it.'

/**
 * For text, which delivery serves as an attachment (`asset-headers.ts`), so a
 * new tab would only download it too — Download is the honest name for that.
 */
const TEXT_HINT = 'Use Download to save it and read it on your computer.'

/**
 * The file itself, in the element made for its kind — the same choices
 * `AssetPreview` makes in the sheet (`previewKind`), at the size of the
 * window instead of a strip above a form, and with text read rather than
 * given up on.
 *
 * A picture or a player that fails to load says so (`onError`) rather than
 * leaving a broken image or a dead player on the stage.
 */
function PreviewBody({ asset }: { asset: AssetView }) {
  const [failed, setFailed] = useState(false)
  const label = `Preview of ${asset.name}`
  const kind = previewKind(asset)
  if (failed) return <LoadFailure hint={INLINE_HINT} />
  const fail = () => setFailed(true)
  switch (kind) {
    case 'image':
      return (
        <div className={STAGE}>
          {/* The original rather than the sheet's 960 WebP: this is where a
              file is seen at its own size. */}
          <img
            src={asset.url}
            alt={asset.alt || label}
            onError={fail}
            className="size-full object-contain"
          />
        </div>
      )
    case 'pdf':
      return (
        <div className={STAGE}>
          <object data={asset.url} type="application/pdf" aria-label={label} className="size-full">
            {/* The sheet's fallback, pointed at what this dialog has instead
                of a URL printed under it. */}
            <p className="p-3 text-sm text-on-muted">Use Open in new tab to read it.</p>
          </object>
        </div>
      )
    case 'video':
      return (
        <div className={cn(STAGE, 'bg-black')}>
          <video src={asset.url} controls aria-label={label} onError={fail} className="size-full" />
        </div>
      )
    case 'audio':
      return (
        <div className={cn(STAGE, 'px-4')}>
          <audio
            src={asset.url}
            controls
            aria-label={label}
            onError={fail}
            className="w-full max-w-xl"
          />
        </div>
      )
    case 'text':
      return <TextPreview asset={asset} />
    case 'none':
      return (
        <div className={STAGE}>
          <div className="size-24">
            <AssetThumb asset={asset} />
          </div>
          {/* On `bg-muted`: the token rather than `text-muted-foreground`, as
              in the sheet and on the tile. */}
          <p className="text-sm text-on-muted">No preview for this type.</p>
          <DownloadLink asset={asset} />
        </div>
      )
  }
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
 * headers, a signed address that expired) — and Download is still the way to
 * it.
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
  if (head.isError) return <LoadFailure hint={TEXT_HINT} />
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
