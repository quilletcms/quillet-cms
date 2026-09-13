import { beforeEach, describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { documentId, state } from '../msw/state'
import { fx, type DocumentView } from '../msw/fixtures'
import { openRowMenu } from './row-actions'

/** The sentence a row says instead of renaming or deleting a singleton. */
const FIXED = 'A singleton lives at a fixed key; delete its component to remove it.'

function seed(...documents: DocumentView[]) {
  for (const document of documents) {
    state.documents.set(documentId(document.key, document.locale), document)
  }
}

/**
 * The one instance of the seed's singleton component, which the seed itself
 * deliberately leaves uncreated (`test/msw/state.ts`).
 */
beforeEach(() => {
  seed(fx.documentView({ key: '_singletons/settings', content: { siteName: 'Acme' } }))
})

const tree = () => screen.findByRole('tree', { name: 'Documents' })

describe('a singleton in the tree', () => {
  it('draws a singleton’s instance with a pin', async () => {
    await renderRoute(`/p/${fx.project.slug}/docs?prefix=_singletons/`)

    expect(within(await tree()).getByRole('img', { name: 'Singleton' })).toBeInTheDocument()
  })

  it('lists the singletons folder beside the components one, both reserved', async () => {
    // A folder somebody made, ordered first by its own settings: without a rule
    // of its own the reserved pair would sit below it, which is the one thing
    // the ordering is there to stop.
    seed(fx.documentView({ key: 'docs/_index', content: { title: 'Documentation', order: 1 } }))
    await renderRoute(`/p/${fx.project.slug}/docs`)

    const folders = within(await tree())
      .getAllByRole('treeitem')
      .map((row) => row.getAttribute('aria-label'))
    expect(folders.slice(0, 2)).toEqual(['_schemas', '_singletons'])
    expect(folders).toContain('Documentation')
  })

  it('cannot be renamed or deleted from the tree', async () => {
    await renderRoute(`/p/${fx.project.slug}/docs?prefix=_singletons/`)
    await tree()

    const menu = await openRowMenu('settings')
    expect(within(menu).getByRole('menuitem', { name: 'Rename (F2)' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(within(menu).getByRole('menuitem', { name: 'Delete (Del)' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(within(menu).getByText(FIXED)).toBeInTheDocument()
  })

  it('leaves an ordinary document’s actions alone', async () => {
    await renderRoute(`/p/${fx.project.slug}/docs?prefix=docs/`)
    await tree()

    const menu = await openRowMenu('intro')
    expect(within(menu).getByRole('menuitem', { name: 'Rename (F2)' })).not.toHaveAttribute(
      'aria-disabled',
    )
    expect(within(menu).queryByText(FIXED)).toBeNull()
  })

  it('says the same thing when F2 reaches the rename dialog', async () => {
    await renderRoute(`/p/${fx.project.slug}/docs?prefix=_singletons/`)
    const row = within(await tree()).getByRole('treeitem', { name: 'settings' })
    row.focus()
    await userEvent.keyboard('{F2}')

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(FIXED)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Rename' })).toBeDisabled()
  })

  it('says the same thing when Delete reaches the confirmation', async () => {
    await renderRoute(`/p/${fx.project.slug}/docs?prefix=_singletons/`)
    const row = within(await tree()).getByRole('treeitem', { name: 'settings' })
    row.focus()
    await userEvent.keyboard('{Delete}')

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(FIXED)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete document' })).toBeDisabled()
  })
})
