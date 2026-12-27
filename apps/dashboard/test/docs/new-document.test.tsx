import { beforeEach, describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { KEY_TAKEN_MESSAGE, KEYS_UNCHECKED_MESSAGE } from '@/lib/key'

const FOLDER_ONLY = 'Folder docs/ accepts changes only from the CLI.'
const BROKE = 'The document store is unreachable.'

const LIST = '/api/v1/projects/:project/envs/:env/documents'

/**
 * Breaks the dialog's own listing — every key in the environment — and not the
 * tree's. The tree asks for one folder (`?prefix=`), the guard asks for all of
 * it, so breaking the second leaves the button the dialog opens from on screen.
 */
function whenTheKeyListingIs(respond: () => Promise<Response | undefined> | Response | undefined) {
  server.use(
    http.get(LIST, ({ request }) =>
      new URL(request.url).searchParams.get('prefix') ? undefined : respond(),
    ),
  )
}

beforeEach(() => {
  const index = fx.documentView({
    key: 'docs/_index',
    content: { title: 'Documentation', defaultType: 'md' },
  })
  state.documents.set(documentId(index.key, index.locale), index)
})

/** Opens the dialog from the folder in view, and hands back its key input. */
async function openDialog(path = '/p/acme/content?prefix=docs%2F') {
  const rendered = await renderRoute(path)
  // A kind first, then the form that suits it: the button is a menu now.
  await userEvent.click(await screen.findByRole('button', { name: 'New' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Document' }))
  return { ...rendered, key: await screen.findByLabelText('Key') }
}

/**
 * The same, waiting for the key listing to land.
 *
 * Every test that expects a submit to go through has to: the button is disabled
 * until the duplicate-key guard has something to check against.
 */
async function openReadyDialog(path?: string) {
  const rendered = await openDialog(path)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Create document' })).toBeEnabled())
  return rendered
}

describe('creating a document', () => {
  it('starts from the folder in view and the folder’s own default type', async () => {
    const { key } = await openDialog()

    // The key begins where the person is standing; they type the rest.
    expect(key).toHaveValue('docs/')
    // `docs/_index` says `defaultType: 'md'`, so Markdown is preselected.
    expect(screen.getByRole('radio', { name: 'Markdown' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Structured' })).not.toBeChecked()
    expect(screen.getByLabelText('Locale')).toHaveTextContent('en-US')
  })

  it('creates the document with an empty body of the right shape, and opens it', async () => {
    const { router, key } = await openReadyDialog()
    await userEvent.type(key, 'getting-started')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/p/acme/content/docs/getting-started'),
    )
    // `toMatchObject`: the docs layout still applies its own `prefix` default.
    expect(router.state.location.search).toMatchObject({ locale: 'en-US' })

    const created = state.documents.get(documentId('docs/getting-started', 'en-US'))
    expect(created).toMatchObject({ type: 'md', content: '' })
  })

  it('sends {} rather than an empty string for a structured document', async () => {
    const { key } = await openReadyDialog()
    await userEvent.type(key, 'settings')
    await userEvent.click(screen.getByRole('radio', { name: 'Structured' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() =>
      expect(state.documents.get(documentId('docs/settings', 'en-US'))).toMatchObject({
        type: 'json',
        content: {},
      }),
    )
  })

  // `landing/_index` binds the folder to `hero`, which requires a `title`: a
  // body of `{}` is exactly what that folder refuses, so the dialog starts the
  // document with what the schema in force asks for.
  it('seeds a structured body from the folder’s schema, so a required field does not refuse it', async () => {
    const { router, key } = await openReadyDialog('/p/acme/content?prefix=landing%2F')
    await userEvent.type(key, 'promo')
    expect(screen.getByRole('radio', { name: 'Structured' })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/p/acme/content/landing/promo'),
    )
    expect(state.documents.get(documentId('landing/promo', 'en-US'))).toMatchObject({
      type: 'json',
      content: { title: '' },
    })
  })

  // The API measures a plural against the row's own locale, so a document
  // created in `uk-UA` has to start with the Ukrainian forms, not the default
  // locale's `one` and `other`.
  it('seeds a required plural for the locale the document is created in', async () => {
    state.projects[0].locales = ['en-US', 'uk-UA']
    const hero = state.documents.get(documentId('_schemas/hero', 'en-US'))!
    state.documents.set(documentId('_schemas/hero', 'en-US'), {
      ...hero,
      content: {
        type: 'object',
        properties: {
          items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
        },
        required: ['items'],
      },
    })

    const { key } = await openReadyDialog('/p/acme/content?prefix=landing%2F')
    await userEvent.type(key, 'promo')
    await userEvent.click(screen.getByLabelText('Locale'))
    await userEvent.click(await screen.findByRole('option', { name: 'uk-UA' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() =>
      expect(state.documents.get(documentId('landing/promo', 'uk-UA'))).toMatchObject({
        type: 'json',
        content: {
          items: {
            one: '{{ count }}',
            few: '{{ count }}',
            many: '{{ count }}',
            other: '{{ count }}',
          },
        },
      }),
    )
  })

  it('shows a refusal of the body in the dialog, with the path it is about', async () => {
    server.use(
      http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.title': 'Must be a string.' },
          },
          { status: 422 },
        ),
      ),
    )
    const { key } = await openReadyDialog('/p/acme/content?prefix=landing%2F')
    await userEvent.type(key, 'promo')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    // The dialog has no field for the body, so the message would be an
    // orphan; the path is the one thing that tells the person where to look.
    const banner = await screen.findByTestId('form-banner')
    expect(banner).toHaveTextContent('title: Must be a string.')
    expect(screen.getByRole('dialog')).toContainElement(banner)
  })

  it('says how a key may be spelled, under the key, without asking the server', async () => {
    const { key } = await openReadyDialog()
    await userEvent.clear(key)
    await userEvent.type(key, 'Docs/X')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() => expect(key).toHaveAccessibleDescription(/lowercase letters/))
    expect(state.documents.has(documentId('Docs/X', 'en-US'))).toBe(false)
  })

  it('refuses a key that is already taken, without asking the server', async () => {
    const seen: string[] = []
    const watch = ({ request }: { request: Request }) => {
      if (request.method !== 'GET') seen.push(`${request.method} ${new URL(request.url).pathname}`)
    }
    server.events.on('request:start', watch)

    // The listing the check reads has to have landed before "no PUT" means
    // anything: an unanswered listing knows of no keys and would refuse none.
    const { key } = await openReadyDialog()
    await userEvent.type(key, 'intro')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    await waitFor(() =>
      expect(key).toHaveAccessibleDescription(expect.stringContaining(KEY_TAKEN_MESSAGE)),
    )
    // The API's `PUT` is an upsert, so the request that would have "created"
    // this document would in fact have blanked the one that is there.
    expect(seen).toEqual([])
    expect(state.documents.get(documentId('docs/intro', 'en-US'))).toMatchObject({
      content: '# Intro',
      version: 2,
    })
    server.events.removeListener('request:start', watch)
  })

  it('counts a key taken whichever locale holds it', async () => {
    const { key } = await openReadyDialog()
    await userEvent.clear(key)
    await userEvent.type(key, 'landing/hero')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    // `landing/hero` exists in en-US and de-DE; the dialog is offering to create it
    // in en-US, and the en-US copy is exactly what the upsert would have blanked.
    await waitFor(() => expect(key).toHaveAccessibleDescription(/already exists/))
  })

  it('will not create while it still does not know which keys are taken', async () => {
    whenTheKeyListingIs(() => delay('infinite') as never)
    await openDialog()

    // Disabled rather than optimistic: the API's `PUT` is an upsert, so a
    // "create" onto an occupied key blanks the document that is already there.
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Create document' })).toBeDisabled()
    expect(within(dialog).getByRole('status')).toHaveTextContent('Checking existing keys')
  })

  it('says so and offers a retry when the key listing fails, and stays refused', async () => {
    // Broken until the test mends it: the tree beside the page reads the same
    // listing and has asked before the dialog opens, so "the first attempt"
    // is not the dialog's to fail.
    let broken = true
    whenTheKeyListingIs(() =>
      broken
        ? HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })
        : undefined,
    )
    await openDialog()

    const dialog = await screen.findByRole('dialog')
    const banner = await within(dialog).findByRole('alert')
    expect(banner).toHaveTextContent(KEYS_UNCHECKED_MESSAGE)
    expect(within(dialog).getByRole('button', { name: 'Create document' })).toBeDisabled()

    broken = false
    await userEvent.click(within(banner).getByRole('button', { name: 'Try again' }))

    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Create document' })).toBeEnabled(),
    )
    expect(within(dialog).queryByRole('alert')).toBeNull()
  })

  it('shows a folder policy refusal in the dialog, in the API’s own words', async () => {
    server.use(
      http.put('/api/v1/projects/:project/envs/:env/documents/*', () =>
        HttpResponse.json({ error: 'forbidden', message: FOLDER_ONLY }, { status: 403 }),
      ),
    )
    const { key } = await openReadyDialog()
    await userEvent.type(key, 'from-the-dashboard')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    // In the dialog rather than behind it: the decision is being made here.
    const banner = await screen.findByTestId('form-banner')
    expect(banner).toHaveTextContent(FOLDER_ONLY)
    expect(screen.getByRole('dialog')).toContainElement(banner)
  })
})

describe('a folder whose component is a singleton', () => {
  /** `landing/` bound to `settings`, which has one instance and it is not here. */
  beforeEach(() => {
    const index = fx.documentView({
      key: 'landing/_index',
      title: null,
      content: { defaultSchema: 'settings' },
    })
    state.documents.set(documentId(index.key, index.locale), index)
  })

  it('refuses a new document there, under the key, with the API’s own sentence', async () => {
    const { key } = await openReadyDialog('/p/acme/content?prefix=landing%2F')

    await userEvent.type(key, 'winter')
    await userEvent.click(screen.getByRole('button', { name: 'Create document' }))

    // Said before the request, because the refusal is about the *folder*
    // somebody chose rather than about anything they typed — and the sentence
    // is the API's, which names the key the one instance does belong at.
    await waitFor(() => expect(key).toHaveAttribute('aria-invalid', 'true'))
    expect(
      document.getElementById(key.getAttribute('aria-describedby')!.split(' ').pop()!),
    ).toHaveTextContent('`settings` is a singleton; its one instance is `_singletons/settings`.')
  })
})

/**
 * Making content is a choice of kind, then a form that suits it (spec §4.2).
 *
 * A component instance was reachable only from a row menu on another screen,
 * which is most of "the process of creating component instances is not clear".
 */
const ROOT = '/p/acme/content'

/** The one component the seed flags `x-quillet.page`, added per test that needs it. */
function seedPageComponent() {
  state.documents.set(
    documentId('_schemas/landing-page', 'en-US'),
    fx.documentView({ key: '_schemas/landing-page', title: null, content: fx.landingPageSchema }),
  )
}

describe('the New menu', () => {
  it('offers a document or a component instance', async () => {
    await renderRoute(ROOT)
    await userEvent.click(await screen.findByRole('button', { name: 'New' }))
    expect(screen.getByRole('menuitem', { name: 'Document' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Component instance' })).toBeInTheDocument()
  })

  it('still creates a plain document, unchanged', async () => {
    await renderRoute(ROOT)
    await userEvent.click(await screen.findByRole('button', { name: 'New' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Document' }))
    const dialog = await screen.findByRole('dialog', { name: 'New document' })
    expect(within(dialog).getByLabelText('Key')).toBeInTheDocument()
  })

  it('creates an instance from Content, seeded and bound', async () => {
    await renderRoute(ROOT)
    await userEvent.click(await screen.findByRole('button', { name: 'New' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Component instance' }))
    const dialog = await screen.findByRole('dialog', { name: 'New component instance' })

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Component' }))
    await userEvent.click(await screen.findByRole('option', { name: 'hero' }))

    const key = within(dialog).getByLabelText('Key')
    await userEvent.clear(key)
    await userEvent.type(key, 'from-content')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() => {
      const written = state.documents.get('from-content@en-US')
      expect(written?.schema).toBe('hero')
      // Seeded rather than empty: the API measures every write against the
      // component in force, so `{}` for a component with a required field
      // would be refused.
      expect(written?.content).not.toEqual({})
    })
  })
})

/**
 * Page is a third branch of the same menu (spec §3.4, §3.5): the Component
 * instance branch with its component list narrowed to what the API flags a
 * page, reusing `bindingFor` and `seedFor` rather than holding a second
 * opinion about how a document is bound.
 */
describe('the New menu, and pages', () => {
  it('offers Page first', async () => {
    await renderRoute(ROOT)
    await userEvent.click(await screen.findByRole('button', { name: 'New' }))
    const items = screen.getAllByRole('menuitem').map((item) => item.textContent)
    expect(items).toEqual(['Page', 'Document', 'Component instance'])
  })

  it('says so, with a way to make one, when the environment has no page components', async () => {
    await renderRoute(ROOT)
    await userEvent.click(await screen.findByRole('button', { name: 'New' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Page' }))
    const dialog = await screen.findByRole('dialog', { name: 'New page' })

    // The menu entry hides nothing: it says why there is no form yet, rather
    // than being missing for a reason nobody can see.
    expect(within(dialog).queryByRole('combobox', { name: 'Component' })).toBeNull()
    // Repointed at the seeded route, not the generic one — the builder it
    // opens starts with the SEO group already there.
    expect(within(dialog).getByRole('link', { name: 'New page component' })).toHaveAttribute(
      'href',
      expect.stringContaining('kind=page'),
    )
  })

  it('offers only page components when the kind is Page', async () => {
    seedPageComponent()
    await renderRoute(ROOT)
    await userEvent.click(await screen.findByRole('button', { name: 'New' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Page' }))
    const dialog = await screen.findByRole('dialog', { name: 'New page' })

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Component' }))
    expect(await screen.findByRole('option', { name: 'Landing page' })).toBeInTheDocument()
    // `hero` is a component, not a page component.
    expect(screen.queryByRole('option', { name: 'hero' })).toBeNull()
    // Nor the escape hatch the instance branch offers: a component made from
    // here would not itself be flagged a page, and the dialog never guesses.
    expect(screen.queryByRole('option', { name: 'Create a component…' })).toBeNull()
  })

  it('seeds the body from the page component and sends its schema, as the instance branch does', async () => {
    seedPageComponent()
    await renderRoute(ROOT)
    await userEvent.click(await screen.findByRole('button', { name: 'New' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Page' }))
    const dialog = await screen.findByRole('dialog', { name: 'New page' })

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Component' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Landing page' }))

    const key = within(dialog).getByLabelText('Key')
    await userEvent.clear(key)
    await userEvent.type(key, 'about')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create instance' }))

    await waitFor(() => {
      const written = state.documents.get('about@en-US')
      expect(written?.schema).toBe('landing-page')
      // Seeded from `landing-page`'s required fields, the same `seedFor` the
      // instance branch already calls.
      expect(written?.content).toMatchObject({ seo: {}, blocks: [] })
    })
  })
})

/**
 * A singleton has one instance and it lives at a key of its own (spec §4.3).
 *
 * The library's row menu never offers "New instance" for one — it offers "Open
 * instance" — so `NewInstanceForm` has never had to know. A Component select
 * that lists every component does have to.
 */
it('sends a singleton to its one fixed key rather than creating a second', async () => {
  await renderRoute(ROOT)
  await userEvent.click(await screen.findByRole('button', { name: 'New' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Component instance' }))
  const dialog = await screen.findByRole('dialog', { name: 'New component instance' })

  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Component' }))
  await userEvent.click(await screen.findByRole('option', { name: 'Settings' }))

  // The sentence the dashboard already owns, not a second one written here.
  expect(await within(dialog).findByText(/is a singleton/)).toBeInTheDocument()
  // And no form to create a second with.
  expect(within(dialog).queryByRole('button', { name: 'Create instance' })).toBeNull()
  expect(within(dialog).getByRole('link', { name: /Open instance/ })).toBeInTheDocument()
})

/**
 * A component named where you first need one (spec §4.4).
 *
 * A legal draft state: the API refuses to *publish* a document whose component
 * was never published, never to save one.
 */
it('creates a component and its first instance together', async () => {
  await renderRoute(ROOT)
  await userEvent.click(await screen.findByRole('button', { name: 'New' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Component instance' }))
  const dialog = await screen.findByRole('dialog', { name: 'New component instance' })

  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Component' }))
  await userEvent.click(await screen.findByRole('option', { name: 'Create a component…' }))
  await userEvent.type(within(dialog).getByLabelText('Name'), 'pricing-card')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create component' }))

  // The component exists as a draft, and the dialog comes back with it chosen.
  await waitFor(() => expect(state.documents.has('_schemas/pricing-card@en-US')).toBe(true))
  expect(await within(dialog).findByRole('combobox', { name: 'Component' })).toHaveTextContent(
    'pricing-card',
  )
  // And the instance form is on screen, ready for the key.
  expect(await within(dialog).findByRole('button', { name: 'Create instance' })).toBeInTheDocument()
})
