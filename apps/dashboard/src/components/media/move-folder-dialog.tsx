import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useUpdateFolder, type FolderView } from '@/api/hooks/folders'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FolderTree } from './folder-tree'
import { moveRefusal } from './folder-rules'

interface MoveFolderDialogProps {
  folder: FolderView
  /** For the mutation — the project this folder is in. */
  slug: string
  folders: FolderView[]
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Where a folder goes (spec §8), for everybody who is not dragging it.
 *
 * The same tree the upload dialog uses, with the two refusals the client can
 * compute already on the rows: the folder's own row and everything under it,
 * and anything that would push the subtree past the cap. A target that is
 * disabled cannot be chosen, so the only refusal this dialog ever has to
 * *report* is the one the database owns — a name already taken there.
 */
export function MoveFolderDialog({
  folder,
  slug,
  folders,
  open,
  onOpenChange,
}: MoveFolderDialogProps) {
  const [into, setInto] = useState<string | null>(folder.parentId)
  const [failure, setFailure] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const patch = useUpdateFolder(slug)

  async function submit() {
    setPending(true)
    setFailure(null)
    try {
      await patch.mutateAsync({ id: folder.id, body: { parentId: into } })
      onOpenChange(false)
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Fresh every time it opens: a cancelled pick, or last time's
        // refusal, is not where the next move should start.
        if (next) {
          setInto(folder.parentId)
          setFailure(null)
        }
        onOpenChange(next)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move folder</DialogTitle>
        </DialogHeader>
        <FolderTree
          folders={folders}
          value={into}
          onChange={setInto}
          label="Move into"
          refuse={(candidate) => moveRefusal(folder, candidate.id, folders)}
        />
        {failure ? <Banner tone="error">{failure}</Banner> : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={pending}>
              Cancel
            </Button>
          </DialogClose>
          <Button type="button" disabled={pending} onClick={() => void submit()}>
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
