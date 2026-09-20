import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'

async function openNew() {
  await renderRoute('/p/acme/settings/webhooks')
  await userEvent.click(await screen.findByRole('button', { name: 'New webhook' }))
  return screen.getByRole('dialog')
}

describe('the webhook dialog', () => {
  it('says what it is for, and what each field means', async () => {
    const dialog = await openNew()
    expect(within(dialog).getByRole('heading', { name: 'New webhook' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(
      'How this webhook appears in the list.',
    )
    const url = within(dialog).getByLabelText('URL')
    expect(url).toHaveAccessibleDescription('An https:// address that accepts a POST.')
    expect(url).toHaveAttribute('inputmode', 'url')
    expect(url).toHaveAttribute('spellcheck', 'false')
  })

  it('offers the nine subscribable events and never `ping`, each with its line', async () => {
    const dialog = await openNew()
    const events = within(dialog).getByRole('group', { name: 'Events' })
    expect(within(events).getAllByRole('checkbox')).toHaveLength(9)
    expect(within(events).queryByRole('checkbox', { name: /Test event|ping/ })).toBeNull()
    expect(within(events).getByRole('checkbox', { name: 'Published' })).toHaveAccessibleDescription(
      'A publish batch went live.',
    )
    // Reserved in the catalogue: nothing raises it yet, and the checkbox says so.
    expect(
      within(events).getByRole('checkbox', { name: 'Environment deleted' }),
    ).toHaveAccessibleDescription('An environment was removed. Not sent yet.')
  })

  it('sends to every environment until somebody says otherwise', async () => {
    const dialog = await openNew()
    const all = within(dialog).getByRole('checkbox', { name: 'All environments' })
    expect(all).toBeChecked()
    const environments = within(dialog).getByRole('group', { name: 'Environments' })
    expect(within(environments).getByRole('checkbox', { name: 'main' })).toBeDisabled()

    await userEvent.click(all)
    expect(within(environments).getByRole('checkbox', { name: 'main' })).toBeEnabled()
    await userEvent.click(within(environments).getByRole('checkbox', { name: 'main' }))
    // Ticking "All" again clears what was chosen, rather than remembering it.
    await userEvent.click(all)
    await userEvent.click(all)
    expect(within(environments).getByRole('checkbox', { name: 'main' })).not.toBeChecked()
  })

  it('refuses an empty name and no events before anything is sent', async () => {
    const dialog = await openNew()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription(/Enter a name\./),
    )
    expect(within(dialog).getByRole('group', { name: 'Events' })).toHaveAccessibleDescription(
      'Choose at least one event.',
    )
    expect(within(dialog).getByRole('group', { name: 'Events' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(state.webhooks).toHaveLength(1)
  })

  it("puts the API's URL refusal under the URL field, word for word", async () => {
    const dialog = await openNew()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Marketing site')
    await userEvent.type(within(dialog).getByLabelText('URL'), 'https://10.0.0.1/hook')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Published' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))
    await waitFor(() =>
      expect(within(dialog).getByLabelText('URL')).toHaveAccessibleDescription(
        /This host resolves to a private address, which webhooks cannot reach\./,
      ),
    )
  })

  it('folds a refusal about one environment onto the Environments group', async () => {
    // The API names the *member* it refused — `envs.0` — and there is no
    // control for an index: the checkbox list is the whole field, so the fold
    // in `webhook-form.tsx` is what puts the sentence somewhere a person can
    // see it. This is the state that produces one: a subscription filtered to
    // an environment the project no longer has, saved again.
    state.webhooks[0].envs = ['ghost']
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Marketing site' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), ' (renamed)')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))

    const environments = within(dialog).getByRole('group', { name: 'Environments' })
    await waitFor(() =>
      expect(environments).toHaveAccessibleDescription(
        /This project has no environment with that key\./,
      ),
    )
    expect(environments).toHaveAttribute('aria-invalid', 'true')
  })

  it('shows a refusal about the body as a whole inside the dialog', async () => {
    state.webhooks = Array.from({ length: 20 }, (_, index) => ({
      ...state.webhooks[0],
      id: `66f1${String(index).padStart(20, '0')}`,
      name: `Hook ${index}`,
    }))
    const dialog = await openNew()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'One too many')
    await userEvent.type(within(dialog).getByLabelText('URL'), 'https://example.com/ok')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Published' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A project may have at most 20 webhooks.',
    )
  })

  it('creates one and stays open on the secret', async () => {
    const dialog = await openNew()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Docs revalidation')
    await userEvent.type(within(dialog).getByLabelText('URL'), 'https://docs.example.com/ok')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Published' }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'All environments' }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'main' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))

    expect(await screen.findByDisplayValue(/^whsec_/)).toBeInTheDocument()
    expect(state.webhooks.at(-1)).toMatchObject({
      name: 'Docs revalidation',
      url: 'https://docs.example.com/ok',
      events: ['content.published'],
      envs: ['main'],
      active: true,
    })
  })

  it('opens an edit filled in, and saves only when something moved', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Marketing site' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Edit webhook' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Marketing site')
    expect(within(dialog).getByRole('checkbox', { name: 'Published' })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: 'All environments' })).not.toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: 'main' })).toBeChecked()
    expect(within(dialog).getByLabelText('Send deliveries')).toHaveAccessibleDescription(
      'Turning this off cancels deliveries that are still waiting.',
    )
    // Nothing has moved, so there is nothing to save.
    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeDisabled()

    await userEvent.clear(within(dialog).getByLabelText('Name'))
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Marketing site (new)')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(state.webhooks[0].name).toBe('Marketing site (new)'))
    // An edit shows no secret: the API has none to give (§9.1).
    expect(screen.queryByDisplayValue(/^whsec_/)).toBeNull()
  })

  it('says nothing about `active` on a create, where it cannot mean that yet', async () => {
    const dialog = await openNew()
    const active = within(dialog).getByLabelText('Send deliveries')
    expect(active).toBeChecked()
    expect(active).toHaveAccessibleDescription('')
  })
})
