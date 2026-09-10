import { beforeEach, describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { fx } from '../msw/fixtures'

const FOLDER_ONLY = 'Folder docs/ accepts changes only from the CLI.'

beforeEach(() => {
  const index = fx.documentView({
    key: 'docs/_index',
    content: { title: 'Documentation', defaultType: 'md' },
  })
  state.documents.set(documentId(index.key, index.locale), index)
})

/** Opens the dialog from the folder in view, and hands back its key input. */
async function openDialog(path = '/p/acme/docs?prefix=docs%2F') {
  const rendered = await renderRoute(path)
  await userEvent.click(await screen.findByRole('button', { name: 'New document' }))
  return { ...rendered, key: await screen.findByLabelText('Key') }
}

describe('creating a document', () => {
  it('starts from the folder in view and the folder’s own default type', async () => {
    const { key } = await openDialog()

    // The key begins where the person is standing; they type the rest.
    expect(key).toHaveValue('docs/')
    // `docs/_index` says `defaultType: 'md'`, so Markdown is preselected.
    expect(screen.getByRole('radio', { name: 'Markdown' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Structured' })).not.toBeChecked()
    expect(screen.getByLabelText('Locale')).toHaveTextContent('en')
  })

  it('creates the document with an empty body of the right shape, and opens it', async () => {
    const { router, key } = await openDialog()
    await userEvent.type(key, 'getting-started')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/p/acme/docs/docs/getting-started'),
    )
    // `toMatchObject`: the docs layout still applies its own `prefix` default.
    expect(router.state.location.search).toMatchObject({ locale: 'en' })

    const created = state.documents.get(documentId('docs/getting-started', 'en'))
    expect(created).toMatchObject({ type: 'md', content: '' })
  })

  it('sends {} rather than an empty string for a structured document', async () => {
    const { key } = await openDialog()
    await userEvent.type(key, 'settings')
    await userEvent.click(screen.getByRole('radio', { name: 'Structured' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() =>
      expect(state.documents.get(documentId('docs/settings', 'en'))).toMatchObject({
        type: 'json',
        content: {},
      }),
    )
  })

  it('says how a key may be spelled, under the key, without asking the server', async () => {
    const { key } = await openDialog()
    await userEvent.clear(key)
    await userEvent.type(key, 'Docs/X')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() => expect(key).toHaveAccessibleDescription(/lowercase letters/))
    expect(state.documents.has(documentId('Docs/X', 'en'))).toBe(false)
  })

  it('refuses a key that is already taken, without asking the server', async () => {
    const seen: string[] = []
    const watch = ({ request }: { request: Request }) => {
      if (request.method !== 'GET') seen.push(`${request.method} ${new URL(request.url).pathname}`)
    }
    server.events.on('request:start', watch)

    const { key, queryClient } = await openDialog()
    // The listing the check reads has to have landed before "no PUT" means
    // anything: an unanswered listing knows of no keys and would refuse none.
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))
    await userEvent.type(key, 'intro')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() => expect(key).toHaveAccessibleDescription(/already exists/))
    // The API's `PUT` is an upsert, so the request that would have "created"
    // this document would in fact have blanked the one that is there.
    expect(seen).toEqual([])
    expect(state.documents.get(documentId('docs/intro', 'en'))).toMatchObject({
      content: '# Intro',
      version: 2,
    })
    server.events.removeListener('request:start', watch)
  })

  it('counts a key taken whichever locale holds it', async () => {
    const { key, queryClient } = await openDialog()
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))
    await userEvent.clear(key)
    await userEvent.type(key, 'landing/hero')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    // `landing/hero` exists in en and de; the dialog is offering to create it
    // in en, and the en copy is exactly what the upsert would have blanked.
    await waitFor(() => expect(key).toHaveAccessibleDescription(/already exists/))
  })

  it('shows a folder policy refusal in the dialog, in the API’s own words', async () => {
    server.use(
      http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
        HttpResponse.json({ error: 'forbidden', message: FOLDER_ONLY }, { status: 403 }),
      ),
    )
    const { key } = await openDialog()
    await userEvent.type(key, 'from-the-dashboard')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    // In the dialog rather than behind it: the decision is being made here.
    const banner = await screen.findByTestId('form-banner')
    expect(banner).toHaveTextContent(FOLDER_ONLY)
    expect(screen.getByRole('dialog')).toContainElement(banner)
  })
})
