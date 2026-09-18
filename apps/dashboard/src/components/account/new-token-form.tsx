import { useCreateToken, type TokenLifetime } from '@/api/hooks/tokens'
import { z } from 'zod'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import type { components, operations } from '@/api/schema'

type MintedPersonalTokenView = components['schemas']['MintedPersonalTokenView']
type CreateBody = operations['auth.createToken']['requestBody']['content']['application/json']

/**
 * What the API offers, in the words somebody choosing reads — and `never`,
 * which is a real answer for a private instance nobody else can reach.
 *
 * Ninety days is first and is what the form starts on: a token has every right
 * its person has, so the default should be the one that stops mattering on its
 * own if it is forgotten.
 */
const LIFETIMES: { value: TokenLifetime | ''; label: string }[] = [
  { value: '90d', label: '90 days' },
  { value: '30d', label: '30 days' },
  { value: '365d', label: 'A year' },
  { value: '', label: 'Never' },
]

/**
 * What the field holds and what the API is sent, which are not quite the same:
 * a `<select>` value is always a string, and "never" is the absence of an
 * expiry rather than a value.
 */
const schema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name the token, so it can be recognised in this list later.')
      .max(64, 'Use at most 64 characters.'),
    expiresIn: z.enum(['30d', '90d', '365d', '']),
  })
  .transform((values): CreateBody => ({
    name: values.name,
    expiresIn: values.expiresIn === '' ? null : values.expiresIn,
  }))

interface NewTokenFormProps {
  /** Handed the response, secret and all — the only place it will ever exist. */
  onMinted: (minted: MintedPersonalTokenView) => void
}

export function NewTokenForm({ onMinted }: NewTokenFormProps) {
  const create = useCreateToken()
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '', expiresIn: '90d' as const },
    mutate: (body) => create.mutateAsync(body),
    onSuccess: onMinted,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="name"
        label="Name"
        help="Where you will use it — laptop, CI for docs-site."
      >
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>

      <Field
        control={form.control}
        name="expiresIn"
        label="Expires"
        help="A token carries every right you have, in every project, for as long as it lives."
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
          Create token
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
