import { useMemo, useState } from 'react'
import { z } from 'zod'
import { useChangePassword, usePerson } from '@/api/hooks/auth'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { PasswordInput } from '@/components/form/password-input'
import { SettingsRow } from '@/components/form/settings-row'
import { useApiForm } from '@/components/form/use-api-form'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import type { operations } from '@/api/schema'

type ChangePasswordBody =
  operations['auth.changePassword']['requestBody']['content']['application/json']

const EMPTY = { currentPassword: '', newPassword: '', confirmPassword: '' }

/** What the last submit did, which the status above the form reports. */
type Done = 'changed' | 'set'

/**
 * The API's rule, checked here first so the message arrives without a round
 * trip, and the one rule only this form has: the confirmation is the form's
 * own guard against a typo the person would otherwise discover at the next
 * sign-in. The API never sees it.
 *
 * The current password is asked for only when the account has one. The field
 * is in the form's shape either way — one form, one set of fields — and is
 * dropped from what is sent when there is nothing it could be checked against.
 */
function schemaFor(hasPassword: boolean) {
  return z
    .object({
      currentPassword: hasPassword ? z.string().min(1, 'Enter your current password.') : z.string(),
      newPassword: z.string().min(12, 'Use at least 12 characters.'),
      confirmPassword: z.string(),
    })
    .superRefine((values, ctx) => {
      if (values.confirmPassword !== values.newPassword) {
        ctx.addIssue({
          code: 'custom',
          path: ['confirmPassword'],
          message: 'The two passwords do not match.',
        })
      }
    })
    .transform((values): ChangePasswordBody =>
      hasPassword
        ? { currentPassword: values.currentPassword, newPassword: values.newPassword }
        : { newPassword: values.newPassword },
    )
}

/**
 * The password, as a settings row: what it asks for on the left, the fields
 * in a card on the right (dashboard redesign §5.8), with the errors under the
 * inputs they are about.
 *
 * Which row it is depends on whether the account has a password at all,
 * which `auth/me` says. An account a GitHub or Google sign-in created has
 * none, so for it the row offers to *set* one — no current password to ask
 * for — and says that from then on the email and the password are a way in
 * too. Once that has landed, `me` is asked again and the row becomes the one
 * that changes it, without a reload; the status saying the password was set
 * stays above it, which is why it lives here rather than in the form it
 * replaced.
 *
 * The form is keyed by which it is, so the switch is a fresh form rather
 * than one whose rules changed under it.
 */
export function PasswordPanel() {
  const person = usePerson()
  const [done, setDone] = useState<Done | null>(null)
  // The route guard has loaded `me` before any page renders, so this is only
  // ever undefined on a `kind: 'key'` answer the dashboard never gets; asking
  // for a current password is the safe side to be wrong on.
  const hasPassword = person?.hasPassword ?? true

  return (
    <PasswordForm
      key={hasPassword ? 'change' : 'set'}
      hasPassword={hasPassword}
      done={done}
      onDone={setDone}
    />
  )
}

interface PasswordFormProps {
  hasPassword: boolean
  done: Done | null
  onDone: (done: Done | null) => void
}

/**
 * One form for both: the current password is asked for even though the
 * person is signed in — a browser left open is not the same as knowing the
 * password, and a wrong one comes back under that field rather than as a
 * sign-out — except by an account that has none to give, for which the
 * session is the proof, as it is for minting a token. The form empties
 * itself once the change has landed: what was typed is a credential, and the
 * form is finished with it.
 */
function PasswordForm({ hasPassword, done, onDone }: PasswordFormProps) {
  const change = useChangePassword()
  const schema = useMemo(() => schemaFor(hasPassword), [hasPassword])
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: EMPTY,
    mutate: (body) => {
      // The status is about the change that just happened, so it goes as
      // soon as another one is under way.
      onDone(null)
      return change.mutateAsync(body)
    },
    onSuccess: () => {
      form.reset(EMPTY)
      onDone(hasPassword ? 'changed' : 'set')
    },
  })

  return (
    <SettingsRow
      title={hasPassword ? 'Password' : 'Set a password'}
      description={
        hasPassword
          ? 'Enter your current password, then the new one twice. Use at least 12 characters: length is what resists guessing. Changing it does not sign you out here.'
          : 'This account signs in with GitHub or Google and has no password. Setting one also lets you sign in with your email and password. Use at least 12 characters: length is what resists guessing.'
      }
    >
      {done ? (
        <Banner tone="success">
          {done === 'set' ? 'Your password has been set.' : 'Your password has been changed.'}
        </Banner>
      ) : null}
      <ApiForm form={form} onSubmit={submit} banner={banner}>
        {hasPassword ? (
          <Field
            control={form.control}
            name="currentPassword"
            label="Current password"
            helpPlacement="below"
          >
            {(field) => <PasswordInput autoComplete="current-password" {...field} />}
          </Field>
        ) : null}
        <Field
          control={form.control}
          name="newPassword"
          label="New password"
          help="At least 12 characters."
          helpPlacement="below"
        >
          {(field) => <PasswordInput autoComplete="new-password" {...field} />}
        </Field>
        <Field
          control={form.control}
          name="confirmPassword"
          label="Confirm new password"
          helpPlacement="below"
        >
          {(field) => <PasswordInput autoComplete="new-password" {...field} />}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {hasPassword ? 'Change password' : 'Set password'}
          </Button>
        </div>
      </ApiForm>
    </SettingsRow>
  )
}
