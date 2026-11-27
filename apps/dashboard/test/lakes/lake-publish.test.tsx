import { describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { copy } from '@/lib/copy'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { renderRoute } from '../render'

const CHECKOUT = '/p/acme/lakes/checkout-errors'
const FIELDS = '/api/v1/projects/:project/envs/:env/lakes/:name/fields'
const RETRY_ID = documentId('errors/retry', 'en-US')
const BUTTONS = '/p/acme/lakes/common-buttons'

const table = () => screen.findByRole('table', { name: 'Fields' })
const input = (key: string) => screen.getByRole('textbox', { name: copy.lakes.fieldInput(key) })
const publishButton = () => screen.getByRole('button', { name: 'Publish' })

/** Every publish and unpublish the page sends, with the targets it named. */
function recordPublishing() {
  const sent: { path: string; body: unknown }[] = []
  const record = async ({ request }: { request: Request }) => {
    if (request.method !== 'POST') return
    const path = new URL(request.url).pathname
    if (!/\/(un)?publish$/.test(path)) return
    sent.push({ path, body: await request.clone().json() })
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return sent
}

async function openPublish() {
  await userEvent.click(publishButton())
  return screen.findByRole('dialog', { name: copy.lakes.publishTitle })
}

describe('publishing a data lake', () => {
  it('lists the fields that will be empty before publishing', async () => {
    seedLakeWorld()
    const sent = recordPublishing()
    await renderRoute(CHECKOUT)
    await table()

    const dialog = await openPublish()
    expect(
      await within(dialog).findByText('2 fields will be empty in some or all locales:'),
    ).toBeInTheDocument()
    const items = within(dialog)
      .getAllByRole('listitem')
      .map((item) => item.textContent)
    expect(items).toEqual([
      'expired — errors/expired, no such copy',
      'retry — errors/retry, not published in en-US, the default locale',
    ])
    expect(within(dialog).getByText(copy.lakes.emptyFix)).toBeInTheDocument()
    // A lake has no translations, so no locale "gets this version too".
    await within(dialog).findByText('Version 2 goes live for readers.')
    expect(within(dialog).queryByText(/Readers in/)).toBeNull()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sent).toEqual([
      {
        path: '/api/v1/projects/acme/envs/main/publish',
        body: { documents: [{ key: '_lakes/checkout-errors', locale: 'en-US', version: 2 }] },
      },
    ])
    expect(await screen.findByText('Published')).toBeInTheDocument()
  })

  it('says which locales a copy published only outside the default locale is served in', async () => {
    seedLakeWorld()
    state.documents.set(
      documentId('errors/retry', 'de-DE'),
      fx.documentView({
        key: 'errors/retry',
        locale: 'de-DE',
        type: 'text',
        title: 'Retry',
        content: 'Erneut versuchen',
        publishedVersion: 1,
      }),
    )
    await renderRoute(CHECKOUT)
    await table()

    const dialog = await openPublish()
    expect(
      await within(dialog).findByText('2 fields will be empty in some or all locales:'),
    ).toBeInTheDocument()
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'expired — errors/expired, no such copy',
      'retry — errors/retry, published only in de-DE; empty in every other locale',
    ])
  })

  it('asks again which copies are published when the confirmation opens', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()
    // The fields read has answered: the table shows retry as a draft.
    await waitFor(() =>
      expect(
        screen.getByRole('listitem', { name: 'en-US: draft, not published' }),
      ).toBeInTheDocument(),
    )
    // Published in another tab after the page loaded.
    state.documents.set(RETRY_ID, { ...state.documents.get(RETRY_ID)!, publishedVersion: 1 })

    const dialog = await openPublish()
    expect(
      await within(dialog).findByText('1 field will be empty in some or all locales:'),
    ).toBeInTheDocument()
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['expired — errors/expired, no such copy'])
  })

  it('says it is still checking while the fields read is in flight, and lets Publish through', async () => {
    seedLakeWorld()
    server.use(http.get(FIELDS, () => delay('infinite') as never))
    await renderRoute(CHECKOUT)
    await table()

    const dialog = await openPublish()
    expect(await within(dialog).findByText(copy.lakes.checkingCopies)).toBeInTheDocument()
    await within(dialog).findByText('Version 2 goes live for readers.')
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeEnabled(),
    )
  })

  it('says it could not check when the fields read failed, and lets Publish through', async () => {
    seedLakeWorld()
    server.use(
      http.get(FIELDS, () =>
        HttpResponse.json({ error: 'internal', message: 'Unreachable.' }, { status: 500 }),
      ),
    )
    await renderRoute(CHECKOUT)
    await table()

    const dialog = await openPublish()
    expect(await within(dialog).findByText(copy.lakes.couldNotCheck)).toBeInTheDocument()
    await within(dialog).findByText('Version 2 goes live for readers.')
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeEnabled(),
    )
    expect(within(dialog).queryByText(/will be empty in/)).toBeNull()
  })

  it('says nothing about empty fields when every copy is published', async () => {
    seedLakeWorld()
    await renderRoute(BUTTONS)
    await table()

    const dialog = await openPublish()
    await within(dialog).findByText(/goes live for readers|already live/)
    // The fields read is what the notice waits on; once the table has values
    // it has answered.
    await waitFor(() => expect(within(dialog).queryByText(copy.lakes.checkingCopies)).toBeNull())
    expect(within(dialog).queryByText(/will be empty in/)).toBeNull()
  })

  it('is not offered while the draft has unsaved edits', async () => {
    seedLakeWorld()
    await renderRoute(CHECKOUT)
    await table()

    await userEvent.clear(input('common/done'))
    await userEvent.type(input('common/done'), 'finished')

    expect(publishButton()).toHaveAccessibleDescription('Save first')
    await userEvent.click(publishButton())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('unpublishes from the publishing menu', async () => {
    seedLakeWorld()
    const sent = recordPublishing()
    await renderRoute(BUTTONS)
    await table()

    await userEvent.click(screen.getByRole('button', { name: 'Publishing actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unpublish' }))
    const dialog = await screen.findByRole('dialog', { name: copy.lakes.unpublishTitle })
    expect(dialog).toHaveTextContent('Unpublish this data lake?')
    expect(dialog).toHaveTextContent(
      'Sites loading it get a 404 from then on. Its copies stay published.',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpublish' }))

    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: '/api/v1/projects/acme/envs/main/unpublish',
          body: { documents: [{ key: '_lakes/common-buttons', locale: 'en-US' }] },
        },
      ]),
    )
  })
})
