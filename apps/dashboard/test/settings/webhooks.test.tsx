import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { NOW } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const WEBHOOKS = '/api/v1/projects/:project/webhooks'
const BROKE = 'The webhook store is unreachable.'

describe('/settings/webhooks', () => {
  it('says what a webhook is for, and offers a new one', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    expect(await screen.findByRole('heading', { name: 'Webhooks' })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Tell another system when content here changes. Every request is signed with the webhook’s secret.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New webhook' })).toBeInTheDocument()
  })

  it('is refused to a known non-owner, without dressing it as a failure', async () => {
    state.role = 'editor'
    await renderRoute('/p/acme/settings/webhooks')
    expect(await screen.findByText("You can't manage webhooks")).toBeInTheDocument()
    expect(screen.getByText('You need the owner role to manage webhooks.')).toBeInTheDocument()
    // No alert and no Try again: a refusal that is knowable up front is not a
    // failure to load, and a retry would not help.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('offers the tab to an owner and hides it from everybody else', async () => {
    await renderRoute('/p/acme/settings')
    const sections = await screen.findByRole('navigation', { name: 'Settings sections' })
    expect(within(sections).getByRole('link', { name: 'Webhooks' })).toBeInTheDocument()

    state.role = 'editor'
    await renderRoute('/p/acme/settings')
    const forEditor = await screen.findAllByRole('navigation', { name: 'Settings sections' })
    expect(within(forEditor.at(-1)!).queryByRole('link', { name: 'Webhooks' })).toBeNull()
  })

  it('draws three skeleton rows under the real header while the listing is in flight', async () => {
    server.use(http.get(WEBHOOKS, () => delay('infinite') as never))
    await renderRoute('/p/acme/settings/webhooks')
    const busy = await screen.findByRole('status', { name: 'Loading webhooks' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'New webhook' })).toBeInTheDocument()
  })

  it('explains what a webhook is when the project has none', async () => {
    state.webhooks = []
    await renderRoute('/p/acme/settings/webhooks')
    expect(await screen.findByText('No webhooks yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'A webhook tells a site or a build server that something was published, so it can refresh what it cached. Add one for each system that needs to know.',
      ),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'New webhook' })).toHaveLength(1)
  })

  it('says what went wrong, and offers to try again', async () => {
    server.use(
      http.get(WEBHOOKS, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/settings/webhooks')
    expect(await screen.findByRole('alert')).toHaveTextContent(BROKE)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('lists a webhook with its URL, its events, its environments and its last delivery', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    const row = await screen.findByRole('row', { name: /Marketing site/ })
    const url = within(row).getByTitle('https://www.example.com/api/quillet/ok')
    expect(url).toHaveTextContent('https://www.example.com/api/quillet/ok')
    expect(within(row).getByText('Published')).toBeInTheDocument()
    expect(within(row).getByText('Unpublished')).toBeInTheDocument()
    expect(within(row).getByText('Deleted')).toBeInTheDocument()
    expect(within(row).getByText('main')).toBeInTheDocument()
    expect(within(row).getByText('On')).toBeInTheDocument()
    expect(within(row).getByText(/^Delivered · 204 · /)).toBeInTheDocument()
    expect(within(row).getByTitle(NOW)).toBeInTheDocument()
  })

  it('draws four event chips and hides the rest behind a count that names them', async () => {
    state.webhooks[0].events = [
      'content.published',
      'content.unpublished',
      'content.deleted',
      'schema.published',
      'asset.created',
      'environment.created',
    ]
    await renderRoute('/p/acme/settings/webhooks')
    const row = await screen.findByRole('row', { name: /Marketing site/ })
    const more = within(row).getByText('+2 more')
    expect(more).toHaveAttribute('title', 'Asset created, Environment created')
    expect(within(row).queryByText('Asset created')).toBeNull()
    // And in the row's accessible description as well as the chip's tooltip
    // (§10.1): a `title` is a pointer's affordance, and "+2 more" on its own
    // says only that something was left out.
    expect(row).toHaveAccessibleDescription('Also sends Asset created, Environment created.')
  })

  it('says "All" where a webhook names no environment', async () => {
    state.webhooks[0].envs = null
    await renderRoute('/p/acme/settings/webhooks')
    const row = await screen.findByRole('row', { name: /Marketing site/ })
    expect(within(row).getByText('All')).toBeInTheDocument()
  })

  it('says "Never" before anything has been attempted', async () => {
    state.webhooks[0].lastDelivery = null
    await renderRoute('/p/acme/settings/webhooks')
    const row = await screen.findByRole('row', { name: /Marketing site/ })
    expect(within(row).getByText('Never')).toBeInTheDocument()
  })

  // The other half of the delivered line above, and the one somebody comes to
  // this column for: the word says it did not land and the number says what
  // answered.
  it('says which code a failed delivery came back with', async () => {
    state.webhooks[0].lastDelivery = { at: NOW, status: 'failed', code: 503 }
    await renderRoute('/p/acme/settings/webhooks')
    const row = await screen.findByRole('row', { name: /Marketing site/ })
    expect(within(row).getByText(/^Failed · 503 · /)).toBeInTheDocument()
  })

  it('tells an owner-off webhook apart from one the worker paused', async () => {
    state.webhooks[0].active = false
    await renderRoute('/p/acme/settings/webhooks')
    let row = await screen.findByRole('row', { name: /Marketing site/ })
    expect(within(row).getByText('Off')).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: /Resume/ })).toBeNull()

    state.webhooks[0].paused = {
      at: NOW,
      reason: 'Twenty attempts failed in a row; the last answered 503.',
    }
    state.webhooks[0].consecutiveFailures = 20
    await renderRoute('/p/acme/settings/webhooks')
    // The first render is still mounted and its row matches at once, so
    // `findAll` would resolve on the stale one: the wait is for the *second*
    // listing to have arrived.
    const rows = await waitFor(() => {
      const found = screen.getAllByRole('row', { name: /Marketing site/ })
      expect(found).toHaveLength(2)
      return found
    })
    row = rows.at(-1)!
    expect(within(row).getByText('Paused')).toBeInTheDocument()
    // The reason and its Resume are the `<tr>` under that one, not inside it:
    // in the Status cell the sentence set the column's width and pushed the
    // last two columns off the screen. Only the second listing has them, so
    // the whole screen is unambiguous.
    expect(
      screen.getByText('Twenty attempts failed in a row; the last answered 503.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resume Marketing site' })).toBeInTheDocument()
  })

  it('names the row menu after the webhook it acts on, and offers the six it can do', async () => {
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Marketing site' }))
    const menu = await screen.findByRole('menu')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Edit', 'Send test event', 'View deliveries', 'Rotate secret', 'Turn off', 'Delete'])
  })

  it('offers "Turn on" rather than "Turn off" for a webhook that is off', async () => {
    state.webhooks[0].active = false
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Marketing site' }))
    expect(await screen.findByRole('menuitem', { name: 'Turn on' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Turn off' })).toBeNull()
  })
})
