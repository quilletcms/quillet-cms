import { useState } from 'react'
import { cn } from 'cn'
import { Folder, Trash2 } from 'lucide-react'
import { folderInUseMessage } from '@/api/errors'
import { useDeleteFolder, type FolderView } from '@/api/hooks/folders'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { TILE_FRAME, TILE_HOVER, TILE_THUMB } from './asset-tile'
import { DROP_OVER, dragSourceProps, useDropTarget, type DragPayload } from './use-drag-move'

interface FolderTileProps {
  folder: FolderView
  onOpen: (folder: FolderView) => void
  /** For the delete affordance's own mutation — the project this folder is in. */
  slug: string
  /**
   * Whether this tile offers to *manage* the folder: delete it, take an
   * internal move dropped onto it, and be picked up as one itself. `true` by
   * default, so the Media page — the screen that manages the library — is
   * untouched.
   *
   * The picker passes `false`. A modal whose whole contract is "choose a
   * file" should not carry an irreversible verb for a sibling object the
   * person did not open it to manage, and the exposure there is asymmetric:
   * the author reaching for an image from the editor is the one most likely
   * to meet it and least likely to own the folder. The same reasoning covers
   * the drop target and the drag source for an internal move: the picker
   * offers none (spec §10), so its tiles never light up for one either, and
   * dragging one of its folders would only ever be the start of a move it
   * cannot finish. Only empty folders can actually be destroyed, which makes
   * this a question of what the dialog is *for* rather than of damage.
   *
   * What it does *not* gate: an OS file dropped onto this tile. That is an
   * upload, not management (spec §6.4), and the picker's whole contract is
   * choosing or adding a file — so `onFilesDropped` stays live regardless of
   * `manageable`, the one drop-target capability the picker's tiles keep.
   */
  manageable?: boolean
  /** Something from this page was dropped on this folder. Absent: no moves here. */
  onMoveInto?: (payload: DragPayload) => void
  /**
   * Whether this folder would take that drag. Absent means it takes any move
   * `onMoveInto` is offered for; the Media page answers with the client's own
   * cycle and depth rules, so a folder that cannot take one never lights up.
   */
  canMoveInto?: (payload: DragPayload) => boolean
  /** Files from outside were dropped on this folder. */
  onFilesDropped?: (files: File[]) => void
}

/**
 * One folder as a card, drawn in the same frame a file is (`TILE_FRAME` and
 * `TILE_THUMB` from `asset-tile.tsx`, both of them shared rather than copied)
 * so the grid reads as one thing rather than two kinds of card glued
 * together.
 *
 * Not a single `<button>` any more: opening the folder and deleting it are two
 * different actions, and a button cannot nest inside a button. The open
 * button carries the thumbnail and the name — named by the folder's own name,
 * the way it always was — and the delete button sits over its corner, its own
 * tab stop, revealed on hover or focus rather than permanently on screen: a
 * folder somebody is not looking at has no reason to show a way to destroy it.
 *
 * Named `Delete <folder name>` through `aria-label` rather than through
 * visible text, the same trade `environments-panel.tsx` makes for its own
 * per-row delete: several of these sit on one screen, and "Delete" alone
 * would give a screen reader the same name for every one of them.
 *
 * The delete half is `manageable`'s to offer; see the prop for why the picker
 * turns it off — the same flag that keeps this tile from taking an internal
 * move, and from being picked up as the start of one. The wrapper `<div>`
 * carries the drag source: the browser starts a drag from wherever
 * `draggable` sits, and a draggable wrapper around a plain button does not
 * stop the button's own click from reaching it.
 */
export function FolderTile({
  folder,
  onOpen,
  slug,
  manageable = true,
  onMoveInto,
  canMoveInto,
  onFilesDropped,
}: FolderTileProps) {
  const target = useDropTarget({
    accepts: (payload) =>
      manageable && onMoveInto !== undefined && (canMoveInto === undefined || canMoveInto(payload)),
    onMove: (payload) => onMoveInto?.(payload),
    // Not gated on `manageable`: dropping files onto a folder is an upload,
    // not management, and the picker offers uploads (spec §6.4) even where
    // it offers no internal move and no delete.
    ...(onFilesDropped ? { onFiles: onFilesDropped } : {}),
  })

  return (
    <div
      data-testid="folder-tile"
      // `TILE_HOVER` on the wrapper and not on the button below, because the
      // wrapper is what carries `TILE_FRAME`'s border — the class that had
      // drifted was `hover:border-ring/40`, and a border tint has to sit on
      // the element that has the border. It also means a pointer anywhere on
      // the card tints the whole card, which is what a file tile does.
      //
      // `group/folder relative` only when there is something to delete: the
      // group has no target otherwise, and nothing is positioned against the
      // `relative` box.
      className={cn(
        TILE_FRAME,
        TILE_HOVER,
        manageable && 'group/folder relative',
        target.over && DROP_OVER,
      )}
      {...target.props}
      {...(manageable ? dragSourceProps({ kind: 'folder', id: folder.id }) : {})}
    >
      <button
        type="button"
        onClick={() => onOpen(folder)}
        className="flex w-full flex-col gap-1.5 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <div className={cn('flex items-center justify-center', TILE_THUMB)}>
          <Folder aria-hidden="true" className="size-8 text-foreground/60" />
        </div>
        <span className="truncate text-sm font-medium">{folder.name}</span>
      </button>
      {manageable ? <DeleteFolder folder={folder} slug={slug} /> : null}
    </div>
  )
}

/**
 * The delete half, as a component of its own rather than a branch inside the
 * tile.
 *
 * The mutation and the two pieces of dialog state are hooks, so a branch
 * cannot skip them: written inline they were created on every picker tile too,
 * where `manageable` is `false` and nothing can ever open the dialog. Moving
 * them behind the same condition that renders the button is what actually
 * makes the picker's tile cost nothing.
 */
function DeleteFolder({ folder, slug }: { folder: FolderView; slug: string }) {
  const remove = useDeleteFolder(slug)
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <ConfirmDialog
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Delete ${folder.name}`}
          className="absolute top-1.5 right-1.5 opacity-0 group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
        >
          <Trash2 aria-hidden="true" />
        </Button>
      }
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        // A dialog reopened on last time's refusal would be reporting an
        // attempt nobody has made yet.
        if (!next) setFailure(null)
      }}
      title="Delete this folder?"
      target={folder.name}
      description="This cannot be undone."
      error={failure}
      confirmLabel="Delete"
      destructive
      onConfirm={async () => {
        setFailure(null)
        try {
          await remove.mutateAsync(folder.id)
        } catch (error) {
          // The counts, not just "not empty": "empty it first" means nothing
          // until you know what is still inside. Handed the raw error rather
          // than guarded with `isApiError` first: `folderInUseMessage` already
          // answers `copy.somethingWentWrong` for anything that is not an
          // `ApiError`, so the guard here was the same branch written twice.
          setFailure(folderInUseMessage(error))
          throw error
        }
      }}
    />
  )
}
