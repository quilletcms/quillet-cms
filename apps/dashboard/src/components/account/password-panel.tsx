import { useState } from 'react'
import { z } from 'zod'
import { useChangePassword } from '@/api/hooks/auth'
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

/**
 * The API's rule, checked here first so the message arrives without a round
 * trip, and the one rule only this form has: the confirmation is the form's
 * own guard against a typo the person would otherwise discover at the next
 * sign-in. The API never sees it.
 */
const schema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password.'),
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
  .transform((values): ChangePasswordBody => ({
    currentPassword: values.currentPassword,
    newPassword: values.newPassword,
  }))

/**
 * Changing the password, as a settings row under the tokens: what it asks for
 * on the left, the three fields in a card on the right (dashboard redesign
 * §5.8), with the errors under the inputs they are about.
 *
 * The current password is asked for even though the person is signed in: a
 * browser left open is not the same as knowing the password, and a wrong one
 * comes back under that field rather than as a sign-out. The form empties
 * itself once the change has landed — what was typed is a credential, and the
 * form is finished with it — and says so in a status, where the button was
 * pressed. An account that signs in with GitHub or Google and has no password
 * is told so by the API, above the form.
 */
export function PasswordPanel() {
  const change = useChangePassword()
  const [changed, setChanged] = useState(false)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: EMPTY,
    mutate: (body) => {
      // The confirmation is about the change that just happened, so it goes
      // as soon as another one is under way.
      setChanged(false)
      return change.mutateAsync(body)
    },
    onSuccess: () => {
      form.reset(EMPTY)
      setChanged(true)
    },
  })

  return (
    <SettingsRow
      title="Password"
      description="Enter your current password, then the new one twice. Use at least 12 characters: length is what resists guessing. Changing it does not sign you out here."
    >
      {changed ? <Banner tone="success">Your password has been changed.</Banner> : null}
      <ApiForm form={form} onSubmit={submit} banner={banner}>
        <Field
          control={form.control}
          name="currentPassword"
          label="Current password"
          helpPlacement="below"
        >
          {(field) => <PasswordInput autoComplete="current-password" {...field} />}
        </Field>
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
            Change password
          </Button>
        </div>
      </ApiForm>
    </SettingsRow>
  )
}
