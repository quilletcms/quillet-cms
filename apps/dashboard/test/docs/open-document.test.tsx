import { beforeEach, describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { renderRoute } from '../render'
import { documentId, state } from '../msw/state'
import { fx } from '../msw/fixtures'

beforeEach(() => {
  const index = fx.documentView({
    key: 'docs/_index',
    type: 'json',
    content: { title: 'Documentation' },
  })
  state.documents.set(documentId(index.key, index.locale), index)
})

describe('the tree while a document is open', () => {
  it('opens the folder the document lives in, without being told', async () => {
    await renderRoute('/p/acme/content/docs/intro?locale=en-US')

    // `intro` is a row only at the `docs/` level — at the root it is inside a
    // folder — so finding it is finding the tree where the document is.
    expect(await screen.findByRole('treeitem', { name: /intro/ })).toBeInTheDocument()

    // The document open underneath is the last crumb, called by its title
    // (spec §5.3), and it is not a link: it is the page being looked at. The
    // browser tab follows the same crumb.
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
    await waitFor(() => expect(breadcrumb).toHaveTextContent(/^Acme\s*\/\s*docs\s*\/\s*Intro$/))
    expect(document.title).toBe('Intro · Acme · Quillet')
    expect(screen.getByRole('link', { name: 'docs' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Intro' })).toBeNull()
  })

  it('lets an explicit ?prefix= win, because the URL is still the tree’s answer', async () => {
    await renderRoute('/p/acme/content/docs/intro?prefix=landing%2F')

    expect(await screen.findByRole('treeitem', { name: /hero/ })).toBeInTheDocument()
    expect(screen.queryByRole('treeitem', { name: /intro/ })).toBeNull()
  })

  it('stays at the root for a document that lives there', async () => {
    state.documents.clear()
    const hero = fx.documentView({ key: 'hero' })
    state.documents.set(documentId(hero.key, hero.locale), hero)

    await renderRoute('/p/acme/content/hero')

    expect(await screen.findByRole('treeitem', { name: /hero/ })).toBeInTheDocument()
    // The root has nothing above it, so there is nowhere to go up to.
    expect(screen.queryByRole('link', { name: 'Up one level' })).toBeNull()
  })
})
