import { describe, expect, it, onTestFinished } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx, hash } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'

const TRANSLATIONS = '/api/v1/projects/:project/envs/:env/translations/*'

/** Somebody looked at this translation beside the source versions given. */
function reviewed(
  key: string,
  locale: string,
  versions: { sourceVersion: number; version: number },
) {
  state.reviews.set(documentId(key, locale), {
    sourceLocale: fx.project.defaultLocale,
    reviewedBy: 'user:u1',
    reviewedAt: '2026-09-17T09:00:00.000Z',
    ...versions,
  })
}

/** The source moves on, the way another editor's save would move it. */
function sourceIsAt(key: string, version: number) {
  const id = documentId(key, fx.project.defaultLocale)
  state.documents.get(id)!.version = version
}

/** Every review the panel sent, so a test can say what it claimed. */
function recordReviews(): { sent: { url: string; body: unknown }[] } {
  const recorded: { sent: { url: string; body: unknown }[] } = { sent: [] }
  const record = async ({ request }: { request: Request }) => {
    if (request.method !== 'POST' || !request.url.includes('/review')) return
    recorded.sent.push({ url: request.url, body: await request.clone().json() })
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return recorded
}

/** The `page` component, with whatever properties the test is about. */
function pageIs(properties: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const id = documentId('_schemas/page', 'en-US')
  state.documents.set(id, {
    ...state.documents.get(id)!,
    content: {
      type: 'object',
      title: 'Page',
      properties: { title: { type: 'string' }, ...properties },
      additionalProperties: false,
      'x-quillet': { order: ['title', ...Object.keys(properties)] },
      ...extra,
    },
  })
}

function documentHolds(key: string, locale: string, content: unknown) {
  const id = documentId(key, locale)
  const row = state.documents.get(id)!
  state.documents.set(id, fx.documentView({ ...row, content, contentHash: hash(content) }))
}

async function openPanel(path: string) {
  await renderRoute(path)
  return screen.findByRole('region', { name: 'Translations' })
}

describe('the Translations panel', () => {
  it('lists every project locale with its state, and marks the one on screen', async () => {
    pageIs({ body: { type: 'string' } })
    documentHolds('landing/spring', 'en-US', { title: 'Spring', body: 'Hello' })
    documentHolds('landing/spring', 'de-DE', { title: 'Frühling' })
    const panel = await openPanel('/p/acme/content/landing/spring')

    const en = await within(panel).findByRole('link', { name: /en-US/ })
    expect(en).toHaveAttribute('aria-current', 'page')
    expect(within(en.closest('li') as HTMLElement).getByText('Source')).toBeInTheDocument()

    const de = within(panel).getByRole('link', { name: /de-DE/ })
    expect(de).toHaveAttribute('href', expect.stringContaining('locale=de-DE'))
    expect(within(de.closest('li') as HTMLElement).getByText('Partial')).toBeInTheDocument()
    expect(
      within(de.closest('li') as HTMLElement).getByText('1 field inherited'),
    ).toBeInTheDocument()
  })

  it('says a locale is missing, and links to where it can be started', async () => {
    const panel = await openPanel('/p/acme/content/docs/intro')
    const de = await within(panel).findByRole('link', { name: /de-DE/ })
    expect(within(de.closest('li') as HTMLElement).getByText('Missing')).toBeInTheDocument()
    expect(de).toHaveAttribute('href', expect.stringContaining('locale=de-DE'))
  })

  it('is not there at all when the project has one locale', async () => {
    // Nothing to translate into: a list of one row saying "Source" would be
    // furniture, and asking the API for it would be a request for nothing.
    state.projects[0]!.locales = ['en-US']
    await renderRoute('/p/acme/content/landing/hero')
    await screen.findByRole('complementary', { name: 'About this document' })
    expect(screen.queryByRole('region', { name: 'Translations' })).toBeNull()
  })

  it('is not there for a component, which is written in one locale', async () => {
    // A `_schemas/*` body and a folder's `_index` are rules rather than
    // content: they are written in the default locale and nothing merges a
    // translation of them, so every row would say "Missing" about a document
    // that is not supposed to exist.
    await renderRoute('/p/acme/content/_schemas/page')
    await screen.findByRole('complementary', { name: 'About this document' })
    expect(screen.queryByRole('region', { name: 'Translations' })).toBeNull()
  })

  it('waits without claiming anything is missing', async () => {
    server.use(http.get(TRANSLATIONS, () => delay('infinite')))
    const panel = await openPanel('/p/acme/content/landing/hero')
    expect(within(panel).getByRole('status', { name: 'Loading translations' })).toBeInTheDocument()
    expect(within(panel).queryByText('Missing')).toBeNull()
  })

  it('says the status could not be loaded, and tries again', async () => {
    let broken = true
    server.use(
      http.get(TRANSLATIONS, () =>
        broken
          ? HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 })
          : undefined,
      ),
    )
    const panel = await openPanel('/p/acme/content/landing/hero')
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Broke.')
    broken = false
    await userEvent.click(within(panel).getByRole('button', { name: 'Try again' }))
    expect(await within(panel).findByText('Translated')).toBeInTheDocument()
  })

  describe('review', () => {
    it('says why the open translation needs review, with the source versions, and links to the source', async () => {
      reviewed('landing/hero', 'de-DE', { sourceVersion: 1, version: 1 })
      sourceIsAt('landing/hero', 2)
      const panel = await openPanel('/p/acme/content/landing/hero?locale=de-DE')

      expect(panel).toHaveTextContent(
        'Needs review: the source changed since this translation was reviewed (reviewed against v1; the source is v2 now).',
      )
      const link = within(panel).getByRole('link', { name: 'Open the source' })
      expect(link).toHaveAttribute('href', expect.stringContaining('locale=en-US'))
      expect(link).toHaveAttribute('target', '_blank')
      // Said out loud on every screen that shows it: the whole measure is
      // taken on drafts, not on what readers are being served.
      expect(panel).toHaveTextContent('Measured on drafts.')
    })

    it('marks the translation reviewed against what is on screen', async () => {
      const recorded = recordReviews()
      const panel = await openPanel('/p/acme/content/landing/hero?locale=de-DE')
      expect(panel).toHaveTextContent('Not yet reviewed against the source.')

      await userEvent.click(within(panel).getByRole('button', { name: 'Mark reviewed' }))
      await waitFor(() => expect(panel).toHaveTextContent('Reviewed against source v1'))

      expect(recorded.sent).toHaveLength(1)
      expect(recorded.sent[0]!.url).toContain('locale=de-DE')
      // Both numbers, because that is the claim the API verifies.
      expect(recorded.sent[0]!.body).toEqual({ sourceVersion: 1, version: 1 })
    })

    it('asks to save first', async () => {
      const panel = await openPanel('/p/acme/content/landing/hero?locale=de-DE')
      await userEvent.type(screen.getByLabelText('Title'), ' geändert')

      const button = within(panel).getByRole('button', { name: 'Mark reviewed' })
      await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'))
      expect(button).toHaveAccessibleDescription('Save your changes first.')
    })

    it('offers a refresh when the source changed during the review', async () => {
      let refused = true
      server.use(
        http.post('/api/v1/projects/:project/envs/:env/translations/*', () =>
          refused
            ? HttpResponse.json(
                {
                  error: 'conflict',
                  message: 'The source changed while you were reviewing. Refresh and look again.',
                },
                { status: 409 },
              )
            : undefined,
        ),
      )
      const panel = await openPanel('/p/acme/content/landing/hero?locale=de-DE')
      await userEvent.click(within(panel).getByRole('button', { name: 'Mark reviewed' }))

      expect(await within(panel).findByRole('alert')).toHaveTextContent(
        'The source changed while you were reviewing.',
      )
      refused = false
      await userEvent.click(within(panel).getByRole('button', { name: 'Refresh' }))
      // The banner goes and the panel is back on the answer the server has.
      await waitFor(() => expect(within(panel).queryByRole('alert')).toBeNull())
      expect(panel).toHaveTextContent('Not yet reviewed against the source.')
    })

    it('shows the other locales’ review state as a word beside completeness', async () => {
      pageIs({ body: { type: 'string' } })
      documentHolds('landing/spring', 'en-US', { title: 'Spring', body: 'Hello' })
      documentHolds('landing/spring', 'de-DE', { title: 'Frühling', body: 'Hallo' })
      const panel = await openPanel('/p/acme/content/landing/spring')

      const de = await within(panel).findByRole('link', { name: /de-DE/ })
      const row = de.closest('li') as HTMLElement
      // Two facts, two badges: complete and still needing a look.
      expect(within(row).getByText('Translated')).toBeInTheDocument()
      expect(within(row).getByText('Needs review')).toBeInTheDocument()
    })

    it('shows nothing about review for the source locale', async () => {
      const panel = await openPanel('/p/acme/content/landing/hero')
      const en = await within(panel).findByRole('link', { name: /en-US/ })
      expect(within(en.closest('li') as HTMLElement).queryByText(/review/i)).toBeNull()
      expect(within(panel).queryByRole('button', { name: 'Mark reviewed' })).toBeNull()
      expect(panel).not.toHaveTextContent('Measured on drafts.')
    })
  })
})
