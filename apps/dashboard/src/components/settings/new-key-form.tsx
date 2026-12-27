import { useId } from 'react'
import { Controller } from 'react-hook-form'
import { z } from 'zod'
import { errorMessage } from '@/api/errors'
import { useAccess } from '@/api/hooks/access'
import { CLI_SCOPES, SCOPES, useCreateKey } from '@/api/hooks/keys'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { copy } from '@/lib/copy'
import { KeyGroupOptions } from './key-group-dialog'
import type { components, operations } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']
type MintedKeyView = components['schemas']['MintedKeyView']
type CreateBody = operations['keys.create']['requestBody']['content']['application/json']

interface NewKeyFormProps {
  slug: string
  /** What a key may be bound to — required for delivery, optional for CLI. */
  environments: EnvironmentView[]
  /** Handed the response, secret and all — the only place it will ever exist. */
  onMinted: (minted: MintedKeyView) => void
}

/**
 * The two kinds of key, in the API's own terms — and the reason each exists,
 * because "cli" and "delivery" say nothing to somebody minting their first one.
 */
const KINDS = [
  {
    value: 'cli',
    label: 'CLI',
    help: 'For the command line and CI. Every environment, or a single one.',
  },
  {
    value: 'delivery',
    label: 'Delivery',
    help: 'For a site or an app. Reads published content from one environment.',
  },
] as const

/** Whether a date input's value is still ahead of us, to the end of that day. */
function isFuture(date: string): boolean {
  const end = Date.parse(`${date}T23:59:59.999Z`)
  return !Number.isNaN(end) && end > Date.now()
}

/**
 * What the fields hold, and what the API is sent — which are not the same
 * shape. `env` is always a string in the form, where the empty one means "every
 * environment", and it is absent from the body rather than empty; the expiry is
 * a date input's `YYYY-MM-DD` and an instant on the wire.
 *
 * The two kind-dependent rules are the API's own, checked here so that choosing
 * Delivery and forgetting the environment is a message under that select rather
 * than a round trip.
 */
const schema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name the key, so it can be recognised in this list later.')
      .max(64, 'Use at most 64 characters.'),
    kind: z.enum(['cli', 'delivery']),
    scopes: z.array(z.enum(SCOPES)),
    env: z.string(),
    /** The access group by name; empty is none, and only a delivery key has one. */
    group: z.string(),
    expiresAt: z.string(),
  })
  .superRefine((values, ctx) => {
    if (values.kind === 'delivery' && values.env === '') {
      ctx.addIssue({
        code: 'custom',
        path: ['env'],
        message: 'A delivery key must be bound to an environment.',
      })
    }
    if (values.kind === 'cli' && values.scopes.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['scopes'],
        message: 'Choose at least one thing this key may do.',
      })
    }
    if (values.expiresAt !== '' && !isFuture(values.expiresAt)) {
      ctx.addIssue({
        code: 'custom',
        path: ['expiresAt'],
        message: 'Choose a date in the future, or leave this empty.',
      })
    }
  })
  .transform((values): CreateBody => ({
    name: values.name,
    kind: values.kind,
    // A delivery key always reads, and reads nothing else unless somebody
    // deliberately ticks `assets:private` — the one scope that decides whether
    // delivery hands this key signed URLs for private files.
    scopes:
      values.kind === 'delivery'
        ? values.scopes.includes('assets:private')
          ? ['content:read', 'assets:private']
          : ['content:read']
        : values.scopes,
    // Absent rather than empty: a CLI key that names no environment works
    // across all of them, and the API expresses that by the field not being
    // there. A delivery key is refused without one, which `superRefine` above
    // has already caught.
    ...(values.env === '' ? {} : { env: values.env }),
    // Absent for no group, as the API reads it, and never on a CLI key: the
    // API refuses a group on one.
    ...(values.kind === 'delivery' && values.group !== '' ? { group: values.group } : {}),
    ...(values.expiresAt === ''
      ? {}
      : { expiresAt: new Date(`${values.expiresAt}T23:59:59.999Z`).toISOString() }),
  }))

export function NewKeyForm({ slug, environments, onMinted }: NewKeyFormProps) {
  const create = useCreateKey(slug)
  // Owner-only screen, and an owner may read access: the groups a delivery key
  // can join. Until they arrive — or if they never do — the select offers no
  // group, which is what a key is unless somebody chooses otherwise. A read
  // that failed says so above the select, as the access panel says a failed
  // keys listing, and the form stays usable.
  const access = useAccess(slug)
  const groups = access.data?.groups.map((group) => group.name) ?? []
  const kindId = useId()
  const scopesErrorId = useId()
  const privateScopeHelpId = useId()
  const defaultEnv = environments.find((environment) => environment.isDefault) ?? environments[0]

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      name: '',
      kind: 'cli',
      // The least a key can be allowed to do, so the safe answer is the one
      // somebody gets by not thinking about it.
      scopes: ['content:read'],
      // Empty is "every environment", which is what a CLI key is unless
      // somebody narrows it — and the kind a new key starts as.
      env: '',
      // No group: public content only, the answer somebody gets by not choosing.
      group: '',
      expiresAt: '',
    },
    mutate: (body) => create.mutateAsync(body),
    onSuccess: onMinted,
  })

  const kind = form.watch('kind')

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="name"
        label="Name"
        help="What this key is for — Website, CI, Preview."
      >
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>

      <Controller
        control={form.control}
        name="kind"
        render={({ field }) => (
          <FieldSet>
            <FieldLegend variant="label">Kind</FieldLegend>
            <div className="flex flex-col gap-2">
              {KINDS.map((option) => (
                // The label wraps the name and nothing else: an accessible name
                // that swallowed the explanation underneath would be a sentence
                // where a screen reader expects a choice. The explanation is a
                // description instead, which is what it is.
                <div key={option.value} className="flex items-start gap-2 text-sm">
                  <input
                    id={`${kindId}-${option.value}`}
                    type="radio"
                    className="mt-1"
                    name={field.name}
                    value={option.value}
                    checked={field.value === option.value}
                    aria-describedby={`${kindId}-${option.value}-help`}
                    onChange={() => {
                      field.onChange(option.value)
                      // A delivery key reads, and nothing else. Set rather than
                      // merely displayed, so what the checkbox shows and what
                      // the form holds are the same thing.
                      if (option.value === 'delivery') {
                        form.setValue('scopes', ['content:read'])
                        // A delivery key must name an environment, and the
                        // select it is about to be shown has no empty option —
                        // so the form holds what that select displays.
                        form.setValue('env', defaultEnv?.key ?? '')
                      } else {
                        // Back to the kind that may span all of them, and back
                        // to the answer somebody gets by not choosing.
                        form.setValue('env', '')
                        // A CLI key belongs to no group, so a group chosen
                        // while it was a delivery key does not stay behind.
                        form.setValue('group', '')
                        // `assets:private` only exists on the delivery branch's
                        // checkbox: strip it here too, or a value ticked there
                        // survives into a CLI key's payload having never been
                        // offered — let alone chosen — on this kind.
                        form.setValue(
                          'scopes',
                          form.getValues('scopes').filter((scope) => scope !== 'assets:private'),
                        )
                      }
                    }}
                    onBlur={field.onBlur}
                  />
                  <div>
                    <label htmlFor={`${kindId}-${option.value}`} className="font-medium">
                      {option.label}
                    </label>
                    <p id={`${kindId}-${option.value}-help`} className="text-muted-foreground">
                      {option.help}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </FieldSet>
        )}
      />

      {/* One field for both kinds, because it is one thing being chosen. What
          differs is whether "all of them" is on offer: a delivery key reads
          from exactly one environment, a CLI key may span the project. */}
      <Field
        control={form.control}
        name="env"
        label="Environment"
        help={
          kind === 'delivery'
            ? 'A delivery key reads from this one environment and no other.'
            : 'Bind the key to one environment, or leave it working across all of them.'
        }
      >
        {(field) => (
          <NativeSelect {...field} value={String(field.value ?? '')}>
            {kind === 'cli' ? <option value="">Every environment</option> : null}
            {environments.map((environment) => (
              <option key={environment.id} value={environment.key}>
                {environment.name} ({environment.key})
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>

      {kind === 'delivery' && access.isError && !access.isFetching ? (
        <Banner
          tone="error"
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => void access.refetch()}>
              {copy.tryAgain}
            </Button>
          }
        >
          {`${copy.access.groupsFailed} ${errorMessage(access.error)}`}
        </Banner>
      ) : null}

      {kind === 'delivery' ? (
        <Field
          control={form.control}
          name="group"
          label={copy.access.keyGroupLabel}
          help={copy.access.keyGroupHelp}
        >
          {(field) => <KeyGroupOptions {...field} groups={groups} />}
        </Field>
      ) : null}

      {kind === 'delivery' ? (
        <FieldSet>
          <FieldLegend variant="label">Scopes</FieldLegend>
          <label className="flex items-center gap-2 text-sm">
            {/* Shown rather than merely implied, and locked rather than
                  hidden: what a key is allowed to do is the thing worth being
                  sure about before it exists. */}
            <input type="checkbox" checked disabled readOnly />
            content:read
          </label>
          <Controller
            control={form.control}
            name="scopes"
            render={({ field }) => (
              <label className="flex items-center gap-2 font-mono text-sm">
                <input
                  type="checkbox"
                  // The paragraph below is what the scope *does*, so it is the
                  // box's own description rather than prose that happens to sit
                  // near it: a screen reader reaching the checkbox is told what
                  // ticking it means, not just its name.
                  aria-describedby={privateScopeHelpId}
                  checked={field.value.includes('assets:private')}
                  onChange={(event) =>
                    field.onChange(
                      event.target.checked ? ['content:read', 'assets:private'] : ['content:read'],
                    )
                  }
                  onBlur={field.onBlur}
                />
                assets:private
              </label>
            )}
          />
          <p id={privateScopeHelpId} className="text-muted-foreground text-sm">
            Delivery signs links to private files for this key, valid for a few hours. Without it,
            private files come back with their details and no link. A delivery key ships inside a
            website or an app, where anyone can read it out of the bundle — tick this only for a key
            whose reach you are content with.
          </p>
        </FieldSet>
      ) : (
        <Controller
          control={form.control}
          name="scopes"
          render={({ field, fieldState }) => (
            // The wiring `FieldLayout` gives a control, on the group itself:
            // "choose at least one" is about the set and not about any one
            // box, so the fieldset is what the message describes and what is
            // marked invalid. The legend names it, as a label names a field.
            <FieldSet
              aria-describedby={fieldState.error?.message ? scopesErrorId : undefined}
              aria-invalid={fieldState.error?.message ? true : undefined}
            >
              <FieldLegend variant="label">Scopes</FieldLegend>
              <div className="flex flex-col gap-2">
                {CLI_SCOPES.map((scope) => (
                  <label key={scope} className="flex items-center gap-2 font-mono text-sm">
                    <input
                      type="checkbox"
                      checked={field.value.includes(scope)}
                      onChange={() => {
                        const held = new Set(field.value)
                        if (held.has(scope)) held.delete(scope)
                        else held.add(scope)
                        // Rebuilt from `CLI_SCOPES` rather than appended to, so
                        // the list a key is created with reads in the order the
                        // scopes escalate however they were ticked.
                        field.onChange(CLI_SCOPES.filter((one) => held.has(one)))
                      }}
                      onBlur={field.onBlur}
                    />
                    {scope}
                  </label>
                ))}
              </div>
              {fieldState.error?.message ? (
                <FieldError id={scopesErrorId} errors={[fieldState.error]} />
              ) : null}
            </FieldSet>
          )}
        />
      )}

      <Field
        control={form.control}
        name="expiresAt"
        label="Expires"
        help="Optional. The key stops working at the end of this day."
      >
        {(field) => <Input type="date" {...field} value={String(field.value ?? '')} />}
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          Create key
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
