import { useId, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { z } from 'zod'
import { useCreateEnvironment } from '@/api/hooks/environments'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { NEW_ENVIRONMENT_KEY_HELP, newEnvironmentSchema } from './environment-fields'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

/**
 * Key and Name as the create form has them, plus the field that turns a create
 * into a clone.
 *
 * `cloneFrom` is a field of the form although nothing can type into it, and
 * that is the whole reason it is one: `useApiForm` places a 422 under the
 * input whose path it names, and a `cloneFrom` the form did not hold would be
 * placed nowhere and read out as a banner about a line the person never chose.
 */
const schema = newEnvironmentSchema.extend({ cloneFrom: z.string() })

interface CloneDialogProps {
  slug: string
  /** The row this was opened from, which is the source and cannot be changed. */
  environment: EnvironmentView
  /**
   * The clone landed, with the key it landed under.
   *
   * The panel is told rather than asked: what an environment was cloned from
   * lives on the API's `promotions` record and not on the environment row, so
   * the only place the answer exists after the response is the screen that saw
   * it (§9.8 — "for that session").
   */
  onCloned: (key: string, from: string) => void
}

/**
 * Starting an environment as a copy of another one (§9.8).
 *
 * On the create path rather than a kind of its own, because that is what the
 * API does: a cloned environment is created the way any environment is, and
 * the source is a field on the same request. So the dialog is the create form
 * with the source pinned to the row it was opened from — there is no chooser,
 * and no way to end up cloning something other than the row you pressed.
 *
 * The content is unmounted with the dialog, so a key that was refused and then
 * abandoned is not still sitting in the box the next time it opens.
 */
export function CloneDialog({ slug, environment, onCloned }: CloneDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`${copy.clone.action} ${environment.name}`}>
          {copy.clone.action}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.clone.title(environment.key)}</DialogTitle>
          <DialogDescription>{copy.clone.what(environment.key)}</DialogDescription>
        </DialogHeader>
        {open ? (
          <CloneForm
            slug={slug}
            environment={environment}
            onDone={(key) => {
              setOpen(false)
              onCloned(key, environment.key)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

interface CloneFormProps {
  slug: string
  environment: EnvironmentView
  /** The clone landed: the dialog closes on the key it created. */
  onDone: (key: string) => void
}

function CloneForm({ slug, environment, onDone }: CloneFormProps) {
  const create = useCreateEnvironment(slug)
  const router = useRouter()
  const draftsId = useId()
  const draftsHelpId = useId()
  // Deliberately not a field of the form: the one 422 the API raises on
  // `includeDrafts` is "Choose an environment to clone first.", which this
  // dialog cannot provoke — it always sends a source — so a form holding the
  // path would swallow that message under a checkbox instead of saying it.
  const [includeDrafts, setIncludeDrafts] = useState(false)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { key: '', name: '', cloneFrom: environment.key },
    mutate: (values) => create.mutateAsync({ ...values, includeDrafts }),
    onSuccess: async (created) => {
      // The shell read the environment list through its loader before any of
      // this, so the switcher would go on offering the environments the page
      // opened with — the same reason a delete invalidates the router.
      await router.invalidate()
      onDone(created.key)
    },
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="key" label="Key" help={NEW_ENVIRONMENT_KEY_HELP}>
        {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
      </Field>
      <Field control={form.control} name="name" label="Name">
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>
      {/* A field rather than a sentence: it is where the API's `cloneFrom`
          refusal lands, and a refusal under a paragraph is a refusal beside
          nothing. Read-only because the source is the row this was opened
          from — see the dialog's docblock. */}
      <Field control={form.control} name="cloneFrom" label={copy.clone.from}>
        {(field) => <Input readOnly autoComplete="off" spellCheck={false} {...field} />}
      </Field>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <Checkbox
            id={draftsId}
            checked={includeDrafts}
            aria-describedby={draftsHelpId}
            disabled={pending}
            onCheckedChange={(next) => setIncludeDrafts(next === true)}
          />
          <label htmlFor={draftsId} className="text-sm">
            {copy.clone.includeDrafts}
          </label>
        </div>
        <p id={draftsHelpId} className="text-xs text-muted-foreground">
          {copy.clone.includeDraftsHelp}
        </p>
      </div>

      {/* Rendered only while it runs, and announced politely: the person asked
          for this and is watching the button they pressed, so it is news
          rather than an interruption. */}
      {pending ? (
        <p role="status" className="text-sm text-muted-foreground">
          {copy.clone.pending(environment.key)}
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {copy.clone.confirm}
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
