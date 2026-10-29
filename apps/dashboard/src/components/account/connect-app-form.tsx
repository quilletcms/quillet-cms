import { useId } from 'react'
import { Controller } from 'react-hook-form'
import { z } from 'zod'
import { useCreateToken } from '@/api/hooks/tokens'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { USER_SCOPES } from '@/lib/connected-apps'
import { copy } from '@/lib/copy'
import type { components, operations } from '@/api/schema'

type MintedPersonalTokenView = components['schemas']['MintedPersonalTokenView']
type CreateBody = operations['auth.createToken']['requestBody']['content']['application/json']
type UserScope = (typeof USER_SCOPES)[number]['scope']

/**
 * The lifetimes the approval page offers, in its words, ninety days chosen:
 * a connection that is forgotten should stop mattering on its own. No
 * "Never" — that is what the Tokens page is for, and a terminal's token is
 * not an assistant's.
 */
const LIFETIMES = ['30d', '90d', '365d'] as const

const SCOPE_NAMES = USER_SCOPES.map((each) => each.scope) as [UserScope, ...UserScope[]]

const schema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name the app, so it can be recognised in this list later.')
      .max(64, 'Use at most 64 characters.'),
    scopes: z.array(z.enum(SCOPE_NAMES)).min(1, 'Tick at least one scope.'),
    expiresIn: z.enum(LIFETIMES),
  })
  .transform((values): CreateBody => ({
    name: values.name,
    // The app is whatever the person called it: the list has no other name
    // for a client it never met, and `app` being set at all is what keeps
    // this token off the Tokens page.
    app: values.name,
    scopes: values.scopes,
    expiresIn: values.expiresIn,
  }))

interface ConnectAppFormProps {
  /** Handed the response, secret and all — the only place it will ever exist. */
  onMinted: (minted: MintedPersonalTokenView) => void
}

/**
 * A token for a client that is configured with a header rather than signing
 * in — Claude Code, LM Studio — named, scoped and given a lifetime, as the
 * approval page would have asked of an app that connected by URL.
 *
 * Read is ticked from the start: the least a token can be allowed to do is
 * the answer somebody gets by not thinking about it.
 */
export function ConnectAppForm({ onMinted }: ConnectAppFormProps) {
  const create = useCreateToken()
  const scopesId = useId()
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      name: '',
      scopes: ['content:read'],
      expiresIn: '90d',
    },
    mutate: (body) => create.mutateAsync(body),
    onSuccess: onMinted,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="name"
        label="Name"
        help="How it is listed here — LM Studio, Claude Code on the laptop."
      >
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>

      <Controller
        control={form.control}
        name="scopes"
        render={({ field, fieldState }) => (
          // The wiring `FieldLayout` gives a control, on the group itself, as
          // the new-key form does: "at least one" is about the set and not
          // about any one box, so the fieldset is what the message describes.
          <FieldSet
            aria-describedby={fieldState.error?.message ? `${scopesId}-error` : undefined}
            aria-invalid={fieldState.error?.message ? true : undefined}
          >
            <FieldLegend variant="label">Scopes</FieldLegend>
            <div className="flex flex-col gap-3">
              {USER_SCOPES.map(({ scope, label, description }) => {
                const boxId = `${scopesId}-${scope}`
                return (
                  // The label is the scope's name and the sentence is the box's
                  // description, as on the approval page: a name that swallowed
                  // the sentence would read as a paragraph where a choice is.
                  <div key={scope} className="flex items-start gap-2 text-sm">
                    <Checkbox
                      id={boxId}
                      className="mt-0.5"
                      checked={field.value.includes(scope)}
                      aria-describedby={`${boxId}-help`}
                      onCheckedChange={(checked) => {
                        const held = new Set(field.value)
                        if (checked === true) held.add(scope)
                        else held.delete(scope)
                        // Rebuilt in `USER_SCOPES` order, so what is posted
                        // never depends on the order the boxes were ticked in.
                        field.onChange(SCOPE_NAMES.filter((one) => held.has(one)))
                      }}
                      onBlur={field.onBlur}
                    />
                    <div>
                      <label htmlFor={boxId} className="font-medium">
                        {label}
                      </label>
                      <p id={`${boxId}-help`} className="text-muted-foreground">
                        {description}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
            {fieldState.error?.message ? (
              <FieldError id={`${scopesId}-error`} errors={[fieldState.error]} />
            ) : null}
          </FieldSet>
        )}
      />

      <Field
        control={form.control}
        name="expiresIn"
        label="Expires"
        help="The app acts as you, within these scopes, until the token expires."
      >
        {(field) => (
          <NativeSelect {...field}>
            {LIFETIMES.map((lifetime) => (
              <option key={lifetime} value={lifetime}>
                {copy.approveApp.lifetimes[lifetime]}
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
          Mint token
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
