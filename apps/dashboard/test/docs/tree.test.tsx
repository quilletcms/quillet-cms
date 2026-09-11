import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { fx, type DocumentPage, type DocumentView } from '../msw/fixtures'
import { copy } from '@/lib/copy'

const LIST = '/api/v1/projects/:project/envs/:env/documents'

function seed(...documents: DocumentView[]) {
  for (const document of documents) {
    state.documents.set(documentId(document.key, document.locale), document)
  }
}

/**
 * The tree the tests below read: a titled folder with a document and a
 * sub-folder in it, and a second folder holding one document in two locales.
 * The seed already carries `landing/hero` (en, de) and `docs/intro`.
 */
beforeEach(() => {
  seed(
    fx.documentView({
      key: 'docs/_index',
      type: 'json',
      content: {
        title: 'Documentation',
        order: 1,
        defaultType: 'md',
        description: 'How it works.',
      },
    }),
    fx.documentView({ key: 'docs/guides/a', type: 'md', content: '# A' }),
  )
})

/** Answers every page of the listing with a 500, for as long as the test asks. */
function listingFails() {
  server.use(
    http.get(LIST, () =>
      HttpResponse.json(
        { error: 'internal', message: 'The document store is unreachable.' },
        { status: 500 },
      ),
    ),
  )
}

const tree = () => screen.getByRole('tree', { name: 'Documents' })
const items = () => within(tree()).getAllByRole('treeitem')
/** The anchor inside a row: the row is the `treeitem`, the link is the address. */
const linkIn = (row: HTMLElement) => within(row).getByRole('link')

describe('the document tree', () => {
  it('says it is loading before the first page arrives', async () => {
    await renderRoute('/p/acme/docs')
    expect(screen.getByRole('status', { name: 'Loading documents' })).toBeInTheDocument()
    expect(await screen.findByRole('treeitem', { name: /Documentation/ })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading documents' })).toBeNull()
  })

  it('shows the top level as folders, titled by their _index, and no documents', async () => {
    await renderRoute('/p/acme/docs')
    await screen.findByRole('treeitem', { name: /Documentation/ })

    // `docs/` is named by its `_index`; `landing/`'s names no title of its own
    // and so keeps its key, and `_schemas/` has none at all. `docs/` comes
    // first because it asked for `order: 1`; the other two say nothing about
    // their order and so sort after everything that does.
    expect(items().map((item) => item.textContent)).toEqual([
      'Documentation2',
      '_schemas2',
      'landing1',
    ])
    // Every top-level key lives in a folder, so nothing is a document here.
    expect(items().every((item) => item.getAttribute('aria-expanded') === 'false')).toBe(true)
  })

  it('sorts folders by order, with the unordered last — the way delivery lists', async () => {
    state.documents.clear()
    seed(
      fx.documentView({ key: 'alpha/a' }),
      fx.documentView({ key: 'beta/b' }),
      fx.documentView({ key: 'beta/_index', title: null, content: { order: 2 } }),
      fx.documentView({ key: 'gamma/c' }),
      fx.documentView({ key: 'gamma/_index', title: null, content: { order: 1 } }),
    )
    await renderRoute('/p/acme/docs')
    await screen.findByRole('treeitem', { name: /gamma/ })

    // `alpha` is not first: a folder nobody has arranged is not claiming to be.
    expect(items().map((item) => item.textContent)).toEqual(['gamma1', 'beta1', 'alpha1'])
  })

  it('opens a folder by putting it in the URL, and shows what is inside', async () => {
    const { router } = await renderRoute('/p/acme/docs')
    // The row is the `treeitem`; the link inside it is what carries the address.
    const folder = linkIn(await screen.findByRole('treeitem', { name: /Documentation/ }))
    expect(folder).toHaveAttribute('href', '/p/acme/docs?prefix=docs%2F')

    await userEvent.click(folder)

    await waitFor(() => expect(router.state.location.search).toEqual({ prefix: 'docs/' }))
    expect(await screen.findByRole('treeitem', { name: /guides/ })).toBeInTheDocument()
    // The document link carries the folder it lives in, so opening it does not
    // fold the tree back to the root under the person.
    const intro = linkIn(screen.getByRole('treeitem', { name: /intro/ }))
    expect(intro).toHaveAttribute('href', '/p/acme/docs/docs/intro?prefix=docs%2F')
  })

  it('keeps the environment on every hop through the tree', async () => {
    const { router } = await renderRoute('/p/acme/docs?env=staging')
    const folder = linkIn(await screen.findByRole('treeitem', { name: /Documentation/ }))
    expect(folder).toHaveAttribute('href', '/p/acme/docs?env=staging&prefix=docs%2F')

    await userEvent.click(folder)

    await waitFor(() =>
      expect(router.state.location.search).toEqual({ env: 'staging', prefix: 'docs/' }),
    )
    expect(linkIn(await screen.findByRole('treeitem', { name: /intro/ }))).toHaveAttribute(
      'href',
      '/p/acme/docs/docs/intro?env=staging&prefix=docs%2F',
    )
  })

  it('shows a document once, however many locales it has', async () => {
    await renderRoute('/p/acme/docs?prefix=landing%2F')
    const hero = await screen.findByRole('treeitem', { name: /hero/ })
    expect(hero).toHaveTextContent('de · en')
    expect(items()).toHaveLength(1)
  })

  it('follows nextCursor until the listing is exhausted', async () => {
    // The double answers one page; the real API pages at 100, so the draining
    // is arranged here rather than left to a fixture that never needs it.
    const page = (items: DocumentView[], nextCursor: string | null): DocumentPage => ({
      items,
      nextCursor,
    })
    server.use(
      http.get(LIST, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor')
        return HttpResponse.json(
          cursor === 'p2'
            ? page([fx.documentView({ key: 'beta' })], null)
            : page([fx.documentView({ key: 'alpha' })], 'p2'),
        )
      }),
    )

    await renderRoute('/p/acme/docs')

    expect(await screen.findByRole('treeitem', { name: /beta/ })).toBeInTheDocument()
    expect(items().map((item) => item.textContent)).toEqual(['alphaen', 'betaen'])
  })

  it('offers somewhere to start when the project has no documents', async () => {
    state.documents.clear()
    await renderRoute('/p/acme/docs')
    expect(await screen.findByText('No documents yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New document' })).toBeInTheDocument()
    expect(screen.queryByRole('tree')).toBeNull()
    // No rows, so no F2 and no Delete: a hint about keys that do nothing is
    // one more thing for a screen reader to read out and act on in vain.
    expect(screen.queryByText(/Press F2 to rename/)).toBeNull()
  })

  it('says what went wrong, and offers to try again', async () => {
    listingFails()
    await renderRoute('/p/acme/docs')

    // Scoped to the sidebar: the summary beside it reads the same listing and
    // says so too, and an unscoped query would not know which one it found.
    const sidebar = within(screen.getByRole('complementary', { name: 'Project' }))
    expect(await sidebar.findByRole('alert')).toHaveTextContent(
      'The document store is unreachable.',
    )
    expect(sidebar.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
  })

  it('names where you are, one crumb per folder', async () => {
    await renderRoute('/p/acme/docs?prefix=docs%2Fguides%2F')
    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' })
    expect(breadcrumb).toHaveTextContent(/^Acme\s*\/\s*docs\s*\/\s*guides$/)
    expect(within(breadcrumb).getByRole('link', { name: 'docs' })).toHaveAttribute(
      'href',
      '/p/acme/docs?prefix=docs%2F',
    )
  })

  it('summarises the folder beside the tree', async () => {
    await renderRoute('/p/acme/docs?prefix=docs%2F')
    expect(await screen.findByRole('heading', { name: 'Documentation' })).toBeInTheDocument()
    expect(screen.getByText('How it works.')).toBeInTheDocument()
    const main = screen.getByRole('main')
    expect(main).toHaveTextContent('2 documents in docs/')
  })

  it('says the summary could not be counted, rather than counting nothing', async () => {
    listingFails()
    await renderRoute('/p/acme/docs?prefix=docs%2F')

    // The count is what this panel is for. Rendering nothing where it belongs
    // would read as a folder that is empty, which is a different fact.
    const main = within(screen.getByRole('main'))
    expect(await main.findByRole('alert')).toHaveTextContent('The document store is unreachable.')
    expect(main.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
    expect(screen.getByRole('main')).not.toHaveTextContent('documents in')
  })
})

describe('the document tree keyboard', () => {
  it('is one tab stop, and the arrows move within it', async () => {
    const { router } = await renderRoute('/p/acme/docs')
    await screen.findByRole('treeitem', { name: /Documentation/ })

    // Roving `tabIndex`: tabbing into the tree lands on one row, not on thirty.
    expect(items().filter((item) => item.tabIndex === 0)).toHaveLength(1)

    items()[0].focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(items()[1]).toHaveFocus()
    expect(items().filter((item) => item.tabIndex === 0)).toHaveLength(1)

    await userEvent.keyboard('{ArrowUp}')
    expect(items()[0]).toHaveFocus()

    // Right opens the folder the focus is on, which is what "expand" means when
    // the level in view is the URL.
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(router.state.location.search).toEqual({ prefix: 'docs/' }))
  })

  it('goes up to the containing folder with the left arrow', async () => {
    const { router } = await renderRoute('/p/acme/docs?prefix=docs%2Fguides%2F')
    const a = await screen.findByRole('treeitem', { name: /^a/ })

    a.focus()
    await userEvent.keyboard('{ArrowLeft}')

    await waitFor(() => expect(router.state.location.search).toEqual({ prefix: 'docs/' }))
  })

  it('opens a document with Enter, by clicking the link inside the row', async () => {
    const { router } = await renderRoute('/p/acme/docs?prefix=docs%2Fguides%2F')
    const a = await screen.findByRole('treeitem', { name: /^a/ })

    a.focus()
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/docs/docs/guides/a'))
  })

  it('keeps the row actions out of the tab order, and says which keys reach them', async () => {
    await renderRoute('/p/acme/docs?prefix=landing%2F')
    const hero = await screen.findByRole('treeitem', { name: /hero/ })

    // The trade the tree makes for being one tab stop: two buttons per row
    // would be eighty-one presses in a folder of forty documents.
    for (const name of ['Rename landing/hero', 'Delete landing/hero']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('tabindex', '-1')
    }

    // Which is only honest if it is said out loud, so the row is described by
    // the hint rather than leaving F2 and Delete to be guessed at.
    const hint = document.getElementById(hero.getAttribute('aria-describedby') ?? '')
    expect(hint).toHaveTextContent('Press F2 to rename the document, or Delete to delete it.')
  })

  it('opens the rename dialog with F2', async () => {
    await renderRoute('/p/acme/docs?prefix=landing%2F')
    const hero = await screen.findByRole('treeitem', { name: /hero/ })

    hero.focus()
    await userEvent.keyboard('{F2}')

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Rename this document')
    expect(dialog).toHaveTextContent('landing/hero')
  })

  it('opens the delete confirmation with Delete', async () => {
    await renderRoute('/p/acme/docs?prefix=landing%2F')
    const hero = await screen.findByRole('treeitem', { name: /hero/ })

    hero.focus()
    await userEvent.keyboard('{Delete}')

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Delete this document?')
    expect(dialog).toHaveTextContent('landing/hero')
  })

  it('does nothing on a folder row, which has neither button', async () => {
    await renderRoute('/p/acme/docs')
    const folder = await screen.findByRole('treeitem', { name: /Documentation/ })

    folder.focus()
    await userEvent.keyboard('{F2}')
    await userEvent.keyboard('{Delete}')

    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('a schema in the tree', () => {
  it('is drawn as a schema rather than as a page', async () => {
    await renderRoute('/p/acme/docs?prefix=_schemas%2F')

    const row = await screen.findByRole('treeitem', { name: 'hero' })
    expect(within(row).getByRole('img', { name: 'Schema' })).toBeInTheDocument()
  })

  it('leaves an ordinary document as a page', async () => {
    await renderRoute('/p/acme/docs?prefix=landing%2F')

    const row = await screen.findByRole('treeitem', { name: 'hero' })
    expect(within(row).queryByRole('img', { name: 'Schema' })).toBeNull()
  })
})

describe('the references the tree does not ask about', () => {
  let asked: string[] = []

  function watch({ request }: { request: Request }) {
    const { pathname } = new URL(request.url)
    if (pathname.includes('/references/')) asked.push(pathname)
  }

  beforeEach(() => {
    asked = []
    server.events.on('request:start', watch)
  })
  afterEach(() => server.events.removeListener('request:start', watch))

  it('asks nothing while it is only drawing rows', async () => {
    await renderRoute('/p/acme/docs?prefix=landing%2F')
    await screen.findByRole('button', { name: 'Delete landing/hero' })

    // One GET per row is a folder of forty documents opening forty requests
    // nobody asked for. The question is asked when somebody reaches for the
    // action it would refuse.
    expect(asked).toEqual([])
  })

  it('asks once, when a row action is opened', async () => {
    await renderRoute('/p/acme/docs?prefix=landing%2F')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete landing/hero' }))
    await screen.findByRole('dialog')

    await waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0]).toContain('/references/landing/hero')
  })
})
