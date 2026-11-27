import { describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { createRouter, RouterProvider } from '@tanstack/react-router'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { renderRoute } from '../render'
import { routeTree } from '@/routeTree.gen'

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
    // A viewer, since an editor or an owner is offered a way to start instead.
    state.role = 'viewer'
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

  /**
   * The keys down the table, top to bottom, read off each row's key line —
   * the mono line under the title, which every seeded row has.
   */
  const keysInOrder = () =>
    within(table())
      .getAllByRole('row')
      .slice(1)
      .map(
        (row) => within(row).getAllByRole('cell')[0]?.querySelector('p > .font-mono')?.textContent,
      )

  it('reorders from the Sort by select, and says which way in the URL', async () => {
    const { router } = await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Key')
    await waitFor(() =>
      expect(router.state.location.search).toEqual(expect.objectContaining({ sort: 'key' })),
    )
    // The direction is its own control, and turning it round is one press.
    await userEvent.click(screen.getByRole('button', { name: 'Ascending' }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual(
        expect.objectContaining({ sort: 'key', dir: 'asc' }),
      ),
    )
    expect(screen.getByRole('button', { name: 'Ascending' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    const keys = keysInOrder()
    expect(keys).toEqual([...keys].sort())
  })

  it('orders by key from an old link, and the Sort by select says so', async () => {
    // Key left the table as a column (spec §5.2's ruling), and a remembered
    // address or an old link that sorts by it must still be the list it was.
    await renderRoute(`${path}?sort=key&dir=asc`)
    await screen.findByRole('table', { name: 'Content' })
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveDisplayValue('Key')
    const keys = keysInOrder()
    expect(keys.length).toBeGreaterThan(1)
    expect(keys).not.toContain(undefined)
    expect(keys).toEqual([...keys].sort((a, b) => (a ?? '').localeCompare(b ?? '')))
  })

  it.each([
    ['title', 'Title'],
    ['key', 'Key'],
    ['version', 'Version'],
    ['createdAt', 'Created'],
    ['updatedAt', 'Updated'],
  ])('keeps ?sort=%s, which the Sort by select shows as %s', async (sort, label) => {
    await renderRoute(`${path}?sort=${sort}`)
    await screen.findByRole('table', { name: 'Content' })
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveDisplayValue(label)
  })

  it('says in the caption how the rows are ordered, in words', async () => {
    await renderRoute(`${path}?sort=createdAt&dir=asc`)
    await screen.findByRole('table', { name: 'Content' })
    expect(within(table()).getByText(/, sorted by Created, ascending\.$/)).toBeInTheDocument()
  })

  it('says a document edited since it was published is Changed, and one never published a Draft', async () => {
    // Live at its head, so the third state has a row too.
    state.documents.get(documentId('landing/spring', 'en-US'))!.publishedVersion = 1
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })
    // Columns: Title, Type, Status, Locales, Updated.
    const status = (key: string) => within(rowFor(key)).getAllByRole('cell')[2]
    // `docs/intro` is at v2 with v1 live.
    expect(status('docs/intro')).toHaveTextContent(/^Changed$/)
    // `landing/hero` has never been published.
    expect(status('landing/hero')).toHaveTextContent(/^Draft$/)
    expect(status('landing/spring')).toHaveTextContent(/^Published$/)
  })

  it('names the status when it is the filter that emptied the list', async () => {
    // Nothing in the seed is live at its head.
    await renderRoute(`${path}?status=published`)
    expect(await screen.findByText('Nothing matches the status Published.')).toBeInTheDocument()
  })

  it('narrows by status from the address, and writes the choice to it', async () => {
    const { router } = await renderRoute(`${path}?status=draft`)
    await screen.findByRole('table', { name: 'Content' })
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveDisplayValue('Draft')
    const rows = within(table()).getAllByRole('row').slice(1)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(within(row).getAllByRole('cell')[2]).toHaveTextContent('Draft')
    // Edited since it was published, so not a draft.
    expect(within(table()).queryByRole('row', { name: /docs\/intro/ })).toBeNull()

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'Changed')
    await waitFor(() =>
      expect(router.state.location.search).toEqual(expect.objectContaining({ status: 'changed' })),
    )
    await waitFor(() => expect(rowFor('docs/intro')).toBeInTheDocument())
    // And Any is the absence of the parameter, as All content is for View.
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'Any')
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('status'))
  })

  it('names a component definition by its name rather than a dash', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })
    const hero = rowFor('_schemas/hero')
    expect(within(hero).getByRole('link', { name: 'hero' })).toBeInTheDocument()
    expect(within(hero).queryByText('—')).toBeNull()
  })

  it('says what the environment holds under the page heading', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })
    expect(screen.getByRole('heading', { level: 1, name: 'Content' })).toBeInTheDocument()
    // Five documents of three kinds and four components in the seed, counted
    // as the table counts them: one per key, whatever its locales.
    expect(screen.getByText('Everything in Main: 5 documents, 4 components.')).toBeInTheDocument()
  })

  it('neither lists nor counts lakes', async () => {
    seedLakeWorld()
    // `view=all` names no view, so the address reads as All content.
    await renderRoute(`${path}?view=all`)
    await screen.findByRole('table', { name: 'Content' })
    await waitFor(() => expect(rowFor('errors/card-declined')).toBeInTheDocument())

    expect(
      within(table())
        .queryAllByRole('row')
        .filter((row) => row.textContent?.includes('_lakes/')),
    ).toEqual([])
    // Counted off the state the double serves, one per key: content is every
    // listed key outside the reserved folders, and the three lakes are not
    // among it. A folder's `_index` is never listed, so it is never counted.
    const keys = new Set(
      [...state.documents.values()]
        .map((item) => item.key)
        .filter((key) => key.split('/').at(-1) !== '_index'),
    )
    const reserved = ['_schemas/', '_singletons/', '_lakes/']
    const documents = [...keys].filter((key) => !reserved.some((root) => key.startsWith(root)))
    const components = [...keys].filter((key) => key.startsWith('_schemas/'))
    expect(
      screen.getByText(
        `Everything in Main: ${documents.length} documents, ${components.length} components.`,
      ),
    ).toBeInTheDocument()
  })

  it('offers New on the index, since the index is the root now', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Content' })
    await userEvent.click(screen.getByRole('button', { name: 'New' }))
    expect(screen.getByRole('menuitem', { name: 'Document' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Component instance' })).toBeInTheDocument()
  })

  describe('where to start', () => {
    it('offers a way to start in an empty environment', async () => {
      state.documents.clear()
      await renderRoute(path)
      expect(await screen.findByRole('heading', { name: 'Start here' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'New component' })).toHaveAttribute(
        'href',
        `/p/${fx.project.slug}/components/new`,
      )
      expect(screen.getByRole('link', { name: 'Create a key' })).toHaveAttribute(
        'href',
        `/p/${fx.project.slug}/settings/keys`,
      )
      expect(screen.getByRole('button', { name: 'New page' })).toBeInTheDocument()
      expect(screen.queryByText(/No content yet/)).toBeNull()
    })

    it('keeps the environment on its links', async () => {
      state.documents.clear()
      await renderRoute(`${path}?env=staging`)
      expect(await screen.findByRole('link', { name: 'New component' })).toHaveAttribute(
        'href',
        `/p/${fx.project.slug}/components/new?env=staging`,
      )
    })

    it('shows editors no key card', async () => {
      state.role = 'editor'
      state.documents.clear()
      await renderRoute(path)
      expect(await screen.findByRole('heading', { name: 'Start here' })).toBeInTheDocument()
      // Keys is owner-only, so the card would lead an editor to a refusal.
      expect(screen.queryByRole('link', { name: 'Create a key' })).toBeNull()
      expect(screen.getByRole('link', { name: 'New component' })).toBeInTheDocument()
    })

    it('still offers a way to start when only components exist', async () => {
      for (const [id, document] of state.documents) {
        if (!document.key.startsWith('_schemas/')) state.documents.delete(id)
      }
      await renderRoute(path)
      expect(await screen.findByRole('heading', { name: 'Start here' })).toBeInTheDocument()
      // A component is the first step rather than the end of the checklist, and
      // the ones already made are still where they would be.
      expect(within(rowFor('_schemas/hero')).getByText('Schema')).toBeInTheDocument()
    })

    it('gets out of the way once there is a page or a document', async () => {
      await renderRoute(path)
      await screen.findByRole('table', { name: 'Content' })
      expect(screen.queryByRole('heading', { name: 'Start here' })).toBeNull()
    })
  })

  describe('the ready banner', () => {
    /** Creates the project Beta through the form, and waits to arrive in it. */
    async function createBeta() {
      const rendered = await renderRoute('/projects/new')
      await userEvent.type(screen.getByLabelText('Name'), 'Beta')
      await userEvent.clear(screen.getByLabelText('Slug'))
      await userEvent.type(screen.getByLabelText('Slug'), 'beta')
      await userEvent.type(screen.getByRole('combobox', { name: 'Locales' }), 'engl')
      await userEvent.click(await screen.findByRole('option', { name: /· en-US$/ }))
      await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
      await waitFor(() => expect(rendered.router.state.location.pathname).toBe('/p/beta/content'))
      return rendered
    }

    it('says the project is ready on arrival from the create form', async () => {
      await createBeta()
      // The live region is the text, with the dismiss button outside it.
      const banner = (await screen.findByText('Beta is ready')).closest('[role="status"]')
      expect(banner).toHaveTextContent('Beta is ready')
      expect(banner).toHaveTextContent('1 locale (en-US) and 2 environments (Main, Staging).')
      expect(banner).toHaveTextContent('The CLI calls it beta')
    })

    it('does not say it again after a reload', async () => {
      const { router, queryClient, unmount } = await createBeta()
      await screen.findByText(/Beta is ready/)
      // The same entry of the same history, read by a router starting cold —
      // which is what a reload is. A fresh history at the URL would pass
      // without the flag ever having been cleared.
      unmount()
      const reloaded = createRouter({
        routeTree,
        context: { queryClient },
        history: router.history,
      })
      await reloaded.load()
      render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={reloaded} />
        </QueryClientProvider>,
      )
      await screen.findByRole('table', { name: 'Content' })
      expect(screen.queryByText(/is ready/)).toBeNull()
      expect(reloaded.state.location.state.projectCreated).toBeUndefined()
    })

    it('is dismissed by its button', async () => {
      await createBeta()
      await screen.findByText(/Beta is ready/)
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(screen.queryByText(/is ready/)).toBeNull()
      // The button goes with the banner, and focus must not go with it to the
      // top of the document: it lands on the heading the banner sat above.
      expect(screen.getByRole('heading', { level: 1, name: 'Content' })).toHaveFocus()
    })

    it('is not shown on a direct visit', async () => {
      await renderRoute(path)
      await screen.findByRole('table', { name: 'Content' })
      expect(screen.queryByText(/is ready/)).toBeNull()
    })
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
