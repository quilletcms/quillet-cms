import { useState } from 'react'
import { FolderPlus } from 'lucide-react'
import { z } from 'zod'
import { useCreateFolder } from '@/api/hooks/folders'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

interface NewFolderProps {
  slug: string
  /** Where the new folder lands — the folder currently being viewed. */
  parentId: string | null
}

/**
 * The API's own two client-side rules (`assets/folders/folder-name.ts`),
 * checked here so a blank or overlong name never makes a round trip. A
 * duplicate sibling name and the depth cap are the server's alone: both
 * depend on what else is already there, which this form has no copy of, so
 * `useApiForm`'s banner is what carries that refusal back (Task 8 is what
 * gives it a friendlier home).
 */
const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(200, 'Use at most 200 characters.'),
})

/**
 * Adds a folder, at the root or nested — always inside whatever folder is
 * being viewed (`parentId`), which is what keeps "the current folder" a
 * single notion on the page rather than something this dialog gets to pick
 * on its own.
 */
export function NewFolder({ slug, parentId }: NewFolderProps) {
  const [open, setOpen] = useState(false)
  const create = useCreateFolder(slug)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '' },
    mutate: (values) => create.mutateAsync({ name: values.name, parentId }),
    onSuccess: () => setOpen(false),
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Fresh every time it opens, so a cancelled name never greets the
        // next folder somebody starts.
        if (next) form.reset({ name: '' })
        setOpen(next)
      }}
    >
      {/* Quiet, under the folders in the panel (spec §3.3): it adds to the
          list it sits under, and the page's one primary is Upload files. */}
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="justify-start self-start text-muted-foreground"
        >
          <FolderPlus aria-hidden="true" />
          New folder
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New folder</DialogTitle>
        </DialogHeader>
        <ApiForm form={form} onSubmit={submit} banner={banner}>
          <Field control={form.control} name="name" label="Name">
            {(field) => <Input autoComplete="off" autoFocus {...field} />}
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending}>
              Create
            </Button>
          </DialogFooter>
        </ApiForm>
      </DialogContent>
    </Dialog>
  )
}
