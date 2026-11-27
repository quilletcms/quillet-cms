import { describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http } from 'msw'
import { useTakenLakeNames } from '@/api/hooks/lakes'
import { NewLakeButton } from '@/components/lakes/new-lake-dialog'
import { copy } from '@/lib/copy'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { renderRoute, renderWithRouter } from '../render'

const DOCUMENTS = '/api/v1/projects/:project/envs/:env/documents'

interface RecordedPut {
  key: string
  locale: string | null
  body: unknown
}

/** Every document PUT, off the wire: the key, the locale and the body sent. */
function recordPuts(): RecordedPut[] {
  const puts: RecordedPut[] = []
  const record = async ({ request }: { request: Request }) => {
    if (request.method !== 'PUT') return
    const url = new URL(request.url)
    const match = url.pathname.match(/\/envs\/[^/]+\/documents\/(.+)$/)
    if (!match) return
    puts.push({
      key: decodeURIComponent(match[1]),
      locale: url.searchParams.get('locale'),
      body: await request.clone().json(),
    })
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return puts
}

/** Every request for one lake's document, in order: method and locale. */
function recordCalls(key: string): string[] {
  const calls: string[] = []
  const record = ({ request }: { request: Request }) => {
    const url = new URL(request.url)
    if (url.pathname.endsWith(`/documents/${key}`)) {
      calls.push(`${request.method} ${url.searchParams.get('locale')}`)
    }
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return calls
}

/** The list with the dialog open over it. */
async function openDialog() {
  seedLakeWorld()
  const user = userEvent.setup()
  const rendered = await renderRoute('/p/acme/lakes')
  await screen.findByRole('table', { name: 'Data lakes' })
  await user.click(screen.getByRole('button', { name: 'New data lake' }))
  return { user, ...rendered, dialog: await screen.findByRole('dialog', { name: 'New data lake' }) }
}

describe('New data lake', () => {
  it('creates an empty draft lake and opens it', async () => {
    const puts = recordPuts()
    const calls = recordCalls('_lakes/faq-labels')
    const { user, router, dialog } = await openDialog()
    expect(dialog).toHaveAccessibleDescription(copy.lakes.newLakeDescription)

    await user.type(within(dialog).getByLabelText('Name'), 'faq-labels')
    await user.type(within(dialog).getByLabelText('Title'), 'FAQ labels')
    await user.click(within(dialog).getByRole('button', { name: 'Create data lake' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/lakes/faq-labels'))
    expect(puts).toEqual([
      {
        key: '_lakes/faq-labels',
        locale: 'en-US',
        body: { type: 'json', content: {}, title: 'FAQ labels', message: 'Created' },
      },
    ])
    // Read fresh first, in the default locale — the 404 that let it go ahead.
    expect(calls.slice(0, 2)).toEqual(['GET en-US', 'PUT en-US'])
  })

  it('refuses a name somebody took after the list loaded, and sends nothing', async () => {
    const puts = recordPuts()
    const { user, dialog } = await openDialog()
    // Created in another tab, after this page's listing answered.
    const theirs = fx.documentView({
      key: '_lakes/faq-labels',
      title: 'Theirs',
      content: { done: { $ref: 'common/done' } },
    })
    state.documents.set(documentId(theirs.key, theirs.locale), theirs)

    const name = within(dialog).getByLabelText('Name')
    await user.type(name, 'faq-labels')
    await user.click(within(dialog).getByRole('button', { name: 'Create data lake' }))

    await waitFor(() =>
      expect(name).toHaveAccessibleDescription(new RegExp(escape(copy.lakes.lakeNameTaken))),
    )
    expect(puts).toEqual([])
    expect(screen.getByRole('dialog', { name: 'New data lake' })).toBeInTheDocument()
    expect(state.documents.get(documentId(theirs.key, theirs.locale))?.content).toEqual({
      done: { $ref: 'common/done' },
    })
  })

  it('asks for the listing again as it opens', async () => {
    seedLakeWorld()
    const user = userEvent.setup()
    let listings = 0
    const record = ({ request }: { request: Request }) => {
      const url = new URL(request.url)
      if (request.method === 'GET' && url.pathname.endsWith('/documents')) listings += 1
    }
    server.events.on('request:start', record)
    onTestFinished(() => server.events.removeListener('request:start', record))
    await renderRoute('/p/acme/lakes')
    await screen.findByRole('table', { name: 'Data lakes' })
    const before = listings

    await user.click(screen.getByRole('button', { name: 'New data lake' }))
    await screen.findByRole('dialog', { name: 'New data lake' })
    await waitFor(() => expect(listings).toBeGreaterThan(before))
  })

  it('refuses a name outside the segment grammar, as typed', async () => {
    const puts = recordPuts()
    const { user, dialog } = await openDialog()

    const name = within(dialog).getByLabelText('Name')
    await user.type(name, 'Checkout Errors')
    await user.click(within(dialog).getByRole('button', { name: 'Create data lake' }))

    await waitFor(() =>
      expect(name).toHaveAccessibleDescription(new RegExp(escape(copy.lakes.lakeName))),
    )
    expect(puts).toEqual([])
  })

  it('refuses a name already taken', async () => {
    const puts = recordPuts()
    const { user, dialog } = await openDialog()

    const name = within(dialog).getByLabelText('Name')
    await user.type(name, 'checkout-errors')
    await user.click(within(dialog).getByRole('button', { name: 'Create data lake' }))

    await waitFor(() =>
      expect(name).toHaveAccessibleDescription(new RegExp(escape(copy.lakes.lakeNameTaken))),
    )
    expect(puts).toEqual([])
  })

  it('will not submit before it knows which names are taken', async () => {
    // The page only draws the button once the listing has answered, so the
    // button is mounted on its own here, fed by the same listing — held.
    server.use(http.get(DOCUMENTS, () => delay('infinite') as never))
    function Harness() {
      const { taken, ready } = useTakenLakeNames(fx.project.slug, 'main')
      return (
        <NewLakeButton
          project={fx.project}
          env="main"
          urlEnv={undefined}
          taken={taken}
          ready={ready}
          refresh={() => undefined}
        />
      )
    }
    const puts = recordPuts()
    const user = userEvent.setup()
    await renderWithRouter(<Harness />, '/p/acme/lakes')

    await user.click(screen.getByRole('button', { name: 'New data lake' }))
    const dialog = await screen.findByRole('dialog', { name: 'New data lake' })
    await user.type(within(dialog).getByLabelText('Name'), 'faq-labels')
    expect(within(dialog).getByRole('button', { name: 'Create data lake' })).toBeDisabled()

    // Enter is the other way to submit, and must not get round the button.
    await user.type(within(dialog).getByLabelText('Name'), '{Enter}')
    expect(puts).toEqual([])
    expect(screen.getByRole('dialog', { name: 'New data lake' })).toBeInTheDocument()
  })
})

/** A sentence as a pattern that matches it literally. */
function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
