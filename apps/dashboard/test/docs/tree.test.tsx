import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link } from '@tanstack/react-router'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { fx, type DocumentPage, type DocumentView } from '../msw/fixtures'
import { chooseRowAction, openRowMenu } from './row-actions'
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
 * The seed already carries `landing/hero` (en-US, de-DE) and `docs/intro`.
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
/**
 * A row in the Documents section.
 *
 * Scoped since the sidebar split: Schemas is rooted at `_schemas/` and is on
 * screen whatever folder you are in, so an unscoped "the row called hero"
 * finds the component `hero` from whichever folder this test is standing in.
 */
const rowNamed = async (name: string | RegExp) =>
  within(await screen.findByRole('tree', { name: 'Documents' })).findByRole('treeitem', { name })
const items = () => within(tree()).getAllByRole('treeitem')
/** The anchor inside a row: the row is the `treeitem`, the link is the address. */
const linkIn = (row: HTMLElement) => within(row).getByRole('link')

describe('the document tree', () => {
  it('says it is loading before the first page arrives', async () => {
    await renderRoute('/p/acme/content')
    expect(screen.getByRole('status', { name: 'Loading documents' })).toBeInTheDocument()
    expect(await rowNamed(/Documentation/)).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading documents' })).toBeNull()
  })

  it('shows the top level as folders, titled by their _index, and no documents', async () => {
    await renderRoute('/p/acme/content')
    await rowNamed(/Documentation/)

    // `docs/` is named by its `_index`, `notes/` has no title at all, and they
    // sort by order with the unordered last — delivery's rule.
    //
    // `landing/` is absent, and that is the split working: both documents in
    // it are bound to `hero` by the folder's own `_index`, so the folder holds
    // nothing this section is about. It is in Component instances instead.
    expect(items().map((item) => item.textContent)).toEqual(['Documentation2', 'notes2'])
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
    await renderRoute('/p/acme/content')
    await rowNamed(/gamma/)

    // `alpha` is not first: a folder nobody has arranged is not claiming to be.
    expect(items().map((item) => item.textContent)).toEqual(['gamma1', 'beta1', 'alpha1'])
  })

  it('opens a folder by putting it in the URL, and shows what is inside', async () => {
    const { router } = await renderRoute('/p/acme/content')
    // The row is the `treeitem`; the link inside it is what carries the address.
    const folder = linkIn(await rowNamed(/Documentation/))
    expect(folder).toHaveAttribute('href', '/p/acme/content?prefix=docs%2F')

    await userEvent.click(folder)

    await waitFor(() => expect(router.state.location.search).toEqual({ prefix: 'docs/' }))
    expect(await rowNamed(/guides/)).toBeInTheDocument()
    // The document link carries the folder it lives in, so opening it does not
    // fold the tree back to the root under the person.
    const intro = linkIn(within(tree()).getByRole('treeitem', { name: /intro/ }))
    expect(intro).toHaveAttribute('href', '/p/acme/content/docs/intro?prefix=docs%2F')
  })

  it('keeps the environment on every hop through the tree', async () => {
    const { router } = await renderRoute('/p/acme/content?env=staging')
    const folder = linkIn(await rowNamed(/Documentation/))
    expect(folder).toHaveAttribute('href', '/p/acme/content?env=staging&prefix=docs%2F')

    await userEvent.click(folder)

    await waitFor(() =>
      expect(router.state.location.search).toEqual({ env: 'staging', prefix: 'docs/' }),
    )
    expect(linkIn(await rowNamed(/intro/))).toHaveAttribute(
      'href',
      '/p/acme/content/docs/intro?env=staging&prefix=docs%2F',
    )
  })

  it('shows a document once, however many locales it has', async () => {
    await renderRoute('/p/acme/content?prefix=landing%2F')
    // `landing/` is bound to `hero`, so both its documents are instances.
    const instances = await screen.findByRole('tree', { name: 'Component instances' })
    const hero = within(instances).getByRole('treeitem', { name: /hero/ })
    expect(hero).toHaveTextContent('de-DE · en-US')
    // Two rows for two keys — `hero` and `spring` — and not four for four
    // documents: a key is one row however many locales it is written in.
    expect(within(instances).getAllByRole('treeitem')).toHaveLength(2)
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

    await renderRoute('/p/acme/content')

    expect(await rowNamed(/beta/)).toBeInTheDocument()
    expect(items().map((item) => item.textContent)).toEqual(['alphaen-US', 'betaen-US'])
  })

  it('drains a listing the double really pages: 150 documents, two pages', async () => {
    // Against the double's own paging rather than a handler written for the
    // test: the API pages at a hundred, and so does the double, so the drain
    // is exercised on the cursor the real thing would hand out. `bulk/` holds
    // plain documents, so it joins `docs/` and `notes/` in this section.
    for (let i = 0; i < 150; i++) {
      const key = `bulk/item-${String(i).padStart(3, '0')}`
      state.documents.set(
        documentId(key, 'en-US'),
        fx.documentView({ key, type: 'text', content: key }),
      )
    }
    const cursors: (string | null)[] = []
    const record = ({ request }: { request: Request }) => {
      const url = new URL(request.url)
      if (!url.pathname.endsWith('/documents')) return
      // The Schemas section reads `_schemas/` and is a listing of its own;
      // this test is about draining *one* listing's pages.
      if (url.searchParams.get('prefix')?.startsWith('_schemas/')) return
      cursors.push(url.searchParams.get('cursor'))
    }
    server.events.on('request:start', record)

    await renderRoute('/p/acme/content?prefix=bulk%2F')
    expect(await rowNamed(/item-149/)).toBeInTheDocument()
    expect(items()).toHaveLength(150)

    // Two requests: the first without a cursor, the second following the one
    // the first page answered with.
    server.events.removeListener('request:start', record)
    expect(cursors).toHaveLength(2)
    expect(cursors[0]).toBeNull()
    expect(cursors[1]).not.toBeNull()
  })

  it('hides only a folder’s own `_index`, not a key with the word in it', async () => {
    // The seed carries `notes/old_index` and `notes/re_indexing` beside
    // `landing/_index`: a filter that matched the substring rather than the
    // final segment would hide the first two along with the third.
    await renderRoute('/p/acme/content?prefix=notes%2F')
    expect(await rowNamed('old_index')).toBeInTheDocument()
    expect(within(tree()).getByRole('treeitem', { name: 're_indexing' })).toBeInTheDocument()
    expect(items()).toHaveLength(2)
  })

  it('still hides the settings document in its own folder', async () => {
    await renderRoute('/p/acme/content?prefix=landing%2F')
    // `landing/` binds its documents to `hero`, so they are instances.
    const instances = await screen.findByRole('tree', { name: 'Component instances' })
    expect(within(instances).getByRole('treeitem', { name: 'hero' })).toBeInTheDocument()
    // `landing/` holds `hero`, `spring` and its own `_index`; the settings are
    // the one of the three that is never a row.
    expect(within(instances).getAllByRole('treeitem')).toHaveLength(2)
    expect(screen.queryByRole('treeitem', { name: '_index' })).toBeNull()
  })

  // Not a folder: no trailing slash and a leading one — and three values the
  // router's search parser hands over as JSON rather than as strings, so a
  // schema that asked for a string before looking at the value would throw
  // into the error boundary. The tree opens at the root every time, and
  // nothing on screen says something went wrong.
  for (const prefix of ['/nope', '123', 'null', 'true']) {
    it(`treats an invalid ?prefix=${prefix} as the root rather than crashing`, async () => {
      await renderRoute(`/p/acme/content?prefix=${prefix}`)
      expect(await rowNamed(/Documentation/)).toBeInTheDocument()
      expect(items().map((item) => item.textContent)).toEqual(['Documentation2', 'notes2'])
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByText(copy.somethingWentWrong)).toBeNull()
    })
  }

  // The type side of the same rule: a `Link` that sets `prefix` to anything
  // but a string does not compile. Checked by `tsc` rather than at run time —
  // an unused `@ts-expect-error` is itself an error, so this fails the moment
  // the search schema loosens its input again.
  it('refuses a prefix that is not a string, at the type level', () => {
    const fine = (
      <Link to="/p/$project/content" params={{ project: 'acme' }} search={{ prefix: 'docs/' }} />
    )
    const bad = (
      // @ts-expect-error a number is not a folder
      <Link to="/p/$project/content" params={{ project: 'acme' }} search={{ prefix: 42 }} />
    )
    expect([fine, bad]).toHaveLength(2)
  })

  it('offers somewhere to start when the project has no documents', async () => {
    state.documents.clear()
    await renderRoute('/p/acme/content')
    // A line per empty section, and the New button on the summary beside them
    // rather than four of it in the sidebar.
    await waitFor(() => expect(screen.getAllByText('None here')).toHaveLength(4))
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument()
    // Four trees, each holding nothing: the sections are a stable structure
    // rather than landmarks that come and go with what is in them.
    expect(screen.getAllByRole('tree')).toHaveLength(4)
    expect(
      within(screen.getByRole('tree', { name: 'Documents' })).queryAllByRole('treeitem'),
    ).toHaveLength(0)
    // No rows, so no F2 and no Delete: a hint about keys that do nothing is
    // one more thing for a screen reader to read out and act on in vain.
    expect(screen.queryByText(/Press F2 to rename/)).toBeNull()
  })

  it('says what went wrong, and offers to try again', async () => {
    listingFails()
    await renderRoute('/p/acme/content')

    // Scoped to the sidebar: the summary beside it reads the same listing and
    // says so too, and an unscoped query would not know which one it found.
    const sidebar = within(screen.getByRole('complementary', { name: 'Project' }))
    // One per section: each owns its own query, and Schemas reads a different
    // prefix from the other three, so a section that can still answer is not
    // silenced by one that cannot.
    const alerts = await sidebar.findAllByRole('alert')
    expect(alerts[0]).toHaveTextContent('The document store is unreachable.')
    expect(sidebar.getAllByRole('button', { name: copy.tryAgain }).length).toBeGreaterThan(0)
  })

  // The index draws no page bar (spec §3.4's ruling), so there the folder in
  // view names the tab; the crumbs are drawn over a document open in it.
  it('names where you are, one crumb per folder', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2Fguides%2F')
    await waitFor(() => expect(document.title).toBe('guides · Acme · Quillet'))
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull()
  })

  it('draws the folders as crumbs over a document open in them', async () => {
    await renderRoute('/p/acme/content/docs/guides/setup')
    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' })
    expect(breadcrumb).toHaveTextContent(/^Acme\s*\/\s*docs\s*\/\s*guides\s*\/\s*setup$/)
    expect(within(breadcrumb).getByRole('link', { name: 'docs' })).toHaveAttribute(
      'href',
      '/p/acme/content?prefix=docs%2F',
    )
  })

  it('summarises the folder beside the tree', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    expect(await screen.findByRole('heading', { name: 'Documentation' })).toBeInTheDocument()
    expect(screen.getByText('How it works.')).toBeInTheDocument()
    const main = screen.getByRole('main')
    expect(main).toHaveTextContent('2 documents in docs/')
  })

  it('says the summary could not be counted, rather than counting nothing', async () => {
    listingFails()
    await renderRoute('/p/acme/content?prefix=docs%2F')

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
    const { router } = await renderRoute('/p/acme/content')
    await rowNamed(/Documentation/)

    // Roving `tabIndex`: tabbing into the tree lands on one row, not on thirty.
    expect(items().filter((item) => item.tabIndex === 0)).toHaveLength(1)

    items()[0].focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(items()[1]).toHaveFocus()
    expect(items().filter((item) => item.tabIndex === 0)).toHaveLength(1)

    await userEvent.keyboard('{ArrowUp}')
    expect(items()[0]).toHaveFocus()

    // Right opens the folder the focus is on, which is what "expand" means when
    // the level in view is the URL. The first row is `docs/`, the lowest order
    // among the folders somebody made.
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(router.state.location.search).toEqual({ prefix: 'docs/' }))
  })

  it('goes up to the containing folder with the left arrow', async () => {
    const { router } = await renderRoute('/p/acme/content?prefix=docs%2Fguides%2F')
    const a = await rowNamed(/^a/)

    a.focus()
    await userEvent.keyboard('{ArrowLeft}')

    await waitFor(() => expect(router.state.location.search).toEqual({ prefix: 'docs/' }))
  })

  it('opens a document with Enter, by clicking the link inside the row', async () => {
    const { router } = await renderRoute('/p/acme/content?prefix=docs%2Fguides%2F')
    const a = await rowNamed(/^a/)

    a.focus()
    await userEvent.keyboard('{Enter}')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/p/acme/content/docs/guides/a'),
    )
  })

  it('keeps the row menu out of the tab order, and says which keys reach its actions', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    const hero = await rowNamed(/intro/)

    // The trade the tree makes for being one tab stop: a button per row would
    // be forty-one presses in a folder of forty documents. One control per
    // row, and that one is reached by arrowing onto the row, not by Tab.
    const buttons = within(hero).getAllByRole('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveAccessibleName('Actions for intro')
    expect(buttons[0]).toHaveAttribute('tabindex', '-1')

    // Which is only honest if it is said out loud, so the row is described by
    // the hint rather than leaving F2 and Delete to be guessed at.
    const hint = document.getElementById(hero.getAttribute('aria-describedby') ?? '')
    expect(hint).toHaveTextContent(
      'Press F2 to rename the document, Delete to delete it, or Shift+F10 or the Menu key to open its menu.',
    )
  })

  it('opens the rename dialog with F2', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    const hero = await rowNamed(/intro/)

    hero.focus()
    await userEvent.keyboard('{F2}')

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Rename this document')
    expect(dialog).toHaveTextContent('docs/intro')
  })

  it('opens the delete confirmation with Delete', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    const hero = await rowNamed(/intro/)

    hero.focus()
    await userEvent.keyboard('{Delete}')

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Delete this document?')
    expect(dialog).toHaveTextContent('docs/intro')
  })

  it('does nothing on a folder row, which has neither action', async () => {
    await renderRoute('/p/acme/content')
    const folder = await rowNamed(/Documentation/)

    folder.focus()
    await userEvent.keyboard('{F2}')
    await userEvent.keyboard('{Delete}')

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps focus in the tree after opening a folder with the right arrow', async () => {
    await renderRoute('/p/acme/content')
    const row = await within(
      await screen.findByRole('tree', { name: 'Component instances' }),
    ).findByRole('treeitem', { name: 'landing' })

    row.focus()
    await userEvent.keyboard('{ArrowRight}')

    // The row that had focus is gone with its level. Dropping to `<body>`
    // there would send a keyboard user back to the top of the page for every
    // folder they open.
    await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'treeitem'))
    expect(document.activeElement).toHaveAccessibleName('hero')
  })

  it('keeps focus in the tree after leaving a folder with the left arrow', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    const hero = await rowNamed('intro')

    hero.focus()
    await userEvent.keyboard('{ArrowLeft}')

    // A row of the level above, not `<body>`. Which row is the first is
    // settled a moment later than the rows themselves — the root sorts by
    // `_index` order once the folder settings arrive — so the level is the
    // assertion, not the name.
    await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'treeitem'))
    expect(document.activeElement).toHaveAttribute('aria-expanded', 'false')
    expect(items()).toContain(document.activeElement)
  })

  // "Up one level" is a link over the rows rather than a row, so the tree's
  // own key handling never sees it. Enter on it changes the level like a left
  // arrow does, and has to land like one: on the first row of the level
  // above, never on `<body>` — which is where focus falls when the link goes
  // with its level, and where a keyboard user would restart the page from.
  it('keeps focus in the tree after Enter on “Up one level”, while the level above loads', async () => {
    // The root has not been read yet, and is held until the test lets go.
    const root = gate()
    server.use(
      http.get(LIST, async ({ request }) => {
        if (new URL(request.url).searchParams.get('prefix')) return undefined
        await root.held
        return undefined
      }),
    )
    await renderRoute('/p/acme/content?prefix=docs%2F')
    await rowNamed('intro')
    const up = screen.getByRole('link', { name: 'Up one level' })

    up.focus()
    await userEvent.keyboard('{Enter}')

    await screen.findByRole('status', { name: 'Loading documents' })
    expect(document.body).not.toHaveFocus()

    root.release()
    // A row of the root, not `<body>`. Which row is the first is settled a
    // moment after the rows themselves — the root sorts by `_index` order
    // once the folder settings arrive — so the level is the assertion.
    await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'treeitem'))
    expect(items()).toContain(document.activeElement)
    expect(screen.queryByRole('link', { name: 'Up one level' })).toBeNull()
  })

  it('lands on the first row of a level above that is already drawn', async () => {
    await renderRoute('/p/acme/content')
    const landing = await within(
      await screen.findByRole('tree', { name: 'Component instances' }),
    ).findByRole('treeitem', { name: 'landing' })
    landing.focus()
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName('hero'))

    const up = screen.getByRole('link', { name: 'Up one level' })
    up.focus()
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(document.activeElement).toBe(items()[0]))
    expect(document.body).not.toHaveFocus()
  })

  it('starts each level at its first row', async () => {
    await renderRoute('/p/acme/content')
    await rowNamed(/Documentation/)
    const rows = items()

    // The second row of the root level, which is a folder.
    rows[1].focus()
    await waitFor(() => expect(rows[1]).toHaveAttribute('tabindex', '0'))
    await userEvent.keyboard('{ArrowRight}')

    // The tab stop is per level: the second row of the folder just opened was
    // never the row anybody was on.
    const inner = await screen.findAllByRole('treeitem')
    await waitFor(() => expect(inner[0]).toHaveAttribute('tabindex', '0'))
    expect(inner[1]).toHaveAttribute('tabindex', '-1')
  })

  it('returns focus to the row when a dialog opened from it closes', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    const hero = await rowNamed('intro')

    hero.focus()
    await userEvent.keyboard('{F2}')
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(hero).toHaveFocus()

    // And by way of the menu, where the thing that had focus last was an item
    // that no longer exists.
    await chooseRowAction('intro', 'Delete (Del)')
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(hero).toHaveFocus()
  })
})

describe('the row menu', () => {
  it('offers rename and delete from a menu anybody can see', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')

    await openRowMenu('intro')

    expect(await screen.findByRole('menuitem', { name: 'Rename (F2)' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Delete (Del)' })).toBeInTheDocument()
  })

  it('opens the rename dialog from the menu', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')

    await chooseRowAction('intro', 'Rename (F2)')

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Rename this document')
    expect(dialog).toHaveTextContent('docs/intro')
  })

  it('opens the delete confirmation from the menu', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')

    await chooseRowAction('intro', 'Delete (Del)')

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Delete this document?')
    expect(dialog).toHaveTextContent('docs/intro')
  })

  it('opens from the row with Shift+F10 or the context-menu key, and walks with the arrows', async () => {
    const { router } = await renderRoute('/p/acme/content?prefix=docs%2F')
    const hero = await rowNamed('intro')

    hero.focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    const menu = await screen.findByRole('menu')

    // The arrows now belong to the menu. Its content is a portal, and a
    // portal's key presses bubble through React to the row — which must not
    // take them as a move down the tree.
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toHaveAttribute('role', 'menuitem')
    expect(menu).toBeInTheDocument()
    await userEvent.keyboard('{End}')
    expect(screen.getByRole('menuitem', { name: 'Delete (Del)' })).toHaveFocus()

    // Enter picks the item, and does not also open the document.
    await userEvent.keyboard('{Enter}')
    expect((await screen.findByRole('dialog')).textContent).toContain('Delete this document?')
    expect(router.state.location.pathname).toBe('/p/acme/content')

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    hero.focus()
    await userEvent.keyboard('{ContextMenu}')
    expect(await screen.findByRole('menu')).toBeInTheDocument()
  })

  it('returns focus to the row when the menu is dismissed', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    const hero = await rowNamed('intro')

    await openRowMenu('intro')
    await userEvent.keyboard('{Escape}')

    // The row, not the trigger: a trigger with focus would hand Enter to the
    // menu and to the row's link at once, and the arrows to the row alone.
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(hero).toHaveFocus()
  })

  it('gives a folder row no menu, because a folder has no actions', async () => {
    await renderRoute('/p/acme/content')
    const folder = await rowNamed(/Documentation/)
    expect(within(folder).queryByRole('button')).toBeNull()
  })
})

describe('the open document in the tree', () => {
  it('marks the open document as the current row', async () => {
    await renderRoute('/p/acme/content/landing/hero?prefix=landing%2F')

    const instances = await screen.findByRole('tree', { name: 'Component instances' })
    expect(within(instances).getByRole('treeitem', { name: 'hero' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      screen.getAllByRole('treeitem').filter((r) => r.hasAttribute('aria-current')),
    ).toHaveLength(1)
  })

  it('draws the open document as the selected row, and no other', async () => {
    // The mockup's one filled row (spec §3.3): what is marked for a screen
    // reader is also what is marked for the eye.
    await renderRoute('/p/acme/content/_schemas/hero')
    const schemas = await screen.findByRole('tree', { name: 'Schemas' })
    expect(linkIn(within(schemas).getByRole('treeitem', { name: 'hero' }))).toHaveClass(
      'bg-muted',
      'font-medium',
    )
    expect(linkIn(within(schemas).getByRole('treeitem', { name: 'cta' }))).not.toHaveClass(
      'bg-muted',
    )
  })

  it('moves to the row opened next, and never marks two', async () => {
    const { router } = await renderRoute('/p/acme/content/_schemas/hero')
    const schemas = await screen.findByRole('tree', { name: 'Schemas' })
    const hero = within(schemas).getByRole('treeitem', { name: 'hero' })
    expect(hero).toHaveAttribute('aria-current', 'page')

    // The other row of the level, opened the way a keyboard opens it.
    const cta = within(schemas).getByRole('treeitem', { name: 'cta' })
    cta.focus()
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme/content/_schemas/cta'))
    await waitFor(() => expect(cta).toHaveAttribute('aria-current', 'page'))
    expect(hero).not.toHaveAttribute('aria-current')
    expect(
      screen.getAllByRole('treeitem').filter((r) => r.hasAttribute('aria-current')),
    ).toHaveLength(1)
  })

  it('marks nothing when the content area is the folder summary', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    await rowNamed('intro')
    expect(
      screen.getAllByRole('treeitem').filter((r) => r.hasAttribute('aria-current')),
    ).toHaveLength(0)
  })
})

describe('a schema in the tree', () => {
  it('is drawn as a schema rather than as a page', async () => {
    await renderRoute('/p/acme/content')

    // Rooted at `_schemas/`, so the components are its rows wherever you are.
    const schemas = await screen.findByRole('tree', { name: 'Schemas' })
    const row = within(schemas).getByRole('treeitem', { name: 'hero' })
    expect(within(row).getByRole('img', { name: 'Schema' })).toBeInTheDocument()
  })

  it('leaves an ordinary document as a page', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')

    const row = await rowNamed('intro')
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
    await renderRoute('/p/acme/content?prefix=docs%2F')
    await screen.findByRole('button', { name: 'Actions for intro' })

    // One GET per row is a folder of forty documents opening forty requests
    // nobody asked for. The question is asked when somebody reaches for the
    // action it would refuse.
    expect(asked).toEqual([])
  })

  it('asks once, when a row menu is opened, and not again for the dialog', async () => {
    await renderRoute('/p/acme/content?prefix=docs%2F')
    // The menu is where the answer is first shown — an item that says it is
    // refused before it is picked — so the menu is what asks.
    await chooseRowAction('intro', 'Delete (Del)')
    await screen.findByRole('dialog')

    await waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0]).toContain('/references/docs/intro')
  })
})

describe('where focus goes when a row is gone', () => {
  /**
   * Exactly two rows in `landing/`: `hero` and a neighbour.
   *
   * The seed's `landing/spring` is taken out rather than worked around,
   * because "the last row" has to be unambiguous for the two tests below to
   * mean what they say — and it is written in two locales, so deleting one of
   * its rows would leave the key on screen and there would be no gone row for
   * focus to leave at all.
   */
  beforeEach(() => {
    state.documents.delete(documentId('landing/spring', 'en-US'))
    state.documents.delete(documentId('landing/spring', 'de-DE'))
    seed(fx.documentView({ key: 'landing/promo', title: 'Promo', content: { a: 1 } }))
  })

  const confirmDelete = async () => {
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete document' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }

  it('lands on the next row after a delete', async () => {
    await renderRoute('/p/acme/content?prefix=landing%2F')
    const instances = await screen.findByRole('tree', { name: 'Component instances' })
    const hero = within(instances).getByRole('treeitem', { name: 'hero' })
    hero.focus()
    await userEvent.keyboard('{Delete}')
    await confirmDelete()

    // The row that had focus is gone with the document. Its neighbour is the
    // nearest thing to where the person was; `<body>` is the top of the page.
    await waitFor(() =>
      expect(within(instances).queryByRole('treeitem', { name: 'hero' })).toBeNull(),
    )
    await waitFor(() =>
      expect(within(instances).getByRole('treeitem', { name: 'promo' })).toHaveFocus(),
    )
  })

  it('lands on the previous row when the last one was deleted', async () => {
    await renderRoute('/p/acme/content?prefix=landing%2F')
    const instances = await screen.findByRole('tree', { name: 'Component instances' })
    const promo = within(instances).getByRole('treeitem', { name: 'promo' })
    promo.focus()
    await userEvent.keyboard('{Delete}')
    await confirmDelete()

    await waitFor(() =>
      expect(within(instances).queryByRole('treeitem', { name: 'promo' })).toBeNull(),
    )
    await waitFor(() =>
      expect(within(instances).getByRole('treeitem', { name: 'hero' })).toHaveFocus(),
    )
  })

  it('lands on the renamed row after a rename', async () => {
    const { router } = await renderRoute('/p/acme/content?prefix=docs%2F')
    const hero = await rowNamed('intro')
    hero.focus()
    await userEvent.keyboard('{F2}')
    const field = await screen.findByLabelText('New key')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename' })).toBeEnabled())
    await userEvent.clear(field)
    await userEvent.type(field, 'landing/hero-2')
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))

    // The document the person was on, under its new name and open in the
    // editor — the row that now carries `aria-current`.
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/p/acme/content/landing/hero-2'),
    )
    await waitFor(() =>
      expect(within(tree()).getByRole('treeitem', { name: 'hero-2' })).toHaveFocus(),
    )
    expect(within(tree()).getByRole('treeitem', { name: 'hero-2' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

/**
 * The tree holds content, and only content (spec §5.1).
 *
 * `_schemas/` is reached from Components and `_singletons/` from a component's
 * own instances cell — both are the system's folders, and a tree that filed
 * them beside somebody's pages was answering a question nobody asked it.
 */
describe('content only', () => {
  it('keeps the system’s own folders out of Documents, where they never belonged', async () => {
    // Written for the content-only tree of the components-in-content design
    // and kept for the split that replaced it: `_schemas/` is its own section
    // and `_singletons/` holds instances, so neither is a Documents row. What
    // each section *does* hold is asserted in `sections.test.tsx`.
    await renderRoute('/p/acme/content')
    await rowNamed(/Documentation/)
    expect(within(tree()).queryByRole('treeitem', { name: /_schemas/ })).toBeNull()
    expect(within(tree()).queryByRole('treeitem', { name: /_singletons/ })).toBeNull()
  })
})

/**
 * A row says what it is (spec §5.2).
 *
 * From `effectiveSchema`, which the listing already carries — so this costs no
 * request of its own, and the answer is the API's rather than a second opinion
 * derived here.
 */
describe('a row’s component', () => {
  it('names the component a row answers to, and nothing when it answers to none', async () => {
    await renderRoute('/p/acme/content?prefix=landing%2F')
    // `landing/spring` is bound by its own row; `landing/hero` inherits
    // `hero` from the folder. Both are instances and both say so.
    const instances = await screen.findByRole('tree', { name: 'Component instances' })
    const spring = within(instances).getByRole('treeitem', { name: 'spring' })
    expect(within(spring).getByText('page')).toBeInTheDocument()
    // `landing/hero` is called `hero` and is an instance of `hero`, so the row
    // says it twice on purpose: its name, and what it answers to.
    expect(
      within(within(instances).getByRole('treeitem', { name: 'hero' })).getAllByText('hero'),
    ).toHaveLength(2)
  })

  it('gives way in its metadata before its name when the panel is narrow', async () => {
    // The panel is 256 px: a long component and a list of locales beside the
    // name must be cut before the name is, so the row still says which
    // document it is. Asserted as structure — jsdom lays nothing out.
    await renderRoute('/p/acme/content?prefix=landing%2F')
    const instances = await screen.findByRole('tree', { name: 'Component instances' })
    const spring = within(instances).getByRole('treeitem', { name: 'spring' })
    const name = within(spring).getByText('spring')
    expect(name).toHaveClass('min-w-0', 'truncate')
    expect(name).not.toHaveClass('shrink-0')
    for (const meta of [
      within(spring).getByText('page'),
      within(spring).getByText('de-DE · en-US'),
    ]) {
      expect(meta).toHaveClass('min-w-0', 'truncate')
      expect(meta).not.toHaveClass('shrink-0')
    }
    // The locales go first, then the component: the order the weights say.
    expect(within(spring).getByText('de-DE · en-US')).toHaveClass('shrink-[1000]')
    expect(within(spring).getByText('page')).toHaveClass('shrink-[100]')
  })

  it('says nothing on a row that answers to no component', async () => {
    // A second `renderRoute` in one test leaves two DOMs and the query finds
    // the first, so the unbound half is a test of its own.
    await renderRoute('/p/acme/content?prefix=notes%2F')
    const old = await rowNamed('old_index')
    expect(within(old).queryByText('page')).toBeNull()
    expect(within(old).queryByText('hero')).toBeNull()
  })
})
