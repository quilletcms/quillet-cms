import { useState } from 'react'
import { cn } from 'cn'
import { Folder, Trash2 } from 'lucide-react'
import { folderInUseMessage } from '@/api/errors'
import { useDeleteFolder, type FolderView } from '@/api/hooks/folders'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { TILE_FRAME, TILE_HOVER, TILE_THUMB } from './asset-tile'

interface FolderTileProps {
  folder: FolderView
  onOpen: (folder: FolderView) => void
  /** For the delete affordance's own mutation — the project this folder is in. */
  slug: string
  /**
   * Whether this tile offers to delete the folder. `true` by default, so the
   * Media page — the screen that manages the library — is untouched.
   *
   * The picker passes `false`. A modal whose whole contract is "choose a
   * file" should not carry an irreversible verb for a sibling object the
   * person did not open it to manage, and the exposure there is asymmetric:
   * the author reaching for an image from the editor is the one most likely
   * to meet it and least likely to own the folder. Only empty folders can
   * actually be destroyed, which makes this a question of what the dialog is
   * *for* rather than of damage.
   */
  deletable?: boolean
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
 * The delete half is `deletable`'s to offer; see the prop for why the picker
 * turns it off.
 */
export function FolderTile({ folder, onOpen, slug, deletable = true }: FolderTileProps) {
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
      className={cn(TILE_FRAME, TILE_HOVER, deletable && 'group/folder relative')}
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
      {deletable ? <DeleteFolder folder={folder} slug={slug} /> : null}
    </div>
  )
}

/**
 * The delete half, as a component of its own rather than a branch inside the
 * tile.
 *
 * The mutation and the two pieces of dialog state are hooks, so a branch
 * cannot skip them: written inline they were created on every picker tile too,
 * where `deletable` is `false` and nothing can ever open the dialog. Moving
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
