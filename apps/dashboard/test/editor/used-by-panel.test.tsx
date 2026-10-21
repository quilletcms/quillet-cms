import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx, type ReferencesView } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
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
    // Answered at last, and the answer is "nothing": the card goes.
    await waitFor(() => expect(panel).not.toBeInTheDocument())
  })

  // A card only when the document is referenced (spec §5.3): "not referenced"
  // on every instance in the project is a card most of them carry for nothing.
  it('draws nothing once it knows nothing points at the document', async () => {
    // Not `openHero`: the tree may have asked the same question first, and
    // then there is never a card to find.
    await renderRoute('/p/acme/content/landing/hero')
    await screen.findByRole('complementary', { name: 'About this document' })
    await waitFor(() =>
      expect(screen.queryByRole('status', { name: 'Loading references' })).toBeNull(),
    )
    expect(screen.queryByRole('region', { name: 'Used by' })).toBeNull()
    expect(screen.queryByText('Not referenced.')).toBeNull()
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

  it('is not offered for a schema or for folder settings', async () => {
    await renderRoute('/p/acme/content/landing/_index')
    await waitFor(() => expect(screen.getByLabelText('Title')).toBeInTheDocument())
    expect(screen.queryByRole('region', { name: 'Used by' })).toBeNull()
  })
})
