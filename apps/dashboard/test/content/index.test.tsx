import { describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'

const path = `/p/${fx.project.slug}/content`
const table = () => screen.getByRole('table', { name: 'Content' })
const rowFor = (key: string) => within(table()).getByRole('row', { name: new RegExp(key) })

const QUEUE = '/api/v1/projects/:project/envs/:env/work-queue'
const queue = () => screen.getByRole('table', { name: 'Unfinished work' })
const queueRow = (pattern: RegExp) => within(queue()).getByRole('row', { name: pattern })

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

  describe('the views over unfinished work', () => {
    it('offers the views and writes the choice to the address', async () => {
      const { router } = await renderRoute(path)
      await screen.findByRole('table', { name: 'Content' })

      await userEvent.selectOptions(
        screen.getByRole('combobox', { name: 'View' }),
        'Unpublished changes',
      )
      await waitFor(() =>
        expect(router.state.location.search).toEqual(
          expect.objectContaining({ view: 'unpublished' }),
        ),
      )
      // And back again: All content is the absence of the parameter, not a
      // value of it, so a shared link to the plain index stays plain.
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'View' }), 'All content')
      await waitFor(() => expect(router.state.location.search).not.toHaveProperty('view'))
    })

    it('lists unpublished changes with version and live version', async () => {
      await renderRoute(`${path}?view=unpublished`)
      await screen.findByRole('table', { name: 'Unfinished work' })

      const row = queueRow(/docs\/intro.*en-US/)
      expect(row).toHaveTextContent('v2')
      expect(row).toHaveTextContent('Live v1')
    })

    it('lists missing translations one locale per row, opening straight to that locale', async () => {
      await renderRoute(`${path}?view=missing`)
      await screen.findByRole('table', { name: 'Unfinished work' })

      const row = queueRow(/docs\/intro.*de-DE/)
      expect(within(row).getByRole('link')).toHaveAttribute(
        'href',
        expect.stringContaining('locale=de-DE'),
      )
    })

    it('narrows a view by locale and content type from the address', async () => {
      // English only, in the folder whose `_index` hands out `hero`.
      const solo = fx.documentView({ key: 'landing/solo', title: 'Solo' })
      state.documents.set(documentId(solo.key, solo.locale), solo)

      await renderRoute(`${path}?view=missing&locale=de-DE&schema=hero`)
      await screen.findByRole('table', { name: 'Unfinished work' })

      const rows = within(queue()).getAllByRole('row').slice(1)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toHaveTextContent('landing/solo')
      // The address is reflected in the controls rather than refused by them.
      expect(screen.getByRole('combobox', { name: 'Locale' })).toHaveValue('de-DE')
      expect(screen.getByRole('combobox', { name: 'Content type' })).toHaveValue('hero')
    })

    it('shows completeness, review and publication as separate facts', async () => {
      // Live at v1 and edited since, so publication has something of its own
      // to say beside completeness and review.
      const hero = state.documents.get(documentId('landing/hero', 'de-DE'))!
      hero.version = 2
      hero.publishedVersion = 1

      await renderRoute(`${path}?view=needs-review`)
      await screen.findByRole('table', { name: 'Unfinished work' })

      const row = queueRow(/landing\/hero.*de-DE/)
      expect(within(row).getByText('Translated')).toBeInTheDocument()
      expect(within(row).getByText('Needs review')).toBeInTheDocument()
      expect(row).toHaveTextContent('Unpublished changes')
    })

    it('pages with Show more rather than draining', async () => {
      let calls = 0
      server.use(
        http.get(QUEUE, ({ request }) => {
          calls += 1
          const cursor = new URL(request.url).searchParams.get('cursor')
          return HttpResponse.json({
            view: 'unpublished',
            items: [
              fx.workQueueItem({ key: cursor === null ? 'bulk/one' : 'bulk/two', locale: 'en-US' }),
            ],
            nextCursor: cursor === null ? 'next-page' : null,
            scanned: 1,
          })
        }),
      )
      await renderRoute(`${path}?view=unpublished`)
      await screen.findByRole('table', { name: 'Unfinished work' })
      // One request, not a drain: the next page is asked for when somebody
      // asks for it.
      await waitFor(() => expect(within(queue()).getAllByRole('row')).toHaveLength(2))
      expect(calls).toBe(1)

      await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
      await waitFor(() => expect(within(queue()).getAllByRole('row')).toHaveLength(3))
      expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
    })

    it('narrows a view to a folder rather than falling back to its summary', async () => {
      await renderRoute(`${path}?view=missing&prefix=docs/`)
      await screen.findByRole('table', { name: 'Unfinished work' })

      const rows = within(queue()).getAllByRole('row').slice(1)
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) expect(row).toHaveTextContent('docs/')
    })

    it('says the views are measured on drafts', async () => {
      await renderRoute(`${path}?view=unpublished`)
      await screen.findByRole('table', { name: 'Unfinished work' })
      expect(screen.getByText(/measured on drafts/i)).toBeInTheDocument()
    })

    it('keeps the search box and Type for All content only', async () => {
      await renderRoute(path)
      await screen.findByRole('table', { name: 'Content' })
      expect(screen.getByLabelText('Search')).toBeInTheDocument()
      expect(screen.getByLabelText('Type')).toBeInTheDocument()

      // The screen is replaced, not stacked beside itself: this test is about
      // what each of the two variants offers, one at a time.
      cleanup()
      await renderRoute(`${path}?view=missing`)
      await screen.findByRole('table', { name: 'Unfinished work' })
      // A search over a server-filtered view would narrow the page in hand and
      // say nothing about the rest, which is the thing this view exists to fix.
      expect(screen.queryByLabelText('Search')).toBeNull()
      expect(screen.queryByLabelText('Type')).toBeNull()
      expect(screen.getByRole('combobox', { name: 'Locale' })).toBeInTheDocument()
    })

    it('says nothing needs doing, naming the filters that decided it', async () => {
      await renderRoute(`${path}?view=partial&locale=de-DE`)
      expect(await screen.findByText(/Nothing needs doing here/)).toBeInTheDocument()
      expect(screen.getByText(/the locale de-DE/)).toBeInTheDocument()
    })
  })
})
