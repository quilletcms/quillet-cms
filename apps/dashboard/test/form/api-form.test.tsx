import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { z } from 'zod'
import { ApiError } from '@/api/errors'
import { ApiForm } from '@/components/form/api-form'
import { useApiForm } from '@/components/form/use-api-form'
import { Field } from '@/components/form/field'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'

const schema = z.object({ email: z.string().min(1, 'Enter your email.') })

function Harness({ mutate }: { mutate: (v: { email: string }) => Promise<unknown> }) {
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { email: 'igor@example.com' },
    mutate,
  })
  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field name="email" label="Email">
        {(f) => <Input {...f} />}
      </Field>
      <Button type="submit" disabled={pending}>
        Save
      </Button>
    </ApiForm>
  )
}

describe('useApiForm', () => {
  it('attaches a 422 field error to its input and shows no banner', async () => {
    const mutate = vi
      .fn()
      .mockRejectedValue(
        new ApiError(422, 'validation_failed', 'Could not save.', { email: 'Already registered.' }),
      )
    render(<Harness mutate={mutate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(/Already registered\./),
    )
    expect(screen.queryByTestId('form-banner')).toBeNull()
  })

  it('shows a banner for a page-level failure and no field errors', async () => {
    const mutate = vi
      .fn()
      .mockRejectedValue(
        new ApiError(403, 'forbidden', 'Folder blog/ accepts changes only from the CLI.', {}),
      )
    render(<Harness mutate={mutate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const banner = await screen.findByTestId('form-banner')
    expect(banner).toHaveTextContent('Folder blog/ accepts changes only from the CLI.')
    expect(banner).toHaveAttribute('role', 'alert')
    expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('routes a field error for a field the form does not have to the banner', async () => {
    const mutate = vi
      .fn()
      .mockRejectedValue(
        new ApiError(422, 'validation_failed', 'Could not save.', { slug: 'Taken.' }),
      )
    render(<Harness mutate={mutate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByTestId('form-banner')).toHaveTextContent('Taken.')
  })

  it('does not call mutate when client validation fails', async () => {
    const mutate = vi.fn()
    render(<Harness mutate={mutate} />)
    await userEvent.clear(screen.getByLabelText('Email'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your email.')
    expect(mutate).not.toHaveBeenCalled()
  })

  // A network blip is not an `ApiError`, so there is no message written for a
  // person to show — and the submit button has to come back either way.
  it('falls back to the generic copy for a non-API failure and clears pending', async () => {
    const mutate = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    render(<Harness mutate={mutate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByTestId('form-banner')).toHaveTextContent(copy.somethingWentWrong)
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled()
  })
})
