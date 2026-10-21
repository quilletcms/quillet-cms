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
  it('says what the page is for, in this environment', async () => {
    await renderRoute(path)

    expect(await screen.findByRole('heading', { name: 'Components', level: 1 })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Reusable shapes of content in Main. An instance is a document made from one; a page embeds them, or holds one by reference.',
      ),
    ).toBeInTheDocument()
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

  it('lists a component with its title, name, fields, embeds, versions and instances', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    const page = row('Page')
    expect(within(page).getByRole('link', { name: 'Page' })).toHaveAttribute(
      'href',
      expect.stringContaining(`/p/${fx.project.slug}/components/page`),
    )
    // The name under the title, because that is what the key, the `.d.ts` and
    // the CLI all call this thing.
    expect(within(page).getByText('page')).toBeInTheDocument()
    // `fx.pageSchema`: title, sku, body, link and sections.
    expect(within(page).getByText('5 fields')).toBeInTheDocument()
    // Its block list holds a `hero` or a `cta`; the API sorts them.
    expect(within(page).getByText('Embeds cta, hero')).toBeInTheDocument()
    expect(within(page).getByText('v1')).toBeInTheDocument()
    expect(within(page).getByText('Not published')).toBeInTheDocument()
    // Both locales of `landing/spring` are bound to it.
    // A link now, to the component's own Instances tab.
    expect(within(page).getByRole('link', { name: '2 instances' })).toBeInTheDocument()
  })

  it('calls a titleless component by its name, and says when nothing uses it', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // `fx.ctaSchema` declares no root title, so the name is what the row is
    // called and there is no second line repeating it.
    const cta = row('cta')
    expect(within(cta).getByRole('link', { name: 'cta' })).toBeInTheDocument()
    expect(within(cta).getByText('No instances')).toBeInTheDocument()
  })

  it('says a draft is ahead of what is published', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // `_schemas/hero` is published v1 and edited since (the seed).
    expect(within(row('hero')).getByText('v1 · draft ahead')).toBeInTheDocument()
  })

  it('says a component has no fields rather than "0 fields"', async () => {
    state.documents.get('_schemas/cta@en-US')!.content = {
      type: 'object',
      title: 'CTA',
      properties: {},
    }
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    expect(within(row('CTA')).getByText('No fields')).toBeInTheDocument()
  })

  it('shows a singleton as one, with nothing to open yet', async () => {
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    const settings = row('Settings')
    expect(await within(settings).findByText('Singleton · not created yet')).toBeInTheDocument()
    expect(within(settings).queryByRole('link', { name: 'Singleton' })).toBeNull()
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

  it('badges a component flagged as a page, beside a singleton’s own badge', async () => {
    onlyComponent({ page: true, singleton: true })
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // The first cell only: "Singleton" is also the Instances cell's link text.
    const cell = within(row('Hero')).getAllByRole('cell')[0]
    expect(within(cell).getByText('Page')).toBeInTheDocument()
    expect(within(cell).getByText('Singleton')).toBeInTheDocument()
  })

  it('shows an em dash for a component with no version at all', async () => {
    onlyComponent({ title: null, version: null, publishedVersion: null, fields: 0 })
    await renderRoute(path)
    await screen.findByRole('table', { name: 'Components' })

    // Titleless: the name is what the row is called.
    expect(within(table()).getByRole('link', { name: 'hero' })).toBeInTheDocument()
    expect(within(table()).getByText('—')).toBeInTheDocument()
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
    await userEvent.click(within(row('cta')).getByRole('link', { name: 'No instances' }))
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
