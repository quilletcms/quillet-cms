import { useRef, useState, type ComponentProps } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { cn } from 'cn'
import { z } from 'zod'
import { useLocales } from '@/api/hooks/locales'
import { useCreateProject } from '@/api/hooks/projects'
import { ApiForm } from '@/components/form/api-form'
import { ActionBar } from '@/components/form/action-bar'
import { Field } from '@/components/form/field'
import { SettingsRow } from '@/components/form/settings-row'
import { SubmitButton } from '@/components/form/submit-button'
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
import { AppHeader } from '@/components/shell/app-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import { PROJECT_CREATED } from '@/lib/project-created'
import { slugFromName } from '@/lib/slug'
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
   * Whether the slug has been typed in, which is when it stops following the
   * name. Clearing it hands it back to the name: an empty slug is nobody's
   * choice, and the name is the best guess there is (spec §5.4).
   */
  const [slugEdited, setSlugEdited] = useState(false)
  /**
   * Whether the project exists and the page is on its way out.
   *
   * `useApiForm` stops being pending as soon as the request answers, which is
   * before the route has changed; a press in between would send the create
   * again and be refused as a taken slug on a page that is leaving. So the
   * button stays busy from the answer until the page is gone.
   */
  const [created, setCreated] = useState(false)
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
    //
    // The flag in history state tells the content screen this is the project's
    // first visit, without putting it in an address a reload would repeat.
    onSuccess: (project) => {
      setCreated(true)
      void navigate({
        to: '/p/$project/content',
        params: { project: project.slug },
        state: PROJECT_CREATED,
      })
    },
  })
  const chosen = form.watch('locales')
  const environments = form.watch('environments')
  /**
   * Whether a value this form sets on somebody's behalf is checked as it is
   * set. Before the first submit nothing is marked, so there is nothing to
   * check; after it, a slug filled in from the name or a default filled in by
   * picking a locale clears the error it fixes at once, rather than at the
   * next submit (spec §5.6).
   *
   * Read here, during render, rather than inside the handlers: react-hook-form
   * only re-renders for the parts of its state a render has read.
   */
  const revalidate = { shouldValidate: form.formState.isSubmitted }

  return (
    <main className="mx-auto flex max-w-5xl flex-col px-4 pt-6 sm:px-8">
      <AppHeader
        crumbs={
          <nav aria-label="Breadcrumb" className="flex items-center gap-2.5 text-sm">
            <span aria-hidden="true" className="text-muted-foreground">
              /
            </span>
            <Link to="/" className="text-muted-foreground hover:text-foreground">
              Projects
            </Link>
            <span aria-hidden="true" className="text-muted-foreground">
              /
            </span>
            <span aria-current="page" className="font-medium">
              New
            </span>
          </nav>
        }
      />

      <div className="border-b py-8">
        <h1 className="font-heading text-2xl font-semibold">Create a project</h1>
        <p className="mt-1 text-sm text-muted-foreground">{copy.whatAProjectIs}</p>
      </div>

      {/* Rows and bar both inside the form, so the submit button is the form's
          own and Enter still submits. The rows get a parent of their own: each
          draws the hairline under itself but the last, and anything after them
          in the same parent would turn that last line back on. */}
      <ApiForm form={form} onSubmit={submit} banner={banner}>
        <div>
          <SettingsRow
            title="General"
            description="The name people see in the dashboard, and the slug URLs and the CLI use."
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field control={form.control} name="name" label="Name" helpPlacement="below">
                {(field) => (
                  <Input
                    autoComplete="off"
                    {...field}
                    onChange={(event) => {
                      field.onChange(event)
                      if (slugEdited) return
                      form.setValue('slug', slugFromName(event.target.value), revalidate)
                    }}
                  />
                )}
              </Field>
              <Field
                control={form.control}
                name="slug"
                label="Slug"
                help={
                  slugEdited
                    ? 'Cannot be changed later.'
                    : 'Filled in from the name. It cannot be changed later.'
                }
                helpPlacement="below"
              >
                {(field) => (
                  <SlugInput
                    {...field}
                    onChange={(event) => {
                      field.onChange(event)
                      setSlugEdited(event.target.value !== '')
                    }}
                  />
                )}
              </Field>
            </div>
          </SettingsRow>

          <SettingsRow
            title="Locales"
            description="Every locale this project is written in. Documents fall back to the default when a translation is missing."
          >
            <Field control={form.control} name="locales" label="Locales" helpPlacement="below">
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
                      form.setValue('defaultLocale', next[0] ?? '', revalidate)
                    }
                  }}
                  onBlur={field.onBlur}
                  label="Locales"
                  wiring={wiringOf(field)}
                />
              )}
            </Field>
            <div className="max-w-xs">
              <Field
                control={form.control}
                name="defaultLocale"
                label="Default locale"
                help="The locale every other one falls back to."
                helpPlacement="below"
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
            </div>
          </SettingsRow>

          <SettingsRow
            title="Environments"
            description="Each one is a separate copy of the content with its own delivery URL. The default is the one the dashboard opens."
          >
            <Field
              control={form.control}
              name="environments"
              label="Environments"
              helpPlacement="below"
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
                      form.setValue('defaultEnvironment', next[0] ?? '', revalidate)
                    }
                  }}
                  onBlur={field.onBlur}
                  label="Environments"
                  wiring={wiringOf(field)}
                />
              )}
            </Field>
            <div className="max-w-xs">
              <Field
                control={form.control}
                name="defaultEnvironment"
                label="Default environment"
                help="The one this dashboard opens, and the one a key with no environment reaches."
                helpPlacement="below"
              >
                {(field) => <DefaultEnvironmentSelect environments={environments} {...field} />}
              </Field>
            </div>
          </SettingsRow>
        </div>

        <ActionBar note="Name, locales and environments can change later in Settings.">
          <Button asChild variant="ghost">
            <Link to="/">Cancel</Link>
          </Button>
          <SubmitButton pending={pending || created} idle="Create project" busy="Creating…" />
        </ActionBar>
      </ApiForm>
    </main>
  )
}

/**
 * The slug's input, with the start of the address it becomes drawn inside the
 * border (spec §5.4).
 *
 * The box is the wrapper's, so the focus and invalid rings go round the prefix
 * as well as the text; the input inside loses its own. The prefix is hidden
 * from screen readers: it is not part of the value or the label, and the help
 * under the field already says where the slug is used.
 */
function SlugInput({ className, ...props }: ComponentProps<typeof Input>) {
  return (
    <div className="flex h-8 w-full min-w-0 overflow-hidden rounded-lg border border-input transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-[[aria-invalid=true]]:border-destructive has-[[aria-invalid=true]]:ring-3 has-[[aria-invalid=true]]:ring-destructive/20 dark:bg-input/30 dark:has-[[aria-invalid=true]]:border-destructive/50 dark:has-[[aria-invalid=true]]:ring-destructive/40">
      <span
        aria-hidden="true"
        className="flex items-center border-r bg-muted px-2.5 font-mono text-sm text-on-muted select-none"
      >
        /p/
      </span>
      <Input
        autoComplete="off"
        spellCheck={false}
        {...props}
        className={cn(
          'h-full rounded-none border-0 bg-transparent font-mono focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent',
          className,
        )}
      />
    </div>
  )
}
