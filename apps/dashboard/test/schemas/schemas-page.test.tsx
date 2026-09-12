import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'

const SCHEMAS = '/api/v1/projects/:project/envs/:env/schemas'
const VALIDATE = '/api/v1/projects/:project/envs/:env/schemas/:name/validate'
const BROKE = 'The schema store is unreachable.'

/** Empties the environment of schemas, which is the only way this screen is. */
function withoutSchemas() {
  for (const [id, document] of state.documents) {
    if (document.key.startsWith('_schemas/')) state.documents.delete(id)
  }
}

const table = () => screen.getByRole('table', { name: 'Schemas' })
const row = (name: string) => within(table()).getByRole('row', { name: new RegExp(`^${name}`) })

describe('the schemas page', () => {
  it('says it is loading while the listing is in flight', async () => {
    server.use(http.get(SCHEMAS, () => delay('infinite') as never))
    await renderRoute('/p/acme/schemas')

    expect(await screen.findByRole('status', { name: 'Loading schemas' })).toBeInTheDocument()
  })

  it('offers the first schema when there are none, rather than an empty table', async () => {
    withoutSchemas()
    await renderRoute('/p/acme/schemas')

    expect(await screen.findByText('No schemas yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New schema' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('says what went wrong, and offers to try again', async () => {
    server.use(
      http.get(SCHEMAS, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/schemas')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(BROKE)
    // Beside the alert rather than in it: the live region is the sentence.
    expect(within(alert).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('lists every schema with its two versions and what uses it', async () => {
    await renderRoute('/p/acme/schemas')
    await screen.findByRole('table', { name: 'Schemas' })

    // Published once and edited since: a draft v2 over a live v1, in force for
    // both locales of `landing/hero`.
    const hero = row('hero')
    expect(within(hero).getByRole('link', { name: 'hero' })).toHaveAttribute(
      'href',
      expect.stringContaining('/p/acme/docs/_schemas/hero'),
    )
    expect(within(hero).getByText('v2')).toBeInTheDocument()
    expect(within(hero).getByText('v1')).toBeInTheDocument()
    expect(within(hero).getByText('2')).toBeInTheDocument()

    // A draft nobody has published, and nothing is bound to yet.
    const cta = row('cta')
    expect(within(cta).getByText('Not published')).toBeInTheDocument()
    expect(within(cta).getByText('0')).toBeInTheDocument()
  })

  it('marks Schemas as the page being looked at, and says so in the breadcrumb', async () => {
    await renderRoute('/p/acme/schemas')
    await screen.findByRole('table', { name: 'Schemas' })

    const sections = screen.getByRole('navigation', { name: 'Project sections' })
    expect(sections.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(within(sections).getByRole('link', { name: 'Schemas' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Schemas')
  })
})

describe('validating every document a schema is in force for', () => {
  it('reports each one, with the first problem and a way to go and fix it', async () => {
    // `landing/hero` in English loses its title, which its schema requires.
    state.documents.set(
      documentId('landing/hero', 'en-US'),
      fx.documentView({ content: { subtitle: 7 } }),
    )
    await renderRoute('/p/acme/schemas')
    await screen.findByRole('table', { name: 'Schemas' })

    await userEvent.click(
      within(row('hero')).getByRole('button', { name: 'Validate all hero documents' }),
    )

    const results = await screen.findByRole('dialog', { name: 'Validation results' })
    // The German copy still has its title, so it passes.
    const german = await within(results).findByRole('link', { name: 'landing/hero (de-DE)' })
    expect(german.closest('li')).toHaveTextContent('Valid')

    const english = within(results).getByRole('link', { name: 'landing/hero (en-US)' })
    // The first message, not all of them: this is a report to act on, and the
    // document's own editor is where the rest of them are.
    expect(english.closest('li')).toHaveTextContent('Missing `title`.')
    expect(english).toHaveAttribute('href', expect.stringContaining('/p/acme/docs/landing/hero'))
  })

  it('says so when nothing is bound to the schema', async () => {
    await renderRoute('/p/acme/schemas')
    await screen.findByRole('table', { name: 'Schemas' })

    await userEvent.click(
      within(row('cta')).getByRole('button', { name: 'Validate all cta documents' }),
    )

    expect(await screen.findByText('No documents use this schema')).toBeInTheDocument()
  })

  it('keeps a failed check inside the sheet, with a way to run it again', async () => {
    server.use(
      http.post(VALIDATE, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/schemas')
    await screen.findByRole('table', { name: 'Schemas' })

    await userEvent.click(
      within(row('hero')).getByRole('button', { name: 'Validate all hero documents' }),
    )

    const results = await screen.findByRole('dialog', { name: 'Validation results' })
    const alert = await within(results).findByRole('alert')
    expect(alert).toHaveTextContent(BROKE)
    expect(within(results).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('downloading the generated types', () => {
  const originals = {
    create: URL.createObjectURL as ((blob: Blob) => string) | undefined,
    revoke: URL.revokeObjectURL as ((url: string) => void) | undefined,
  }

  afterEach(() => {
    URL.createObjectURL = originals.create!
    URL.revokeObjectURL = originals.revoke!
    vi.restoreAllMocks()
  })

  /** The one gesture a download is, from the page's side: an anchor clicked. */
  function watchTheBrowser() {
    const downloads: string[] = []
    URL.createObjectURL = vi.fn(() => 'blob:types')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download)
    })
    return downloads
  }

  it('hands the published types to the browser', async () => {
    const downloads = watchTheBrowser()
    await renderRoute('/p/acme/schemas')
    await screen.findByRole('table', { name: 'Schemas' })

    await userEvent.click(screen.getByRole('button', { name: 'Download types' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download published types' }))

    await waitFor(() => expect(downloads).toEqual(['quillet-acme-main.d.ts']))
  })

  it('offers the drafts as a second choice, in a file of their own', async () => {
    const downloads = watchTheBrowser()
    await renderRoute('/p/acme/schemas')
    await screen.findByRole('table', { name: 'Schemas' })

    await userEvent.click(screen.getByRole('button', { name: 'Download types' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download draft types' }))

    await waitFor(() => expect(downloads).toEqual(['quillet-acme-main.draft.d.ts']))
  })

  it('says so when the file cannot be fetched, rather than saving an error page', async () => {
    watchTheBrowser()
    server.use(
      http.get('/api/v1/projects/:project/envs/:env/types', () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/schemas')
    await screen.findByRole('table', { name: 'Schemas' })

    await userEvent.click(screen.getByRole('button', { name: 'Download types' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download published types' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(BROKE)
  })
})
