import { type Locator, type Page } from '@playwright/test'
import {
  createProject,
  expect,
  expectFitsWhenNarrow,
  pathIs,
  putDocument,
  registerAccount,
  respondWith,
  SERVER_ERROR,
  serverError,
  shot,
  signIn,
  stall,
  test,
  unique,
} from './helpers'

/**
 * Every screen in spec §9.1, in each of the four states of §9.2, at both widths.
 *
 * Two of the four are staged and two are real, and which is which is the whole
 * design of this file. **Loading** and **error** are moments rather than data —
 * a request still in flight, and one that failed — so they are produced with
 * `page.route`, holding the screen's own query open or answering it with the
 * API's failure envelope. **Empty** and **populated** are data, so they come
 * from the two real projects `helpers.ts` seeds: one with something on every
 * screen, and one created a moment ago and never touched.
 *
 * Three screens have an "empty" the API will not produce, and they are marked
 * where they appear: a project always has an environment, always has at least
 * one member, and a document always has the version its creation wrote. Their
 * empty state is the smallest one that can really exist — except the history,
 * whose zero-version branch is genuinely unreachable and is staged like the
 * other two moments.
 */

// Every test starts signed in as the owner. The two that need somebody else
// sign in again over the top, which is one request and one cookie.
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

/** The routes each screen's primary query goes to. */
const documentsIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/prod/documents`)
const documentAt = (slug: string, key: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/prod/documents/${key}`)
const versionsOf = (slug: string, key: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/prod/versions/${key}`)
const projectOf = (slug: string) => pathIs(`/api/v1/projects/${slug}`)
const membersOf = (slug: string) => pathIs(`/api/v1/projects/${slug}/members`)
const keysOf = (slug: string) => pathIs(`/api/v1/projects/${slug}/keys`)
const environmentsOf = (slug: string) => pathIs(`/api/v1/projects/${slug}/environments`)

/**
 * The one shape every error state has: the API's sentence, and a way to retry.
 *
 * `within` for the screens that draw two of them — the tree and the folder
 * summary read the same listing, so one failure answers in both places and an
 * unscoped `getByRole` could not say which one it had found.
 */
async function expectErrorState(page: Page, within?: Locator): Promise<void> {
  const scope = within ?? page
  // The first of them: the content panel's sections each own their query, so a
  // listing that failed is reported once per section rather than once.
  const alert = scope.getByRole('alert').first()
  // The sentence, not just the button: `ErrorState` shows an `ApiError`'s own
  // `message` verbatim and falls back to generic copy for anything else, and a
  // screen that quietly took the fallback would still pass a check for a retry.
  await expect(alert).toContainText(SERVER_ERROR.message)
  // Beside the alert rather than in it: the live region is the sentence alone.
  await expect(scope.getByRole('button', { name: 'Try again' }).first()).toBeVisible()
}

// --- The list of projects ---------------------------------------------------

test.describe('the project list', () => {
  test('loading', async ({ page }) => {
    const loading = page.getByRole('status', { name: 'Loading projects' })
    await stall(page, pathIs('/api/v1/projects'), { loading })
    await page.goto('/')
    await expect(loading).toBeVisible()
    await shot(page, 'projects-loading')
  })

  test('empty', async ({ page }) => {
    // A brand new account, which is the only way this screen is really empty.
    const nobody = await registerAccount(page.request, 'Nobody Yet')
    await signIn(page.request, nobody)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'No projects yet' })).toBeVisible()
    await shot(page, 'projects-empty')
  })

  test('error', async ({ page }) => {
    await serverError(page, pathIs('/api/v1/projects'))
    await page.goto('/')
    await expectErrorState(page)
    await shot(page, 'projects-error')
  })

  test('populated', async ({ page, seed }) => {
    await page.goto('/')
    // A card is named by the project alone; its slug is the address it opens.
    await expect(page.getByRole('link', { name: 'Demo', exact: true })).toBeVisible()
    const blank = page.getByRole('link', { name: 'Blank', exact: true })
    await expect(blank).toBeVisible()
    await expect(blank).toHaveAttribute('href', `/p/${seed.empty}`)
    await expectFitsWhenNarrow(page)
    await shot(page, 'projects-populated')
  })
})

// --- The document tree ------------------------------------------------------

test.describe('the document tree', () => {
  test('loading', async ({ page, seed }) => {
    const loading = page.getByRole('status', { name: 'Loading documents' })
    await stall(page, documentsIn(seed.full), { loading })
    await page.goto(`/p/${seed.full}/content`)
    await expect(loading).toBeVisible()
    await shot(page, 'tree-loading')
  })

  test('empty', async ({ page, seed }) => {
    await page.goto(`/p/${seed.empty}/content`)
    // A line per empty section — Pages, Documents, Component instances and
    // Schemas since pages became a kind of their own (`21b3849`) — and the New
    // button on the index beside them rather than four of it in the left panel.
    // Exact, because the empty index also offers Start here's "New page",
    // which "New" matches by substring.
    await expect(page.getByText('None here')).toHaveCount(4)
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible()
    await shot(page, 'tree-empty')
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, documentsIn(seed.full))
    await page.goto(`/p/${seed.full}/content`)
    // Both halves of the screen: the summary counts the same listing, and a
    // count silently missing would read as a folder with nothing in it.
    await expectErrorState(page, page.getByRole('complementary', { name: 'Project' }))
    await expectErrorState(page, page.getByRole('main'))
    await shot(page, 'tree-error')
  })

  test('populated', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content`)
    // One level at a time: the root of this project is four folders and the
    // one document that lives outside them.
    const tree = page.getByRole('tree', { name: 'Documents' })
    await expect(tree.getByRole('treeitem', { name: /^landing/ })).toBeVisible()
    await expect(tree.getByRole('treeitem', { name: /^readme/ })).toBeVisible()
    await expectFitsWhenNarrow(page, { phone: true })
    await shot(page, 'tree-populated')
  })
})

// --- The editor, once per type ---------------------------------------------

/**
 * The three types, and what makes each recognisable at either width.
 *
 * `surface` is the element the body is edited in — a CodeMirror `div` for the
 * two that have a language, a `textarea` for plain text — and `prettyPrint` is
 * the toolbar only a structured document has. Both hold at 1280 and at 1024,
 * which the Markdown preview does not: it is a pane at one width and a tab at
 * the other.
 */
interface EditorCase {
  name: string
  full: string
  blank: string
  surface: string
  prettyPrint: boolean
  /** Anything needed to get to this editor once the document is on screen. */
  open?: (page: Page) => Promise<void>
}

const EDITORS: EditorCase[] = [
  {
    // Bound to nothing, so the document opens in the JSON view this case is
    // about; the form view is `form-view.spec.ts`'s, on a project it binds.
    name: 'editor-json',
    full: 'landing/hero',
    blank: 'blank/structured',
    surface: 'div',
    prettyPrint: true,
  },
  {
    name: 'editor-md',
    full: 'guides/intro',
    blank: 'blank/prose',
    surface: 'div',
    prettyPrint: false,
  },
  {
    name: 'editor-text',
    full: 'notes/plain',
    blank: 'blank/words',
    surface: 'textarea',
    prettyPrint: false,
  },
]

for (const editor of EDITORS) {
  test.describe(editor.name, () => {
    test('loading', async ({ page, seed }) => {
      const loading = page.getByRole('status', { name: 'Loading the document' })
      await stall(page, documentAt(seed.full, editor.full), { loading })
      await page.goto(`/p/${seed.full}/content/${editor.full}`)
      await expect(loading).toBeVisible()
      await shot(page, `${editor.name}-loading`)
    })

    test('empty', async ({ page, seed }) => {
      await page.goto(`/p/${seed.full}/content/${editor.blank}`)
      await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled()
      await shot(page, `${editor.name}-empty`)
    })

    test('error', async ({ page, seed }) => {
      await serverError(page, documentAt(seed.full, editor.full))
      await page.goto(`/p/${seed.full}/content/${editor.full}`)
      await expectErrorState(page)
      await shot(page, `${editor.name}-error`)
    })

    test('populated', async ({ page, seed }) => {
      await page.goto(`/p/${seed.full}/content/${editor.full}`)
      await editor.open?.(page)
      // The editor the type calls for, and not one of the other two.
      await expect(page.locator(`${editor.surface}[aria-label="Document content"]`)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Pretty-print' })).toHaveCount(
        editor.prettyPrint ? 1 : 0,
      )
      await expectFitsWhenNarrow(page, { phone: true })
      await shot(page, `${editor.name}-populated`)
    })
  })
}

/**
 * The fifth state an editor has: somebody else saved first. Real rather than
 * staged — a second write through the API behind the editor's back, and the
 * save's `If-Match` is what the API refuses — in a project of its own, because
 * the seeded one is never written to. What the shot is for: the banner holds
 * its Reload in the box with the message, and the live region is the message.
 */
test.describe('the editor, in conflict', () => {
  test('conflict', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `conflict-${unique()}` })
    await putDocument(page.request, { slug, key: 'notes/plain', type: 'text', content: 'Words.' })
    await page.goto(`/p/${slug}/content/notes/plain`)
    const body = page.getByRole('textbox', { name: 'Document content' })
    await expect(body).toBeVisible()

    await putDocument(page.request, { slug, key: 'notes/plain', type: 'text', content: 'Theirs.' })
    await body.fill('Mine.')
    await page.getByRole('button', { name: 'Save' }).click()

    const alert = page.getByRole('alert')
    await expect(alert).toContainText('Someone else saved this document')
    await expect(alert.getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-conflict')
  })
})

// --- The history sheet ------------------------------------------------------

test.describe('the history sheet', () => {
  async function openHistory(page: Page, slug: string, key: string): Promise<void> {
    await page.goto(`/p/${slug}/content/${key}`)
    await page.getByRole('button', { name: 'History' }).click()
  }

  test('loading', async ({ page, seed }) => {
    const loading = page.getByRole('status', { name: 'Loading the history' })
    await stall(page, versionsOf(seed.full, 'landing/hero'), { loading })
    await openHistory(page, seed.full, 'landing/hero')
    await expect(loading).toBeVisible()
    await shot(page, 'history-loading')
  })

  test('empty', async ({ page, seed }) => {
    // Staged, not seeded: every document has the version its creation wrote, so
    // this branch of `VersionList` is one the API cannot put a person on.
    await respondWith(page, versionsOf(seed.full, 'landing/hero'), { items: [], nextCursor: null })
    await openHistory(page, seed.full, 'landing/hero')
    await expect(page.getByRole('heading', { name: 'No versions yet' })).toBeVisible()
    await shot(page, 'history-empty')
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, versionsOf(seed.full, 'landing/hero'))
    await openHistory(page, seed.full, 'landing/hero')
    await expectErrorState(page)
    await shot(page, 'history-error')
  })

  test('populated', async ({ page, seed }) => {
    await openHistory(page, seed.full, 'landing/hero')
    const sheet = page.getByRole('dialog', { name: 'History' })
    await expect(sheet.getByText('Reworded the headline')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'history-populated')
  })
})

// --- Settings: the project itself ------------------------------------------

test.describe('settings, general', () => {
  // The role rides on the project, which the shell's own loader reads before
  // any page under it renders — so, as with the environments below, the screen
  // is never the thing that is loading or failing: the route is. These two are
  // therefore of the route's states, which is what a person actually sees.
  test('loading', async ({ page, seed }) => {
    // Longer than the others: the router waits a second before drawing a
    // pending component at all, so that a fast loader never flashes one.
    const loading = page.getByRole('status', { name: 'Loading the project' })
    await stall(page, projectOf(seed.full), { ms: 2500, loading })
    await page.goto(`/p/${seed.full}/settings`)
    await expect(loading).toBeVisible()
    await shot(page, 'settings-general-loading')
  })

  test('empty', async ({ page, seed }) => {
    // Empty of anything to do: an editor may read this screen and change
    // nothing on it, so the form is replaced by the reason why.
    await signIn(page.request, seed.editor)
    await page.goto(`/p/${seed.full}/settings`)
    await expect(page.getByRole('heading', { name: 'Only an owner can change this' })).toBeVisible()
    await shot(page, 'settings-general-empty')
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, projectOf(seed.full))
    await page.goto(`/p/${seed.full}/settings`)
    await expectErrorState(page)
    await shot(page, 'settings-general-error')
  })

  test('populated', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/settings`)
    await expect(page.getByLabel('Name')).toHaveValue('Demo')
    await expectFitsWhenNarrow(page, { phone: true })
    await shot(page, 'settings-general-populated')
  })
})

// --- Settings: environments -------------------------------------------------

test.describe('settings, environments', () => {
  // The shell's own loader reads the environments before any page under it
  // renders, and the panel shares that cache entry — so the panel is never the
  // thing that is loading or failing, the route is. These two are therefore of
  // the route's states, which is what a person actually sees.
  test('loading', async ({ page, seed }) => {
    // Longer than the others: the router waits a second before drawing a
    // pending component at all, so that a fast loader never flashes one.
    const loading = page.getByRole('status', { name: 'Loading the project' })
    await stall(page, environmentsOf(seed.full), { ms: 2500, loading })
    await page.goto(`/p/${seed.full}/settings/environments`)
    await expect(loading).toBeVisible()
    await shot(page, 'settings-environments-loading')
  })

  test('empty', async ({ page, seed }) => {
    // The smallest a real project gets: the `prod` every project is created
    // with, and nothing beside it.
    await page.goto(`/p/${seed.empty}/settings/environments`)
    await expect(page.getByText('Default')).toBeVisible()
    await expect(page.getByText('staging')).toHaveCount(0)
    await shot(page, 'settings-environments-empty')
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, environmentsOf(seed.full))
    await page.goto(`/p/${seed.full}/settings/environments`)
    await expectErrorState(page)
    await shot(page, 'settings-environments-error')
  })

  test('populated', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/settings/environments`)
    await expect(page.getByText('Staging', { exact: true })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-environments-populated')
  })
})

// --- Settings: keys ---------------------------------------------------------

test.describe('settings, keys', () => {
  test('loading', async ({ page, seed }) => {
    const loading = page.getByRole('status', { name: 'Loading API keys' })
    await stall(page, keysOf(seed.full), { loading })
    await page.goto(`/p/${seed.full}/settings/keys`)
    await expect(loading).toBeVisible()
    await shot(page, 'settings-keys-loading')
  })

  test('empty', async ({ page, seed }) => {
    await page.goto(`/p/${seed.empty}/settings/keys`)
    await expect(page.getByRole('heading', { name: 'No API keys yet' })).toBeVisible()
    await shot(page, 'settings-keys-empty')
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, keysOf(seed.full))
    await page.goto(`/p/${seed.full}/settings/keys`)
    await expectErrorState(page)
    await shot(page, 'settings-keys-error')
  })

  test('populated', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/settings/keys`)
    await expect(page.getByRole('button', { name: 'Revoke Website' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-keys-populated')
  })
})

// --- Settings: members ------------------------------------------------------

test.describe('settings, members', () => {
  test('loading', async ({ page, seed }) => {
    const loading = page.getByRole('status', { name: 'Loading members' })
    await stall(page, membersOf(seed.full), { loading })
    await page.goto(`/p/${seed.full}/settings/members`)
    await expect(loading).toBeVisible()
    await shot(page, 'settings-members-loading')
  })

  test('empty', async ({ page, seed }) => {
    // The smallest a real list gets: a project always has its owner on it.
    // Scoped to the content, because the signed-in person's name is also in the
    // header's account menu — and whether that has arrived yet is a race.
    await page.goto(`/p/${seed.empty}/settings/members`)
    const list = page.getByRole('main')
    await expect(list.getByText('Ada Lovelace')).toBeVisible()
    await expect(list.getByText('Grace Hopper')).toHaveCount(0)
    await shot(page, 'settings-members-empty')
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, membersOf(seed.full))
    await page.goto(`/p/${seed.full}/settings/members`)
    await expectErrorState(page)
    await shot(page, 'settings-members-error')
  })

  test('populated', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/settings/members`)
    await expect(page.getByRole('button', { name: 'Remove Grace Hopper' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-members-populated')
  })
})
