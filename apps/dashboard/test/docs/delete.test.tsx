import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { chooseRowAction, openRowMenu } from './row-actions'

const BROKE = 'The document store is unreachable.'

async function openDialog() {
  const rendered = await renderRoute('/p/acme/content?prefix=landing%2F')
  await chooseRowAction('hero', 'Delete (Del)', 'Component instances')
  return { ...rendered, dialog: await screen.findByRole('dialog') }
}

describe('deleting a document', () => {
  it('names the key, warns that every locale goes, and stays on the folder', async () => {
    const { router, dialog } = await openDialog()
    expect(dialog).toHaveTextContent('landing/hero')
    expect(dialog).toHaveTextContent('Every locale goes: de-DE, en-US.')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete document' }))

    // Scoped: `_schemas/hero` is the component this document was an instance
    // of, and the Schemas section shows it whatever folder you are standing in.
    await waitFor(() =>
      expect(
        within(screen.getByRole('tree', { name: 'Component instances' })).queryByRole('treeitem', {
          name: /hero/,
        }),
      ).toBeNull(),
    )
    expect(state.documents.has(documentId('landing/hero', 'en-US'))).toBe(false)
    expect(state.documents.has(documentId('landing/hero', 'de-DE'))).toBe(false)
    // Deleting a document is not leaving the folder it was in.
    expect(router.state.location.pathname).toBe('/p/acme/content')
  })

  it('stays open and says how far it got when a locale will not go', async () => {
    server.use(
      http.delete('/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
        if (new URL(request.url).searchParams.get('locale') !== 'en-US') return undefined
        return HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })
      }),
    )
    const { dialog } = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete document' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      `${BROKE} de-DE was deleted; the rest is still there.`,
    )
    expect(state.documents.has(documentId('landing/hero', 'en-US'))).toBe(true)
  })
})

/** A document that points at `landing/hero`, which is what the tree deletes. */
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

describe('deleting a document something points at', () => {
  it('opens with the refusal in it rather than a confirmation', async () => {
    seedReferrer()
    const { dialog } = await openDialog()

    // The API's own sentence, before the API has been asked: the dialog shows
    // this one now and the 409's after an attempt, and they are one sentence.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This document is referenced by other documents; remove those references first. pages/home.',
    )
    expect(within(dialog).getByRole('button', { name: 'Delete document' })).toBeDisabled()
    expect(state.documents.has(documentId('landing/hero', 'en-US'))).toBe(true)
  })

  it('says so on the menu item once it knows, and still explains itself when picked', async () => {
    seedReferrer()
    const { dialog } = await openDialog()
    await within(dialog).findByRole('alert')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await openRowMenu('hero', 'Component instances')
    const item = screen.getByRole('menuitem', { name: 'Delete (Del)' })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(item).toHaveAttribute('aria-description', 'Used by 1 document')
    // A rename is a copy and a delete, so it is refused for the same reason.
    expect(screen.getByRole('menuitem', { name: 'Rename (F2)' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )

    // Picked again it opens the reason rather than doing nothing at all: a
    // keyboard user reaches this with the Delete key and gets no hover.
    await userEvent.click(item)
    expect(await within(await screen.findByRole('dialog')).findByRole('alert')).toHaveTextContent(
      'remove those references first',
    )
  })

  it('stays available while the referrers are still being counted', async () => {
    seedReferrer()
    // Never answered: the count starts when the menu opens, and a delay that
    // merely outlasted the click would be a race with the dialog opening.
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/references/*', () => delay('infinite')),
    )
    const { dialog } = await openDialog()

    // The API is the real gate, so a count that has not arrived is not a
    // reason to take the action away.
    expect(within(dialog).getByRole('button', { name: 'Delete document' })).toBeEnabled()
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
    expect(state.documents.has(documentId('landing/hero', 'en-US'))).toBe(true)
  })
})

describe('deleting a copy a data lake holds', () => {
  const IN_TWO_LAKES =
    'This copy is in the data lakes checkout-errors, common-buttons. Remove it from these data lakes first.'

  /** The delete dialog on `common/done`, which two lakes hold. */
  async function openDoneDialog() {
    await renderRoute('/p/acme/content?prefix=common%2F')
    await chooseRowAction('done', 'Delete (Del)')
    return screen.findByRole('dialog')
  }

  it('refuses to delete a copy a lake holds, naming the lakes', async () => {
    seedLakeWorld()
    const dialog = await openDoneDialog()

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(IN_TWO_LAKES)
    expect(within(dialog).getByRole('button', { name: 'Delete document' })).toBeDisabled()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await openRowMenu('done')
    expect(screen.getByRole('menuitem', { name: 'Delete (Del)' })).toHaveAttribute(
      'aria-description',
      'In 2 data lakes',
    )
    expect(state.documents.has(documentId('common/done', 'en-US'))).toBe(true)
  })

  it('names the lake when the API refuses the delete', async () => {
    seedLakeWorld()
    nothingIsReferenced()
    const dialog = await openDoneDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete document' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(IN_TWO_LAKES)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(state.documents.has(documentId('common/done', 'en-US'))).toBe(true)
  })
})
