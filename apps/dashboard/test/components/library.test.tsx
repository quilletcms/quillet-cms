import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { renderRoute } from '../render'

const SCHEMAS = '/api/v1/projects/:project/envs/:env/schemas'
const BROKE = 'The schema store is unreachable.'
const path = `/p/${fx.project.slug}/components`

const table = () => screen.getByRole('table', { name: 'Components' })
const row = (name: string) => within(table()).getByRole('row', { name: new RegExp(`^${name}`) })

/**
 * The columns of spec §5.5, in order. A cell is found by its column because the
 * first cell also carries the row's values on one stacked line for a phone
 * (spec §3.6), and jsdom draws both: a row-wide `getByText` would find two.
 */
const COLUMNS = ['Component', 'Fields', 'Used by', 'Status'] as const
const cell = (name: string, column: (typeof COLUMNS)[number]) =>
  within(row(name)).getAllByRole('cell')[COLUMNS.indexOf(column)]

/** Default-variant buttons are the violet ones (spec §4), and a view has one. */
const violet = () => Array.from(document.querySelectorAll<HTMLElement>('button.bg-action'))

/** The three rows of the mockup, which the seed has no page component for. */
function theMockupsThree() {
  server.use(
    http.get(SCHEMAS, () =>
      HttpResponse.json({
        items: [
          {
            name: 'page',
            title: 'Page',
            fields: 3,
            embeds: ['cta', 'hero'],
            singleton: false,
            page: true,
            version: 1,
            publishedVersion: 1,
            documents: 3,
          },
          {
            name: 'hero',
            title: 'Hero',
            fields: 3,
            embeds: [],
            singleton: false,
            page: false,
            version: 2,
            publishedVersion: 2,
            documents: 2,
          },
          {
            name: 'cta',
            title: 'CTA',
            fields: 2,
            embeds: [],
            singleton: false,
            page: false,
            version: 3,
            publishedVersion: 2,
            documents: 0,
          },
        ],
      }),
    ),
  )
}

/** Empties the environment of components, which is the only way this screen is. */
function withoutComponents() {
  for (const [id, document] of state.documents) {
    if (document.key.startsWith('_schemas/')) state.documents.delete(id)
  }
}

/** One row and nothing else, for the two facts the seed has no component for. */
function onlyComponent(overrides: Partial<Record<string, unknown>>) {
  server.use(
    http.get(SCHEMAS, () =>
      HttpResponse.json({
        items: [
          {
            name: 'hero',
            title: 'Hero',
            fields: 1,
            embeds: [],
            singleton: false,
            version: 1,
            publishedVersion: 1,
            documents: 0,
            ...overrides,
          },
        ],
      }),
    ),
  )
}

describe('the components page', () => {
  it('says what the page is for, with Download types quiet and New the one primary', async () => {
    await renderRoute(path)

    expect(await screen.findByRole('heading', { name: 'Components', level: 1 })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Reusable shapes of content. An instance is a document made from one; a page component makes pages.',
      ),
    ).toBeInTheDocument()
    await screen.findByRole('table', { name: 'Components' })
    const download = screen.getByRole('button', { name: 'Download types' })
    expect(download).toHaveAttribute('data-variant', 'outline')
    expect(violet()).toEqual([screen.getByRole('button', { name: 'New' })])
  })

  it('still offers a Component and a Page from New', async () => {
    const user = userEvent.setup()
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    await user.click(screen.getByRole('button', { name: 'New' }))
    expect(screen.getByRole('menuitem', { name: 'Component' })).toHaveAttribute(
      'href',
      expect.stringMatching(new RegExp(`/p/${fx.project.slug}/components/new$`)),
    )
    expect(screen.getByRole('menuitem', { name: 'Page' })).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/components/new?kind=page`),
    )
  })

  it('says what each component is used by and where it stands', async () => {
    theMockupsThree()
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    expect(
      within(table())
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual([...COLUMNS, 'Actions'])

    // A page component's instances are pages, and the row says it makes them.
    expect(within(cell('Page', 'Component')).getByText('page · makes pages')).toBeInTheDocument()
    expect(
      within(cell('Page', 'Used by')).getByRole('link', { name: '3 pages' }),
    ).toBeInTheDocument()
    expect(within(cell('Page', 'Status')).getByText('Published')).toBeInTheDocument()

    expect(
      within(cell('Hero', 'Used by')).getByRole('link', { name: '2 instances' }),
    ).toBeInTheDocument()
    expect(within(cell('Hero', 'Status')).getByText('Published')).toBeInTheDocument()

    // Still the way to the Instances tab at zero, said as a fact about use.
    expect(
      within(cell('CTA', 'Used by')).getByRole('link', { name: 'Not used yet' }),
    ).toBeInTheDocument()
    expect(within(cell('CTA', 'Status')).getByText('Changed')).toBeInTheDocument()
  })

  it('stacks a row’s values under its name for a phone, on one muted line', async () => {
    theMockupsThree()
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // Hidden cells rather than a re-laid row (spec §3.6): the name cell's one
    // muted line carries the name, and on a phone the three columns that are
    // not drawn join it there — one line, as the content index does it.
    const name = cell('Hero', 'Component')
    expect(name.querySelectorAll('p')).toHaveLength(1)
    const line = within(name).getByTestId('stacked')
    expect(line).not.toHaveClass('sm:hidden')
    expect(line).toHaveTextContent(/^hero\s*·\s*3 fields\s*·\s*2 instances\s*·\s*Published$/)
    expect(within(line).getByText('hero')).not.toHaveClass('sm:hidden')
    expect(within(line).getByText('3 fields')).toHaveClass('sm:hidden')
    for (const column of ['Fields', 'Used by', 'Status'] as const) {
      expect(cell('Hero', column)).toHaveClass('hidden', 'sm:table-cell')
    }
  })

  it('draws the line only on a phone for a titleless component that is not a page', async () => {
    onlyComponent({ title: null })
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // Its name is already the link, so a wide window has nothing to add.
    expect(within(cell('hero', 'Component')).getByTestId('stacked')).toHaveClass('sm:hidden')
  })

  it('shows a loading state while the list is in flight', async () => {
    server.use(http.get(SCHEMAS, () => delay('infinite') as never))
    await renderRoute(path)

    expect(await screen.findByRole('status', { name: 'Loading components' })).toBeInTheDocument()
  })

  it('says what a component is when there are none, rather than an empty table', async () => {
    withoutComponents()
    await renderRoute(path)

    expect(await screen.findByText('No components yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'A component is a reusable shape of content — a hero, a call to action, a page made of sections. Build one with a form and use it anywhere.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Components' })).toBeNull()
  })

  it('offers a retry when the list fails', async () => {
    server.use(
      http.get(SCHEMAS, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute(path)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(BROKE)
    // Beside the alert rather than in it: the live region is the sentence.
    expect(within(alert).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('lists a component with its title, name, fields, status and instances', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    const page = cell('Page', 'Component')
    expect(within(page).getByRole('link', { name: 'Page' })).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/components/page`),
    )
    // The name under the title, because that is what the key, the `.d.ts` and
    // the CLI all call this thing. Not a page component, whatever its name.
    expect(within(page).getByText('page')).toBeInTheDocument()
    expect(within(page).queryByText(/makes pages/)).toBeNull()
    // `fx.pageSchema`: title, sku, body, link and sections.
    expect(cell('Page', 'Fields')).toHaveTextContent('5 fields')
    expect(cell('Page', 'Status')).toHaveTextContent('Draft')
    // Both locales of `landing/spring` are bound to it.
    // A link now, to the component's own Instances tab.
    expect(
      within(cell('Page', 'Used by')).getByRole('link', { name: '2 instances' }),
    ).toBeInTheDocument()
  })

  it('calls a titleless component by its name, and says when nothing uses it', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // `fx.ctaSchema` declares no root title, so the name is what the row is
    // called and there is no second line repeating it.
    expect(within(cell('cta', 'Component')).getByRole('link', { name: 'cta' })).toBeInTheDocument()
    expect(cell('cta', 'Used by')).toHaveTextContent('Not used yet')
  })

  it('says a component has changed since it was published', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // `_schemas/hero` is published v1 and edited since (the seed).
    expect(cell('hero', 'Status')).toHaveTextContent('Changed')
  })

  it('says a component has no fields rather than "0 fields"', async () => {
    state.documents.get('_schemas/cta@en-US')!.content = {
      type: 'object',
      title: 'CTA',
      properties: {},
    }
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    expect(cell('CTA', 'Fields')).toHaveTextContent('No fields')
  })

  it('shows a singleton as one, with nothing to open yet', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    await waitFor(() =>
      expect(cell('Settings', 'Used by')).toHaveTextContent('Singleton · not created yet'),
    )
    expect(within(row('Settings')).queryByRole('link', { name: 'Singleton' })).toBeNull()
  })

  it('links a singleton whose instance exists to that instance', async () => {
    state.documents.set(
      '_singletons/settings@en-US',
      fx.documentView({ key: '_singletons/settings', content: { siteName: 'Acme' } }),
    )
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    expect(await within(row('Settings')).findByRole('link', { name: 'Singleton' })).toHaveAttribute(
      'href',
      expect.stringContaining('/content/_singletons/settings'),
    )
  })

  it('says 2000+ instances at the scan’s bound', async () => {
    onlyComponent({ documents: 2000 })
    await renderRoute(path)

    expect(await screen.findByRole('link', { name: '2000+ instances' })).toBeInTheDocument()
  })

  it('says 2000+ pages at the bound for a page component', async () => {
    onlyComponent({ documents: 2000, page: true })
    await renderRoute(path)

    expect(await screen.findByRole('link', { name: '2000+ pages' })).toBeInTheDocument()
  })

  it('says one page or one instance in the singular', async () => {
    onlyComponent({ documents: 1, page: true })
    await renderRoute(path)

    expect(await screen.findByRole('link', { name: '1 page' })).toBeInTheDocument()
  })

  it('says a titleless page component makes pages under its name', async () => {
    onlyComponent({ title: null, page: true })
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // The name is already the link, so the second line is only what it makes.
    const name = cell('hero', 'Component')
    expect(within(name).getByRole('link', { name: 'hero' })).toBeInTheDocument()
    expect(within(name).getByText('makes pages')).toBeInTheDocument()
  })

  it('calls a component with no version at all a draft', async () => {
    onlyComponent({ title: null, version: null, publishedVersion: null, fields: 0 })
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // Titleless: the name is what the row is called.
    expect(within(table()).getByRole('link', { name: 'hero' })).toBeInTheDocument()
    expect(cell('hero', 'Status')).toHaveTextContent('Draft')
  })

  it('opens a component from its row menu', async () => {
    const user = userEvent.setup()
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    await user.click(within(row('Page')).getByRole('button', { name: 'Actions for Page' }))
    expect(screen.getByRole('menuitem', { name: 'Open' })).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/components/page`),
    )
  })

  it('links Versions at the address that opens the history', async () => {
    const user = userEvent.setup()
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    await user.click(within(row('Page')).getByRole('button', { name: 'Actions for Page' }))

    // A link rather than something that opens a sheet from here: §6.7 opens
    // the history with `?versions=` on the builder's own route, and a menu
    // item that had to mount that screen and then reach into it would be one
    // click that navigates and a second that opens.
    expect(screen.getByRole('menuitem', { name: 'Versions' })).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/components/page?versions=true`),
    )
  })

  it('marks Components as the page being looked at, and names the tab after it', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    const sections = screen.getByRole('navigation', { name: 'Project sections' })
    expect(sections.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(within(sections).getByRole('link', { name: 'Components' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    // Its own heading says where it is, so no page bar repeats it (spec §3.4).
    expect(document.title).toBe('Components · Acme · Quillet')
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull()
  })
})

/**
 * The instances cell is a way in at every count (spec §3.4).
 *
 * It used to be a button above zero and grey text at zero — so the one moment
 * somebody goes looking for instances, because they have none and wonder why,
 * was the one moment the cell did nothing.
 */
describe('the instances cell', () => {
  it('links to the tab even when there are none', async () => {
    const { router } = await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // `cta` has no instances in the seed: the dead end this closes.
    await userEvent.click(within(row('cta')).getByRole('link', { name: 'Not used yet' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components/cta`),
    )
    expect(router.state.location.search).toEqual(expect.objectContaining({ tab: 'instances' }))
  })

  it('links to the same tab when there are some', async () => {
    const { router } = await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    await userEvent.click(within(row('Page')).getByRole('link', { name: '2 instances' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components/page`),
    )
    expect(router.state.location.search).toEqual(expect.objectContaining({ tab: 'instances' }))
  })
})
