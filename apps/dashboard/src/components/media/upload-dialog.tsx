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
  /** The files this dialog opened with. Replaced, not merged, on each open. */
  files: File[]
  /** Where it starts pointing: the open folder, or the tile that was dropped on. */
  defaultFolderId: string | null
  folders: FolderView[]
  /** The field's own type list, where a form field's picker opened this. */
  accept?: string[]
  /** The field's own size bound. */
  maxBytes?: number
  /** Which widget is asking, for the refusal sentence when there is no `accept`. */
  widget?: FileWidget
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
  files,
  defaultFolderId,
  folders,
  accept,
  maxBytes,
  widget,
  onConfirm,
  onOpenChange,
}: Omit<UploadDialogProps, 'open'>) {
  const cap = useAssetMaxBytes(slug)
  const [rows, setRows] = useState<Row[]>(() => files.map(toRow))
  const [folderId, setFolderId] = useState<string | null>(defaultFolderId)
  const [visibility, setVisibility] = useState<AssetVisibility>('public')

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
        <DialogDescription>Choose where these files go and how they are served.</DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-4 overflow-y-auto">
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
          <VisibilityToggle
            id="upload-dialog-visibility"
            value={visibility}
            onChange={setVisibility}
          />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              Describe what each image shows. Leave blank for decoration.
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
        </div>
      </div>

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
