import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { folderInUseMessage } from '@/api/errors'
import { useDeleteFolder, type FolderView } from '@/api/hooks/folders'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { MoveFolderDialog } from './move-folder-dialog'
import { RenameFolderDialog } from './rename-folder-dialog'

interface FolderActionsProps {
  folder: FolderView
  /** For the dialogs' own mutations — the project this folder is in. */
  slug: string
  /** The whole project's folders, for `MoveFolderDialog`'s tree. */
  folders: FolderView[]
}

/**
 * Everything you can do to a folder from its tile.
 *
 * One `⋯` rather than three buttons in a corner: the tile is a card the size
 * of a thumbnail, and rename, move and delete do not fit beside each other on
 * it. Named `Actions for <folder name>` — several of these sit on one screen,
 * and "Actions" alone would give a screen reader the same name for every one
 * of them, the same trade the delete button it replaces already made.
 *
 * The dialogs are rendered here, beside the menu that opens them, and their
 * `open` state is this component's: a Radix menu item unmounts the menu when
 * it is chosen, so a dialog rendered *inside* the item would go with it.
 */
export function FolderActions({ folder, slug, folders }: FolderActionsProps) {
  const [renaming, setRenaming] = useState(false)
  const [moving, setMoving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteFailure, setDeleteFailure] = useState<string | null>(null)
  const remove = useDeleteFolder(slug)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Actions for ${folder.name}`}
            className="absolute top-1.5 right-1.5 opacity-0 group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setMoving(true)}>Move to…</DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setDeleteFailure(null)
              setDeleting(true)
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Mounted only while open — the same rule `UploadDialog`'s hosts
          follow — so each dialog's `useState` starts fresh from `folder`
          every time somebody opens it, rather than carrying last time's
          typed name, refusal, or (for the move tree) a `parentId` that a
          drag has since moved on from. */}
      {renaming ? (
        <RenameFolderDialog folder={folder} slug={slug} open onOpenChange={setRenaming} />
      ) : null}
      {moving ? (
        <MoveFolderDialog
          folder={folder}
          slug={slug}
          folders={folders}
          open
          onOpenChange={setMoving}
        />
      ) : null}
      <ConfirmDialog
        open={deleting}
        onOpenChange={(next) => {
          setDeleting(next)
          // A dialog reopened on last time's refusal would be reporting an
          // attempt nobody has made yet.
          if (!next) setDeleteFailure(null)
        }}
        title="Delete this folder?"
        target={folder.name}
        description="This cannot be undone."
        error={deleteFailure}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          setDeleteFailure(null)
          try {
            await remove.mutateAsync(folder.id)
          } catch (error) {
            // The counts, not just "not empty": "empty it first" means
            // nothing until you know what is still inside.
            setDeleteFailure(folderInUseMessage(error))
            throw error
          }
        }}
      />
    </>
  )
}
