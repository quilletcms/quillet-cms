import { useState } from 'react'
import { useAssetMaxBytes, type AssetView } from '@/api/hooks/assets'
import { refuseUpload, rowName } from '@/components/media/upload-checks'
import { uploadSummary, useUploadQueue, type UploadRow } from '@/components/media/use-upload-queue'

/** Ids for the rows a client refusal made, which never reached the queue. */
let nextRefused = 0

interface Options {
  slug: string
  /** Where a picture goes once it is really in the project. */
  onInsert: (asset: AssetView) => void
}

export interface ImagePaste {
  /** The queue's rows and the ones refused before it, for `UploadPanel`. */
  rows: UploadRow[]
  summary: string
  dismiss: (id: string) => void
  retry: (id: string) => void
  useExisting: (id: string) => void
  /** Answer `true` to say the event was taken and ProseMirror should leave it. */
  handlePaste: (event: ClipboardEvent) => boolean
  handleDrop: (event: DragEvent) => boolean
}

/**
 * A picture dropped or pasted into the text (spec §3.2).
 *
 * The same queue the picker and the Media page use, with the same client
 * pre-checks and the same `POST /assets` rules — because "by the same rules
 * uploads already follow" is the requirement, and a second upload path is how
 * one of them ends up missing the quota check.
 *
 * The insert waits for the upload to land: a placeholder node would be a body
 * naming a file that does not exist yet, and a failure would leave it there.
 * So a refusal inserts nothing and shows the API's own sentence in the panel,
 * which is where every other upload failure in the dashboard is already read.
 *
 * Only image files are taken. A pasted `.docx` is not an image and not this
 * editor's business; a paste carrying both text and a file is text, because
 * that is what every other editor does with it.
 *
 * This is the one surface outside the upload dialog that takes a dropped file,
 * and deliberately: `drop-zone.tsx` says a listing must not start an upload
 * nobody asked for, and that is a rule about *listings* — a picture dragged
 * into a paragraph is somebody putting a picture in a paragraph, and there is
 * nothing else it could have meant.
 */
export function useImagePaste({ slug, onInsert }: Options): ImagePaste {
  const cap = useAssetMaxBytes(slug)
  // Files the client refused before a byte went up. They are not the queue's —
  // it sends what it is given, and the upload dialog is its gate — so they are
  // held here and drawn beside its rows in the shape the panel already knows,
  // so one sentence about one file reads the same wherever the file came from.
  const [refused, setRefused] = useState<UploadRow[]>([])
  const queue = useUploadQueue({ slug, onUploaded: (asset) => onInsert(asset) })

  function take(files: FileList | null | undefined, words: boolean): boolean {
    // Text wins: a paste carrying both is a paste of text everywhere else, and
    // an editor that quietly uploaded the screenshot attached to it would be
    // making a decision nobody asked it to make.
    if (words) return false
    const images = Array.from(files ?? []).filter((file) => file.type.startsWith('image/'))
    if (images.length === 0) return false

    const sendable = []
    const stopped: UploadRow[] = []
    for (const file of images) {
      const name = rowName(file)
      const refusal = refuseUpload(file, name, { cap, widget: 'image' })
      if (refusal === null) {
        // Public, and into the project's default folder: the two answers a
        // paste has no way to ask about, and the only two a Markdown body can
        // live with (§3.2).
        sendable.push({ file, visibility: 'public' as const, folderId: null })
      } else {
        stopped.push({
          id: `r${(nextRefused += 1)}`,
          file,
          name,
          status: 'failed',
          progress: 0,
          message: refusal,
          retryable: false,
        })
      }
    }
    if (stopped.length > 0) setRefused((was) => [...stopped, ...was])
    if (sendable.length > 0) queue.add(sendable)
    return true
  }

  const rows = [...refused, ...queue.rows]
  return {
    rows,
    // Counted over both lists: the queue counts what it was given, and a file
    // it never saw is still a file that did not go up — "1 of 1 uploaded" over
    // two files is the panel telling somebody the opposite of what happened.
    summary: uploadSummary(rows),
    dismiss: (id) => {
      setRefused((was) => was.filter((row) => row.id !== id))
      queue.dismiss(id)
    },
    retry: queue.retry,
    useExisting: queue.useExisting,
    handlePaste: (event) => take(event.clipboardData?.files, hasWords(event.clipboardData)),
    // A drag carries no text to lose to: what is dropped is what was dragged.
    handleDrop: (event) => take(event.dataTransfer?.files, false),
  }
}

/** Whether the clipboard is carrying words as well as a file. */
function hasWords(data: DataTransfer | null): boolean {
  return (data?.getData('text/plain') ?? '').trim() !== ''
}
