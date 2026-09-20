import { useState } from 'react'
import { z } from 'zod'
import { useUpdateEnvironment } from '@/api/hooks/environments'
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
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name.'),
  // Deliberately unchecked beyond being a string, for the reason
  // `webhookFormSchema` gives: the address rule depends on the deployment's
  // WEBHOOK_ALLOW_HTTP and on a DNS lookup, and a browser guess that
  // disagreed with the server would refuse a URL the server accepts.
  previewUrl: z.string().trim(),
})

interface EnvironmentDialogProps {
  slug: string
  environment: EnvironmentView
}

/**
 * Editing an environment: its name, and where its drafts are previewed (§7).
 *
 * The URL is sent as `null` when the box is empty, because that is how the API
 * spells "clear it" — an empty string is a 422 on the same field, which would
 * be a refusal for the gesture that means "I do not have one". The content is
 * unmounted with the dialog, so a refused URL that was then abandoned is not
 * still sitting in the box the next time it opens.
 */
export function EnvironmentDialog({ slug, environment }: EnvironmentDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Edit ${environment.name}`}>
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit {environment.key}</DialogTitle>
          <DialogDescription>
            The key cannot be changed — it is what published content is addressed by.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <EnvironmentForm slug={slug} environment={environment} onDone={() => setOpen(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

interface EnvironmentFormProps extends EnvironmentDialogProps {
  /** The save landed: the dialog closes. */
  onDone: () => void
}

function EnvironmentForm({ slug, environment, onDone }: EnvironmentFormProps) {
  const update = useUpdateEnvironment(slug)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: environment.name, previewUrl: environment.previewUrl ?? '' },
    mutate: (values) =>
      update.mutateAsync({
        env: environment.key,
        body: {
          name: values.name,
          previewUrl: values.previewUrl === '' ? null : values.previewUrl,
        },
      }),
    onSuccess: onDone,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="name" label="Name">
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>
      <Field
        control={form.control}
        name="previewUrl"
        label="Website preview URL"
        help={copy.previewUrlHelp}
      >
        {(field) => (
          <Input type="url" inputMode="url" autoComplete="off" spellCheck={false} {...field} />
        )}
      </Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          Save environment
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
