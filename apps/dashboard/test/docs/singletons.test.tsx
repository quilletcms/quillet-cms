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

const tree = () => screen.findByRole('tree', { name: 'Content' })

describe('a singleton in the tree', () => {
  it('draws a singleton’s instance with a pin', async () => {
    await renderRoute(`/p/${fx.project.slug}/content?prefix=_singletons/`)

    expect(within(await tree()).getByRole('img', { name: 'Singleton' })).toBeInTheDocument()
  })

  it('is not in the tree, which holds content only', async () => {
    // The pair used to be pinned above everything, so that a folder somebody
    // ordered first could not sit over them. They are not here at all now
    // (spec §5.1): components are reached from the Components screen, and a
    // singleton's instance from its component's instances cell.
    seed(fx.documentView({ key: 'docs/_index', content: { title: 'Documentation', order: 1 } }))
    await renderRoute(`/p/${fx.project.slug}/content`)

    const folders = within(await tree())
      .getAllByRole('treeitem')
      .map((row) => row.getAttribute('aria-label'))
    expect(folders).not.toContain('_schemas')
    expect(folders).not.toContain('_singletons')
    expect(folders).toContain('Documentation')
  })

  it('is still there when the URL names it, so nothing is stranded', async () => {
    // The folder is hidden from the tree, not removed: a link to it — from a
    // component's instances cell, or a bookmark — still opens on its contents.
    await renderRoute(`/p/${fx.project.slug}/content?prefix=_singletons/`)
    expect(within(await tree()).getByRole('treeitem', { name: 'settings' })).toBeInTheDocument()
  })

  it('cannot be renamed or deleted from the tree', async () => {
    await renderRoute(`/p/${fx.project.slug}/content?prefix=_singletons/`)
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
    await renderRoute(`/p/${fx.project.slug}/content?prefix=docs/`)
    await tree()

    const menu = await openRowMenu('intro')
    expect(within(menu).getByRole('menuitem', { name: 'Rename (F2)' })).not.toHaveAttribute(
      'aria-disabled',
    )
    expect(within(menu).queryByText(FIXED)).toBeNull()
  })

  it('says the same thing when F2 reaches the rename dialog', async () => {
    await renderRoute(`/p/${fx.project.slug}/content?prefix=_singletons/`)
    const row = within(await tree()).getByRole('treeitem', { name: 'settings' })
    row.focus()
    await userEvent.keyboard('{F2}')

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(FIXED)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Rename' })).toBeDisabled()
  })

  it('says the same thing when Delete reaches the confirmation', async () => {
    await renderRoute(`/p/${fx.project.slug}/content?prefix=_singletons/`)
    const row = within(await tree()).getByRole('treeitem', { name: 'settings' })
    row.focus()
    await userEvent.keyboard('{Delete}')

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(FIXED)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete document' })).toBeDisabled()
  })
})
