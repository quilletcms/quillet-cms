import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { renderRoute } from '../render'

const PUT = '/api/v1/projects/:project/envs/:env/documents/*'
const path = `/p/${fx.project.slug}/components`

/** The library, with the New component dialog open on an empty name box. */
async function openDialog() {
  const user = userEvent.setup()
  const rendered = await renderRoute(path)
  await user.click(await screen.findByRole('button', { name: 'New component' }))
  return { user, ...rendered, dialog: await screen.findByRole('dialog', { name: 'New component' }) }
}

describe('creating a component', () => {
  it('offers the first one from the empty state', async () => {
    for (const [id, document] of state.documents) {
      if (document.key.startsWith('_schemas/')) state.documents.delete(id)
    }
    await renderRoute(path)

    await screen.findByText('No components yet')
    expect(screen.getByRole('button', { name: 'New component' })).toBeInTheDocument()
  })

  it('creates a component and opens the builder on it', async () => {
    const { user, router, dialog } = await openDialog()

    await user.type(within(dialog).getByLabelText('Name'), 'faq')
    await user.click(within(dialog).getByRole('button', { name: 'Create component' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components/faq`),
    )
    // The smallest component the builder can open: an object that refuses
    // everything, and no `x-quillet` at all — an empty `order` is a 422 from
    // the API ("List at least one field."), and there is no order to record.
    expect(state.documents.get('_schemas/faq@en-US')?.content).toEqual({
      type: 'object',
      properties: {},
      additionalProperties: false,
    })
  })

  it('refuses a name this environment already has, before the request', async () => {
    const sent: string[] = []
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') sent.push(request.url)
    })
    const { user, dialog } = await openDialog()

    await user.type(within(dialog).getByLabelText('Name'), 'hero')
    await user.click(within(dialog).getByRole('button', { name: 'Create component' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(
        /A component with this name already exists in this environment\./,
      ),
    )
    expect(sent).toEqual([])
  })

  it.each([
    ['Hero', /Use lowercase letters, digits and dashes/],
    ['my_thing', /Use lowercase letters, digits and dashes/],
    ['link', /`link` is reserved for the generated types\./],
    ['ref', /`ref` is reserved for the generated types\./],
  ])('puts the refusal of %s under the Name box', async (name, message) => {
    const { user, dialog } = await openDialog()

    await user.type(within(dialog).getByLabelText('Name'), name)
    await user.click(within(dialog).getByRole('button', { name: 'Create component' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(message),
    )
    expect(state.documents.has(`_schemas/${name}@en-US`)).toBe(false)
  })

  it('puts the server’s casing refusal under the same box', async () => {
    const COLLIDES = 'A component called `faqItem` already generates this type name.'
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { key: COLLIDES },
          },
          { status: 422 },
        ),
      ),
    )
    const { user, dialog } = await openDialog()

    await user.type(within(dialog).getByLabelText('Name'), 'faq-item')
    await user.click(within(dialog).getByRole('button', { name: 'Create component' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(
        new RegExp(COLLIDES.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      ),
    )
    // Placed, so there is nothing left for the banner to say.
    expect(within(dialog).queryByTestId('form-banner')).toBeNull()
  })
})
