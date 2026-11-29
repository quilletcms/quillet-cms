import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { state } from '../msw/state'

/** The environment every case here clones, and the one the row belongs to. */
const SOURCE = 'staging'

async function openClone(name = 'Staging') {
  await userEvent.click(await screen.findByRole('button', { name: `Clone ${name}` }))
  return screen.getByRole('dialog')
}

/** Fills the two fields a clone is created with and presses the button. */
async function cloneInto(dialog: HTMLElement, key = 'preview', name = 'Preview') {
  await userEvent.type(within(dialog).getByLabelText('Key'), key)
  await userEvent.type(within(dialog).getByLabelText('Name'), name)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Clone environment' }))
}

describe('the clone dialog', () => {
  it('says what is copied and what is not before it asks', async () => {
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()

    expect(within(dialog).getByRole('heading', { name: `Clone ${SOURCE}` })).toBeInTheDocument()
    expect(dialog).toHaveAccessibleDescription(
      'Every published document in staging is copied into the new environment. History is not copied: each document starts at version 1.',
    )
  })

  it('holds Key and Name to the rules the create form holds them to', async () => {
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()

    expect(within(dialog).getByLabelText('Key')).toHaveAccessibleDescription(
      'Lowercase letters, numbers and hyphens; cannot be changed later.',
    )
    await userEvent.type(within(dialog).getByLabelText('Key'), 'Preview!')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Clone environment' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Key')).toHaveAccessibleDescription(
        /Use lowercase letters, numbers and hyphens, starting with a letter or number\./,
      ),
    )
    expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(
      /Give the environment a name\./,
    )
  })

  it('names the source on a line nobody can edit, and offers the drafts', async () => {
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()

    const from = within(dialog).getByLabelText('From')
    expect(from).toHaveValue(SOURCE)
    expect(from).toHaveAttribute('readonly')

    const drafts = within(dialog).getByRole('checkbox', { name: 'Include unpublished drafts' })
    expect(drafts).not.toBeChecked()
    expect(drafts).toHaveAccessibleDescription(
      "Copies each document's current draft as a second version.",
    )
  })

  it('sends the drafts only when they were asked for', async () => {
    const bodies: unknown[] = []
    server.use(
      http.post('/api/v1/projects/:project/environments', async ({ request }) => {
        bodies.push(await request.clone().json())
        return HttpResponse.json(
          { id: 'e3', key: 'preview', name: 'Preview', isDefault: false, previewUrl: null },
          { status: 201 },
        )
      }),
    )
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Include unpublished drafts' }),
    )
    await cloneInto(dialog)

    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual({
      key: 'preview',
      name: 'Preview',
      cloneFrom: SOURCE,
      includeDrafts: true,
    })
  })

  it('says how long this may take, and refuses a second press while it runs', async () => {
    // Held until the running state has been read, rather than for a timer
    // that a slow click or a slow query can outlast.
    const created = gate()
    server.use(
      http.post('/api/v1/projects/:project/environments', async () => {
        await created.held
        return HttpResponse.json(
          { id: 'e3', key: 'preview', name: 'Preview', isDefault: false, previewUrl: null },
          { status: 201 },
        )
      }),
    )
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()
    await cloneInto(dialog)

    expect(
      await within(dialog).findByText(
        'Cloning staging… this can take a minute for a large environment.',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Clone environment' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    created.release()

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('puts a key the project already uses under Key', async () => {
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()
    await cloneInto(dialog, 'main', 'Main again')

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Key')).toHaveAccessibleDescription(
        /This project already has an environment with that key\./,
      ),
    )
    expect(within(dialog).queryByTestId('form-banner')).toBeNull()
  })

  it('puts a source that is gone under the From line', async () => {
    // Somebody else deleted it between the row rendering and the press: the
    // API answers on `cloneFrom`, and the only line about the source is From.
    server.use(
      http.post('/api/v1/projects/:project/environments', () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not create the environment.',
            fields: { cloneFrom: 'No such environment.' },
          },
          { status: 422 },
        ),
      ),
    )
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()
    await cloneInto(dialog)

    await waitFor(() =>
      expect(within(dialog).getByLabelText('From')).toHaveAccessibleDescription(
        /No such environment\./,
      ),
    )
    expect(within(dialog).queryByTestId('form-banner')).toBeNull()
  })

  it('says what the API said when the budget is spent', async () => {
    server.use(
      http.post('/api/v1/projects/:project/environments', () =>
        HttpResponse.json(
          { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
          { status: 429, headers: { 'retry-after': '60' } },
        ),
      ),
    )
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()
    await cloneInto(dialog)

    expect(await within(dialog).findByTestId('form-banner')).toHaveTextContent(
      'Too many attempts. Try again in a minute.',
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('closes, refreshes the list, and marks where the new environment came from', async () => {
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()
    await cloneInto(dialog)

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const page = screen.getByRole('main')
    const row = (await within(page).findByText('Preview')).closest('tr') as HTMLElement
    expect(within(row).getByText(`Cloned from ${SOURCE}`)).toBeInTheDocument()
    expect(state.environments.map((environment) => environment.key)).toEqual([
      'main',
      'staging',
      'preview',
    ])
    // Only the row that was cloned carries it: the others were not.
    const staging = within(page).getByText('Staging').closest('tr') as HTMLElement
    expect(within(staging).queryByText(/^Cloned from/)).toBeNull()
  })

  it('leaves the new environment selectable', async () => {
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openClone()
    await cloneInto(dialog)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // The shell loaded the list before the clone, so without a refetch the
    // switcher would go on offering the two environments it opened with.
    await userEvent.click(screen.getByRole('combobox', { name: 'Environment' }))
    expect(await screen.findByRole('option', { name: 'Preview' })).toBeInTheDocument()
  })

  it('offers no Clone to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByText('Staging')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Clone/ })).toBeNull()
  })
})
