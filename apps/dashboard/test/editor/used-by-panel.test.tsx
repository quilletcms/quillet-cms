import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx, type ReferencesView } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, seedNestedLake, state } from '../msw/state'
import { renderRoute } from '../render'

const REFERENCES = '/api/v1/projects/:project/envs/:env/references/*'

/** A document that points at `landing/hero`, from `places` slots of its body. */
function seedReferrer(key: string, locale: string, places: string[]) {
  const content: Record<string, unknown> = {}
  for (const place of places) content[place] = { $ref: 'landing/hero' }
  state.documents.set(
    documentId(key, locale),
    fx.documentView({ key, locale, title: null, content }),
  )
}

/** The editor of the seeded `landing/hero`, once its aside has settled. */
async function openHero() {
  const rendered = await renderRoute('/p/acme/content/landing/hero')
  const panel = await screen.findByRole('region', { name: 'Used by' })
  return { ...rendered, panel }
}

describe('the Used by panel', () => {
  it('waits without claiming the document is unreferenced', async () => {
    // Held for as long as the test runs: the populated state is not what this
    // is about, and a timer that had to outlast the route and the editor's
    // chunk would not on a loaded machine.
    server.use(http.get(REFERENCES, () => delay('infinite')))
    const { panel } = await openHero()

    expect(within(panel).getByRole('status', { name: 'Loading references' })).toBeInTheDocument()
    expect(within(panel).queryByText('Not referenced.')).toBeNull()
  })

  it('says the referrers could not be loaded, and tries again', async () => {
    // Broken for as long as the test says so rather than for one request: the
    // tree beside the editor asks the same question for the same row, and a
    // single failure would be spent before the panel ever mounted.
    let broken = true
    server.use(
      http.get(REFERENCES, () =>
        broken
          ? HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 })
          : undefined,
      ),
    )
    const { panel } = await openHero()

    expect(await within(panel).findByRole('alert')).toHaveTextContent('Broke.')
    broken = false
    await userEvent.click(within(panel).getByRole('button', { name: 'Try again' }))
    // Answered at last, and the answer is "nothing" — which a copy's card
    // says rather than going, because Add to data lake lives in it.
    expect(await within(panel).findByText('Not in any data lake.')).toBeInTheDocument()
    expect(within(panel).queryByRole('alert')).toBeNull()
  })

  // A copy always gets the card, referenced or not (design §16 item 11):
  // "Add to data lake" lives in it, so a copy nothing points at yet is exactly
  // the one somebody is about to put in a lake.
  it('for a copy nothing points at, shows only In data lakes, empty, with Add to data lake', async () => {
    const { panel } = await openHero()

    const lakes = await within(panel).findByRole('region', { name: 'In data lakes' })
    expect(within(lakes).getByText('Not in any data lake.')).toBeInTheDocument()
    expect(within(lakes).getByRole('button', { name: 'Add to data lake' })).toBeInTheDocument()
    expect(within(panel).queryByRole('region', { name: 'In documents' })).toBeNull()
    expect(within(panel).queryByText('In documents')).toBeNull()
  })

  it('lists one row per place, grouped by the document it is in', async () => {
    seedReferrer('pages/home', 'en-US', ['hero', 'footer'])
    seedReferrer('pages/about', 'de-DE', ['hero'])
    const { panel } = await openHero()

    const home = await within(panel).findByRole('link', { name: 'pages/home' })
    expect(home).toHaveAttribute('href', expect.stringContaining('/p/acme/content/pages/home'))
    // Both places under the one document, rather than the document twice.
    const row = home.closest('li') as HTMLElement
    expect(within(row).getByText('hero')).toBeInTheDocument()
    expect(within(row).getByText('footer')).toBeInTheDocument()

    // The locale is only worth saying where it differs from the one being
    // edited — every other row would carry the same `en-US` badge for nothing.
    const about = within(panel).getByRole('link', { name: 'pages/about' })
    expect(within(about.closest('li') as HTMLElement).getByText('de-DE')).toBeInTheDocument()
    expect(within(row).queryByText('en-US')).toBeNull()
    expect(about).toHaveAttribute('href', expect.stringContaining('locale=de-DE'))
  })

  it('shows fifty places and counts the rest', async () => {
    const usedBy = Array.from({ length: 63 }, (_, at) => ({
      key: `pages/p${at}`,
      locale: 'en-US',
      path: `hero.${at}`,
      preview: null,
    }))
    server.use(http.get(REFERENCES, () => HttpResponse.json({ usedBy } satisfies ReferencesView)))
    const { panel } = await openHero()

    await waitFor(() => expect(within(panel).getAllByRole('link')).toHaveLength(50))
    // Places rather than documents, because that is what the rows are.
    expect(within(panel).getByText('and 13 more places')).toBeInTheDocument()
  })

  it('lists each lake holding the copy with its field name, linking to the lake', async () => {
    seedLakeWorld()
    await renderRoute('/p/acme/content/common/done')
    const panel = await screen.findByRole('region', { name: 'Used by' })
    const lakes = await within(panel).findByRole('region', { name: 'In data lakes' })

    const checkout = await within(lakes).findByRole('link', { name: 'checkout-errors' })
    const buttons = within(lakes).getByRole('link', { name: 'common-buttons' })
    expect(checkout).toHaveAttribute('href', '/p/acme/lakes/checkout-errors')
    expect(buttons).toHaveAttribute('href', '/p/acme/lakes/common-buttons')
    for (const link of [checkout, buttons]) {
      expect(within(link.closest('li') as HTMLElement).getByText('as done')).toBeInTheDocument()
    }
    expect(within(lakes).queryByText('Not in any data lake.')).toBeNull()
    // A lake is not a document to go and edit, so it is not listed as one.
    expect(within(panel).queryByRole('region', { name: 'In documents' })).toBeNull()
  })

  it('names a nested lake’s field by its path', async () => {
    seedLakeWorld()
    seedNestedLake()
    await renderRoute('/p/acme/content/errors/card-declined')
    const panel = await screen.findByRole('region', { name: 'Used by' })
    const lakes = await within(panel).findByRole('region', { name: 'In data lakes' })

    const site = await within(lakes).findByRole('link', { name: 'site' })
    expect(
      within(site.closest('li') as HTMLElement).getByText('as errors.card-declined'),
    ).toBeInTheDocument()
  })

  it('lists the documents under In documents, apart from the lakes', async () => {
    seedLakeWorld()
    state.documents.set(
      documentId('pages/checkout', 'en-US'),
      fx.documentView({
        key: 'pages/checkout',
        title: null,
        content: { confirm: { $ref: 'common/done' } },
      }),
    )
    await renderRoute('/p/acme/content/common/done')
    const panel = await screen.findByRole('region', { name: 'Used by' })

    const documents = await within(panel).findByRole('region', { name: 'In documents' })
    expect(within(documents).getByRole('link', { name: 'pages/checkout' })).toBeInTheDocument()
    expect(within(documents).queryByRole('link', { name: 'checkout-errors' })).toBeNull()
    const lakes = within(panel).getByRole('region', { name: 'In data lakes' })
    expect(within(lakes).queryByRole('link', { name: 'pages/checkout' })).toBeNull()
  })

  it('is offered on a text copy', async () => {
    seedLakeWorld()
    await renderRoute('/p/acme/content/errors/card-declined')
    const panel = await screen.findByRole('region', { name: 'Used by' })

    const link = await within(panel).findByRole('link', { name: 'checkout-errors' })
    expect(
      within(link.closest('li') as HTMLElement).getByText('as cardDeclined'),
    ).toBeInTheDocument()
  })

  it('is not offered for a schema or for folder settings', async () => {
    await renderRoute('/p/acme/content/landing/_index')
    await waitFor(() => expect(screen.getByLabelText('Title')).toBeInTheDocument())
    expect(screen.queryByRole('region', { name: 'Used by' })).toBeNull()
  })

  // `_lakes/<name>` is never an editor: the content route sends it to the
  // lake's own page (Task 2), so there is no copy's panel to draw there.
  it('is never drawn for a data lake, which opens on its own page', async () => {
    seedLakeWorld()
    const { router } = await renderRoute('/p/acme/content/_lakes/checkout-errors')
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/p/acme/lakes/checkout-errors'),
    )
    expect(screen.queryByRole('region', { name: 'Used by' })).toBeNull()
  })
})
