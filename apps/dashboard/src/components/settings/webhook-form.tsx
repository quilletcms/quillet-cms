import { useId } from 'react'
import { Controller } from 'react-hook-form'
import { z } from 'zod'
import {
  useCreateWebhook,
  useUpdateWebhook,
  type CreatedWebhookView,
  type WebhookBody,
  type WebhookView,
} from '@/api/hooks/webhooks'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { SUBSCRIBABLE_EVENTS, type SubscribableEvent } from '@/lib/webhook-events'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

/**
 * What the fields hold, and what the API is sent — which are not the same
 * shape. "All environments" is a checkbox here and `envs: null` on the wire
 * (§9.2); the environment list is only read when that box is clear.
 *
 * The three rules checked here are the API's own, checked again in the browser
 * so that forgetting an event is a message under the group rather than a round
 * trip. The URL is deliberately *not* checked beyond being present: the
 * address rule depends on the deployment's `WEBHOOK_ALLOW_HTTP` and on a DNS
 * lookup (§7.2), neither of which the browser has, and a client-side guess
 * that disagreed with the server would refuse a URL the server accepts.
 */
export const webhookFormSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name.').max(64, 'Use at most 64 characters.'),
    url: z.string().trim().min(1, 'Enter a URL.'),
    events: z.array(z.string()),
    allEnvs: z.boolean(),
    envs: z.array(z.string()),
    active: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.events.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['events'], message: 'Choose at least one event.' })
    }
    if (!values.allEnvs && values.envs.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['envs'],
        message: 'Choose at least one environment, or leave the list out for all of them.',
      })
    }
  })
  .transform((values): WebhookBody => ({
    name: values.name,
    url: values.url,
    events: values.events as SubscribableEvent[],
    // `null` rather than an empty list: that is how the API spells "every
    // environment", and an empty list is a 422 (§9.2).
    envs: values.allEnvs ? null : values.envs,
    active: values.active,
  }))

export type WebhookFormValues = z.input<typeof webhookFormSchema>

interface WebhookFormProps {
  slug: string
  /** What a webhook may be filtered to — the project's own environments. */
  environments: EnvironmentView[]
  /** The subscription being edited, or `null` for a new one. */
  webhook: WebhookView | null
  /** A create landed: the dialog becomes the secret reveal (§10.2, §10.3). */
  onCreated: (created: CreatedWebhookView) => void
  /** An edit landed: the dialog closes. */
  onSaved: () => void
}

/**
 * The fields of a subscription (spec §10.2).
 *
 * One form for both gestures because the API has one body for both routes
 * (§9.2); the only differences are the submit's word, whether `active` is
 * explained, and whether the answer carries a secret.
 */
export function WebhookForm({ slug, environments, webhook, onCreated, onSaved }: WebhookFormProps) {
  const editing = webhook !== null
  const create = useCreateWebhook(slug)
  const update = useUpdateWebhook(slug)
  const eventsId = useId()
  const eventsErrorId = useId()
  const envsId = useId()
  const envsHelpId = useId()
  const envsErrorId = useId()
  const allEnvsId = useId()

  const { form, submit, banner, pending } = useApiForm<
    WebhookFormValues,
    WebhookBody,
    CreatedWebhookView | WebhookView
  >({
    schema: webhookFormSchema,
    defaultValues: {
      name: webhook?.name ?? '',
      url: webhook?.url ?? '',
      events: webhook ? [...webhook.events] : [],
      allEnvs: webhook ? webhook.envs === null : true,
      envs: webhook?.envs ? [...webhook.envs] : [],
      active: webhook?.active ?? true,
    },
    mutate: async (body) =>
      editing ? update.mutateAsync({ id: webhook.id, body }) : create.mutateAsync(body),
    onSuccess: (result) => {
      if ('secret' in result) onCreated(result)
      else onSaved()
    },
    // `events.0` and `envs.2` are the API's keys for one bad entry in a list
    // (§9.2); react-hook-form would place them on an array element that has no
    // input of its own, so they are folded onto the group that does.
    fields: (fields) => {
      const folded: Record<string, string> = {}
      for (const [key, message] of Object.entries(fields)) {
        if (key.startsWith('events.')) folded.events = message
        else if (key.startsWith('envs.')) folded.envs = message
        else folded[key] = message
      }
      return folded
    },
  })

  const allEnvs = form.watch('allEnvs')
  const eventsError = form.formState.errors.events?.message
  const envsError = form.formState.errors.envs?.message

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="name"
        label="Name"
        help="How this webhook appears in the list."
      >
        {(field) => <Input autoComplete="off" {...field} value={String(field.value ?? '')} />}
      </Field>

      <Field
        control={form.control}
        name="url"
        label="URL"
        help="An https:// address that accepts a POST."
      >
        {(field) => (
          <Input
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            {...field}
            value={String(field.value ?? '')}
          />
        )}
      </Field>

      <Controller
        control={form.control}
        name="events"
        render={({ field }) => (
          // The wiring `FieldLayout` gives a control, on the group itself:
          // "choose at least one" is about the set and not about any one box,
          // so the fieldset is what the message describes and what is marked
          // invalid. The legend names it, as a label names a field.
          <FieldSet
            aria-describedby={eventsError ? eventsErrorId : undefined}
            aria-invalid={eventsError ? true : undefined}
          >
            <FieldLegend variant="label">Events</FieldLegend>
            <div className="flex flex-col gap-2">
              {SUBSCRIBABLE_EVENTS.map((event) => {
                const id = `${eventsId}-${event.value}`
                return (
                  // The label carries the chip text and nothing else: an
                  // accessible name that swallowed the line underneath would
                  // be a sentence where a screen reader expects a choice. The
                  // line is the box's description instead, which is what it is.
                  <div key={event.value} className="flex items-start gap-2 text-sm">
                    <Checkbox
                      id={id}
                      className="mt-0.5"
                      checked={field.value.includes(event.value)}
                      aria-describedby={`${id}-help`}
                      onCheckedChange={(checked) =>
                        field.onChange(
                          checked === true
                            ? [...field.value, event.value]
                            : field.value.filter((value) => value !== event.value),
                        )
                      }
                      onBlur={field.onBlur}
                    />
                    <div>
                      <label htmlFor={id} className="font-medium">
                        {event.label}
                      </label>
                      <p id={`${id}-help`} className="text-muted-foreground">
                        {event.description}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
            {eventsError ? <FieldError id={eventsErrorId}>{eventsError}</FieldError> : null}
          </FieldSet>
        )}
      />

      <Controller
        control={form.control}
        name="envs"
        render={({ field }) => (
          <FieldSet
            aria-describedby={envsError ? `${envsHelpId} ${envsErrorId}` : envsHelpId}
            aria-invalid={envsError ? true : undefined}
          >
            <FieldLegend variant="label">Environments</FieldLegend>
            <p id={envsHelpId} className="text-sm text-muted-foreground">
              Only deliveries about these environments. Project-wide events, such as files, are sent
              regardless.
            </p>
            <div className="flex items-center gap-2 text-sm">
              <Checkbox
                id={allEnvsId}
                checked={allEnvs}
                onCheckedChange={(checked) => {
                  form.setValue('allEnvs', checked === true, { shouldDirty: true })
                  // Checking it clears the rest, rather than remembering a
                  // choice the person can no longer see.
                  if (checked === true) field.onChange([])
                }}
              />
              <label htmlFor={allEnvsId} className="font-medium">
                All environments
              </label>
            </div>
            <div className="flex flex-col gap-2 pl-6">
              {environments.map((environment) => {
                const id = `${envsId}-${environment.key}`
                return (
                  <div key={environment.key} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      id={id}
                      checked={field.value.includes(environment.key)}
                      disabled={allEnvs}
                      onCheckedChange={(checked) =>
                        field.onChange(
                          checked === true
                            ? [...field.value, environment.key]
                            : field.value.filter((value) => value !== environment.key),
                        )
                      }
                      onBlur={field.onBlur}
                    />
                    <label htmlFor={id}>{environment.key}</label>
                  </div>
                )
              })}
            </div>
            {envsError ? <FieldError id={envsErrorId}>{envsError}</FieldError> : null}
          </FieldSet>
        )}
      />

      <Field
        control={form.control}
        name="active"
        label="Send deliveries"
        // Only on an edit: on a create there is nothing waiting to cancel.
        help={editing ? 'Turning this off cancels deliveries that are still waiting.' : undefined}
      >
        {(field) => (
          // Wrapped, because a vertical `Field` stretches each of its own
          // children to the full width (`*:w-full` on the `Field` primitive) —
          // which a text input wants and a checkbox does not: unwrapped, this
          // one drew as a black bar the width of the dialog. The wrapper takes
          // the stretch and the box keeps its size, the way the two fieldsets
          // above already lay their checkboxes out.
          <div className="flex">
            <Checkbox
              id={field.id}
              checked={field.value as boolean}
              aria-describedby={field['aria-describedby']}
              onCheckedChange={(checked) => field.onChange(checked === true)}
              onBlur={field.onBlur}
            />
          </div>
        )}
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending || (editing && !form.formState.isDirty)}>
          {editing ? 'Save changes' : 'Create webhook'}
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
