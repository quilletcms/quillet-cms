import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'

const path = `/p/${fx.project.slug}/content`
const section = (name: string) => screen.getByRole('tree', { name })

describe('the sidebar’s three sections', () => {
  it('files every row under the kind it is', async () => {
    await renderRoute(path)
    await screen.findByRole('tree', { name: 'Documents' })

    // `_schemas/` is rooted, so its rows are the components themselves rather
    // than a folder to click through.
    expect(within(section('Schemas')).getByRole('treeitem', { name: 'hero' })).toBeInTheDocument()
    // A folder appears in a section exactly when it holds something of that
    // kind: `landing/` holds instances, `notes/` holds plain documents.
    expect(
      within(section('Component instances')).getByRole('treeitem', { name: /landing/ }),
    ).toBeInTheDocument()
    expect(
      within(section('Documents')).getByRole('treeitem', { name: /notes/ }),
    ).toBeInTheDocument()
    // And no section holds another's rows.
    expect(within(section('Documents')).queryByRole('treeitem', { name: 'hero' })).toBeNull()
    // §4.4: the library keeps its own way in. The Schemas tree is for jumping
    // to one; Components is for looking at all of them.
    expect(screen.getByRole('link', { name: 'Components' })).toBeInTheDocument()
  })

  it('re-scopes Documents and Component instances together, and leaves Schemas alone', async () => {
    const { router } = await renderRoute(path)
    await screen.findByRole('tree', { name: 'Documents' })

    // The row is the `treeitem`; the link inside it is the address.
    const row = within(section('Component instances')).getByRole('treeitem', { name: /landing/ })
    await userEvent.click(within(row).getByRole('link'))
    // One `?prefix=` drives both: a folder seen through two lenses.
    expect(router.state.location.search).toEqual(expect.objectContaining({ prefix: 'landing/' }))
    // Schemas is rooted at `_schemas/` and does not move with it.
    expect(within(section('Schemas')).getByRole('treeitem', { name: 'hero' })).toBeInTheDocument()
  })
})
