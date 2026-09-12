import { useRef, useState } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { useLocales } from '@/api/hooks/locales'
import { useCreateProject } from '@/api/hooks/projects'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { asLocaleRefusal, underLocales, wiringOf } from '@/components/settings/locale-fields'
import { DefaultLocaleSelect, LocalePicker } from '@/components/settings/locale-picker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'

/** The API's own slug grammar: lowercase, hyphenated, never starting on a hyphen. */
const SLUG = /^[a-z0-9][a-z0-9-]*$/

/**
 * The form's inputs and the project's shape are the same thing now that
 * locales are chosen rather than typed: the picker holds a list and sends it.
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
    defaultLocale: z.string().min(1, 'Choose the locale documents are written in first.'),
    locales: z.array(z.string()).min(1, 'Choose at least one locale.'),
  })
  .refine(
    (values) => values.locales.length === 0 || values.locales.includes(values.defaultLocale),
    {
      path: ['defaultLocale'],
      message: 'Choose one of the project locales as the default.',
    },
  )

export const Route = createFileRoute('/_app/projects/new')({
  component: NewProjectPage,
})

function NewProjectPage() {
  const navigate = useNavigate()
  const create = useCreateProject()

  const catalogue = useLocales()
  /**
   * Whether somebody has chosen a default themselves.
   *
   * Until they have, the form keeps the default in step with the chips: the
   * first locale picked becomes it, and dropping that chip moves it on to
   * whichever locale is left. There is no project yet, so there is no default
   * worth protecting — and a select that sits blank while showing its first
   * option is the one way left to fail this form with nothing on screen having
   * looked wrong.
   *
   * After they have chosen, it is their decision: dropping the chip it names
   * is refused on submit, the way the settings form refuses it, rather than
   * quietly answered with a locale nobody asked for.
   */
  const [defaultChosen, setDefaultChosen] = useState(false)
  /**
   * The locales the last submit sent, which a 422 keyed by position is about.
   * A ref for the reason the settings form's docblock gives: `fields` cannot
   * read a form it is being passed to.
   */
  const sent = useRef<string[]>([])
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '', slug: '', defaultLocale: '', locales: [] as string[] },
    mutate: (values) => {
      sent.current = values.locales
      return create.mutateAsync(values).catch((err: unknown) => {
        throw asLocaleRefusal(err)
      })
    },
    // Resolved against the list that was actually sent, which is why it is read
    // through the ref above rather than out of the form.
    fields: (messages) => underLocales(sent.current)(messages),
    // The slug the API answered with, not the one that was typed: the server is
    // the authority on what the project is called, and it is what the next URL
    // has to be built from. Straight into the project rather than back to the
    // list — creating one is the first step of working in it, and an empty tree
    // is where that starts.
    onSuccess: (project) =>
      void navigate({ to: '/p/$project/docs', params: { project: project.slug } }),
  })
  const chosen = form.watch('locales')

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
          name="locales"
          label="Locales"
          help="Every locale this project is written in. Search the list by name or tag."
        >
          {(field) => (
            // The watched value rather than the field's own: `Field` types its
            // render props across every path in the form, so `field.value` is
            // the union of what any of them holds. `chosen` is the same state,
            // read at the one path, and comes back as the list it is.
            <LocalePicker
              value={chosen}
              onChange={(next) => {
                field.onChange(next)
                if (defaultChosen) return
                const current = form.getValues('defaultLocale')
                if (current === '' || !next.includes(current)) {
                  form.setValue('defaultLocale', next[0] ?? '')
                }
              }}
              onBlur={field.onBlur}
              label="Locales"
              wiring={wiringOf(field)}
            />
          )}
        </Field>
        <Field
          control={form.control}
          name="defaultLocale"
          label="Default locale"
          help="The locale every other one falls back to."
        >
          {(field) => (
            <DefaultLocaleSelect
              locales={chosen}
              catalogue={catalogue.data}
              {...field}
              onChange={(event) => {
                setDefaultChosen(true)
                field.onChange(event)
              }}
            />
          )}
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
