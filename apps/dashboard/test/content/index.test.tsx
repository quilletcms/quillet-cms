import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'

const path = `/p/${fx.project.slug}/content`
const table = () => screen.getByRole('table', { name: 'Content' })
const rowFor = (key: string) => within(table()).getByRole('row', { name: new RegExp(key) })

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

describe('the content index', () => {
  it('lists everything the environment holds, with what each row is', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })

    // A plain document, an instance naming its component, and a schema.
    expect(within(rowFor('docs/intro')).getByText('Document')).toBeInTheDocument()
    const spring = rowFor('landing/spring')
    expect(within(spring).getByText('Component instance')).toBeInTheDocument()
    expect(within(spring).getByText('page')).toBeInTheDocument()
    expect(within(rowFor('_schemas/hero')).getByText('Schema')).toBeInTheDocument()
  })

  it('counts the locales a row does not exist in, and names them', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })

    // `docs/intro` is written in en-US only, and the project has two locales:
    // the count is the whole point of the column — an editor finds the
    // incomplete documents here rather than by opening every one of them.
    // Found by the tooltip that names them, and read as the whole cell: the
    // count is a span beside a text node, so `getByText` — which looks at one
    // element's own text — would never see the two halves together.
    const intro = within(rowFor('docs/intro')).getByTitle('Missing: de-DE')
    expect(intro.closest('td')).toHaveTextContent('en-US · 1 missing')

    // A document that exists in every locale says nothing extra.
    const hero = rowFor('landing/hero')
    expect(within(hero).getByText('de-DE, en-US')).toBeInTheDocument()
    expect(within(hero).queryByText(/missing/)).toBeNull()
  })

  it('sends a schema row to the builder and everything else to the editor', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })

    expect(within(rowFor('_schemas/hero')).getByRole('link')).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/components/hero`),
    )
    expect(within(rowFor('docs/intro')).getByRole('link')).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/content/docs/intro`),
    )
  })

  it('narrows by search and says so in the URL', async () => {
    const { router } = await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })

    await userEvent.type(screen.getByLabelText('Search'), 'spring')
    await waitFor(() =>
      expect(router.state.location.search).toEqual(expect.objectContaining({ q: 'spring' })),
    )
    // Header plus the one match.
    await waitFor(() => expect(within(table()).getAllByRole('row')).toHaveLength(2))
  })

  it('opens filtered when the URL says so', async () => {
    await renderRoute(`${path}?type=schema`)
    await screen.findByRole('table', { name: 'Content' })
    const rows = within(table()).getAllByRole('row').slice(1)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(within(row).getByText('Schema')).toBeInTheDocument()
  })

  it('filters to pages, and offers Page in the Type select', async () => {
    seedPage()
    await renderRoute(`${path}?type=page`)
    await screen.findByRole('table', { name: 'Content' })

    // Header plus the one page, and nothing bound to any other component.
    // The kind depends on a second query (the schema listing, for
    // `pageNamesOf`), so the row count settles a moment after the table does.
    await waitFor(() => expect(within(table()).getAllByRole('row')).toHaveLength(2))
    expect(screen.queryByText('landing/hero')).toBeNull()
    expect(within(rowFor('pages/about')).getByText('Page')).toBeInTheDocument()
    // The URL's `?type=page` is reflected in the select, not refused by it.
    expect(screen.getByLabelText('Type')).toHaveTextContent('Page')
  })

  it('says which filter emptied it, rather than that there is nothing', async () => {
    await renderRoute(`${path}?q=nothingmatchesthis`)
    // Named, because a search and a type are two different reasons to be
    // empty, and neither means the environment is.
    expect(await screen.findByText(/No content matches/)).toBeInTheDocument()
    expect(screen.getByText(/nothingmatchesthis/)).toBeInTheDocument()
  })

  it('says an empty environment is empty, not that a filter emptied it', async () => {
    state.documents.clear()
    await renderRoute(path)
    // Read off the unfiltered count rather than off the rendered rows, which
    // are empty for both reasons.
    expect(await screen.findByText(/No content yet/)).toBeInTheDocument()
  })

  it('draws the first page and offers the rest, rather than every row at once', async () => {
    // 260 documents: past the 200 cap, so Show more is the only way to the
    // tail and the first render is bounded.
    for (let n = 0; n < 260; n += 1) {
      const doc = fx.documentView({
        key: `bulk/d${String(n).padStart(3, '0')}`,
        title: `Bulk ${n}`,
      })
      state.documents.set(documentId(doc.key, doc.locale), doc)
    }
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })
    await waitFor(() => expect(within(table()).getAllByRole('row')).toHaveLength(201))

    await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await waitFor(() => expect(within(table()).getAllByRole('row').length).toBeGreaterThan(201))
  })

  it('reorders on a column, and says which way in the URL', async () => {
    const { router } = await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })

    await userEvent.click(within(table()).getByRole('button', { name: 'Key' }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual(
        expect.objectContaining({ sort: 'key', dir: 'desc' }),
      ),
    )
    // A second press turns it round rather than doing it again.
    await userEvent.click(within(table()).getByRole('button', { name: 'Key' }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual(
        expect.objectContaining({ sort: 'key', dir: 'asc' }),
      ),
    )
    const keys = within(table())
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getByRole('link').textContent)
    expect(keys).toEqual([...keys].sort())
  })

  it('offers New on the index, since the index is the root now', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })
    await userEvent.click(screen.getByRole('button', { name: 'New' }))
    expect(screen.getByRole('menuitem', { name: 'Document' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Component instance' })).toBeInTheDocument()
  })
})
