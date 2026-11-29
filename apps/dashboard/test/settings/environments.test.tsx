import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { fx } from '../msw/fixtures'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { qk } from '@/api/keys'
import { copy } from '@/lib/copy'

async function openNewEnvironment() {
  await userEvent.click(await screen.findByRole('button', { name: 'New environment' }))
  return screen.getByRole('dialog')
}

describe('/settings/environments', () => {
  it('lists the environments and marks the default one', async () => {
    await renderRoute('/p/acme/settings/environments')
    // Scoped to the page: the header's switcher names the current environment
    // too, and this is about the list rather than about what is selected.
    const page = screen.getByRole('main')
    const row = (await within(page).findByText('Main')).closest('tr') as HTMLElement
    expect(within(row).getByText('Default')).toBeInTheDocument()
    const staging = within(page).getByText('Staging').closest('tr') as HTMLElement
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

  it('offers Clone on every row, the default one included', async () => {
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByRole('button', { name: 'Clone Main' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clone Staging' })).toBeInTheDocument()
  })

  it('shows no Clone to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByText('Staging')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Clone/ })).toBeNull()
  })

  it('opens the promote screen on the environment being looked at', async () => {
    const { router } = await renderRoute('/p/acme/settings/environments?env=staging')
    await userEvent.click(await screen.findByRole('link', { name: 'Compare & promote' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/promote'))
    // The target is the environment the dashboard is on, carried the way every
    // other link in the shell carries it.
    expect(router.state.location.search).toEqual({ env: 'staging' })
  })

  it('shows no Compare & promote to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByText('Staging')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Compare & promote' })).toBeNull()
  })

  it('shows the list but no way to add one to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByText('Staging')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New environment' })).toBeNull()
  })
})

/** A key bound to staging, so the dialog has a key to count. */
function bindKeyToStaging() {
  state.keys.push({
    ...fx.keyView,
    id: 'k2',
    keyId: 'qk_staging',
    name: 'Staging CI',
    env: 'staging',
  })
}

/**
 * Tabs until the given control has focus, the way a keyboard user arrives.
 *
 * The cap is generous because the walk starts at the top of the document: the
 * skip link, the header with its environment switcher, the section tabs and
 * the settings sections in the left panel all come before the list. It is a cap rather than a count so a control added to
 * the chrome does not break a test about this page.
 */
async function tabTo(target: HTMLElement): Promise<void> {
  for (let step = 0; step < 40 && document.activeElement !== target; step++) {
    await userEvent.tab()
  }
  expect(target).toHaveFocus()
}

describe('/settings/environments — deleting one', () => {
  it('offers Delete on every environment but main, and to owners only', async () => {
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByRole('button', { name: 'Delete Staging' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete Main' })).toBeNull()
  })

  it('shows no Delete to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    expect(await screen.findByText('Staging')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull()
  })

  it('names what goes before asking, then the row is gone', async () => {
    bindKeyToStaging()
    const { router } = await renderRoute('/p/acme/settings/environments')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete staging?' })
    expect(within(dialog).getByText('Staging · staging')).toBeInTheDocument()
    expect(
      await within(dialog).findByText(
        'Its 42 documents and 1 key go with it. This cannot be undone.',
      ),
    ).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete environment' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const page = screen.getByRole('main')
    expect(within(page).queryByText('Staging')).toBeNull()
    expect(state.environments.map((environment) => environment.key)).toEqual(['main'])
    expect(state.keys.find((key) => key.keyId === 'qk_staging')?.revokedAt).not.toBeNull()
    // Deleting an environment nobody is looking at moves nobody anywhere.
    expect(router.state.location.search).toEqual({})
    expect(router.state.location.pathname).toBe('/p/acme/settings/environments')
  })

  it('shows the keys it revoked as revoked, on the screen that lists them', async () => {
    bindKeyToStaging()
    // The key list is read first, so it is in the cache when the delete
    // happens. The app keeps an answer fresh for five seconds
    // (`src/router.tsx`), which is what makes a stale list reachable at all;
    // the test client has no such window, so it is given one here or the
    // remount below would refetch and hide a missing invalidation.
    const { queryClient } = await renderRoute('/p/acme/settings/keys')
    expect(await screen.findByRole('button', { name: 'Revoke Staging CI' })).toBeInTheDocument()
    queryClient.setQueryDefaults(qk.keys('acme'), { staleTime: 5_000 })

    await userEvent.click(screen.getByRole('link', { name: 'Environments' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByText(/go with it/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete environment' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await userEvent.click(screen.getByRole('link', { name: 'Keys' }))
    const page = screen.getByRole('main')
    const row = (await within(page).findByText('Staging CI')).closest('tr') as HTMLElement
    await waitFor(() => expect(within(row).getByText('Revoked')).toBeInTheDocument())
    expect(within(row).queryByRole('button', { name: 'Revoke Staging CI' })).toBeNull()
    // And its scope is what it was, not what `env: null` looks like: the key
    // reached one environment that no longer exists, never every one of them.
    expect(within(row).getByText('Environment deleted')).toBeInTheDocument()
    expect(within(row).queryByText('Every environment')).toBeNull()
  })

  it('announces the count as it arrives, in the region that described the dialog', async () => {
    bindKeyToStaging()
    // Held until the dialog has been read in its counting state: without it
    // the answer is already there by the time the click resolves, and the
    // transition this test is about never happens. A timer would be a race
    // the other way, lost whenever the click takes longer than the timer.
    const counts = gate()
    server.use(
      http.get('/api/v1/projects/:project/environments/:env', async () => {
        await counts.held
        return HttpResponse.json({ ...fx.environments[1], documents: 42, keys: 1 })
      }),
    )
    await renderRoute('/p/acme/settings/environments')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete staging?' })

    // Both sentences land in the same live region, so somebody who heard
    // "Counting…" on open is told when the answer arrives — the decision
    // information is the whole reason the dialog waits for it.
    const region = within(dialog).getByRole('status')
    expect(region).toHaveTextContent('Counting its documents and keys…')
    counts.release()
    await waitFor(() =>
      expect(region).toHaveTextContent(
        'Its 42 documents and 1 key go with it. This cannot be undone.',
      ),
    )
  })

  it('is opened and confirmed with the keyboard alone', async () => {
    await renderRoute('/p/acme/settings/environments')
    const trigger = await screen.findByRole('button', { name: 'Delete Staging' })
    await tabTo(trigger)
    await userEvent.keyboard('{Enter}')

    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText(/go with it/)
    const confirm = within(dialog).getByRole('button', { name: 'Delete environment' })
    await tabTo(confirm)
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.environments.map((environment) => environment.key)).toEqual(['main'])
    // The button that opened the dialog left with the row, so focus cannot go
    // back to it: it lands on the panel's own control instead, rather than on
    // the body — which for a keyboard user is the top of the document again.
    expect(screen.getByRole('button', { name: 'New environment' })).toHaveFocus()
  })

  it('holds the button until the counts are in, and lets a failed count be retried', async () => {
    // The retry is held until its counting state has been read.
    const retried = gate()
    let attempts = 0
    server.use(
      http.get('/api/v1/projects/:project/environments/:env', async () => {
        attempts += 1
        if (attempts === 1) {
          return HttpResponse.json(
            { error: 'internal', message: 'Could not count.' },
            { status: 500 },
          )
        }
        await retried.held
        return HttpResponse.json({ ...fx.environments[1], documents: 3, keys: 0 })
      }),
    )
    await renderRoute('/p/acme/settings/environments')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Delete environment' })).toBeDisabled()
    expect(
      await within(dialog).findByText(/Could not count what goes with it\./),
    ).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: copy.tryAgain }))
    expect(within(dialog).getByText('Counting its documents and keys…')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete environment' })).toBeDisabled()
    retried.release()
    expect(
      await within(dialog).findByText(
        'Its 3 documents and 0 keys go with it. This cannot be undone.',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete environment' })).toBeEnabled()
  })

  it('moves to main when the environment being looked at is the one deleted', async () => {
    const { router } = await renderRoute('/p/acme/settings/environments?env=staging')
    const switcher = screen.getByRole('combobox', { name: 'Environment' })
    expect(switcher).toHaveTextContent('Staging')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByText(/go with it/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete environment' }))

    await waitFor(() => expect(router.state.location.search).toEqual({ env: 'main' }))
    expect(router.state.location.pathname).toBe('/p/acme/settings/environments')
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Environment' })).toHaveTextContent('Main'),
    )
  })

  it('leaves the switcher with nothing but what still exists', async () => {
    await renderRoute('/p/acme/settings/environments')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByText(/go with it/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete environment' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // The shell loaded the list before the delete, so without an invalidation
    // the switcher would still offer an environment the API no longer has.
    await userEvent.click(screen.getByRole('combobox', { name: 'Environment' }))
    expect(await screen.findByRole('option', { name: 'Main' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Staging' })).toBeNull()
  })

  it('says what the API said when the count failed, with the retry beside it', async () => {
    server.use(
      http.get('/api/v1/projects/:project/environments/:env', () =>
        HttpResponse.json({ error: 'not_found', message: 'No such environment.' }, { status: 404 }),
      ),
    )
    await renderRoute('/p/acme/settings/environments')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog')

    // Somebody else deleted it first: a bare "could not count" reads as a
    // glitch worth pressing Try again for, and this one never will succeed.
    // Through the dialog's alert slot, because it arrives after the dialog was
    // read and says the button they came to press will not work — the one
    // piece of news a polite region would leave somebody waiting for.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Could not count what goes with it. No such environment.',
    )

    // The retry is a button a screen reader reaches as a button: inside the
    // dialog's described region it would be announced as part of the sentence.
    expect(dialog).not.toHaveAccessibleDescription(new RegExp(copy.tryAgain))
    expect(within(dialog).getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
  })

  it('keeps a refusal inside the dialog', async () => {
    server.use(
      http.delete('/api/v1/projects/:project/environments/:env', () =>
        HttpResponse.json({ error: 'internal', message: 'Not today.' }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/settings/environments')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Staging' }))
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByText(/go with it/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete environment' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Not today.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(state.environments).toHaveLength(2)
  })
})

describe('/settings/environments — editing one', () => {
  it('sets a preview URL through the Edit dialog', async () => {
    await renderRoute('/p/acme/settings/environments')
    const page = screen.getByRole('main')
    await userEvent.click(await within(page).findByRole('button', { name: 'Edit Main' }))
    const dialog = screen.getByRole('dialog')

    expect(within(dialog).getByLabelText('Website preview URL')).toHaveValue('')
    expect(within(dialog).getByLabelText('Website preview URL')).toHaveAccessibleDescription(
      /Where the site turns a preview token into a page/,
    )

    await userEvent.type(
      within(dialog).getByLabelText('Website preview URL'),
      'https://www.example.com/api/preview',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save environment' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.environments.find((env) => env.key === 'main')?.previewUrl).toBe(
      'https://www.example.com/api/preview',
    )
  })

  it('opens on the URL the environment already has, and clears it when emptied', async () => {
    await renderRoute('/p/acme/settings/environments')
    const page = screen.getByRole('main')
    await userEvent.click(await within(page).findByRole('button', { name: 'Edit Staging' }))
    const dialog = screen.getByRole('dialog')
    const field = within(dialog).getByLabelText('Website preview URL')
    expect(field).toHaveValue('https://staging.example.com/api/preview')

    await userEvent.clear(field)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save environment' }))

    await waitFor(() =>
      expect(state.environments.find((env) => env.key === 'staging')?.previewUrl).toBeNull(),
    )
  })

  it('puts the API’s refusal under the URL field', async () => {
    await renderRoute('/p/acme/settings/environments')
    const page = screen.getByRole('main')
    await userEvent.click(await within(page).findByRole('button', { name: 'Edit Main' }))
    const dialog = screen.getByRole('dialog')

    await userEvent.type(
      within(dialog).getByLabelText('Website preview URL'),
      'http://www.example.com/api/preview',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save environment' }))

    await waitFor(() =>
      expect(within(dialog).getByLabelText('Website preview URL')).toHaveAccessibleDescription(
        /Use an https:\/\/ URL\./,
      ),
    )
    expect(within(dialog).queryByTestId('form-banner')).toBeNull()
  })

  it('renames an environment without touching the URL it already has', async () => {
    await renderRoute('/p/acme/settings/environments')
    const page = screen.getByRole('main')
    await userEvent.click(await within(page).findByRole('button', { name: 'Edit Staging' }))
    const dialog = screen.getByRole('dialog')

    await userEvent.clear(within(dialog).getByLabelText('Name'))
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Staging area')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save environment' }))

    expect(await within(page).findByText('Staging area')).toBeInTheDocument()
    expect(state.environments.find((env) => env.key === 'staging')?.previewUrl).toBe(
      'https://staging.example.com/api/preview',
    )
  })

  it('offers no Edit to somebody who cannot manage the project', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    const page = screen.getByRole('main')
    await within(page).findByText('Main')
    expect(within(page).queryByRole('button', { name: 'Edit Main' })).toBeNull()
  })
})
