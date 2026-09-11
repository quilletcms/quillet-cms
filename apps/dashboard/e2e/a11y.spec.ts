import AxeBuilder from '@axe-core/playwright'
import type { Locator, Page } from '@playwright/test'
import {
  activeElement,
  expect,
  openRowMenu,
  settle,
  signIn,
  tabUntil,
  test,
  type Seed,
} from './helpers'

/**
 * The accessibility baseline of spec §9.4, checked by a tool rather than by eye.
 *
 * `wcag2a` and `wcag2aa` and nothing else: axe's best-practice rules are worth
 * reading and are not a standard, and a suite that fails on one of them teaches
 * people to ignore it. Zero violations is the bar, and the failure message is
 * the violations themselves — an assertion that says "expected 0, got 3" about
 * accessibility is an assertion nobody can act on.
 *
 * Each screen is waited for before it is audited. Auditing a skeleton would be
 * auditing the loading state of every page in the dashboard, which is a real
 * state but not the one this file is about.
 */

/** One screen worth auditing, and how to know it has finished arriving. */
interface Screen {
  path: (seed: Seed) => string
  ready: (page: Page) => Locator
}

const SCREENS: Screen[] = [
  { path: () => '/login', ready: (page) => page.getByRole('heading', { name: 'Sign in' }) },
  {
    path: () => '/register',
    ready: (page) => page.getByRole('heading', { name: 'Create account' }),
  },
  { path: () => '/', ready: (page) => page.getByRole('heading', { name: 'Projects' }) },
  {
    path: () => '/projects/new',
    ready: (page) => page.getByRole('heading', { name: 'Create a project' }),
  },
  {
    path: (seed) => `/p/${seed.full}/docs`,
    ready: (page) => page.getByRole('tree', { name: 'Documents' }),
  },
  {
    // The form view, because that is what this document opens in: it is bound
    // to a simple schema. The JSON view of the same screen is audited by
    // `editor-schema.spec.ts`, which has to break a body to get there anyway.
    path: (seed) => `/p/${seed.full}/docs/landing/hero`,
    ready: (page) => page.getByRole('textbox', { name: 'title', exact: true }),
  },
  {
    path: (seed) => `/p/${seed.full}/schemas`,
    ready: (page) => page.getByRole('table', { name: 'Schemas' }),
  },
  {
    path: (seed) => `/p/${seed.full}/settings`,
    ready: (page) => page.getByRole('button', { name: 'Save changes' }),
  },
  {
    path: (seed) => `/p/${seed.full}/settings/environments`,
    ready: (page) => page.getByText('Staging', { exact: true }),
  },
  {
    path: (seed) => `/p/${seed.full}/settings/keys`,
    ready: (page) => page.getByRole('button', { name: 'Revoke Website' }),
  },
  {
    path: (seed) => `/p/${seed.full}/settings/members`,
    ready: (page) => page.getByRole('button', { name: 'Remove Grace Hopper' }),
  },
]

test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

for (const screen of SCREENS) {
  // The path is only known once the seed is, so the title is written from the
  // shape of it rather than from the address itself.
  const title = screen.path({ owner: '', editor: '', full: ':project', empty: ':project' })

  test(`${title} has no WCAG A/AA violations`, async ({ page, seed }) => {
    await page.goto(screen.path(seed))
    await expect(screen.ready(page)).toBeVisible()

    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })
}

/**
 * One current section, on the screen where it is easiest to get wrong.
 *
 * `/settings` is a prefix of `/settings/keys`, so a router matching on prefixes
 * marks both links as the page you are on. Two `aria-current="page"` in one
 * navigation is a navigation that has told somebody two different places they
 * are, and no axe rule says so.
 */
test('exactly one settings section is marked as the current page', async ({ page, seed }) => {
  const sections = page.getByRole('navigation', { name: 'Settings sections' })

  for (const path of ['', '/environments', '/keys', '/members']) {
    await page.goto(`/p/${seed.full}/settings${path}`)
    await expect(sections.locator('[aria-current="page"]')).toHaveCount(1)
  }
})

/**
 * The row menu open, audited on its own: the menu is a portal the screen
 * audit above never sees, and its trigger is a button that is invisible until
 * the row is hovered — the two things most likely to be wrong in a way only
 * a tool notices. On the editor, so the open document's row — the one
 * carrying `aria-current` — is the row the menu is on, and the editor's own
 * landmarks are in the audit beside it.
 */
test('the editor with a row menu open has no WCAG A/AA violations', async ({ page, seed }) => {
  await page.goto(`/p/${seed.full}/docs/landing/hero`)
  await expect(page.getByRole('textbox', { name: 'title', exact: true })).toBeVisible()

  const menu = await openRowMenu(page, 'hero')
  await expect(menu.getByRole('menuitem', { name: 'Rename (F2)' })).toBeVisible()
  // Once it has stopped fading in: axe reads computed colour.
  await settle(menu)

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
})

/**
 * The new-key form refusing a submit: the one place a message belongs to a
 * group of controls rather than to one of them, and the state the screen
 * audit above never reaches because it never presses anything.
 */
test('the new-key dialog with a refused submit has no WCAG A/AA violations', async ({
  page,
  seed,
}) => {
  await page.goto(`/p/${seed.full}/settings/keys`)
  await page.getByRole('button', { name: 'New key' }).click()
  const dialog = page.getByRole('dialog', { name: 'New key' })
  await dialog.getByRole('checkbox', { name: 'content:read' }).uncheck()
  await dialog.getByRole('button', { name: 'Create key' }).click()

  // The group is what the message describes, and the message is on screen.
  await expect(dialog.getByRole('group', { name: 'Scopes' })).toHaveAccessibleDescription(
    'Choose at least one thing this key may do.',
  )
  await settle(dialog)

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
})

/**
 * The way past the sidebar (spec §9.4). The link is invisible until it has
 * focus, so a static audit never sees it; what has to hold is that it is the
 * first thing Tab reaches, that it can be read once it is there, that it
 * appears over the page rather than pushing the sidebar down, and that
 * pressing it puts a keyboard user in the content.
 */
test('the first Tab is a skip link, and it lands in the content', async ({ page, seed }) => {
  await page.goto(`/p/${seed.full}/docs`)
  await expect(page.getByRole('tree', { name: 'Documents' })).toBeVisible()

  await page.keyboard.press('Tab')
  const link = page.getByRole('link', { name: 'Skip to content' })
  await expect(link).toBeFocused()
  await expect(link).toBeVisible()
  expect(await link.evaluate((element) => getComputedStyle(element).position)).toBe('absolute')
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])

  await page.keyboard.press('Enter')
  expect((await activeElement(page)).tag).toBe('main')
  await expect(link).not.toBeFocused()

  // And from there the next Tab is the first thing on the page, not the sidebar.
  await page.keyboard.press('Tab')
  const next = await activeElement(page)
  expect(next.inMain, `Tab left the content for ${next.tag} "${next.name}"`).toBe(true)
})

/**
 * Following a link to another section moves focus to what arrived: the next
 * Tab is the new page's first control, and a screen reader reads the page
 * from its start rather than saying nothing at all. The skip link stays
 * where it was — out of sight, because nothing focused it.
 */
test('focus moves to the content when the section changes', async ({ page, seed }) => {
  await page.goto(`/p/${seed.full}/docs`)
  await expect(page.getByRole('tree', { name: 'Documents' })).toBeVisible()

  const sections = page.getByRole('navigation', { name: 'Project sections' })
  await sections.getByRole('link', { name: 'Schemas' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('table', { name: 'Schemas' })).toBeVisible()
  await expect(page.getByRole('main')).toBeFocused()
  await expect(page.getByRole('link', { name: 'Skip to content' })).not.toBeFocused()

  await page.keyboard.press('Tab')
  const next = await activeElement(page)
  expect(next.inMain, `Tab left the content for ${next.tag} "${next.name}"`).toBe(true)
})

/**
 * The tree from the keyboard alone: one tab stop, and everything a row can do
 * reachable without a pointer (spec §9.4).
 *
 * Not something axe can answer. A roving `tabIndex` is invisible to a static
 * audit, and so is the trade this tree makes for it: a row's menu is out of
 * the tab order — otherwise forty documents would be forty-one presses deep
 * on the way to the content — and its two actions are reached with F2 and
 * Delete instead. That is only honest if the keys really work and Tab really
 * leaves the tree in one press, which is what the middle of this test checks.
 * Every step asserts what has focus, because that is the only observable a
 * keyboard user has.
 */
test('the tree is one tab stop, and its rows are fully operable from it', async ({
  page,
  seed,
}) => {
  await page.goto(`/p/${seed.full}/docs`)
  const tree = page.getByRole('tree', { name: 'Documents' })
  await expect(tree).toBeVisible()

  // Tab reaches the tree, and lands on a row rather than on the tree itself.
  await tabUntil(page, (active) => active.role === 'treeitem')
  const first = await activeElement(page)
  expect(first.role).toBe('treeitem')

  // The arrows move between rows.
  await page.keyboard.press('ArrowDown')
  const second = await activeElement(page)
  expect(second.role).toBe('treeitem')
  expect(second.text).not.toBe(first.text)

  // End goes to the last row, which is the one document outside the folders.
  await page.keyboard.press('End')
  const last = await activeElement(page)
  expect(last.role).toBe('treeitem')
  expect(last.text).toContain('readme')

  const row = tree.getByRole('treeitem', { name: 'readme' })

  // F2 renames. The dialog names the key it is about, so nobody is renaming
  // whichever row they think they were on.
  await page.keyboard.press('F2')
  const rename = page.getByRole('dialog', { name: 'Rename this document' })
  await expect(rename).toBeVisible()
  await expect(rename).toContainText('readme')
  await page.keyboard.press('Escape')
  await expect(rename).toBeHidden()

  // Delete deletes, and its confirmation names the key too.
  await row.focus()
  await page.keyboard.press('Delete')
  const remove = page.getByRole('dialog', { name: 'Delete this document?' })
  await expect(remove).toBeVisible()
  await expect(remove).toContainText('readme')
  await page.keyboard.press('Escape')
  await expect(remove).toBeHidden()

  // The same two actions, from the menu a pointer sees — which names the keys
  // beside them, so the shortcuts are told to everybody and not only to a
  // screen reader.
  const menu = await openRowMenu(page, 'readme')
  await expect(menu.getByRole('menuitem', { name: 'Rename (F2)' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Delete (Del)' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()

  // And one Tab leaves. Not onto the row's own menu, and not onto another
  // row: the whole tree is a single stop.
  await row.focus()
  await page.keyboard.press('Tab')
  const after = await activeElement(page)
  expect(after.inTree, `Tab stayed inside the tree, on ${after.tag} "${after.name}"`).toBe(false)
  expect(after.isRowAction).toBe(false)

  // Enter opens the document. The row is the `treeitem` and the link is inside
  // it, so the tree clicks that link rather than reimplementing where it goes.
  await row.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/p/${seed.full}/docs/readme`))
  await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()

  // Save is `aria-disabled` until there is something to save — reachable, and
  // saying so — but the question worth asking is whether a Save that can do
  // something is reachable, so the document is made dirty first.
  await page.getByLabel('Title').fill('Read me first, please')
  const save = page.getByRole('button', { name: 'Save' })
  await expect(save).toBeEnabled()

  // Forward from the tree, which is where somebody walking the sidebar is: the
  // top bar comes after it in the source, so Save is downstream of a row.
  await tree.getByRole('treeitem', { name: 'readme' }).focus()
  await tabUntil(page, (active) => active.tag === 'button' && active.text === 'Save')
  expect((await activeElement(page)).text).toBe('Save')
})
