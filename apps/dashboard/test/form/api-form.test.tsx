import { afterEach, describe, expect, it, vi } from 'vitest'
import { useEffect } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { UseFormReturn } from 'react-hook-form'
import { z } from 'zod'
import { ApiError } from '@/api/errors'
import { ApiForm } from '@/components/form/api-form'
import { useApiForm } from '@/components/form/use-api-form'
import { Field } from '@/components/form/field'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'

const schema = z.object({ email: z.string().min(1, 'Enter your email.') })

// The `reportError` spy below must not outlive its test: a no-op left in place
// would swallow the report the setup shim exists to surface.
afterEach(() => vi.restoreAllMocks())

function Harness({
  mutate,
  onSuccess,
  expose,
  fields,
}: {
  mutate: (v: { email: string }) => Promise<unknown>
  onSuccess?: () => void
  expose?: (submit: () => Promise<void>) => void
  fields?: (fields: Record<string, string>) => Record<string, string>
}) {
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { email: 'igor@example.com' },
    mutate,
    onSuccess,
    fields,
  })
  // From an effect, never from the render body: React 19's strict mode renders
  // twice and discards one, and a side effect in the body runs for the copy
  // that is thrown away too.
  useEffect(() => {
    expose?.(submit)
  }, [expose, submit])
  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="email" label="Email">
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

  // Two forms need this. One renders an input the API knows by another name —
  // the new-schema dialog asks for a *name* and the API refuses a *key*. The
  // other shows part of a refusal itself, under the editor it is about.
  it('places a rewritten path under the field the rewrite named', async () => {
    const mutate = vi
      .fn()
      .mockRejectedValue(
        new ApiError(422, 'validation_failed', 'Could not save.', { key: 'Already taken.' }),
      )
    render(<Harness mutate={mutate} fields={({ key }) => ({ email: key })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(/Already taken\./),
    )
    // Placed, so there is nothing left over to say at the top — and the
    // original path, which this form has no input for, is not in a banner.
    expect(screen.queryByTestId('form-banner')).toBeNull()
  })

  it('says nothing at all when the rewrite took every message', async () => {
    const taken: Record<string, string>[] = []
    const mutate = vi.fn().mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Could not save the document.', {
        'content.type': 'Use one of the JSON Schema types.',
      }),
    )
    render(
      <Harness
        mutate={mutate}
        fields={(fields) => {
          taken.push(fields)
          return {}
        }}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    // The caller has undertaken to show it, so the envelope's own summary is
    // not repeated over a form that is not where the problem is.
    await waitFor(() => expect(taken).toHaveLength(1))
    expect(taken[0]).toEqual({ 'content.type': 'Use one of the JSON Schema types.' })
    expect(screen.queryByTestId('form-banner')).toBeNull()
    expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('puts a _form message in the banner, ahead of every orphan', async () => {
    const mutate = vi.fn().mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Could not save.', {
        zzz: 'Second sentence.',
        _form: 'First sentence.',
      }),
    )
    render(<Harness mutate={mutate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    // First whatever the order the envelope listed them in: a message about the
    // whole body is the headline, and the orphans are what follows it.
    expect(await screen.findByTestId('form-banner')).toHaveTextContent(
      'First sentence. Second sentence.',
    )
  })

  it('places a field message and still says the _form one at the top', async () => {
    const mutate = vi.fn().mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Could not save.', {
        email: 'Already registered.',
        _form: 'This body was refused as a whole.',
      }),
    )
    render(<Harness mutate={mutate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(/Already registered\./),
    )
    expect(screen.getByTestId('form-banner')).toHaveTextContent('This body was refused as a whole.')
  })

  it('puts the banner above the fields and turns off native validation', async () => {
    const mutate = vi.fn().mockRejectedValue(new ApiError(403, 'forbidden', 'Not from here.', {}))
    const { container } = render(<Harness mutate={mutate} />)
    const form = container.querySelector('form')!
    // Off, so the zod sentence written for a person is the one that is shown
    // and not the browser's own tooltip over a `required` input.
    expect(form).toHaveAttribute('novalidate')

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const banner = await screen.findByTestId('form-banner')
    // First in the form: a message about the whole submission that sat below
    // the button would be read after the decision it is about.
    expect(form.firstElementChild).toBe(banner)
  })

  it('does not call mutate when client validation fails', async () => {
    const mutate = vi.fn()
    render(<Harness mutate={mutate} />)
    await userEvent.clear(screen.getByLabelText('Email'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your email.')
    expect(mutate).not.toHaveBeenCalled()
  })

  // `onSuccess` navigates, or invalidates a query. If that work throws, the save
  // still happened — telling the person it failed would be a lie about their
  // data, and a submit that rejected would be an unhandled rejection off a
  // `<form onSubmit>` nobody awaits. So the bug is reported, not thrown.
  it('reports a throwing onSuccess without blaming the save', async () => {
    const report = vi.spyOn(globalThis, 'reportError').mockImplementation(() => {})
    const mutate = vi.fn().mockResolvedValue(undefined)
    const onSuccess = vi.fn(() => {
      throw new Error('navigation exploded')
    })
    let submit!: () => Promise<void>
    render(
      <Harness
        mutate={mutate}
        onSuccess={onSuccess}
        expose={(s) => {
          submit = s
        }}
      />,
    )
    await act(() => submit())
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'navigation exploded' }))
    expect(mutate).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('form-banner')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled()
  })

  // The same for an `onSuccess` that is async: a rejected promise is the throw
  // of the day this is first written, and nothing else would catch it.
  it('reports a rejecting onSuccess the same way, and the submit still resolves', async () => {
    const report = vi.spyOn(globalThis, 'reportError').mockImplementation(() => {})
    const onSuccess = vi.fn().mockRejectedValue(new Error('invalidation exploded'))
    let submit!: () => Promise<void>
    render(
      <Harness
        mutate={vi.fn().mockResolvedValue(undefined)}
        onSuccess={onSuccess}
        expose={(s) => {
          submit = s
        }}
      />,
    )
    await act(() => submit())
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'invalidation exploded' }),
    )
    expect(screen.queryByTestId('form-banner')).toBeNull()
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

// A text input holds a string. Two later screens need the API to receive
// something else — a list of locales, an integer sort order — so the schema
// transforms on the way out and the hook has to keep the two apart: the fields
// stay typed and populated as the person typed them, `mutate` gets the parse.
const localesSchema = z.object({
  locales: z.string().transform((value) => value.split(',').map((locale) => locale.trim())),
})

function LocalesHarness({
  mutate,
  onRender,
}: {
  mutate: (v: { locales: string[] }) => Promise<unknown>
  onRender: (form: UseFormReturn<{ locales: string }, unknown, { locales: string[] }>) => void
}) {
  const { form, submit, banner } = useApiForm({
    schema: localesSchema,
    defaultValues: { locales: '' },
    mutate,
  })
  onRender(form)
  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="locales" label="Locales">
        {(f) => <Input {...f} />}
      </Field>
      <Button type="submit">Save</Button>
    </ApiForm>
  )
}

const orderSchema = z.object({ order: z.coerce.number().int() })

function OrderHarness({ mutate }: { mutate: (v: { order: number }) => Promise<unknown> }) {
  const { form, submit, banner } = useApiForm({
    schema: orderSchema,
    defaultValues: { order: '' },
    mutate,
  })
  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="order" label="Order">
        {(f) => <Input {...f} value={String(f.value ?? '')} />}
      </Field>
      <Button type="submit">Save</Button>
    </ApiForm>
  )
}

describe('useApiForm with a transforming schema', () => {
  it('submits the parsed value while the field keeps what was typed', async () => {
    const mutate = vi.fn().mockResolvedValue(undefined)
    let form!: UseFormReturn<{ locales: string }, unknown, { locales: string[] }>
    render(
      <LocalesHarness
        mutate={mutate}
        onRender={(f) => {
          form = f
        }}
      />,
    )
    await userEvent.type(screen.getByLabelText('Locales'), 'en-US, de-DE')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mutate).toHaveBeenCalledWith({ locales: ['en-US', 'de-DE'] }))
    expect(form.getValues().locales).toBe('en-US, de-DE')
  })

  it('coerces a text input to the number the API wants', async () => {
    const mutate = vi.fn().mockResolvedValue(undefined)
    render(<OrderHarness mutate={mutate} />)
    await userEvent.type(screen.getByLabelText('Order'), '3')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mutate).toHaveBeenCalledWith({ order: 3 }))
  })
})

/**
 * A form that needs what the API answered with. The callback's argument is
 * typed from `mutate`'s return, so `created.slug` below is checked rather than
 * cast — which is the half of this the runtime assertion cannot see.
 */
function ResultHarness({ onSuccess }: { onSuccess: (slug: string) => void }) {
  const { form, submit, banner } = useApiForm({
    schema,
    defaultValues: { email: 'igor@example.com' },
    mutate: async (values) => ({ slug: `acme-${values.email.length}` }),
    onSuccess: (created) => onSuccess(created.slug),
  })
  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="email" label="Email">
        {(f) => <Input {...f} />}
      </Field>
      <Button type="submit">Save</Button>
    </ApiForm>
  )
}

describe('useApiForm and what the save answered with', () => {
  it('hands onSuccess the mutation result', async () => {
    const onSuccess = vi.fn()
    render(<ResultHarness onSuccess={onSuccess} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('acme-16'))
  })

  it('does not call onSuccess when the save failed', async () => {
    const onSuccess = vi.fn()
    const mutate = vi.fn().mockRejectedValue(new ApiError(500, 'internal', 'Down.', {}))
    render(<Harness mutate={mutate} onSuccess={onSuccess} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByTestId('form-banner')).toHaveTextContent('Down.'))
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
