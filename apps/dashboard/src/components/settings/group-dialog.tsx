import { useState, type Ref } from 'react'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { useCreateGroup, useRenameGroup } from '@/api/hooks/access'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'

/**
 * Only that a name was typed: the grammar and uniqueness are the API's to
 * decide, and its sentence lands under the field.
 */
const schema = z.object({ name: z.string().trim().min(1, copy.access.enterName) })

interface GroupDialogProps {
  slug: string
  /** The group to rename; without one, the dialog creates a group. */
  group?: string
  /** New group's trigger, so a deleted row's focus has somewhere to go. */
  triggerRef?: Ref<HTMLButtonElement>
}

/**
 * Creating an access group, or renaming one. A rename keeps the group's keys
 * and limits: they hold it by id, not by name.
 *
 * The content is unmounted with the dialog, so a refused name that was then
 * abandoned is not still in the box the next time it opens.
 */
export function GroupDialog({ slug, group, triggerRef }: GroupDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {group === undefined ? (
          <Button ref={triggerRef}>
            <Plus aria-hidden="true" />
            {copy.access.newGroup}
          </Button>
        ) : (
          <Button variant="ghost" size="sm" aria-label={copy.access.renameLabel(group)}>
            {copy.access.rename}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {group === undefined ? copy.access.newGroup : copy.access.renameTitle(group)}
          </DialogTitle>
          <DialogDescription>
            {group === undefined ? copy.access.newGroupDescription : copy.access.renameDescription}
          </DialogDescription>
        </DialogHeader>
        {open ? <GroupForm slug={slug} group={group} onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function GroupForm({
  slug,
  group,
  onDone,
}: Omit<GroupDialogProps, 'triggerRef'> & { onDone: () => void }) {
  const create = useCreateGroup(slug)
  const rename = useRenameGroup(slug)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: group ?? '' },
    mutate: ({ name }) =>
      group === undefined ? create.mutateAsync(name) : rename.mutateAsync({ group, name }),
    onSuccess: onDone,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="name"
        label={copy.access.columns.name}
        help={copy.access.groupNameHelp}
      >
        {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
      </Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            {copy.access.cancel}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {group === undefined ? copy.access.createGroup : copy.access.renameGroup}
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
