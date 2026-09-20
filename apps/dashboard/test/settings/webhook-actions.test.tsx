import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { NOW } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

async function pick(item: string) {
  await renderRoute('/p/acme/settings/webhooks')
  await userEvent.click(await screen.findByRole('button', { name: 'Actions for Marketing site' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('turning a webhook off and on', () => {
  it('asks first, naming the webhook and what stops', async () => {
    await pick('Turn off')
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Turn off “Marketing site”?')
    expect(dialog).toHaveTextContent(
      'No new deliveries will be sent, and any still waiting are cancelled. You can turn it on again at any time.',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(state.webhooks[0].active).toBe(false))
  })

  // The double's own half of the sentence the dialog promises: the API cancels
  // `pending` *and* `delivering` (`WebhooksService.cancelWaiting`), so the
  // double does too, or "any still waiting are cancelled" is only half true in
  // the one place a test could catch it.
  it('cancels the deliveries that were still waiting, in flight or not', async () => {
    const log = state.deliveries.get(state.webhooks[0].id)!
    log[0].status = 'pending'
    log[1].status = 'delivering'
    await pick('Turn off')
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(state.webhooks[0].active).toBe(false))
    expect(log[0]).toMatchObject({
      status: 'failed',
      lastError: 'Cancelled: the subscription was turned off.',
      nextAttemptAt: null,
    })
    expect(log[1]).toMatchObject({
      status: 'failed',
      lastError: 'Cancelled: the subscription was turned off.',
    })
  })

  it('turns one back on without asking, because nothing is lost by it', async () => {
    state.webhooks[0].active = false
    await pick('Turn on')
    await waitFor(() => expect(state.webhooks[0].active).toBe(true))
    expect(screen.queryByRole('dialog')).toBeNull()
    // Not Resume's sentence: nothing was written while it was off — the
    // outbox skips an inactive subscription — so there is nothing in its log
    // to redeliver, and pointing at one would be pointing at an empty page.
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Turned on. New events will be delivered.',
      ),
    )
  })

  it('resumes a paused webhook and says what to do next', async () => {
    state.webhooks[0].active = false
    state.webhooks[0].paused = { at: NOW, reason: 'Twenty attempts failed.' }
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(await screen.findByRole('button', { name: 'Resume Marketing site' }))
    await waitFor(() => expect(screen.queryByText('Twenty attempts failed.')).toBeNull())
    expect(screen.getByRole('status')).toHaveTextContent(
      'Resumed. Redeliver anything it missed from its deliveries.',
    )
  })

  it('says inside the dialog when turning it off failed', async () => {
    server.use(
      http.patch('/api/v1/projects/:project/webhooks/:id', () =>
        HttpResponse.json(
          { error: 'internal', message: 'Could not reach the store.' },
          { status: 500 },
        ),
      ),
    )
    await pick('Turn off')
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not reach the store.')
  })
})

describe('deleting a webhook', () => {
  it('names it, says the log goes with it, and cannot be undone', async () => {
    await pick('Delete')
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Delete “Marketing site”?')
    expect(dialog).toHaveTextContent(
      'Its endpoint stops receiving events and its delivery log is removed. This cannot be undone.',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete webhook' }))
    await waitFor(() => expect(state.webhooks).toHaveLength(0))
    expect(await screen.findByText('No webhooks yet')).toBeInTheDocument()
  })

  it('says inside the dialog when the delete failed, and stays open', async () => {
    server.use(
      http.delete('/api/v1/projects/:project/webhooks/:id', () =>
        HttpResponse.json({ error: 'not_found', message: 'No such webhook.' }, { status: 404 }),
      ),
    )
    await pick('Delete')
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete webhook' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('No such webhook.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
