import { useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { isApiError } from '@/api/errors'
import { readDocument, usePutDocument } from '@/api/hooks/documents'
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
import { isValidLakeName, KEYS_UNCHECKED_MESSAGE, lakeKeyOf } from '@/lib/key'
import { lakePath } from '@/lib/lakes'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

interface NewLakeButtonProps {
  project: ProjectView
  /** The environment the lake is created in. */
  env: string
  /** The `?env=` the URL carries, so the lake opens in the same place. */
  urlEnv: string | undefined
  /** The names of the lakes the environment already holds. */
  taken: ReadonlySet<string>
  /**
   * Whether `taken` has been read. An unread listing and an empty one are the
   * same empty set, and a check that passes when it checked nothing is not a
   * check.
   */
  ready: boolean
  /**
   * Asks for the listing again. Called as the dialog opens: the list page
   * does not refetch while it stays open, so the names it read when it
   * mounted can be an afternoon old.
   */
  refresh: () => void
}

/**
 * The one door to a new data lake (spec §8.1), and the dialog behind it.
 *
 * The button owns its dialog, as `NewDocumentDialog` does, so the list's
 * header and its empty state each offer the same door by rendering it.
 *
 * Two questions: the name a site loads it by, and what to call it on screen.
 * The lake starts empty — `{}` is a valid lake — and as a draft, because a
 * lake nobody has added a copy to yet has nothing for a site to load.
 */
export function NewLakeButton({ project, env, urlEnv, taken, ready, refresh }: NewLakeButtonProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) refresh()
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <Plus aria-hidden="true" />
          {copy.lakes.newLake}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.lakes.newLake}</DialogTitle>
          <DialogDescription>{copy.lakes.newLakeDescription}</DialogDescription>
        </DialogHeader>
        {/* Unmounted with the dialog, so every opening starts empty rather
            than from an abandoned draft. */}
        {open ? (
          <NewLakeForm
            project={project}
            env={env}
            urlEnv={urlEnv}
            taken={taken}
            ready={ready}
            onDone={() => setOpen(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function NewLakeForm({
  project,
  env,
  urlEnv,
  taken,
  ready,
  onDone,
}: Omit<NewLakeButtonProps, 'refresh'> & { onDone: () => void }) {
  const navigate = useNavigate()
  const put = usePutDocument(project.slug, env)

  // The name as typed, never slugified on the way: a lake's name is what a
  // site asks for, so the person should see the one they will be typing in
  // their code. `ready` before `taken`, for the reason on the prop.
  const schema = useMemo(
    () =>
      z.object({ name: z.string(), title: z.string() }).superRefine(({ name }, ctx) => {
        const message = !isValidLakeName(name)
          ? copy.lakes.lakeName
          : !ready
            ? KEYS_UNCHECKED_MESSAGE
            : taken.has(name)
              ? copy.lakes.lakeNameTaken
              : null
        if (message !== null) ctx.addIssue({ code: 'custom', path: ['name'], message })
      }),
    [ready, taken],
  )

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '', title: '' },
    mutate: async ({ name, title }) => {
      // Read again, here, as Add to data lake does: the listing `taken` came
      // from can predate a lake somebody created since, and the write below
      // is unconditional — the API has no create-only write — so without this
      // it would empty their lake. A 404 is the answer that lets it go ahead;
      // anything else that fails is the form's to say.
      try {
        await readDocument(project.slug, env, lakeKeyOf(name), project.defaultLocale)
        form.setError('name', { type: 'taken', message: copy.lakes.lakeNameTaken })
        return null
      } catch (error) {
        if (!(isApiError(error) && error.status === 404)) throw error
      }
      await put.mutateAsync({
        // In the project's default locale, and only there: a lake has no
        // translations of its own — its copies do.
        key: lakeKeyOf(name),
        locale: project.defaultLocale,
        body: {
          type: 'json',
          content: {},
          title: title === '' ? null : title,
          message: 'Created',
        },
      })
      return name
    },
    onSuccess: (name) => {
      if (name === null) return
      onDone()
      void navigate({ to: lakePath(project.slug, name), search: { env: urlEnv } })
    },
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="name" label="Name" help={copy.lakes.nameHelp}>
        {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
      </Field>

      <Field control={form.control} name="title" label="Title" help={copy.lakes.titleHelp}>
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        {/* Held until the names are known, so a lake can never be created
            over one this check has not seen. */}
        <Button type="submit" disabled={pending || !ready}>
          {copy.lakes.createLake}
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
