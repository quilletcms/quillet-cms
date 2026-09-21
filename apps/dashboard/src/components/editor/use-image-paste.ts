import { useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { useAssetMaxBytes } from '@/api/hooks/assets'
import { isPrivate } from '@/components/media/asset-meta'
import { refuseUpload, rowName } from '@/components/media/upload-checks'
import { uploadSummary, useUploadQueue, type UploadRow } from '@/components/media/use-upload-queue'
import { copy } from '@/lib/copy'
import { insertPicture } from './insert-picture'

/** Ids for the rows a client refusal made, which never reached the queue. */
let nextRefused = 0

interface Options {
  slug: string
  /** Where a picture goes; `null` until the surface below has built one. */
  editor: Editor | null
}

export interface ImagePaste {
  /** The queue's rows and the ones refused before it, for `UploadPanel`. */
  rows: UploadRow[]
  summary: string
  dismiss: (id: string) => void
  retry: (id: string) => void
  useExisting: (id: string) => void
  /**
   * The two `editorProps` handlers, stable for the life of the hook.
   *
   * Stable because the editor reads them out of a box that is written in an
   * effect: a new pair of closures per render would be a write per keystroke,
   * and a dependency array that listed them would be a list that never
   * matches. What they close over is a ref, so they are always current.
   */
  handlers: {
    handlePaste: (event: ClipboardEvent) => boolean
    handleDrop: (view: EditorView, event: DragEvent) => boolean
  }
}

/**
 * A picture dropped or pasted into the text (spec §3.2).
 *
 * The same queue the picker and the Media page use, with the same client
 * pre-checks and the same `POST /assets` rules — because "by the same rules
 * uploads already follow" is the requirement, and a second upload path is how
 * one of them ends up missing the quota check. `lockVisibility` goes to the
 * queue as well as to the upload: a mismatch's "use the file already here"
 * hands back the file with the *other* visibility, which for a Markdown body
 * is a private file's signed URL and a body that works until it does not.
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
export function useImagePaste({ slug, editor }: Options): ImagePaste {
  const cap = useAssetMaxBytes(slug)
  // Files the client refused before a byte went up. They are not the queue's —
  // it sends what it is given, and the upload dialog is its gate — so they are
  // held here and drawn beside its rows in the shape the panel already knows,
  // so one sentence about one file reads the same wherever the file came from.
  const [refused, setRefused] = useState<UploadRow[]>([])
  // The editor as it stands, for a handler that runs long after the render it
  // was made in — an upload lands whole seconds later.
  const editorRef = useRef(editor)
  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  /** A file that cannot go into a body, listed with the sentence that says why. */
  const refuse = (file: File, message: string) =>
    setRefused((was) => [
      {
        id: `r${(nextRefused += 1)}`,
        file,
        name: rowName(file),
        status: 'failed',
        progress: 0,
        message,
        retryable: false,
      },
      ...was,
    ])

  const queue = useUploadQueue({
    slug,
    lockVisibility: 'public',
    onUploaded: (asset) => {
      // Braces to the queue's belt. Nothing should reach here private — the
      // upload asked for public and the lock above turns the one answer that
      // could hand back a private file into a refusal — but the cost of being
      // wrong is a signed URL in a saved body, so it is checked where it is
      // used rather than trusted from where it came.
      if (isPrivate(asset)) {
        refuse(new File([], asset.name), copy.privateNotInMarkdown)
        return
      }
      if (editorRef.current !== null) insertPicture(editorRef.current, asset, slug)
    },
  })

  function take(images: File[]): boolean {
    const sendable = []
    for (const file of images) {
      const refusal = refuseUpload(file, rowName(file), { cap, widget: 'image' })
      // Public, and into the project's default folder: the two answers a
      // paste has no way to ask about, and the only two a Markdown body can
      // live with (§3.2).
      if (refusal === null) sendable.push({ file, visibility: 'public' as const, folderId: null })
      else refuse(file, refusal)
    }
    if (sendable.length > 0) queue.add(sendable)
    return true
  }

  // The current `take`, so the two handlers below can be built once and still
  // see this render's cap — the same "latest callback" the queue keeps for its
  // own `onUploaded`, and for the same reason.
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
  })

  const handlers = useMemo(
    () => ({
      handlePaste: (event: ClipboardEvent): boolean => {
        // Text wins: a paste carrying both is a paste of text everywhere else,
        // and an editor that quietly uploaded the screenshot attached to it
        // would be making a decision nobody asked it to make.
        if (hasWords(event.clipboardData)) return false
        const images = picturesIn(event.clipboardData?.files)
        return images.length === 0 ? false : latest.current(images)
      },
      handleDrop: (view: EditorView, event: DragEvent): boolean => {
        // A drag carries no text to lose to: what is dropped is what was
        // dragged.
        const images = picturesIn(event.dataTransfer?.files)
        if (images.length === 0) return false
        // Where it was *dropped*, which is the whole gesture — dropping a
        // picture at the end of an article and having it appear wherever the
        // caret happened to be is the editor ignoring what somebody did. Kept as
        // the selection rather than as a number, because the file is seconds
        // away and ProseMirror maps a selection through everything typed in the
        // meantime while a raw position would go stale. No answer — which is
        // every drop in a document with no layout — leaves the caret alone,
        // which is the same insert the toolbar's picker makes.
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
        if (at !== null) {
          view.dispatch(
            view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))),
          )
        }
        return latest.current(images)
      },
    }),
    [],
  )

  const rows = [...refused, ...queue.rows]
  return {
    rows,
    // Counted over both lists: the queue counts what it was given, and a file
    // it never saw is still a file that did not go up — "1 of 1 uploaded" over
    // two files is the panel telling somebody the opposite of what happened.
    summary: uploadSummary(rows),
    dismiss: (id: string) => {
      setRefused((was) => was.filter((row) => row.id !== id))
      queue.dismiss(id)
    },
    retry: queue.retry,
    useExisting: queue.useExisting,
    handlers,
  }
}

/** The image files in a transfer, and nothing else it was carrying. */
function picturesIn(files: FileList | null | undefined): File[] {
  return Array.from(files ?? []).filter((file) => file.type.startsWith('image/'))
}

/** Whether the clipboard is carrying words as well as a file. */
function hasWords(data: DataTransfer | null): boolean {
  return (data?.getData('text/plain') ?? '').trim() !== ''
}
