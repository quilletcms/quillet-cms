import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { NOW } from '../msw/fixtures'
import { gate } from '../msw/gate'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const DELIVERIES = '/api/v1/projects/:project/webhooks/:id/deliveries'

async function pick(item: string) {
  await renderRoute('/p/acme/settings/webhooks')
  await userEvent.click(await screen.findByRole('button', { name: 'Actions for Marketing site' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('sending a test event', () => {
  it('says it is sending, then what the endpoint answered', async () => {
    // Held until the first sentence has been read, because the double
    // otherwise answers in the same tick the click is dispatched in. A timer
    // in front of it was a race the other way: twenty milliseconds is less
    // than one `findByRole` takes on a loaded machine, so the answer could
    // land first and the banner be past "Sending…" before anybody looked.
    // Nothing is returned, so msw falls through to the double itself.
    const answer = gate()
    server.use(
      http.post('/api/v1/projects/:project/webhooks/:id/test', async () => {
        await answer.held
      }),
    )
    await pick('Send test event')
    const status = await screen.findByRole('status', { name: 'Test event' })
    expect(status).toHaveTextContent('Sending a test event to Marketing site…')
    answer.release()
    // `findByText` rather than `waitFor` over the node captured above: the
    // banner is re-rendered when the answer lands, and a `waitFor` holding the
    // element from before it would be asserting against a node the screen has
    // moved past — which is a timeout on a loaded machine and a pass on an
    // idle one. Queried afresh, the settled sentence is found whenever it
    // arrives.
    expect(
      await screen.findByText('Delivered — Marketing site answered 204 in 143 ms.'),
    ).toBeInTheDocument()
  })

  it("reports a dead endpoint with the API's own sentence, and offers the log", async () => {
    state.webhooks[0].url = 'https://www.example.com/api/quillet/down'
    await pick('Send test event')
    const status = await screen.findByRole('status', { name: 'Test event' })
    await waitFor(() => expect(status).toHaveTextContent('Failed — The endpoint answered 503.'))
    // Beside the live region rather than inside it: a region is announced
    // whole each time it changes, and a button in one is read out as part of
    // the news every time (spec §9.4). The banner is its parent.
    await userEvent.click(
      within(status.parentElement!).getByRole('button', { name: 'View deliveries' }),
    )
    const sheet = await screen.findByRole('dialog', { name: 'Deliveries · Marketing site' })
    expect(within(sheet).getAllByText('Test event').length).toBeGreaterThan(0)
  })

  it("shows the API's refusal the same way when the webhook is off", async () => {
    state.webhooks[0].active = false
    await pick('Send test event')
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Test event' })).toHaveTextContent(
        'Turn the webhook on to send a test event.',
      ),
    )
  })

  it('shows the 429 the same way, and keeps one banner at a time', async () => {
    state.testEventsLeft = 0
    await pick('Send test event')
    const status = await screen.findByRole('status', { name: 'Test event' })
    await waitFor(() => expect(status).toHaveTextContent('Too many attempts.'))
    expect(screen.getAllByRole('status', { name: 'Test event' })).toHaveLength(1)
  })

  it('disables the menu item and says "Sending…" while the request is open', async () => {
    // Open until the test has looked, rather than for half a second: opening
    // the menu again and finding the item can take longer than that on a
    // loaded machine, and the request would have closed underneath it.
    const answer = gate()
    server.use(
      http.post('/api/v1/projects/:project/webhooks/:id/test', async () => {
        await answer.held
        return HttpResponse.json({ error: 'internal', message: 'Nope.' }, { status: 500 })
      }),
    )
    await pick('Send test event')
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Marketing site' }))
    const sending = await screen.findByRole('menuitem', { name: 'Sending…' })
    expect(sending).toHaveAttribute('aria-disabled', 'true')
    answer.release()
  })
})

describe('the deliveries sheet', () => {
  it("opens from the webhook's name, and says what it holds", async () => {
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(await screen.findByRole('button', { name: 'Marketing site' }))
    const sheet = await screen.findByRole('dialog', { name: 'Deliveries · Marketing site' })
    expect(within(sheet).getByText('The last 30 days. Newest first.')).toBeInTheDocument()
  })

  it('draws three skeleton rows while the log is in flight', async () => {
    server.use(http.get(DELIVERIES, () => delay('infinite') as never))
    await pick('View deliveries')
    const busy = await screen.findByRole('status', { name: 'Loading deliveries' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
  })

  it('lists a delivery with its event, its outcome, its attempt and when', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    const rows = await within(sheet).findAllByRole('group')
    expect(within(rows[0]).getByText('Published')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Delivered · 204')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Attempt 1 of 6')).toBeInTheDocument()
    expect(within(rows[0]).getByTitle(NOW)).toBeInTheDocument()
  })

  it('says the code beside a failure, and the sentence under the row', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    expect(await within(sheet).findByText('Failed · 503')).toBeInTheDocument()
    expect(within(sheet).getByText('The endpoint answered 503.')).toBeInTheDocument()
  })

  it('says when the next attempt is for a row that is still waiting', async () => {
    const id = state.webhooks[0].id
    state.deliveries.get(id)![0] = {
      ...state.deliveries.get(id)![0],
      status: 'pending',
      attempts: 2,
      lastError: 'The endpoint answered 503.',
      // Five minutes from the clock the test runs on, not from `NOW`: the row
      // says how far away the next attempt is, and `NOW` is a fixed instant
      // that is already in the past by the time anybody runs this.
      nextAttemptAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      completedAt: null,
    }
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    expect(await within(sheet).findByText('Waiting')).toBeInTheDocument()
    expect(within(sheet).getByText(/^Next attempt in /)).toBeInTheDocument()
  })

  it('filters by status, and says so when nothing matches', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    await waitFor(() => expect(within(sheet).getAllByRole('group').length).toBeGreaterThan(1))
    await userEvent.selectOptions(within(sheet).getByLabelText('Status'), 'failed')
    await waitFor(() => expect(within(sheet).getAllByRole('group')).toHaveLength(1))
    expect(within(sheet).getByText('Failed · 503')).toBeInTheDocument()

    await userEvent.selectOptions(within(sheet).getByLabelText('Status'), 'delivering')
    expect(await within(sheet).findByText('No deliveries match')).toBeInTheDocument()
    expect(within(sheet).getByText('Nothing here has that status.')).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Show all' }))
    await waitFor(() => expect(within(sheet).getAllByRole('group').length).toBeGreaterThan(1))
  })

  it('offers a first delivery when the log is empty', async () => {
    state.deliveries.set(state.webhooks[0].id, [])
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    expect(await within(sheet).findByText('No deliveries yet')).toBeInTheDocument()
    expect(
      within(sheet).getByText(
        'Deliveries appear here as events happen. Send a test event to see one now.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Send test event' }))
    await waitFor(() => expect(within(sheet).queryByText('No deliveries yet')).toBeNull())
  })

  it('says what went wrong, and offers to try again', async () => {
    server.use(
      http.get(DELIVERIES, () =>
        HttpResponse.json(
          { error: 'internal', message: 'The log is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('The log is unreachable.')
    expect(within(sheet).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('pages by cursor, newest first', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    await waitFor(() => expect(within(sheet).getAllByRole('group')).toHaveLength(2))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(within(sheet).getAllByRole('group')).toHaveLength(3))
    expect(within(sheet).queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it("reads a row's payload, its attempts and its response when it is opened", async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    const row = (await within(sheet).findAllByRole('group'))[0]
    await userEvent.click(within(row).getByText('Published'))
    expect(await within(row).findByText('Payload')).toBeInTheDocument()
    expect(within(row).getByText(/"landing\/hero"/)).toBeInTheDocument()
    expect(within(row).getByText('Attempts')).toBeInTheDocument()
    expect(within(row).getByText('143 ms')).toBeInTheDocument()
    expect(within(row).getByText('Response')).toBeInTheDocument()
    expect(within(row).getByText('No response body.')).toBeInTheDocument()
  })

  it('redelivers as a new row at the top, and says so', async () => {
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    const row = (await within(sheet).findAllByRole('group'))[0]
    await userEvent.click(within(row).getByText('Published'))
    await userEvent.click(await within(row).findByRole('button', { name: 'Redeliver' }))
    // The double pages at two, so the news is which row is first rather than
    // how many there are: a fresh `pending` delivery, above the one it came
    // from, and nothing about that one reset.
    await waitFor(() =>
      expect(
        within(within(sheet).getAllByRole('group')[0]).getByText('Waiting'),
      ).toBeInTheDocument(),
    )
    expect(within(sheet).getByRole('status', { name: 'Deliveries' })).toHaveTextContent(
      'Queued a new delivery.',
    )
  })

  it('says the row is loading while its own detail is in flight', async () => {
    server.use(http.get(`${DELIVERIES}/:deliveryId`, () => delay('infinite') as never))
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    const rows = await within(sheet).findAllByRole('group')
    // Nothing says "Loading…" until a row is opened: the detail is asked for
    // when somebody stops at a row, never per row.
    expect(within(sheet).queryByText('Loading…')).toBeNull()
    await userEvent.click(within(rows[0]).getByText('Published'))
    expect(await within(rows[0]).findByText('Loading…')).toBeInTheDocument()
  })

  it('says inside the row when its detail could not be read, and retries there', async () => {
    server.use(
      http.get(`${DELIVERIES}/:deliveryId`, () =>
        HttpResponse.json(
          { error: 'internal', message: 'The delivery could not be read.' },
          { status: 500 },
        ),
      ),
    )
    await pick('View deliveries')
    const sheet = await screen.findByRole('dialog', { name: /Deliveries/ })
    const row = (await within(sheet).findAllByRole('group'))[0]
    await userEvent.click(within(row).getByText('Published'))
    expect(await within(row).findByText('The delivery could not be read.')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
