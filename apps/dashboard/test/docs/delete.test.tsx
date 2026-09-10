import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'

const BROKE = 'The document store is unreachable.'

async function openDialog() {
  const rendered = await renderRoute('/p/acme/docs?prefix=landing%2F')
  await userEvent.click(await screen.findByRole('button', { name: 'Delete landing/hero' }))
  return { ...rendered, dialog: await screen.findByRole('dialog') }
}

describe('deleting a document', () => {
  it('names the key, warns that every locale goes, and stays on the folder', async () => {
    const { router, dialog } = await openDialog()
    expect(dialog).toHaveTextContent('landing/hero')
    expect(dialog).toHaveTextContent('Every locale goes: de, en.')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete document' }))

    await waitFor(() => expect(screen.queryByRole('treeitem', { name: /hero/ })).toBeNull())
    expect(state.documents.has(documentId('landing/hero', 'en'))).toBe(false)
    expect(state.documents.has(documentId('landing/hero', 'de'))).toBe(false)
    // Deleting a document is not leaving the folder it was in.
    expect(router.state.location.pathname).toBe('/p/acme/docs')
  })

  it('stays open and says how far it got when a locale will not go', async () => {
    server.use(
      http.delete('/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
        if (new URL(request.url).searchParams.get('locale') !== 'en') return undefined
        return HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })
      }),
    )
    const { dialog } = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete document' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      `${BROKE} de was deleted; the rest is still there.`,
    )
    expect(state.documents.has(documentId('landing/hero', 'en'))).toBe(true)
  })
})
