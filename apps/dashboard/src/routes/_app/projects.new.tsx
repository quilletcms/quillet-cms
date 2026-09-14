import { useRef, useState } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { useLocales } from '@/api/hooks/locales'
import { useCreateProject } from '@/api/hooks/projects'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import {
  DEFAULT_ENVIRONMENT_KEY,
  environmentCopy,
  underEnvironments,
} from '@/components/settings/environment-fields'
import {
  DefaultEnvironmentSelect,
  EnvironmentPicker,
} from '@/components/settings/environment-picker'
import {
  asLocaleRefusal,
  localeCopy,
  underLocales,
  wiringOf,
} from '@/components/settings/locale-fields'
import { DefaultLocaleSelect, LocalePicker } from '@/components/settings/locale-picker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import { useDocumentTitle } from '@/lib/use-document-title'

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
    defaultLocale: z.string().min(1, localeCopy.chooseDefault),
    locales: z.array(z.string()).min(1, localeCopy.chooseOne),
    environments: z.array(z.string()).min(1, environmentCopy.chooseOne),
    defaultEnvironment: z.string().min(1, environmentCopy.defaultNotListed),
  })
  .refine(
    (values) => values.locales.length === 0 || values.locales.includes(values.defaultLocale),
    {
      path: ['defaultLocale'],
      message: localeCopy.defaultNotListed,
    },
  )
  // The same relation for environments, checked the same way and for the same
  // reason: removing the chip the default names is a mistake worth catching in
  // the form rather than a round trip later.
  .refine(
    (values) =>
      values.environments.length === 0 || values.environments.includes(values.defaultEnvironment),
    { path: ['defaultEnvironment'], message: environmentCopy.defaultNotListed },
  )

export const Route = createFileRoute('/_app/projects/new')({
  component: NewProjectPage,
})

function NewProjectPage() {
  const navigate = useNavigate()
  const create = useCreateProject()
  useDocumentTitle('Create a project')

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
  /** The same, for the environments: a 422 on `environments.N.key` is about it. */
  const sentEnvironments = useRef<string[]>([])
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      name: '',
      slug: '',
      defaultLocale: '',
      locales: [] as string[],
      // The one environment a project gets when nobody chooses: pre-filled
      // rather than implied, so the form shows what it is about to do.
      environments: [DEFAULT_ENVIRONMENT_KEY],
      defaultEnvironment: DEFAULT_ENVIRONMENT_KEY,
    },
    mutate: (values) => {
      sent.current = values.locales
      sentEnvironments.current = values.environments
      // The keys become rows on the way out: the form holds a list of keys
      // because that is all it asks for, and the API takes `{ key, name? }`
      // because a client that wants to name one should be able to.
      const body = {
        ...values,
        environments: values.environments.map((key) => ({ key })),
      }
      return create.mutateAsync(body).catch((err: unknown) => {
        throw asLocaleRefusal(err)
      })
    },
    // Resolved against the lists that were actually sent, which is why they are
    // read through the refs above rather than out of the form.
    fields: (messages) =>
      underEnvironments(sentEnvironments.current)(underLocales(sent.current)(messages)),
    // The slug the API answered with, not the one that was typed: the server is
    // the authority on what the project is called, and it is what the next URL
    // has to be built from. Straight into the project rather than back to the
    // list — creating one is the first step of working in it, and an empty tree
    // is where that starts.
    onSuccess: (project) =>
      void navigate({ to: '/p/$project/content', params: { project: project.slug } }),
  })
  const chosen = form.watch('locales')
  const environments = form.watch('environments')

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
        <Field control={form.control} name="locales" label="Locales" help={localeCopy.localesHelp}>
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
        <Field
          control={form.control}
          name="environments"
          label="Environments"
          help={environmentCopy.environmentsHelp}
        >
          {(field) => (
            // The watched value rather than the field's own, for the reason the
            // locale picker gives: `Field` types its render props across every
            // path in the form, and `environments` read at its own path is the
            // list it is.
            <EnvironmentPicker
              value={environments}
              onChange={(next) => {
                field.onChange(next)
                // Keep the default pointing at something that exists, the way
                // the locale fields do: removing the chip the default names
                // moves it to whatever is left rather than leaving the form
                // refusing itself over a choice nobody made.
                const current = form.getValues('defaultEnvironment')
                if (!next.includes(current)) {
                  form.setValue('defaultEnvironment', next[0] ?? '')
                }
              }}
              onBlur={field.onBlur}
              label="Environments"
              wiring={wiringOf(field)}
            />
          )}
        </Field>
        <Field
          control={form.control}
          name="defaultEnvironment"
          label="Default environment"
          help="The one this dashboard opens, and the one a key with no environment reaches."
        >
          {(field) => <DefaultEnvironmentSelect environments={environments} {...field} />}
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
