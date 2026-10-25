import { useMemo, useRef, useState } from 'react'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { z } from 'zod'
import { useLocales } from '@/api/hooks/locales'
import { useUpdateProject } from '@/api/hooks/projects'
import { ActionBar } from '@/components/form/action-bar'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { SettingsRow } from '@/components/form/settings-row'
import { useApiForm } from '@/components/form/use-api-form'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import { SLUG_MAX } from '@/lib/slug'
import { asLocaleRefusal, localeCopy, underLocales, wiringOf } from './locale-fields'
import { DefaultLocaleSelect, LocalePicker } from './locale-picker'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/**
 * And its sentence for the other way round — the same rule broken from the
 * other side, which is why the message is different: dropping `en-US` from the
 * list is a mistake about the list, not about the default.
 */
const keepDefault = (locale: string) =>
  `Keep ${locale}: it is the project's default locale. Change the default locale first.`

/** The API's own slug grammar: lowercase, hyphenated, never starting on a hyphen. */
const SLUG = /^[a-z0-9][a-z0-9-]*$/

/**
 * The rule the API enforces, checked here first — and split the way the API
 * splits it, so being told twice is not being told two different things.
 *
 * Which field the message lands on depends on which one the person moved. The
 * API decides it from whether `defaultLocale` was in the body at all; the form
 * can do better, because it knows what the project's default was when the page
 * loaded and can compare.
 */
function projectSchema(currentDefault: string) {
  return z
    .object({
      name: z.string().trim().min(1, 'Enter a name for the project.'),
      slug: z
        .string()
        .trim()
        .min(2, 'Use at least 2 characters.')
        .max(SLUG_MAX, `Use at most ${SLUG_MAX} characters.`)
        .regex(
          SLUG,
          'Use lowercase letters, numbers and hyphens, starting with a letter or number.',
        ),
      defaultLocale: z.string().min(1, localeCopy.chooseDefault),
      locales: z.array(z.string()).min(1, localeCopy.chooseOne),
    })
    .superRefine((values, ctx) => {
      if (values.locales.length === 0) return
      if (values.locales.includes(values.defaultLocale)) return
      if (values.defaultLocale === currentDefault) {
        ctx.addIssue({
          code: 'custom',
          path: ['locales'],
          message: keepDefault(values.defaultLocale),
        })
      } else {
        ctx.addIssue({
          code: 'custom',
          path: ['defaultLocale'],
          message: localeCopy.defaultNotListed,
        })
      }
    })
}

/**
 * A project's name, its slug and its locales.
 *
 * A new slug renames the project. The API keeps the old one answering as an
 * alias, so nothing written with it breaks, and the page moves to the address
 * the project has now; the old slugs are listed under the form, where they can
 * be removed (`PreviousSlugs`).
 *
 * The locales are chosen from the catalogue rather than typed, and a locale
 * the API will not let go — one with documents in it — is refused under the
 * same field, with the first of those documents named.
 *
 * The router is invalidated on the way out rather than only the query cache:
 * the shell reads the project from its loader, so without it the header and
 * the breadcrumb would go on showing the old name until the next navigation.
 *
 * Laid out as settings rows, General and Locales, with one save bar under them
 * (dashboard redesign §5.7) — the create form's shape, so the two screens that
 * set these values read alike. Save changes waits for something to change:
 * pressed on an untouched form it would send the values back and say "Saved."
 * about nothing. The bar's note says which it is, for the windows wide enough
 * to hold it.
 */
export function ProjectForm({ project }: { project: ProjectView }) {
  const router = useRouter()
  const navigate = useNavigate()
  const update = useUpdateProject(project.slug)
  const catalogue = useLocales()
  const [saved, setSaved] = useState(false)
  const schema = useMemo(() => projectSchema(project.defaultLocale), [project.defaultLocale])
  /**
   * The locales the last submit sent, which a 422 keyed by position is about.
   *
   * A ref rather than the watched value because `fields` is part of the options
   * `useApiForm` is called with: reading the form there would be reading it
   * inside its own initializer. `mutate` runs first on every submit, so this is
   * always the list the refusal counted positions in.
   */
  const sent = useRef<string[]>(project.locales)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      name: project.name,
      slug: project.slug,
      defaultLocale: project.defaultLocale,
      locales: project.locales,
    },
    mutate: (values) => {
      // The confirmation is about the save that just happened, so it goes as
      // soon as another one is under way.
      setSaved(false)
      sent.current = values.locales
      return update.mutateAsync(values).catch((err: unknown) => {
        throw asLocaleRefusal(err)
      })
    },
    // Resolved against the list that was actually sent, which is why it is read
    // through the ref above rather than out of the form.
    fields: (messages) => underLocales(sent.current)(messages),
    onSuccess: (updated) => {
      setSaved(true)
      form.reset({
        name: updated.name,
        slug: updated.slug,
        defaultLocale: updated.defaultLocale,
        locales: updated.locales,
      })
      if (updated.slug !== project.slug) {
        // The address follows the project. The old one would still work — it
        // is an alias now — but a page that stayed on it would be teaching
        // whoever copies the URL the slug that was just left behind.
        void navigate({ to: '/p/$project/settings', params: { project: updated.slug } })
      } else {
        void router.invalidate()
      }
    },
  })
  const chosen = form.watch('locales')
  // Read during render, so react-hook-form re-renders this form when it flips.
  const dirty = form.formState.isDirty

  return (
    <div className="flex flex-col">
      {saved ? (
        <Banner tone="success" className="mt-6">
          Saved.
        </Banner>
      ) : null}

      <ApiForm form={form} onSubmit={submit} banner={banner}>
        {/* The rows get a parent of their own: each draws the hairline under
            itself but the last, and the bar after them would otherwise turn
            that last line back on. */}
        <div>
          <SettingsRow
            title="General"
            description="The name people see in the dashboard, and the slug URLs and the CLI use."
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field control={form.control} name="name" label="Name" helpPlacement="below">
                {(field) => <Input autoComplete="off" {...field} />}
              </Field>
              <Field
                control={form.control}
                name="slug"
                label="Slug"
                help={copy.slugHelp}
                helpPlacement="below"
              >
                {(field) => (
                  <Input autoComplete="off" spellCheck={false} className="font-mono" {...field} />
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
                  onChange={field.onChange}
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
                  <DefaultLocaleSelect locales={chosen} catalogue={catalogue.data} {...field} />
                )}
              </Field>
            </div>
          </SettingsRow>
        </div>

        <ActionBar note={dirty ? 'Unsaved changes.' : 'No unsaved changes.'}>
          <Button type="submit" disabled={pending || !dirty}>
            Save changes
          </Button>
        </ActionBar>
      </ApiForm>
    </div>
  )
}
