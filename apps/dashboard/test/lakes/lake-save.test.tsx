import { describe, expect, it, onTestFinished } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { http, HttpResponse } from 'msw'
import { copy } from '@/lib/copy'
import { hash } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { renderRoute } from '../render'

const CHECKOUT = '/p/acme/lakes/checkout-errors'
const ONE = '/api/v1/projects/:project/envs/:env/documents/*'
const LAKE_ID = documentId('_lakes/checkout-errors', 'en-US')
const PANEL = 'Resolve the conflict'
const BROKE = 'The document store is unreachable.'

const table = () => screen.findByRole('table', { name: 'Fields' })
const input = (key: string) => screen.getByRole('textbox', { name: copy.lakes.fieldInput(key) })
const saveButton = () => screen.getByRole('button', { name: 'Save' })
const panel = () => screen.getByRole('region', { name: PANEL })

async function retype(key: string, name: string) {
  await userEvent.clear(input(key))
  await userEvent.type(input(key), name)
}

/** Every save and every fields read, off the wire. */
function recordTraffic() {
  const traffic = { puts: [] as { url: string; ifMatch: string | null; body: unknown }[], reads: 0 }
  const record = async ({ request }: { request: Request }) => {
    if (request.method === 'GET' && request.url.includes('/fields')) traffic.reads += 1
    if (request.method !== 'PUT') return
    const body: unknown = await request.clone().json()
    traffic.puts.push({ url: request.url, ifMatch: request.headers.get('If-Match'), body })
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return traffic
}

/** Somebody else's save of the lake, landed before this page's own. */
function theirsLanded(content: Record<string, unknown>) {
  const row = state.documents.get(LAKE_ID)!
  state.documents.set(LAKE_ID, {
    ...row,
    version: (row.version ?? 1) + 1,
    content,
    contentHash: hash(content),
  })
}

/** The result editor's text replaced, at the level jsdom can reach (see document-conflict). */
function retypeResult(text: string) {
  const view = EditorView.findFromDOM(panel().querySelector('.cm-editor') as HTMLElement)
  act(() => {
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

const STORED = {
  done: { $ref: 'common/done' },
  cardDeclined: { $ref: 'errors/card-declined' },
  expired: { $ref: 'errors/expired' },
  retry: { $ref: 'errors/retry' },
}

describe('saving a data lake', () => {
  it('saves the field map as a new version, conditionally', async () => {
    seedLakeWorld()
    const loaded = state.documents.get(LAKE_ID)!.contentHash
    const traffic = recordTraffic()
    await renderRoute(CHECKOUT)
    await table()
    await waitFor(() => expect(traffic.reads).toBe(1))

    await retype('errors/card-declined', 'declined')
    await userEvent.click(screen.getByRole('button', { name: copy.lakes.rowActions('expired') }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.lakes.removeField }))
    await userEvent.click(saveButton())

    await waitFor(() => expect(traffic.puts).toHaveLength(1))
    const [put] = traffic.puts
    expect(put.url).toMatch(/\/envs\/main\/documents\/_lakes\/checkout-errors\?locale=en-US$/)
    expect(put.ifMatch).toBe(`W/"${loaded}"`)
    const body = put.body as { content: Record<string, unknown>; title: string; type: string }
    expect(body.type).toBe('json')
    expect(body.title).toBe('Checkout errors')
    expect(Object.keys(body.content)).toEqual(['done', 'declined', 'retry'])
    expect(body.content).toEqual({
      done: { $ref: 'common/done' },
      declined: { $ref: 'errors/card-declined' },
      retry: { $ref: 'errors/retry' },
    })

    await waitFor(() => expect(saveButton()).toHaveAttribute('aria-disabled', 'true'))
    await waitFor(() => expect(traffic.reads).toBeGreaterThan(1))
    expect(input('errors/card-declined')).toHaveValue('declined')
  })

  it('says a save landed, until the next edit', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()

    await retype('errors/card-declined', 'declined')
    expect(screen.queryByRole('status')).toBeNull()
    await userEvent.click(saveButton())

    // Polite, as the editor's is: news, not an interruption.
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(copy.lakes.saved)
    expect(input('errors/card-declined')).toHaveValue('declined')

    await userEvent.type(input('errors/card-declined'), 'X')
    expect(screen.queryByText(copy.lakes.saved)).toBeNull()
  })

  it('stays on screen, edits and all, when the read after a save fails', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()
    let failed = 0
    server.use(
      http.get(ONE, ({ request }) => {
        if (!new URL(request.url).pathname.endsWith('/_lakes/checkout-errors')) return undefined
        failed += 1
        return HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })
      }),
    )

    await retype('errors/card-declined', 'declined')
    await userEvent.click(saveButton())
    // The page's own refetch, after the save landed, is the read that fails.
    await waitFor(() => expect(failed).toBeGreaterThan(0))
    await retype('common/done', 'finished')

    expect(screen.queryByText(BROKE)).toBeNull()
    expect(await table()).toBeInTheDocument()
    expect(input('errors/card-declined')).toHaveValue('declined')
    expect(input('common/done')).toHaveValue('finished')
    expect(saveButton()).not.toHaveAttribute('aria-disabled')
  })

  it('puts a 422 about one field under that field', async () => {
    seedLakeWorld()
    server.use(
      http.put(ONE, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: {
              'content.cardDeclined': 'Points at a schema.',
              content: 'A data lake holds at most 1000 fields.',
            },
          },
          { status: 422 },
        ),
      ),
    )
    await renderRoute(CHECKOUT)
    await table()

    await userEvent.click(screen.getByRole('button', { name: copy.lakes.rowActions('expired') }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.lakes.removeField }))
    await userEvent.click(saveButton())

    // Review Focus 3: under the row's input, not only in a banner.
    await waitFor(() =>
      expect(input('errors/card-declined')).toHaveAccessibleDescription('Points at a schema.'),
    )
    expect(input('errors/card-declined')).toHaveAttribute('aria-invalid', 'true')
    // Any other path goes to the banner, led by its path.
    expect(
      screen.getByText('content: A data lake holds at most 1000 fields.', { exact: false }),
    ).toBeInTheDocument()
    expect(screen.queryByText('cardDeclined: Points at a schema.', { exact: false })).toBeNull()
    expect(screen.getByText(copy.lakes.couldNotSave)).toBeInTheDocument()
  })

  it('offers Compare and resolve or Reload when someone else saved first', async () => {
    seedLakeWorld()
    const traffic = recordTraffic()
    await renderRoute(CHECKOUT)
    await table()
    const theirs = { ...STORED, extra: { $ref: 'common/done' } }
    theirsLanded(theirs)

    await retype('errors/card-declined', 'declined')
    await userEvent.click(saveButton())

    expect(await screen.findByText(copy.lakes.conflictTitle)).toBeInTheDocument()
    expect(screen.getByText(copy.lakes.conflictBody)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Compare and resolve' }))
    await screen.findByRole('region', { name: PANEL })
    const their = await within(panel()).findByRole('list', { name: 'Their changes' })
    expect(their).toHaveTextContent('"extra"')
    expect(within(panel()).getByRole('list', { name: 'Your changes' })).toHaveTextContent(
      '"declined"',
    )

    await within(panel()).findByRole('textbox', { name: 'Result' })
    retypeResult(
      JSON.stringify({
        done: { $ref: 'common/done' },
        declined: { $ref: 'errors/card-declined' },
        expired: { $ref: 'errors/expired' },
        retry: { $ref: 'errors/retry' },
        extra: { $ref: 'common/done' },
      }),
    )
    const resolve = within(panel()).getByRole('button', { name: 'Save resolved version' })
    await waitFor(() => expect(resolve).toBeEnabled())
    await userEvent.click(resolve)

    await waitFor(() => expect(screen.queryByRole('region', { name: PANEL })).toBeNull())
    expect(traffic.puts.at(-1)?.ifMatch).toBe(`W/"${hash(theirs)}"`)
    expect(screen.queryByText(copy.lakes.conflictTitle)).toBeNull()
    expect(
      screen
        .getAllByRole('textbox', { name: /^Field name for / })
        .map((box) => (box as HTMLInputElement).value),
    ).toEqual(['done', 'declined', 'expired', 'retry', 'extra'])
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('asks before Reload throws unsaved edits away, and then shows theirs', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()
    theirsLanded({ ...STORED, extra: { $ref: 'common/done' } })

    await retype('errors/card-declined', 'declined')
    await userEvent.click(saveButton())
    await screen.findByText(copy.lakes.conflictTitle)

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    const dialog = await screen.findByRole('dialog', { name: 'Discard your changes?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard and reload' }))

    await waitFor(() => expect(screen.queryByText(copy.lakes.conflictTitle)).toBeNull())
    expect(input('errors/card-declined')).toHaveValue('cardDeclined')
    expect(
      screen
        .getAllByRole('textbox', { name: /^Field name for / })
        .map((box) => (box as HTMLInputElement).value),
    ).toEqual(['done', 'cardDeclined', 'expired', 'retry', 'extra'])
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('says a Reload that could not read the lake, and keeps the edits', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()
    theirsLanded({ ...STORED, extra: { $ref: 'common/done' } })

    await retype('errors/card-declined', 'declined')
    await userEvent.click(saveButton())
    await screen.findByText(copy.lakes.conflictTitle)

    server.use(
      http.get(ONE, ({ request }) =>
        new URL(request.url).pathname.endsWith('/_lakes/checkout-errors')
          ? HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })
          : undefined,
      ),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    const dialog = await screen.findByRole('dialog', { name: 'Discard your changes?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard and reload' }))

    expect(await screen.findByText(BROKE)).toBeInTheDocument()
    // A read that failed, under a title that says so — not "Could not save".
    expect(screen.getByText(copy.lakes.couldNotReload)).toBeInTheDocument()
    expect(screen.queryByText(copy.lakes.couldNotSave)).toBeNull()
    expect(input('errors/card-declined')).toHaveValue('declined')
    expect(saveButton()).not.toHaveAttribute('aria-disabled')
  })
})
