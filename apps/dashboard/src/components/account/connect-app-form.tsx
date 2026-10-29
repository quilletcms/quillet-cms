import { useRef } from 'react'
import { z } from 'zod'
import { useCreateToken, type TokenApp } from '@/api/hooks/tokens'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { APPS, appLabel } from '@/lib/connected-apps'
import type { components, operations } from '@/api/schema'

type MintedPersonalTokenView = components['schemas']['MintedPersonalTokenView']
type CreateBody = operations['auth.createToken']['requestBody']['content']['application/json']

/**
 * The same lifetimes the Tokens form offers, ninety days first: an assistant
 * that is forgotten should stop mattering on its own.
 */
const LIFETIMES: { value: NonNullable<CreateBody['expiresIn']> | ''; label: string }[] = [
  { value: '90d', label: '90 days' },
  { value: '30d', label: '30 days' },
  { value: '365d', label: 'A year' },
  { value: '', label: 'Never' },
]

const APP_IDS = APPS.map((app) => app.id) as [TokenApp, ...TokenApp[]]

const schema = z
  .object({
    app: z.enum(APP_IDS),
    name: z
      .string()
      .trim()
      .min(1, 'Name the app, so it can be recognised in this list later.')
      .max(64, 'Use at most 64 characters.'),
    expiresIn: z.enum(['30d', '90d', '365d', '']),
  })
  .transform((values): CreateBody => ({
    name: values.name,
    app: values.app,
    expiresIn: values.expiresIn === '' ? null : values.expiresIn,
  }))

/** The name the form proposes for an app: its label, or nothing for Other. */
function proposedName(app: TokenApp): string {
  return app === 'other' ? '' : appLabel(app)
}

interface ConnectAppFormProps {
  /** Handed the response, secret and all — the only place it will ever exist. */
  onMinted: (minted: MintedPersonalTokenView) => void
}

/**
 * Which app, what to call the connection, and how long it lives.
 *
 * The name follows the app — choosing ChatGPT names the token "ChatGPT" —
 * until the person edits it, after which it is theirs: a second Claude at
 * work is "Claude at work", and switching the app underneath it must not
 * throw that away. "Other" proposes nothing, because the only name worth
 * having for an app this list does not know is the one the person types.
 */
export function ConnectAppForm({ onMinted }: ConnectAppFormProps) {
  const create = useCreateToken()
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      app: 'claude-desktop' as const,
      name: proposedName('claude-desktop'),
      expiresIn: '90d' as const,
    },
    mutate: (body) => create.mutateAsync(body),
    onSuccess: onMinted,
  })
  // What the form last proposed, so an untouched name can be told from an
  // edited one without watching every keystroke.
  const proposed = useRef(proposedName('claude-desktop'))

  function onAppChange(app: TokenApp) {
    const current = form.getValues('name')
    if (current === proposed.current) {
      proposed.current = proposedName(app)
      form.setValue('name', proposed.current)
    }
  }

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="app"
        label="App"
        help="Which assistant this token is for."
      >
        {(field) => (
          <NativeSelect
            {...field}
            value={field.value}
            onChange={(event) => {
              field.onChange(event)
              onAppChange(event.target.value as TokenApp)
            }}
          >
            {APPS.map((app) => (
              <option key={app.id} value={app.id}>
                {app.label}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>

      <Field
        control={form.control}
        name="name"
        label="Name"
        help="How it is listed here — Claude at work, ChatGPT on the laptop."
      >
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>

      <Field
        control={form.control}
        name="expiresIn"
        label="Expires"
        help="The app is you, in every project, for as long as the token lives."
      >
        {(field) => (
          <NativeSelect {...field} value={String(field.value ?? '')}>
            {LIFETIMES.map((lifetime) => (
              <option key={lifetime.label} value={lifetime.value}>
                {lifetime.label}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="ghost">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          Connect
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
