import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx, hash } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { renderRoute } from '../render'

const TRANSLATIONS = '/api/v1/projects/:project/envs/:env/translations/*'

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
})
