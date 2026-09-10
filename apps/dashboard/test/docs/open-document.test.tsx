import { beforeEach, describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { createRoute } from '@tanstack/react-router'
import { renderRoute } from '../render'
import { documentId, state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { Route as docsRoute } from '@/routes/_app/p.$project/docs'

/**
 * The editor route is Task 7's to write, and `useMatches` can only find a route
 * that exists — so a stub `docs/$` is hung under the docs layout for the length
 * of this file. It stands for nothing but "a document is open": what is being
 * tested is the layout's answer to that, not what the editor draws.
 */
const editorStub = createRoute({
  getParentRoute: () => docsRoute,
  path: '$',
  component: () => <p>editor stub</p>,
})

const parent = docsRoute as unknown as {
  children?: unknown[]
  addChildren: (children: unknown[]) => unknown
}
parent.addChildren([...(parent.children ?? []), editorStub])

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
    await renderRoute('/p/acme/docs/docs/intro?locale=en')

    // `intro` is a row only at the `docs/` level — at the root it is inside a
    // folder — so finding it is finding the tree where the document is.
    expect(await screen.findByRole('treeitem', { name: /intro/ })).toBeInTheDocument()
    expect(screen.getByText('editor stub')).toBeInTheDocument()

    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(breadcrumb).toHaveTextContent(/^Acme\s*\/\s*docs$/)
  })

  it('lets an explicit ?prefix= win, because the URL is still the tree’s answer', async () => {
    await renderRoute('/p/acme/docs/docs/intro?prefix=landing%2F')

    expect(await screen.findByRole('treeitem', { name: /hero/ })).toBeInTheDocument()
    expect(screen.queryByRole('treeitem', { name: /intro/ })).toBeNull()
  })

  it('stays at the root for a document that lives there', async () => {
    state.documents.clear()
    const hero = fx.documentView({ key: 'hero' })
    state.documents.set(documentId(hero.key, hero.locale), hero)

    await renderRoute('/p/acme/docs/hero')

    expect(await screen.findByRole('treeitem', { name: /hero/ })).toBeInTheDocument()
    // The root has nothing above it, so there is nowhere to go up to.
    expect(screen.queryByRole('link', { name: 'Up one level' })).toBeNull()
  })
})
