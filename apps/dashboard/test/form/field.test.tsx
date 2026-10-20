import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FormProvider, useForm } from 'react-hook-form'
import { Field } from '@/components/form/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

function Harness({ error, helpPlacement }: { error?: string; helpPlacement?: 'above' | 'below' }) {
  const form = useForm({ defaultValues: { email: '' } })
  if (error) form.setError('email', { type: 'server', message: error })
  return (
    <FormProvider {...form}>
      <Field
        control={form.control}
        name="email"
        label="Email"
        help="You sign in with this."
        helpPlacement={helpPlacement}
      >
        {(field) => <Input {...field} />}
      </Field>
    </FormProvider>
  )
}

function TextareaHarness({ error }: { error?: string }) {
  const form = useForm({ defaultValues: { bio: '' } })
  if (error) form.setError('bio', { type: 'server', message: error })
  return (
    <FormProvider {...form}>
      <Field control={form.control} name="bio" label="Bio" help="Shown on your profile.">
        {(field) => <Textarea {...field} />}
      </Field>
    </FormProvider>
  )
}

// react-hook-form will happily hold an error with no message — a `type`-only
// `setError`, used to block submission without saying anything. `FieldError`
// renders nothing for one, so describing the control with an id that was never
// rendered, and marking it invalid with nothing to read, would be worse than
// leaving it alone.
function MessagelessHarness() {
  const form = useForm({ defaultValues: { email: '' } })
  form.setError('email', { type: 'server' })
  return (
    <FormProvider {...form}>
      <Field control={form.control} name="email" label="Email" help="You sign in with this.">
        {(field) => <Input {...field} />}
      </Field>
    </FormProvider>
  )
}

describe('Field', () => {
  it('orders label, help, control, error in the DOM', () => {
    render(<Harness error="This email is already registered." />)
    const input = screen.getByLabelText('Email')
    const help = screen.getByText('You sign in with this.')
    const error = screen.getByRole('alert')
    expect(help.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(input.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders the error as the accessible description of the failing input', () => {
    render(<Harness error="This email is already registered." />)
    const input = screen.getByLabelText('Email')
    expect(input).toHaveAccessibleDescription(/This email is already registered\./)
    expect(input).toHaveAttribute('aria-invalid', 'true')
  })

  it('keeps the help text as description when there is no error', () => {
    render(<Harness />)
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('You sign in with this.')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('ignores an error that carries no message', () => {
    render(<MessagelessHarness />)
    const input = screen.getByLabelText('Email')
    expect(input).toHaveAccessibleDescription('You sign in with this.')
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // The render prop hands the same id/aria bundle to whatever control it wraps,
  // so a <textarea> — or later a Select trigger, or a CodeMirror wrapper — gets
  // the four guarantees without the Field knowing what it rendered.
  it('gives the same wiring to a control that is not an input', () => {
    render(<TextareaHarness error="Keep it under 200 characters." />)
    const control = screen.getByLabelText('Bio')
    expect(control.tagName).toBe('TEXTAREA')
    expect(control).toHaveAccessibleDescription(/Keep it under 200 characters\./)
    expect(control).toHaveAttribute('aria-invalid', 'true')
    const error = screen.getByRole('alert')
    expect(control.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
  // The auth and create-project screens' order (spec §6.2): the error sits
  // right under the control it is about, and is read before the help too.
  it('orders label, control, error, help when help goes below', () => {
    render(<Harness error="This email is already registered." helpPlacement="below" />)
    const input = screen.getByLabelText('Email')
    const error = screen.getByRole('alert')
    const help = screen.getByText('You sign in with this.')
    expect(input.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(error.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(input.getAttribute('aria-describedby')?.split(' ')[0]).toBe(error.id)
    expect(error.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  })
})
