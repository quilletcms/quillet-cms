import { useState } from 'react'
import { useAssetMaxBytes } from '@/api/hooks/assets'
import type { FolderView } from '@/api/hooks/folders'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { FileWidget } from '@/lib/mime'
import { DropZone } from './drop-zone'
import { FolderTree } from './folder-tree'
import { refuseUpload, rowName } from './upload-checks'
import { UploadRow } from './upload-row'
import { VisibilityToggle, type AssetVisibility } from './visibility-toggle'

/** One file with everything about it already decided. What the queue takes. */
export interface QueuedUpload {
  file: File
  /** What the dialog's alt box holds, or absent when it holds nothing. */
  alt?: string
  visibility?: 'public' | 'private'
  folderId?: string | null
}

export interface UploadDialogProps {
  slug: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where it starts pointing: whichever folder the page is showing. */
  defaultFolderId: string | null
  folders: FolderView[]
  /** The field's own type list, where a form field's picker opened this. */
  accept?: string[]
  /** The field's own size bound. */
  maxBytes?: number
  /** Which widget is asking, for the refusal sentence when there is no `accept`. */
  widget?: FileWidget
  /**
   * A privacy this batch has no say in, because its caller has already
   * answered it.
   *
   * One value, `public`, and no toggle: a Markdown body may only name a public
   * file (§3.2), so the choice is not the writer's to make and a control
   * offering it would be a control whose private half saves a body the API
   * refuses. Everything else about the upload — the destination, the cap, the
   * `accept`, the per-file alt, the refusals — is unchanged.
   */
  lockVisibility?: 'public'
  onConfirm: (items: QueuedUpload[]) => void
}

/**
 * Where an upload is decided (spec §4): one destination, one privacy, and a
 * preview and an alt box per file.
 *
 * Everything lives in `Body`, which Radix mounts on open and unmounts on
 * close — the same trick `asset-picker.tsx` uses, and not a detail here: the
 * previews are object URLs, and a dialog that kept its body between opens
 * would pin every URL of every batch anybody ever cancelled for the life of
 * the tab. Unmounting is also what makes a reopened dialog a fresh one rather
 * than the last batch left where somebody abandoned it.
 *
 * It opens empty and files are added inside it — dropped onto it, or chosen
 * with Add files. The Media page and the picker have no drop surface of their
 * own: an upload is something you start deliberately, and this is where it is
 * started as well as decided.
 *
 * Nothing is sent from here. Confirming hands the rows to the queue and
 * closes; the panel behind is what reports what happens next.
 */
export function UploadDialog({ open, onOpenChange, ...rest }: UploadDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl" bodyClassName="flex flex-col overflow-hidden">
        <Body onOpenChange={onOpenChange} {...rest} />
      </DialogContent>
    </Dialog>
  )
}

interface Row {
  /** Stable for the life of the dialog, so typing in one row does not remount another. */
  key: string
  file: File
  name: string
  alt: string
}

let nextKey = 0

function Body({
  slug,
  defaultFolderId,
  folders,
  accept,
  maxBytes,
  widget,
  lockVisibility,
  onConfirm,
  onOpenChange,
}: Omit<UploadDialogProps, 'open'>) {
  const cap = useAssetMaxBytes(slug)
  const [rows, setRows] = useState<Row[]>([])
  const [folderId, setFolderId] = useState<string | null>(defaultFolderId)
  const [chosenVisibility, setVisibility] = useState<AssetVisibility>('public')
  const visibility = lockVisibility ?? chosenVisibility

  const checked = rows.map((row) => ({
    row,
    refusal: refuseUpload(row.file, row.name, { cap, accept, maxBytes, widget }),
  }))
  const sendable = checked.filter((entry) => entry.refusal === null)

  const add = (chosen: File[]) => setRows((was) => [...was, ...chosen.map(toRow)])

  return (
    <>
      <DialogHeader>
        <DialogTitle>Upload files</DialogTitle>
        <DialogDescription>
          {lockVisibility === undefined
            ? 'Choose where these files go and how they are served.'
            : 'Choose where these files go. They are uploaded as public files, because a Markdown body can only use a public file.'}
        </DialogDescription>
      </DialogHeader>

      {/* The drop surface is the whole body, not just the list: somebody
          dragging a file at this dialog is aiming at the dialog, and a target
          that only counts over one strip of it is a target people miss. */}
      <DropZone
        onFiles={add}
        data-testid="upload-dialog-drop-target"
        className="flex flex-col gap-4 overflow-y-auto"
      >
        <div className="flex flex-wrap items-start gap-6">
          <div className="flex min-w-60 flex-1 flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">Destination</span>
            <FolderTree
              folders={folders}
              value={folderId}
              onChange={setFolderId}
              label="Destination folder"
            />
          </div>
          {/* Absent rather than disabled: a control nobody may touch is one
              more thing to read past, and the sentence above already says what
              the answer is and why it is not being asked. */}
          {lockVisibility === undefined ? (
            <VisibilityToggle
              id="upload-dialog-visibility"
              value={visibility}
              onChange={setVisibility}
            />
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            {/* The alt-text help belongs to the boxes it is about, so it waits
                until there are some. */}
            <p className="text-xs text-muted-foreground">
              {checked.length === 0
                ? 'Nothing to upload yet.'
                : 'Describe what each image shows. Leave blank for decoration.'}
            </p>
            <Button variant="outline" size="sm" asChild>
              <label>
                Add files
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  onChange={(event) => {
                    add(Array.from(event.target.files ?? []))
                    // So the same file can be chosen twice: a `change` only
                    // fires when the value changes.
                    event.target.value = ''
                  }}
                />
              </label>
            </Button>
          </div>
          {/* A sentence rather than an empty `<ul>`, which a screen reader
              would announce as "list, 0 items" for no reason — the same trade
              `media.tsx` makes for its folder row. */}
          {checked.length === 0 ? (
            <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">
              Drop files here, or choose them with Add files.
            </p>
          ) : (
            <ul className="rounded-xl border">
              {checked.map(({ row, refusal }) => (
                <UploadRow
                  key={row.key}
                  file={row.file}
                  name={row.name}
                  refusal={refusal}
                  alt={row.alt}
                  onAlt={(next) =>
                    setRows((was) => was.map((r) => (r.key === row.key ? { ...r, alt: next } : r)))
                  }
                  onRemove={() => setRows((was) => was.filter((r) => r.key !== row.key))}
                />
              ))}
            </ul>
          )}
        </div>
      </DropZone>

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button
          disabled={sendable.length === 0}
          onClick={() => {
            onConfirm(
              sendable.map(({ row }) => ({
                file: row.file,
                // An empty box sends no alt at all rather than `""`, which the
                // API would store as an alt of nothing — the same distinction
                // `asset-details-form.tsx` draws when it sends `null`.
                ...(row.alt.trim() === '' ? {} : { alt: row.alt }),
                visibility,
                folderId,
              })),
            )
            onOpenChange(false)
          }}
        >
          {`Upload ${sendable.length} file${sendable.length === 1 ? '' : 's'}`}
        </Button>
      </DialogFooter>
    </>
  )
}

const toRow = (file: File): Row => ({
  key: `f${(nextKey += 1)}`,
  file,
  name: rowName(file),
  alt: '',
})
