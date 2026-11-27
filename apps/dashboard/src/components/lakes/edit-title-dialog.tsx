import type { RefObject } from 'react'
import { z } from 'zod'
import { titleField } from '@/components/editor/title-field'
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
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'

interface EditTitleDialogProps {
  /** Controlled by the page bar's menu, whose item opens this. */
  open: boolean
  onOpenChange(open: boolean): void
  /** The title as saved, which the box starts from. */
  title: string | null
  /**
   * Saves, and says whether it landed — `useLakeDraft.saveTitle`. `false` is
   * a conflict, said by the page's banner; anything thrown is this form's.
   */
  onSave(title: string | null): Promise<boolean>
  /**
   * Where focus goes as the dialog closes: the menu item that opened it went
   * with the menu, and left to Radix a keyboard user would land on `<body>`.
   */
  returnFocus: RefObject<HTMLElement | null>
}

/** The Title box, held to the editor's own rule for it. */
const schema = z.object({ title: titleField })

/**
 * A data lake's title, changed (design §16 item 20).
 *
 * The one piece of a lake's metadata the dashboard shows, so the one it
 * offers to change — through the write the document editor's Details form
 * saves a title with. Emptied, the title is cleared, as there.
 *
 * Closed after a conflict as well as after a save: the conflict is said on
 * the page, behind this dialog, and a dialog left open over it would hide the
 * only place the way out is offered.
 */
export function EditTitleDialog({
  open,
  onOpenChange,
  title,
  onSave,
  returnFocus,
}: EditTitleDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          returnFocus.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{copy.lakes.editTitle}</DialogTitle>
          <DialogDescription>{copy.lakes.editTitleDescription}</DialogDescription>
        </DialogHeader>
        {/* Unmounted with the dialog, so every opening starts from the title
            as it is saved now rather than from an abandoned edit. */}
        {open ? (
          <EditTitleForm title={title} onSave={onSave} onDone={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function EditTitleForm({
  title,
  onSave,
  onDone,
}: Pick<EditTitleDialogProps, 'title' | 'onSave'> & { onDone: () => void }) {
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { title: title ?? '' },
    mutate: async (values) => {
      await onSave(values.title)
    },
    onSuccess: onDone,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="title" label="Title">
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {copy.lakes.saveTitle}
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
