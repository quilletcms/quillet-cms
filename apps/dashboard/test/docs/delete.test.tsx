import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { fx } from '../msw/fixtures'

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

/** A document that points at `landing/hero`, which is what the tree deletes. */
function seedReferrer() {
  state.documents.set(
    documentId('pages/home', 'en'),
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

describe('deleting a document something points at', () => {
  it('is refused before it is attempted, with the reason on the button', async () => {
    seedReferrer()
    await renderRoute('/p/acme/docs?prefix=landing%2F')
    const trigger = await screen.findByRole('button', { name: 'Delete landing/hero' })

    await waitFor(() => expect(trigger).toHaveAttribute('aria-disabled', 'true'))
    expect(trigger).toHaveAttribute('aria-description', 'Used by 1 document')
    expect(trigger).toHaveAttribute('title', 'Used by 1 document')

    await userEvent.click(trigger)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('stays available while the referrers are still being counted', async () => {
    seedReferrer()
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/references/*', async () => {
        await delay(60)
        return undefined
      }),
    )
    await renderRoute('/p/acme/docs?prefix=landing%2F')

    // The API is the real gate, so a count that has not arrived is not a
    // reason to take the action away.
    const trigger = await screen.findByRole('button', { name: 'Delete landing/hero' })
    expect(trigger).not.toHaveAttribute('aria-disabled')
    await userEvent.click(trigger)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('names the referrers when the API refuses, and stays open', async () => {
    seedReferrer()
    nothingIsReferenced()
    const { dialog } = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete document' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This document is referenced by other documents; remove those references first. pages/home.',
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(state.documents.has(documentId('landing/hero', 'en'))).toBe(true)
  })
})
