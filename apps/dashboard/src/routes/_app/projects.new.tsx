import { useRef } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { useCreateProject } from '@/api/hooks/projects'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'

/** The API's own slug grammar: lowercase, hyphenated, never starting on a hyphen. */
const SLUG = /^[a-z0-9][a-z0-9-]*$/

/**
 * The form's inputs and the project's shape are not the same thing: locales are
 * typed as one line and sent as a list, which is what the `transform` is for.
 * `useApiForm` hands the mutation what the schema parsed, so the split happens
 * once, here, rather than in the submit handler.
 *
 * The default-locale rule is checked twice on purpose — here, so a mistake is
 * caught while the person is still looking at the field, and again by the API,
 * which is the only authority. Both say the same sentence, so being told twice
 * is not being told two different things.
 */
const schema = z
  .object({
    name: z.string().min(1, 'Enter a name for the project.'),
    slug: z
      .string()
      .min(2, 'Use at least 2 characters.')
      .max(64, 'Use at most 64 characters.')
      .regex(SLUG, 'Use lowercase letters, numbers and hyphens, starting with a letter or number.'),
    defaultLocale: z.string().min(1, 'Enter the locale documents are written in first.'),
    locales: z.string().transform((value) =>
      value
        .split(',')
        .map((locale) => locale.trim())
        .filter(Boolean),
    ),
  })
  .refine((values) => values.locales.length > 0, {
    path: ['locales'],
    message: 'List at least one locale.',
  })
  .refine((values) => values.locales.includes(values.defaultLocale), {
    path: ['defaultLocale'],
    message: 'Choose one of the project locales as the default.',
  })

export const Route = createFileRoute('/_app/projects/new')({
  component: NewProjectPage,
})

function NewProjectPage() {
  const navigate = useNavigate()
  const create = useCreateProject()
  // The slug the API answered with, not the one that was typed: the server is
  // the authority on what the project is called, and it is what the next URL
  // has to be built from.
  const created = useRef<string | null>(null)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '', slug: '', defaultLocale: '', locales: '' },
    mutate: async (values) => {
      created.current = (await create.mutateAsync(values)).slug
    },
    onSuccess: () => {
      const project = created.current
      // Straight into the project rather than back to the list: creating one is
      // the first step of working in it, and an empty tree is where that starts.
      if (project) void navigate({ to: '/p/$project/docs', params: { project } })
    },
  })

  return (
    <main className="mx-auto flex max-w-lg flex-col gap-6 p-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold">Create a project</h1>
        <p className="mt-1 text-sm text-muted-foreground">{copy.whatAProjectIs}</p>
      </div>

      <ApiForm form={form} onSubmit={submit} banner={banner}>
        <Field control={form.control} name="name" label="Name">
          {(field) => <Input autoComplete="off" {...field} />}
        </Field>
        <Field
          control={form.control}
          name="slug"
          label="Slug"
          help="Used in URLs and the CLI; cannot be changed later."
        >
          {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
        </Field>
        <Field
          control={form.control}
          name="defaultLocale"
          label="Default locale"
          help="The locale every other one falls back to, for example en."
        >
          {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
        </Field>
        <Field
          control={form.control}
          name="locales"
          label="Locales"
          help="Every locale this project has, separated by commas — en, de."
        >
          {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
        </Field>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={pending}>
            Create project
          </Button>
          <Button asChild variant="ghost">
            <Link to="/">Cancel</Link>
          </Button>
        </div>
      </ApiForm>
    </main>
  )
}
