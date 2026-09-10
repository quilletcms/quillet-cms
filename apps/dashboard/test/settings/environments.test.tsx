import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'

async function openNewEnvironment() {
  await userEvent.click(await screen.findByRole('button', { name: 'New environment' }))
  return screen.getByRole('dialog')
}

describe('/settings/environments', () => {
  it('lists the environments and marks the default one', async () => {
    await renderRoute('/p/acme/settings/environments')
    // Scoped to the page: the sidebar's switcher names the current environment
    // too, and this is about the list rather than about what is selected.
    const page = screen.getByRole('main')
    const row = (await within(page).findByText('Main')).closest('li') as HTMLElement
    expect(within(row).getByText('Default')).toBeInTheDocument()
    const staging = within(page).getByText('Staging').closest('li') as HTMLElement
    expect(within(staging).queryByText('Default')).toBeNull()
  })

  it('creates an environment', async () => {
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openNewEnvironment()

    await userEvent.type(within(dialog).getByLabelText('Key'), 'preview')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Preview')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create environment' }))

    expect(await screen.findByText('Preview')).toBeInTheDocument()
    expect(state.environments.map((environment) => environment.key)).toEqual([
      'main',
      'staging',
      'preview',
    ])
  })

  it('puts a key the project already uses under the Key field', async () => {
    await renderRoute('/p/acme/settings/environments')
    const dialog = await openNewEnvironment()

    await userEvent.type(within(dialog).getByLabelText('Key'), 'staging')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Staging again')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create environment' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Key')).toHaveAccessibleDescription(
        /This project already has an environment with that key\./,
      ),
    )
    // A message about one input stays under that input, and nowhere else.
    expect(within(dialog).queryByTestId('form-banner')).toBeNull()
    expect(state.environments).toHaveLength(2)
  })

  it('shows the list but no way to add one to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByText('Staging')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New environment' })).toBeNull()
  })
})
