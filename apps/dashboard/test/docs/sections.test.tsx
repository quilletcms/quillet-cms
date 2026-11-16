import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'

const path = `/p/${fx.project.slug}/content`
const section = (name: string) => screen.getByRole('tree', { name })

/**
 * The one component the seed flags `x-quillet.page`, and its one instance —
 * not part of the global seed, because several suites that read `state.ts`
 * have nothing to do with pages and assert exact rows, options or counts a
 * fifth document would throw off.
 */
function seedPage() {
  state.documents.set(
    documentId('_schemas/landing-page', 'en-US'),
    fx.documentView({ key: '_schemas/landing-page', title: null, content: fx.landingPageSchema }),
  )
  state.documents.set(
    documentId('pages/about', 'en-US'),
    fx.documentView({
      key: 'pages/about',
      title: 'About',
      schema: 'landing-page',
      content: { title: 'About', seo: {}, blocks: [] },
      preview: 'About',
    }),
  )
}

describe('the content panel’s four sections', () => {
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

  it('opens a folder in every section that has it, and leaves the page where it was', async () => {
    seedPage()
    state.documents.set(
      documentId('pages/readme', 'en-US'),
      fx.documentView({ key: 'pages/readme', type: 'md', content: '#' }),
    )
    const { router } = await renderRoute(path)
    await screen.findByRole('tree', { name: 'Documents' })

    // `pages/` holds a page and a plain document, so it is a row in two
    // sections: one folder seen through two lenses, and opened in both.
    const row = within(section('Pages')).getByRole('treeitem', { name: /pages/ })
    await userEvent.click(within(row).getByRole('button'))
    expect(within(section('Pages')).getByRole('treeitem', { name: 'about' })).toBeInTheDocument()
    expect(
      within(section('Documents')).getByRole('treeitem', { name: 'readme' }),
    ).toBeInTheDocument()
    // Opening a folder is not going anywhere.
    expect(router.state.location.search).toEqual({})
    // Schemas is rooted at `_schemas/` and is as it was.
    expect(within(section('Schemas')).getByRole('treeitem', { name: 'hero' })).toBeInTheDocument()
  })

  it('gives pages a section of their own, above the rest', async () => {
    seedPage()
    await renderRoute(path)
    await screen.findByRole('tree', { name: 'Documents' })

    expect(within(section('Pages')).getByRole('treeitem', { name: /pages/ })).toBeInTheDocument()
    // Not filed as a plain instance, even though a page is one too.
    expect(
      within(section('Component instances')).queryByRole('treeitem', { name: /pages/ }),
    ).toBeNull()

    // Pages first: the order every reader of the panel sees is the order
    // `KINDS` offers, and a page is what most people come here to find.
    const names = screen.getAllByRole('tree').map((tree) => tree.getAttribute('aria-label'))
    expect(names).toEqual(['Pages', 'Documents', 'Component instances', 'Schemas'])
  })
})
