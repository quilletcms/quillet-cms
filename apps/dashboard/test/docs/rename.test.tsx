import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { chooseRowAction } from './row-actions'
import { KEY_TAKEN_MESSAGE, KEYS_UNCHECKED_MESSAGE } from '@/lib/key'

const BROKE = 'The document store is unreachable.'

const LIST = '/api/v1/projects/:project/envs/:env/documents'

/**
 * Breaks the dialog's own listing — every key in the environment — and not the
 * tree's. The tree asks for one folder (`?prefix=`), the guard asks for all of
 * it, so breaking the second leaves the row the dialog opens from on screen.
 */
function whenTheKeyListingIs(respond: () => Promise<Response | undefined> | Response | undefined) {
  server.use(
    http.get(LIST, ({ request }) =>
      new URL(request.url).searchParams.get('prefix') ? undefined : respond(),
    ),
  )
}

/** Every write this rename made, in the order it made them. */
let calls: string[] = []

function record({ request }: { request: Request }) {
  const url = new URL(request.url)
  if (!url.pathname.includes('/documents/landing/hero')) return
  calls.push(`${request.method} ${url.pathname.split('/documents/')[1]}?${url.searchParams}`)
}

beforeEach(() => {
  calls = []
  server.events.on('request:start', record)
})

afterEach(() => server.events.removeListener('request:start', record))

/**
 * Opens the rename dialog on the component `hero`, from the Schemas section.
 *
 * For the two tests that break the key listing. The other sections read that
 * same listing — the whole environment — so with it broken they have no rows
 * to rename; Schemas reads `_schemas/` alone, and its rows are still there.
 */
async function openSchemaDialog() {
  await renderRoute('/p/acme/content')
  await chooseRowAction('hero', 'Rename (F2)', 'Schemas')
}

/** Opens the rename dialog on `landing/hero`, which exists in en-US and de-DE. */
async function openDialog() {
  const rendered = await renderRoute('/p/acme/content?prefix=landing%2F')
  await chooseRowAction('hero', 'Rename (F2)', 'Component instances')
  return { ...rendered, field: await screen.findByLabelText('New key') }
}

/**
 * The same, waiting for the key listing to land.
 *
 * Every test that expects a submit to go through has to: the button is disabled
 * until the duplicate-key guard has something to check against.
 */
async function openReadyDialog() {
  const rendered = await openDialog()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Rename' })).toBeEnabled())
  return rendered
}

describe('renaming a document', () => {
  it('says it is a copy and a delete, naming both keys', async () => {
    const { field } = await openReadyDialog()
    await userEvent.clear(field)
    await userEvent.type(field, 'landing/hero-2')

    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Renaming creates landing/hero-2 with the current content of every locale and deletes ' +
        'landing/hero. Version history stays with the old key and is not carried over.',
    )
  })

  it('copies then deletes, one locale at a time, and opens the new key', async () => {
    const { router, field } = await openReadyDialog()
    await userEvent.clear(field)
    await userEvent.type(field, 'landing/hero-2')
    calls = []
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/p/acme/content/landing/hero-2'),
    )

    // Read, write, remove — per locale, in that order, never interleaved.
    expect(calls.slice(0, 6)).toEqual([
      'GET landing/hero?locale=de-DE',
      'PUT landing/hero-2?locale=de-DE',
      'DELETE landing/hero?locale=de-DE',
      'GET landing/hero?locale=en-US',
      'PUT landing/hero-2?locale=en-US',
      'DELETE landing/hero?locale=en-US',
    ])
    // And then the editor reads the new key, because that is where a rename
    // lands: the document you were looking at, under the name you gave it.
    await waitFor(() => expect(calls).toContain('GET landing/hero-2?locale=en-US'))

    expect(state.documents.has(documentId('landing/hero', 'en-US'))).toBe(false)
    expect(state.documents.get(documentId('landing/hero-2', 'de-DE'))).toMatchObject({
      title: 'Held',
      content: { title: 'Hallo' },
    })
    // The new key's first version says where it came from.
    expect(state.versions.get(documentId('landing/hero-2', 'en-US'))?.[0]).toMatchObject({
      message: 'Renamed from landing/hero',
    })
  })

  it('reports which locales moved when it fails halfway', async () => {
    server.use(
      http.delete('/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
        // `undefined` falls through to the real handler, so `de-DE` still moves.
        if (new URL(request.url).searchParams.get('locale') !== 'en-US') return undefined
        return HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })
      }),
    )
    const { field } = await openReadyDialog()
    await userEvent.clear(field)
    await userEvent.type(field, 'landing/hero-2')
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))

    const banner = await screen.findByTestId('form-banner')
    expect(banner).toHaveTextContent(
      `${BROKE} de-DE moved to the new key; the rest are still under landing/hero, so both keys now exist.`,
    )
    // And it is true: both keys exist, which is exactly what the sentence says.
    expect(state.documents.has(documentId('landing/hero-2', 'de-DE'))).toBe(true)
    expect(state.documents.has(documentId('landing/hero', 'de-DE'))).toBe(false)
    expect(state.documents.has(documentId('landing/hero', 'en-US'))).toBe(true)
    expect(within(screen.getByRole('dialog')).getByTestId('form-banner')).toBeInTheDocument()
  })

  it('refuses a key another document already has, without asking the server', async () => {
    const promo = fx.documentView({ key: 'landing/promo', title: 'Promo', content: { a: 1 } })
    state.documents.set(documentId(promo.key, promo.locale), promo)

    // The listing the check reads has to have landed before "no request" means
    // anything: an unanswered listing knows of no keys and would refuse none.
    const { field } = await openReadyDialog()
    await userEvent.clear(field)
    await userEvent.type(field, 'landing/promo')
    calls = []
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))

    await waitFor(() =>
      expect(field).toHaveAccessibleDescription(expect.stringContaining(KEY_TAKEN_MESSAGE)),
    )
    // Nothing was read, written or removed: a rename onto an occupied key would
    // have replaced that document's head and then deleted the one being moved.
    expect(calls).toEqual([])
    expect(state.documents.get(documentId('landing/promo', 'en-US'))).toMatchObject({
      title: 'Promo',
      content: { a: 1 },
    })
    expect(state.documents.has(documentId('landing/hero', 'en-US'))).toBe(true)
  })

  it('will not rename while it still does not know which keys are taken', async () => {
    whenTheKeyListingIs(() => delay('infinite') as never)
    await openSchemaDialog()

    // Disabled rather than optimistic: a rename that guesses wrong overwrites a
    // document's head and then deletes the one being moved.
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Rename' })).toBeDisabled()
    expect(within(dialog).getByRole('status')).toHaveTextContent('Checking existing keys')
  })

  it('says so and offers a retry when the key listing fails, and stays refused', async () => {
    // Broken until the test mends it: the sections beside this one read the
    // same listing and have asked before the dialog opens.
    let broken = true
    whenTheKeyListingIs(() =>
      broken
        ? HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })
        : undefined,
    )
    await openSchemaDialog()

    const dialog = await screen.findByRole('dialog')
    const banner = await within(dialog).findByRole('alert')
    expect(banner).toHaveTextContent(KEYS_UNCHECKED_MESSAGE)
    expect(within(dialog).getByRole('button', { name: 'Rename' })).toBeDisabled()
    expect(calls).toEqual([])

    broken = false
    await userEvent.click(within(banner).getByRole('button', { name: 'Try again' }))

    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Rename' })).toBeEnabled(),
    )
    expect(within(dialog).queryByRole('alert')).toBeNull()
  })

  it('does not re-read the whole environment on a second open', async () => {
    const listings: string[] = []
    const watch = ({ request }: { request: Request }) => {
      const url = new URL(request.url)
      if (url.pathname.endsWith('/documents')) listings.push(url.search)
    }
    server.events.on('request:start', watch)
    try {
      await openReadyDialog()
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      const before = listings.length

      // The whole environment was read a moment ago. An infinite query that
      // has gone stale refetches every page of it, so a second open would be
      // a second drain of the listing for nothing.
      await chooseRowAction('hero', 'Rename (F2)', 'Component instances')
      await waitFor(() => expect(screen.getByRole('button', { name: 'Rename' })).toBeEnabled())
      expect(listings.length).toBe(before)
    } finally {
      server.events.removeListener('request:start', watch)
    }
  })

  it('refuses the key it already has, without asking the server', async () => {
    const { field } = await openReadyDialog()
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))

    await waitFor(() =>
      expect(field).toHaveAccessibleDescription(/already the key of this document/),
    )
    expect(calls.filter((call) => call.startsWith('PUT'))).toEqual([])
  })
})

describe('renaming a document something points at', () => {
  /** A document pointing at `landing/hero`, which is the row being renamed. */
  function seedReferrer() {
    state.documents.set(
      documentId('pages/home', 'en-US'),
      fx.documentView({
        key: 'pages/home',
        title: null,
        content: { hero: { $ref: 'landing/hero' } },
      }),
    )
  }

  /** The references route, answering that nothing points anywhere. */
  function nothingIsReferenced() {
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/references/*', () =>
        HttpResponse.json({ usedBy: [] }),
      ),
    )
  }

  it('opens with the refusal in it, and will not submit', async () => {
    seedReferrer()
    await openDialog()

    expect(
      await screen.findByText(
        'This document is referenced by other documents; remove those references first. pages/home.',
      ),
    ).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled())
  })

  it('checks again before it copies anything, and never writes the new key', async () => {
    seedReferrer()
    // Stale on the way in and true on the way out: the count the dialog opened
    // with said nothing, and the reference appeared while it was open. This is
    // the case that used to leave two keys behind.
    let stale = true
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/references/*', () =>
        stale ? HttpResponse.json({ usedBy: [] }) : undefined,
      ),
    )
    const { field } = await openReadyDialog()
    stale = false

    await userEvent.clear(field)
    await userEvent.type(field, 'landing/hero-2')
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This document is referenced by other documents; remove those references first. pages/home.',
    )
    // Nothing was copied and nothing was deleted: the document is where it was,
    // and the new key was never written.
    expect(calls.filter((call) => call.startsWith('PUT'))).toEqual([])
    expect(state.documents.has(documentId('landing/hero', 'en-US'))).toBe(true)
    expect(state.documents.has(documentId('landing/hero-2', 'en-US'))).toBe(false)
  })

  it('names the referrers when the API refuses the move', async () => {
    seedReferrer()
    nothingIsReferenced()
    const { field } = await openReadyDialog()
    await userEvent.clear(field)
    await userEvent.type(field, 'landing/hero-2')
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This document is referenced by other documents; remove those references first. pages/home.',
    )
  })
})

describe('renaming a copy a data lake holds', () => {
  const IN_CHECKOUT =
    'This copy is in the data lake checkout-errors. Remove it from that data lake first.'

  /** Every PUT the page sends, by path, for the length of one test. */
  function recordPuts(): string[] {
    const puts: string[] = []
    const record = ({ request }: { request: Request }) => {
      if (request.method === 'PUT') puts.push(new URL(request.url).pathname)
    }
    server.events.on('request:start', record)
    onTestFinished(() => server.events.removeListener('request:start', record))
    return puts
  }

  /** The rename dialog on `errors/card-declined`, with the new key typed in. */
  async function attemptRename() {
    await renderRoute('/p/acme/content?prefix=errors%2F')
    await chooseRowAction('card-declined', 'Rename (F2)')
    const dialog = await screen.findByRole('dialog')
    const field = await within(dialog).findByLabelText('New key')
    await userEvent.clear(field)
    await userEvent.type(field, 'errors/declined')
    return dialog
  }

  it('refuses to rename a copy a lake holds, naming the lake', async () => {
    seedLakeWorld()
    const puts = recordPuts()
    const dialog = await attemptRename()

    // Refused before it is attempted: the button is taken away, and the
    // dialog says why in the sentence the API would answer with.
    const rename = within(dialog).getByRole('button', { name: 'Rename' })
    await waitFor(() => expect(rename).toBeDisabled())
    expect(await within(dialog).findByText(IN_CHECKOUT)).toBeInTheDocument()
    await userEvent.click(rename)
    await userEvent.keyboard('{Enter}')

    expect(puts.filter((path) => path.includes('errors/declined'))).toEqual([])
    expect(state.documents.has(documentId('errors/card-declined', 'en-US'))).toBe(true)
    expect(state.documents.has(documentId('errors/declined', 'en-US'))).toBe(false)
  })

  it('names the lake when its own check refuses the rename, and never writes the new key', async () => {
    seedLakeWorld()
    const puts = recordPuts()
    // Stale when the dialog opens, true when it asks again before copying.
    let stale = true
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/references/*', () =>
        stale ? HttpResponse.json({ usedBy: [] }) : undefined,
      ),
    )
    const dialog = await attemptRename()
    const rename = within(dialog).getByRole('button', { name: 'Rename' })
    await waitFor(() => expect(rename).toBeEnabled())
    stale = false
    await userEvent.click(rename)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(IN_CHECKOUT)
    expect(puts.filter((path) => path.includes('errors/declined'))).toEqual([])
    expect(state.documents.has(documentId('errors/card-declined', 'en-US'))).toBe(true)
  })
})
