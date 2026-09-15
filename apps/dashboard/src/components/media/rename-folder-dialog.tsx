import { useState } from 'react'
import { isApiError } from '@/api/errors'
import { useUpdateFolder, type FolderView } from '@/api/hooks/folders'
import { FieldLayout } from '@/components/form/field'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'

/** `MAX_NAME_LENGTH` in `apps/api/src/assets/folders/folder-name.ts`. */
const MAX_NAME_LENGTH = 200

interface RenameFolderDialogProps {
  folder: FolderView
  /** For the mutation — the project this folder is in. */
  slug: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Renaming a folder in place (spec §8), the same dialog as `new-folder.tsx`
 * with a different verb: one text input, capped at `MAX_NAME_LENGTH`, a
 * Cancel and a Save.
 *
 * Not `useApiForm`: that machinery earns its keep placing several fields'
 * worth of orphaned messages, and this form has exactly one field that is
 * always named `name`. A duplicate sibling name is the one refusal the
 * server alone can give (the blank-and-overlong rules are `maxLength` and the
 * disabled Save below), so reading `error.fields.name` straight off the
 * caught `ApiError` says the same thing with less machinery.
 */
export function RenameFolderDialog({ folder, slug, open, onOpenChange }: RenameFolderDialogProps) {
  const [name, setName] = useState(folder.name)
  const [failure, setFailure] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const patch = useUpdateFolder(slug)

  async function submit() {
    setPending(true)
    setFailure(null)
    try {
      await patch.mutateAsync({ id: folder.id, body: { name } })
      onOpenChange(false)
    } catch (error) {
      setFailure(isApiError(error) ? (error.fields.name ?? error.message) : copy.somethingWentWrong)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Fresh every time it opens, so a cancelled edit — or last time's
        // refusal — never greets the next rename somebody starts.
        if (next) {
          setName(folder.name)
          setFailure(null)
        }
        onOpenChange(next)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename folder</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
          className="space-y-5"
        >
          <FieldLayout label="Name" error={failure ?? undefined}>
            {(wiring) => (
              <Input
                autoComplete="off"
                autoFocus
                maxLength={MAX_NAME_LENGTH}
                disabled={pending}
                value={name}
                onChange={(event) => setName(event.target.value)}
                {...wiring}
              />
            )}
          </FieldLayout>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending || name.trim().length === 0}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
