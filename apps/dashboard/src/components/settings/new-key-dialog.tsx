import { useId, useState } from 'react'
import { Controller } from 'react-hook-form'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { SCOPES, useCreateKey } from '@/api/hooks/keys'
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
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { SecretReveal } from './secret-reveal'
import type { components, operations } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']
type MintedKeyView = components['schemas']['MintedKeyView']
type CreateBody = operations['keys.create']['requestBody']['content']['application/json']

/**
 * The two kinds of key, in the API's own terms — and the reason each exists,
 * because "cli" and "delivery" say nothing to somebody minting their first one.
 */
const KINDS = [
  {
    value: 'cli',
    label: 'CLI',
    help: 'For the command line and CI. Works across every environment.',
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
 * shape. `env` is a string in the form and absent from a CLI key's body; the
 * expiry is a date input's `YYYY-MM-DD` and an instant on the wire.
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
    // A delivery key reads and does nothing else — that is what makes it safe
    // to ship inside a site. The checkbox says so and the payload enforces it.
    scopes: values.kind === 'delivery' ? ['content:read'] : values.scopes,
    // Absent rather than empty for a CLI key: the API refuses one that names
    // an environment at all, because it works across every one of them.
    ...(values.kind === 'delivery' ? { env: values.env } : {}),
    ...(values.expiresAt === ''
      ? {}
      : { expiresAt: new Date(`${values.expiresAt}T23:59:59.999Z`).toISOString() }),
  }))

interface NewKeyDialogProps {
  slug: string
  /** What a delivery key may be bound to. */
  environments: EnvironmentView[]
}

/**
 * Minting a key, in two acts: the form, and then the secret.
 *
 * The second act replaces the first inside the same dialog rather than opening
 * another, because the secret is the *result* of what was just filled in — and
 * because a dialog that closes and reopens gives the browser a moment in which
 * a stray Enter would dismiss the one thing that must not be dismissed.
 *
 * While the secret is showing, `onOpenChange` is ignored outright: no Escape,
 * no click on the overlay, and `showCloseButton` is off. The only way out is
 * the button that says what leaving means. Closing then clears the secret with
 * the dialog's contents, so it can never be shown a second time.
 */
export function NewKeyDialog({ slug, environments }: NewKeyDialogProps) {
  const [open, setOpen] = useState(false)
  const [minted, setMinted] = useState<MintedKeyView | null>(null)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (minted) return
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden="true" />
          New key
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={minted === null}>
        <DialogHeader>
          <DialogTitle>{minted ? 'Your new key' : 'New key'}</DialogTitle>
          <DialogDescription>
            {minted
              ? 'This is the only time the secret is shown.'
              : 'A key authenticates something that is not a person: a build, a deployment, a site.'}
          </DialogDescription>
        </DialogHeader>

        {minted ? (
          <SecretReveal
            minted={minted}
            onAcknowledge={() => {
              setMinted(null)
              setOpen(false)
            }}
          />
        ) : (
          <NewKeyForm slug={slug} environments={environments} onMinted={setMinted} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function NewKeyForm({
  slug,
  environments,
  onMinted,
}: NewKeyDialogProps & { onMinted: (minted: MintedKeyView) => void }) {
  const create = useCreateKey(slug)
  const kindId = useId()
  const defaultEnv = environments.find((environment) => environment.isDefault) ?? environments[0]

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      name: '',
      kind: 'cli',
      // The least a key can be allowed to do, so the safe answer is the one
      // somebody gets by not thinking about it.
      scopes: ['content:read'],
      env: defaultEnv?.key ?? '',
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

      {kind === 'delivery' ? (
        <>
          <Field
            control={form.control}
            name="env"
            label="Environment"
            help="A delivery key reads from this one environment and no other."
          >
            {(field) => (
              <NativeSelect {...field} value={String(field.value ?? '')}>
                {environments.map((environment) => (
                  <option key={environment.id} value={environment.key}>
                    {environment.name} ({environment.key})
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>

          <FieldSet>
            <FieldLegend variant="label">Scopes</FieldLegend>
            <label className="flex items-center gap-2 text-sm">
              {/* Shown rather than merely implied, and locked rather than
                  hidden: what a key is allowed to do is the thing worth being
                  sure about before it exists. */}
              <input type="checkbox" checked disabled readOnly />
              content:read
            </label>
          </FieldSet>
        </>
      ) : (
        <Controller
          control={form.control}
          name="scopes"
          render={({ field, fieldState }) => (
            <FieldSet>
              <FieldLegend variant="label">Scopes</FieldLegend>
              <div className="flex flex-col gap-2">
                {SCOPES.map((scope) => (
                  <label key={scope} className="flex items-center gap-2 font-mono text-sm">
                    <input
                      type="checkbox"
                      checked={field.value.includes(scope)}
                      onChange={() => {
                        const held = new Set(field.value)
                        if (held.has(scope)) held.delete(scope)
                        else held.add(scope)
                        // Rebuilt from `SCOPES` rather than appended to, so the
                        // list a key is created with reads in the order the
                        // scopes escalate however they were ticked.
                        field.onChange(SCOPES.filter((one) => held.has(one)))
                      }}
                      onBlur={field.onBlur}
                    />
                    {scope}
                  </label>
                ))}
              </div>
              {fieldState.error?.message ? <FieldError errors={[fieldState.error]} /> : null}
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
