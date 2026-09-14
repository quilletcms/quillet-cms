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

const tree = () => screen.findByRole('tree', { name: 'Component instances' })

describe('a singleton in the tree', () => {
  it('draws a singleton’s instance with a pin', async () => {
    await renderRoute(`/p/${fx.project.slug}/content?prefix=_singletons/`)

    expect(within(await tree()).getByRole('img', { name: 'Singleton' })).toBeInTheDocument()
  })

  it('is filed under Component instances, which is what it holds', async () => {
    // Written for the content-only tree that hid it, and rewritten for the
    // split that gave it a home: `_singletons/` holds one instance per
    // singleton component, so it is a folder of that section — and it is not
    // a Documents folder, which is what the pair of assertions says.
    seed(fx.documentView({ key: 'docs/_index', content: { title: 'Documentation', order: 1 } }))
    await renderRoute(`/p/${fx.project.slug}/content`)

    const named = (section: string) =>
      within(screen.getByRole('tree', { name: section }))
        .getAllByRole('treeitem')
        .map((row) => row.getAttribute('aria-label'))

    await tree()
    expect(named('Component instances')).toContain('_singletons')
    expect(named('Documents')).not.toContain('_singletons')
    expect(named('Documents')).toContain('Documentation')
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

    const menu = await openRowMenu('settings', 'Component instances')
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
