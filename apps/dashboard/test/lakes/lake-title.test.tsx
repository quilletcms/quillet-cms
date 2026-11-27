import { describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { copy } from '@/lib/copy'
import { hash } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { renderRoute } from '../render'

const CHECKOUT = '/p/acme/lakes/checkout-errors'
const LAKE_ID = documentId('_lakes/checkout-errors', 'en-US')

const STORED = {
  done: { $ref: 'common/done' },
  cardDeclined: { $ref: 'errors/card-declined' },
  expired: { $ref: 'errors/expired' },
  retry: { $ref: 'errors/retry' },
}

const table = () => screen.findByRole('table', { name: 'Fields' })
const input = (key: string) => screen.getByRole('textbox', { name: copy.lakes.fieldInput(key) })

/** Every document PUT, off the wire: where it went, its condition and its body. */
function recordPuts() {
  const puts: { url: URL; ifMatch: string | null; body: unknown }[] = []
  const record = async ({ request }: { request: Request }) => {
    if (request.method !== 'PUT') return
    const body: unknown = await request.clone().json()
    puts.push({ url: new URL(request.url), ifMatch: request.headers.get('If-Match'), body })
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return puts
}

async function openEditTitle() {
  await userEvent.click(screen.getByRole('button', { name: copy.lakes.lakeActions }))
  await userEvent.click(await screen.findByRole('menuitem', { name: copy.lakes.editTitle }))
  return screen.findByRole('dialog', { name: copy.lakes.editTitle })
}

describe('a data lake’s title', () => {
  it('is saved on its own, over the lake as saved, and shown on the page and the list', async () => {
    seedLakeWorld()
    const loaded = state.documents.get(LAKE_ID)!.contentHash
    const puts = recordPuts()
    const { router } = await renderRoute(CHECKOUT)
    await table()

    const dialog = await openEditTitle()
    expect(dialog).toHaveAccessibleDescription(copy.lakes.editTitleDescription)
    const box = within(dialog).getByRole('textbox', { name: 'Title' })
    expect(box).toHaveValue('Checkout errors')
    await userEvent.clear(box)
    await userEvent.type(box, 'Payment errors')
    await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.saveTitle }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts).toHaveLength(1)
    expect(puts[0].url.pathname).toMatch(/\/envs\/main\/documents\/_lakes\/checkout-errors$/)
    expect(puts[0].url.searchParams.get('locale')).toBe('en-US')
    expect(puts[0].ifMatch).toBe(`W/"${loaded}"`)
    expect(puts[0].body).toEqual({
      type: 'json',
      content: STORED,
      title: 'Payment errors',
      order: 0,
      tags: [],
    })
    // The same bytes: a title is no new version of the fields.
    expect(state.documents.get(LAKE_ID)?.contentHash).toBe(loaded)
    expect(await screen.findByText('Payment errors')).toBeInTheDocument()
    expect(screen.queryByText('Checkout errors')).toBeNull()
    // The rows as they were: a title is no reason to reseed them.
    expect(
      within(await table())
        .getAllByRole('textbox')
        .map((box) => (box as HTMLInputElement).value),
    ).toEqual(['done', 'cardDeclined', 'expired', 'retry'])
    // Focus back on the menu it came from, not on `<body>`.
    expect(screen.getByRole('button', { name: copy.lakes.lakeActions })).toHaveFocus()

    await router.navigate({ to: '/p/$project/lakes', params: { project: 'acme' } })
    const list = await screen.findByRole('table', { name: 'Data lakes' })
    // Twice: the row repeats its title on a stacked line for a phone.
    expect((await within(list).findAllByText('Payment errors')).length).toBeGreaterThan(0)
    expect(within(list).queryByText('Checkout errors')).toBeNull()
  })

  it('sends the saved fields, never an edit made on the page', async () => {
    seedLakeWorld()
    const puts = recordPuts()
    await renderRoute(CHECKOUT)
    await table()

    // Typed and put back: the page has nothing unsaved again.
    await userEvent.clear(input('common/done'))
    await userEvent.type(input('common/done'), 'done')

    const dialog = await openEditTitle()
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Title' }), '!')
    await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.saveTitle }))

    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].body).toMatchObject({ content: STORED, title: 'Checkout errors!' })
  })

  it('is unavailable while a field edit is unsaved, and says why', async () => {
    seedLakeWorld()
    const puts = recordPuts()
    await renderRoute(CHECKOUT)
    await table()

    await userEvent.type(input('common/done'), 'Label')
    await userEvent.click(screen.getByRole('button', { name: copy.lakes.lakeActions }))
    const item = await screen.findByRole('menuitem', { name: copy.lakes.editTitle })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(item).toHaveAccessibleDescription(copy.lakes.editTitleBlocked)

    await userEvent.click(item)
    expect(screen.queryByRole('dialog', { name: copy.lakes.editTitle })).toBeNull()
    expect(puts).toEqual([])
    // The edit is still there.
    expect(input('common/done')).toHaveValue('doneLabel')
  })

  it('cleared, leaves the page without a description', async () => {
    seedLakeWorld()
    const puts = recordPuts()
    await renderRoute(CHECKOUT)
    await table()
    expect(screen.getByText('Checkout errors')).toBeInTheDocument()

    const dialog = await openEditTitle()
    await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Title' }))
    await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.saveTitle }))

    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].body).toMatchObject({ title: null })
    await waitFor(() => expect(screen.queryByText('Checkout errors')).toBeNull())
    expect(screen.getByRole('heading', { level: 1, name: 'checkout-errors' })).toBeInTheDocument()
  })

  it('says a lake somebody saved since is a conflict, as a field save does', async () => {
    seedLakeWorld()
    const puts = recordPuts()
    await renderRoute(CHECKOUT)
    await table()
    const theirs = { done: { $ref: 'common/done' } }
    const row = state.documents.get(LAKE_ID)!
    state.documents.set(LAKE_ID, { ...row, content: theirs, contentHash: hash(theirs) })

    const dialog = await openEditTitle()
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Title' }), '!')
    await userEvent.click(within(dialog).getByRole('button', { name: copy.lakes.saveTitle }))

    // Closed, so the banner behind it — and its way out — can be reached.
    expect(await screen.findByText(copy.lakes.conflictTitle)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: copy.lakes.editTitle })).toBeNull()
    expect(puts).toHaveLength(1)
    expect(state.documents.get(LAKE_ID)?.title).toBe('Checkout errors')
  })
})
