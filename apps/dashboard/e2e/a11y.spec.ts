import { readFile } from 'node:fs/promises'
import path from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import {
  activeElement,
  createProject,
  expect,
  openRowMenu,
  publishDocuments,
  putDocument,
  setPreviewUrl,
  settle,
  signIn,
  tabUntil,
  test,
  unique,
  uploadAsset,
  type Seed,
} from './helpers'
import { seedLakeProject, seedNestedLake } from './seeders'

/** The fixture the picker is audited with — one real PNG, one real option. */
const FIXTURES = path.resolve(import.meta.dirname, 'fixtures')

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
  /**
   * Whether the audit signs in first. The two screens that say no are the
   * ones nobody signed in ever sees, and auditing them with a session would
   * be auditing whatever they hand a signed-in person instead.
   */
  signedIn: boolean
}

const SCREENS: Screen[] = [
  {
    path: () => '/login',
    ready: (page) => page.getByRole('heading', { name: 'Sign in' }),
    signedIn: false,
  },
  {
    path: () => '/register',
    ready: (page) => page.getByRole('heading', { name: 'Create account' }),
    signedIn: false,
  },
  {
    path: () => '/',
    ready: (page) => page.getByRole('heading', { name: 'Projects' }),
    signedIn: true,
  },
  {
    path: () => '/projects/new',
    ready: (page) => page.getByRole('heading', { name: 'Create a project' }),
    signedIn: true,
  },
  {
    path: (seed) => `/p/${seed.full}/content`,
    ready: (page) => page.getByRole('tree', { name: 'Documents' }),
    signedIn: true,
  },
  {
    // The JSON view, because that is what an unbound document opens in. The
    // form view is audited by `form-view.spec.ts` and the JSON view with a
    // problem list by `editor-schema.spec.ts`, each on a project it binds.
    path: (seed) => `/p/${seed.full}/content/landing/hero`,
    ready: (page) => page.getByRole('textbox', { name: 'Document content' }),
    signedIn: true,
  },
  {
    // Populated, because the seed uploads a file into `full`: the tiles, the
    // usage line and the filter row are the half of this page a walk of an
    // empty project would never reach.
    path: (seed) => `/p/${seed.full}/media`,
    ready: (page) => page.getByRole('list', { name: 'Files' }),
    signedIn: true,
  },
  {
    path: (seed) => `/p/${seed.full}/components`,
    ready: (page) => page.getByRole('table', { name: 'Components' }),
    signedIn: true,
  },
  {
    // The builder over a component with fields in it: the field list, its
    // rows' badges and the two tabs are the half of this screen a walk of an
    // empty project would never reach.
    path: (seed) => `/p/${seed.full}/components/hero`,
    ready: (page) => page.getByRole('list', { name: 'Fields' }),
    signedIn: true,
  },
  {
    // And the same screen with nothing on it, which is a different page: the
    // Name box is the only enabled control, and there is no list to audit.
    path: (seed) => `/p/${seed.full}/components/new`,
    ready: (page) => page.getByRole('textbox', { name: 'Name' }),
    signedIn: true,
  },
  {
    // Before a compare, which is the state this screen is arrived at in. The
    // report, the row diff and the confirmation are audited by
    // `component-states.spec.ts`, which can afford to write into a project of
    // its own; the worker's seed is read-only.
    path: (seed) => `/p/${seed.full}/promote`,
    ready: (page) => page.getByRole('heading', { name: 'Choose what to compare' }),
    signedIn: true,
  },
  {
    path: (seed) => `/p/${seed.full}/settings`,
    ready: (page) => page.getByRole('button', { name: 'Save changes' }),
    signedIn: true,
  },
  {
    path: (seed) => `/p/${seed.full}/settings/environments`,
    ready: (page) => page.getByText('Staging', { exact: true }),
    signedIn: true,
  },
  {
    path: (seed) => `/p/${seed.full}/settings/keys`,
    ready: (page) => page.getByRole('button', { name: 'Revoke Website' }),
    signedIn: true,
  },
  {
    // As every project starts: no group and nothing limited. The populated
    // tables and the dialogs over them are audited further down, on a project
    // of their own, because the worker's seed is read-only. Waited for by New
    // group, which is drawn once the read has answered.
    path: (seed) => `/p/${seed.full}/settings/access`,
    ready: (page) => page.getByRole('button', { name: 'New group' }),
    signedIn: true,
  },
  {
    // Populated, because the seed mints one subscription into `full`: the
    // chips, the status badge and the row menu's trigger are the half of this
    // screen a project with no webhook in it would never reach. Waited for by
    // the row's own control rather than by the heading, which is drawn above
    // the skeletons while the listing is still in flight.
    path: (seed) => `/p/${seed.full}/settings/webhooks`,
    ready: (page) => page.getByRole('button', { name: 'Actions for Marketing site' }),
    signedIn: true,
  },
  {
    path: (seed) => `/p/${seed.full}/settings/members`,
    ready: (page) => page.getByRole('button', { name: 'Remove Grace Hopper' }),
    signedIn: true,
  },
]

/** The path, written from the shape of the seed rather than from a seed. */
function titleOf(screen: Screen): string {
  return screen.path({ owner: '', editor: '', full: ':project', empty: ':project' })
}

async function auditScreen(page: Page, screen: Screen, seed: Seed): Promise<void> {
  if (screen.signedIn) await signIn(page.request, seed.owner)
  await page.goto(screen.path(seed))
  await expect(screen.ready(page)).toBeVisible()

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

for (const screen of SCREENS) {
  test(`${titleOf(screen)} has no WCAG A/AA violations`, async ({ page, seed }) => {
    await auditScreen(page, screen, seed)
  })
}

/**
 * And again with the palette inverted, because the dark theme is a second
 * appearance of every one of these screens rather than a variation on one.
 *
 * It is here because it has already gone wrong once, in the way only a real
 * browser can see: the code editors used to install CodeMirror's packaged light
 * theme, which paints a white surface and gives a brace no colour of its own —
 * so a brace took the *page's* text colour, and in the dark theme that is white
 * on white. Nothing in jsdom can measure that, and axe measures it exactly:
 * eleven `color-contrast` violations on the document editor alone.
 *
 * The choice is written to storage before the page's own scripts run, which is
 * where `index.html` reads it — so every navigation in the test arrives already
 * dark and nothing is ever audited mid-repaint.
 *
 * At the wide viewport only. The dark theme changes colour and not layout, and
 * the narrow project exists for the things that reflow; running both would
 * double this file to prove the same palette twice.
 */
test.describe('in the dark theme', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('quillet.theme', 'dark')
      } catch {
        // `about:blank` has no storage to write to; the next document does.
      }
    })
  })

  for (const screen of SCREENS) {
    test(`${titleOf(screen)} has no WCAG A/AA violations`, async ({ page, seed }, testInfo) => {
      // At the wide viewport only. The dark theme changes colour and not
      // layout, and the narrow project is the one that exists for the things
      // that reflow; running both would double this file to prove the same
      // palette twice.
      test.skip(testInfo.project.name !== 'wide', 'colour, not layout')

      await auditScreen(page, screen, seed)
      // The audit is worthless if the page came up light, and a palette that
      // silently failed to apply would make every assertion above pass.
      await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    })
  }
})

// Everything below is a signed-in screen, driven rather than merely visited.
test.describe('signed in', () => {
  test.beforeEach(async ({ page, seed }) => {
    await signIn(page.request, seed.owner)
  })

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

    for (const path of ['', '/environments', '/keys', '/access', '/webhooks', '/members']) {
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
    await page.goto(`/p/${seed.full}/content/landing/hero`)
    await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()

    const menu = await openRowMenu(page, 'hero')
    await expect(menu.getByRole('menuitem', { name: 'Rename (F2)' })).toBeVisible()
    // Once it has stopped fading in: axe reads computed colour.
    await settle(menu)

    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  /**
   * A **select** open, which until this test no audit in this dashboard had
   * ever seen.
   *
   * Every audit above is of a screen with nothing open, and a Radix `Select`
   * hides the rest of the page from assistive technology while it is — there
   * is no `modal` prop to say otherwise, so `hideOthers` puts `aria-hidden`
   * over live, focusable nodes. That was `aria-hidden-focus`, serious, on
   * about twenty controls: seven nodes under the builder's Type select and the
   * entire `#root` under the environment switcher. `components/ui/select.tsx`
   * undoes it for the one select that is open; this is what keeps it undone.
   *
   * The Type select on purpose. It is the tallest list in the dashboard —
   * twenty-four items in five groups, taller than 768 px — so it is also the
   * one that scrolls, and a scrolling region inside a popup is the second
   * thing a static audit of a closed screen can never reach.
   */
  test('the builder with a select open has no WCAG A/AA violations', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/components/hero`)
    await page.getByRole('button', { name: 'Edit title' }).click()
    const type = page.getByRole('combobox', { name: 'Type' })
    await type.click()
    const listbox = page.getByRole('listbox')
    await expect(listbox.getByRole('option', { name: 'Block list' })).toBeAttached()
    await expect(listbox.getByRole('option', { name: 'Text with placeholders' })).toBeAttached()
    await expect(listbox.getByRole('option', { name: 'Plural text' })).toBeAttached()
    await settle(listbox)

    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  /**
   * The builder's two text types that carry a list of names, each open on its
   * Placeholders control — chips, an Add box and a live region the hero above
   * has none of. On a project of its own, because the worker's seed is
   * read-only, and in both themes: the chips are drawn in muted colours.
   */
  for (const theme of ['light', 'dark'] as const) {
    test(`the builder's template and plural fields have no WCAG A/AA violations (${theme})`, async ({
      page,
    }, testInfo) => {
      test.skip(theme === 'dark' && testInfo.project.name !== 'wide', 'colour, not layout')
      if (theme === 'dark') {
        await page.addInitScript(() => {
          try {
            localStorage.setItem('quillet.theme', 'dark')
          } catch {
            // `about:blank` has no storage to write to; the next document does.
          }
        })
      }
      const slug = await createProject(page.request, { slug: `a11y-${unique()}`, name: 'A11y' })
      await putDocument(page.request, {
        slug,
        key: '_schemas/cart',
        type: 'json',
        content: {
          type: 'object',
          properties: {
            greeting: {
              type: 'string',
              'x-quillet': { widget: 'template', placeholders: ['name'] },
            },
            items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
          },
          additionalProperties: false,
          'x-quillet': { order: ['greeting', 'items'] },
        },
      })
      await page.goto(`/p/${slug}/components/cart`)
      await page.getByRole('button', { name: 'Edit greeting' }).click()
      await page.getByRole('button', { name: 'Edit items' }).click()
      await expect(page.getByRole('button', { name: 'Move name', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Move count', exact: true })).toBeVisible()
      if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/)

      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
      expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
    })
  }

  /**
   * The environment switcher open, which is the same rule at its widest: this
   * one is at the root of the layout, so what Radix hid behind it was the
   * whole application — one `aria-hidden` over `#root`.
   */
  test('the environment switcher open has no WCAG A/AA violations', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content`)
    await expect(page.getByRole('tree', { name: 'Documents' })).toBeVisible()

    const switcher = page.getByRole('combobox', { name: 'Environment' })
    await switcher.click()
    const listbox = page.getByRole('listbox')
    await expect(listbox.getByRole('option').first()).toBeAttached()
    await settle(listbox)

    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  /**
   * The publishing menu open: the one `DropdownMenu` in the dashboard that was
   * still modal, and therefore the last menu putting `aria-hidden` over the
   * page behind it.
   */
  test('the publishing menu open has no WCAG A/AA violations', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content/landing/hero`)
    const trigger = page.getByRole('button', { name: 'Publishing actions' })
    await expect(trigger).toBeVisible()
    await trigger.click()
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: 'Unpublish' })).toBeVisible()
    await settle(menu)

    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  /**
   * The environment dialog open, on the environment that already has a URL.
   *
   * A form inside an overlay, with a help sentence under one of its fields:
   * the pairing most likely to end up described by nothing, and the dialog is
   * a portal no audit of `/settings/environments` above ever looks inside.
   * Nothing here writes, so the worker's seed is safe to open it on.
   */
  test('the environment dialog has no WCAG A/AA violations', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/settings/environments`)
    await page.getByRole('button', { name: 'Edit Staging' }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit staging' })
    await expect(dialog.getByLabel('Website preview URL')).toBeVisible()
    await settle(dialog)

    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  /**
   * Preview › **On website** in both of its states (draft-preview §7), with
   * the menu open (dashboard redesign §5.3).
   *
   * The refused one first, which is the one with anything to get wrong: the
   * item is unavailable, and the sentence that says why is written in the
   * menu under it and is also the item's description — a menu, with
   * something in it that is not an item. Then the same item with somewhere
   * to go, on a project of its own because setting a preview URL is a write.
   */
  test('Preview › On website has no WCAG A/AA violations in either state', async ({
    page,
    seed,
  }) => {
    await page.goto(`/p/${seed.full}/content/landing/hero`)
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    const menu = page.getByRole('menu')
    const refused = menu.getByRole('menuitem', { name: 'On website' })
    await expect(refused).toHaveAttribute('aria-disabled', 'true')
    await settle(menu)

    const blocked = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(blocked.violations, JSON.stringify(blocked.violations, null, 2)).toEqual([])

    const slug = await createProject(page.request, { slug: `a11y-${unique()}`, name: 'A11y' })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Drafted' },
      title: 'Hero',
    })
    // A loopback literal, as `website-preview.spec.ts` uses: the API resolves
    // a host before it saves one, and nothing here may depend on DNS.
    await setPreviewUrl(page.request, {
      slug,
      env: 'prod',
      previewUrl: 'http://127.0.0.1:4599/api/preview',
    })
    await page.goto(`/p/${slug}/content/landing/hero`)
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    const ready = page.getByRole('menu').getByRole('menuitem', { name: 'On website' })
    await expect(ready).not.toHaveAttribute('aria-disabled', 'true')
    await settle(page.getByRole('menu'))

    const enabled = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(enabled.violations, JSON.stringify(enabled.violations, null, 2)).toEqual([])
  })

  /**
   * The publish confirmation open (feature review F1), on a document something
   * live points at.
   *
   * Three states no static audit of a page reaches, in one overlay: a dialog
   * that opens on a busy message, fills in from a request, and only then makes
   * the button it guards pressable. The list of live documents the publish
   * would change is inside it, and a list whose heading is a sentence above it
   * is exactly the markup that goes wrong unnoticed. On a project of its own,
   * because every line of this writes and the worker's seed is read-only.
   */
  test('the publish confirmation has no WCAG A/AA violations', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `a11y-${unique()}`, name: 'A11y' })
    await putDocument(page.request, {
      slug,
      key: '_schemas/hero',
      type: 'json',
      content: {
        type: 'object',
        properties: { title: { type: 'string' } },
        required: ['title'],
        additionalProperties: false,
      },
    })
    await putDocument(page.request, {
      slug,
      key: '_schemas/page',
      type: 'json',
      content: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          hero: { type: 'object', 'x-quillet': { ref: 'hero', label: 'Hero' } },
        },
        required: ['title'],
      },
    })
    // Before anything is bound to them: the API refuses to publish a document
    // whose schema has never been live.
    await publishDocuments(page.request, slug, [
      { key: '_schemas/hero', locale: 'en-US' },
      { key: '_schemas/page', locale: 'en-US' },
    ])
    await putDocument(page.request, {
      slug,
      key: 'heroes/_index',
      type: 'json',
      content: { defaultSchema: 'hero' },
    })
    await putDocument(page.request, {
      slug,
      key: 'heroes/spring',
      type: 'json',
      content: { title: 'Spring' },
      title: 'Spring hero',
    })
    await publishDocuments(page.request, slug, [{ key: 'heroes/spring', locale: 'en-US' }])
    await putDocument(page.request, {
      slug,
      key: 'pages/_index',
      type: 'json',
      content: { defaultSchema: 'page' },
    })
    // Live and pointing at the hero: this is the row the confirmation lists.
    await putDocument(page.request, {
      slug,
      key: 'pages/home',
      type: 'json',
      content: { title: 'Home', hero: { $ref: 'heroes/spring' } },
      title: 'Home',
    })
    await publishDocuments(page.request, slug, [{ key: 'pages/home', locale: 'en-US' }])
    // A second version of the hero, so there is something to publish and the
    // dialog is the ordinary case rather than "already live".
    await putDocument(page.request, {
      slug,
      key: 'heroes/spring',
      type: 'json',
      content: { title: 'Spring again' },
      title: 'Spring hero',
      message: 'Reworded it',
    })

    await page.goto(`/p/${slug}/content/heroes/spring`)
    // `exact`, because "Publishing actions" beside it contains this name.
    const trigger = page.getByRole('button', { name: 'Publish', exact: true })
    await expect(trigger).toBeEnabled()
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Publish this document?' })
    // The summary has arrived rather than the skeleton: the button it guards
    // is pressable, and what the publish changes is on screen to be audited.
    await expect(dialog.getByRole('button', { name: 'Publish' })).toBeEnabled()
    await expect(dialog.getByText('pages/home (en-US)')).toBeVisible()
    await settle(dialog)

    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  /**
   * The picker open over the editor: a listbox in a dialog is the one control
   * this work added that no static audit of a page reaches, and its active
   * option is the one most likely to be wrong in a way only a tool notices.
   */
  test('the asset picker has no WCAG A/AA violations', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `a11y-${unique()}`, name: 'A11y' })
    await putDocument(page.request, {
      slug,
      key: '_schemas/page',
      type: 'json',
      content: {
        type: 'object',
        properties: {
          cover: { type: 'object', 'x-quillet': { widget: 'image', label: 'Cover' } },
        },
      },
    })
    await putDocument(page.request, {
      slug,
      key: 'pages/_index',
      type: 'json',
      content: { defaultSchema: 'page' },
    })
    await putDocument(page.request, { slug, key: 'pages/home', type: 'json', content: {} })
    const upload = await page.request.post(`/api/v1/projects/${slug}/assets`, {
      multipart: {
        file: {
          name: 'one.png',
          mimeType: 'image/png',
          buffer: await readFile(path.join(FIXTURES, 'one.png')),
        },
      },
    })
    expect(upload.ok(), await upload.text()).toBe(true)

    await page.goto(`/p/${slug}/content/pages/home`)
    await page
      .getByRole('group', { name: 'Cover' })
      .getByRole('button', { name: 'Choose an image' })
      .click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByRole('option')).toHaveCount(1)
    await picker.getByRole('listbox', { name: 'Files' }).focus()
    await page.keyboard.press('ArrowDown')
    await settle(picker)

    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  /**
   * The Markdown document's own surfaces, which are four screens a static
   * audit of a page never reaches: a `contenteditable` announcing itself as a
   * textbox, a toolbar whose single tab stop includes a control that refuses
   * with `aria-disabled` rather than `disabled`, a popover portalled out of
   * both, and a layout with a whole form in it that nobody may reach.
   *
   * One test rather than four, because each state is the one before it plus a
   * gesture — the popover cannot be opened without a picture, and the picture
   * arrives through the picker.
   */
  test('the Markdown editor has no WCAG A/AA violations at every step', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `a11y-${unique()}`, name: 'A11y' })
    await putDocument(page.request, {
      slug,
      key: 'guides/intro',
      type: 'md',
      content: '# Introduction\n\nWelcome to the handbook.\n',
      title: 'Introduction',
    })
    await uploadAsset(page.request, slug, 'one.png', { alt: 'A dot' })

    const audit = async (what: string) => {
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
      expect(results.violations, `${what}: ${JSON.stringify(results.violations, null, 2)}`).toEqual(
        [],
      )
    }

    // --- The visual surface and its toolbar --------------------------------
    await page.goto(`/p/${slug}/content/guides/intro`)
    const surface = page.getByRole('textbox', { name: 'Document content' })
    await expect(surface.getByRole('heading', { level: 1 })).toBeVisible()
    await settle(page.getByRole('toolbar', { name: 'Formatting' }))
    await audit('the visual surface')

    // --- The picker over it -------------------------------------------------
    await page.getByRole('button', { name: 'Image', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByRole('option')).toHaveCount(1)
    await settle(picker)
    await audit('the image picker')

    // --- The description popover, over the picture the picker put in --------
    await picker.getByRole('option', { name: 'one.png' }).click()
    await picker.getByRole('button', { name: 'Choose' }).click()
    await expect(picker).toBeHidden()
    await surface.getByRole('img', { name: 'A dot' }).click()
    await page.getByRole('button', { name: 'Image description' }).click()
    const popover = page.locator('[data-slot="popover-content"]')
    await expect(popover.getByLabel('Alt text')).toBeVisible()
    await settle(popover)
    await audit('the description popover')

    // --- And the whole width, with the aside hidden inside the page ---------
    await page.keyboard.press('Escape')
    await expect(popover).toBeHidden()
    await page.getByRole('button', { name: 'Details' }).click()
    await expect(page.getByRole('button', { name: 'Details' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await settle(page.getByRole('toolbar', { name: 'Formatting' }))
    await audit('the expanded layout')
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

  // --- Data lakes -----------------------------------------------------------
  //
  // Each on a project of its own (`seedLakeProject`), because the worker's seed
  // holds no lake and is read-only, and two of these write.

  /** The audit, of whatever is on screen now. */
  async function expectNoViolations(page: Page): Promise<void> {
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  }

  test('the data lakes list has no WCAG A/AA violations', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/lakes`)
    await expect(page.getByRole('link', { name: 'checkout-errors' })).toBeVisible()
    await expectNoViolations(page)
  })

  test('a data lake has no WCAG A/AA violations', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/lakes/checkout-errors`)
    const table = page.getByRole('table', { name: 'Fields' })
    await expect(table).toBeVisible()
    // The fields read has answered: the marks are what this screen added.
    await expect(table.getByRole('list', { name: 'Translations of done' })).toBeVisible()
    await expectNoViolations(page)
  })

  test('the new-data-lake dialog has no WCAG A/AA violations', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/lakes`)
    await page.getByRole('button', { name: 'New data lake' }).click()
    const dialog = page.getByRole('dialog', { name: 'New data lake' })
    await expect(dialog.getByLabel('Name')).toBeVisible()
    await settle(dialog)
    await expectNoViolations(page)
  })

  test('the Add copies picker with picks has no WCAG A/AA violations', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/lakes/checkout-errors`)
    await page.getByRole('button', { name: 'Add copies' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add copies' })
    const copies = dialog.getByRole('group', { name: 'Copies' })
    await copies.getByRole('checkbox', { name: /common\/done/ }).click()
    await copies.getByRole('checkbox', { name: /errors\/retry/ }).click()
    await expect(dialog.getByRole('button', { name: 'Add 2 copies' })).toBeEnabled()
    await settle(dialog)
    await expectNoViolations(page)
  })

  test('a nested data lake with a path clash has no WCAG A/AA violations', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await seedNestedLake(page.request, slug)
    await page.goto(`/p/${slug}/lakes/site`)
    const table = page.getByRole('table', { name: 'Fields' })
    await expect(table.getByRole('list', { name: 'Translations of done' })).toBeVisible()
    // The problems under both rows are what this state adds.
    await table.getByRole('textbox', { name: 'Path for common/done' }).fill('errors')
    await expect(
      table.getByRole('textbox', { name: 'Path for errors/card-declined' }),
    ).toHaveAttribute('aria-invalid', 'true')
    await expectNoViolations(page)
  })

  test('the Add copies picker with a folder added has no WCAG A/AA violations', async ({
    page,
  }) => {
    const slug = await seedLakeProject(page.request)
    await seedNestedLake(page.request, slug)
    await page.goto(`/p/${slug}/lakes/site`)
    await page.getByRole('button', { name: 'Add copies' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add copies' })
    await dialog.getByLabel('Add a folder').selectOption({ label: 'general/buttons/ (3)' })
    await dialog.getByRole('button', { name: 'Add folder' }).click()
    await expect(dialog.getByRole('button', { name: 'Add 2 copies' })).toBeEnabled()
    await settle(dialog)
    await expectNoViolations(page)
  })

  test('the data lake edit-title dialog has no WCAG A/AA violations', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/lakes/checkout-errors`)
    await expect(page.getByRole('table', { name: 'Fields' })).toBeVisible()
    await page.getByRole('button', { name: 'Data lake actions' }).click()
    await page.getByRole('menuitem', { name: 'Edit title' }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit title' })
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('Checkout errors')
    await settle(dialog)
    await expectNoViolations(page)
  })

  test('the data lake publish confirmation has no WCAG A/AA violations', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/lakes/checkout-errors`)
    await page.getByRole('button', { name: 'Publish', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Publish this data lake?' })
    await expect(dialog.getByText('2 fields will be empty in some or all locales:')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Publish' })).toBeEnabled()
    await settle(dialog)
    await expectNoViolations(page)
  })

  test('Add to data lake has no WCAG A/AA violations', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/content/common/done`)
    await page
      .getByRole('region', { name: 'Used by' })
      .getByRole('button', { name: 'Add to data lake' })
      .click()
    const dialog = page.getByRole('dialog', { name: 'Add to data lake' })
    await expect(dialog.getByLabel('Path')).toHaveValue('common.done')
    await settle(dialog)
    await expectNoViolations(page)
  })

  // --- Access -----------------------------------------------------------------
  //
  // On a project of its own, because the worker's seed is read-only: a group
  // `web` with a delivery key in it, the folder `email/` limited to it, and the
  // data lake `checkout-errors` public. In both themes, because the badges,
  // the muted "no key" cells and the dialog's notice are drawn in muted colours.

  /** The lake project, with a group, a limit and a delivery key in the group. */
  async function seedAccessProject(request: APIRequestContext): Promise<string> {
    const slug = await seedLakeProject(request)
    const group = await request.post(`/api/v1/projects/${slug}/access/groups`, {
      data: { name: 'web' },
    })
    expect(group.ok(), await group.text()).toBe(true)
    const limit = await request.put(`/api/v1/projects/${slug}/access/limits`, {
      data: { kind: 'folder', path: 'email/', access: 'limited', groups: ['web'] },
    })
    expect(limit.ok(), await limit.text()).toBe(true)
    const key = await request.post(`/api/v1/projects/${slug}/keys`, {
      data: {
        name: 'Website',
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
        group: 'web',
      },
    })
    expect(key.ok(), await key.text()).toBe(true)
    return slug
  }

  for (const theme of ['light', 'dark'] as const) {
    test.describe(`access (${theme})`, () => {
      test.beforeEach(async ({ page }, testInfo) => {
        test.skip(theme === 'dark' && testInfo.project.name !== 'wide', 'colour, not layout')
        if (theme === 'dark') {
          await page.addInitScript(() => {
            try {
              localStorage.setItem('quillet.theme', 'dark')
            } catch {
              // `about:blank` has no storage to write to; the next document does.
            }
          })
        }
      })

      /** The audit, and that the page came up in the theme it is about. */
      async function audit(page: Page): Promise<void> {
        if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/)
        await expectNoViolations(page)
      }

      test('the Access tab with groups and limits has no WCAG A/AA violations', async ({
        page,
      }) => {
        const slug = await seedAccessProject(page.request)
        await page.goto(`/p/${slug}/settings/access`)
        const groups = page.getByRole('table', { name: 'Access groups' })
        // The keys column is filled from a second read: waited for, not raced.
        await expect(groups.getByRole('row', { name: /web/ })).toContainText('Website')
        await expect(page.getByRole('table', { name: 'Limited content' })).toContainText('email/')
        await audit(page)
      })

      test('the access dialog for a folder has no WCAG A/AA violations', async ({ page }) => {
        const slug = await seedAccessProject(page.request)
        await page.goto(`/p/${slug}/settings/access`)
        await page.getByRole('button', { name: 'Change email/' }).click()
        const dialog = page.getByRole('dialog', { name: 'Who reads email/' })
        await expect(dialog.getByRole('checkbox', { name: 'web' })).toBeChecked()
        await settle(dialog)
        await audit(page)
      })

      test('the access dialog for a new folder limit has no WCAG A/AA violations', async ({
        page,
      }) => {
        const slug = await seedAccessProject(page.request)
        await page.goto(`/p/${slug}/settings/access`)
        await page.getByRole('button', { name: 'Limit a folder' }).click()
        const dialog = page.getByRole('dialog', { name: 'Limit a folder' })
        // Submitted empty, so the Folder field carries its message.
        await dialog.getByRole('button', { name: 'Save' }).click()
        await expect(dialog.getByLabel('Folder')).toHaveAttribute('aria-invalid', 'true')
        await settle(dialog)
        await audit(page)
      })

      test('the access dialog for a data lake has no WCAG A/AA violations', async ({ page }) => {
        const slug = await seedAccessProject(page.request)
        await page.goto(`/p/${slug}/lakes/checkout-errors`)
        await expect(page.getByRole('table', { name: 'Fields' })).toBeVisible()
        await page.getByRole('button', { name: 'Data lake actions' }).click()
        await page.getByRole('menuitem', { name: 'Access' }).click()
        const dialog = page.getByRole('dialog', { name: 'Who reads checkout-errors' })
        // Limited with nothing ticked: the notice is what this state adds.
        await dialog.getByRole('radio', { name: 'Limited to groups' }).check()
        await expect(
          dialog.getByText('No group is ticked, so no delivery key can read this.'),
        ).toBeVisible()
        await settle(dialog)
        await audit(page)
      })

      test('the key-group dialog has no WCAG A/AA violations', async ({ page }) => {
        const slug = await seedAccessProject(page.request)
        await page.goto(`/p/${slug}/settings/keys`)
        await page.getByRole('button', { name: 'Change group for Website' }).click()
        const dialog = page.getByRole('dialog', { name: 'Change access group' })
        await expect(dialog.getByLabel('Access group')).toHaveValue('web')
        await settle(dialog)
        await audit(page)
      })
    })
  }

  /**
   * `/lakes` is a prefix of `/lakes/checkout-errors`, the settings rule above
   * one level up: the Data lakes tab is current on a lake's page, and nothing
   * else is.
   */
  test('exactly one project section is marked as the current page', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/lakes/checkout-errors`)
    await expect(page.getByRole('table', { name: 'Fields' })).toBeVisible()
    const sections = page.getByRole('navigation', { name: 'Project sections' })
    await expect(sections.locator('[aria-current="page"]')).toHaveCount(1)
    await expect(sections.getByRole('link', { name: 'Data lakes' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  /**
   * The way past the header, the section tabs and the left panel (spec §9.4). The link is invisible until it has
   * focus, so a static audit never sees it; what has to hold is that it is the
   * first thing Tab reaches, that it can be read once it is there, that it
   * appears over the page rather than pushing the header down, and that
   * pressing it puts a keyboard user in the content.
   */
  test('the first Tab is a skip link, and it lands in the content', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content`)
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

    // And from there the next Tab is the first thing on the page, not the panel.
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
    await page.goto(`/p/${seed.full}/content`)
    await expect(page.getByRole('tree', { name: 'Documents' })).toBeVisible()

    const sections = page.getByRole('navigation', { name: 'Project sections' })
    await sections.getByRole('link', { name: 'Components' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('table', { name: 'Components' })).toBeVisible()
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
    await page.goto(`/p/${seed.full}/content`)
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
    // Out of *this* tree. Tab may land in the next section, which is a
    // different tree and a tab stop of its own.
    expect(after.inTree, `Tab stayed inside Documents, on ${after.tag} "${after.name}"`).not.toBe(
      'Documents',
    )
    expect(after.isRowAction).toBe(false)

    // Enter opens the document. The row is the `treeitem` and the link is inside
    // it, so the tree clicks that link rather than reimplementing where it goes.
    await row.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/p/${seed.full}/content/readme`))
    await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()

    // Save is `aria-disabled` until there is something to save — reachable, and
    // saying so — but the question worth asking is whether a Save that can do
    // something is reachable, so the document is made dirty first.
    await page.getByLabel('Title').fill('Read me first, please')
    const save = page.getByRole('button', { name: 'Save' })
    await expect(save).toBeEnabled()

    // Forward from the tree, which is where somebody walking the left panel is:
    // the page bar comes after it in the source, so Save is downstream of a row.
    await tree.getByRole('treeitem', { name: 'readme' }).focus()
    await tabUntil(page, (active) => active.tag === 'button' && active.text === 'Save')
    expect((await activeElement(page)).text).toBe('Save')
  })

  /**
   * The Promote screen from the scope form to the button that promotes
   * (promotion design §11).
   *
   * The one keyboard path on this screen that crosses three separate pieces —
   * the setup form, the table's rows and the footer — and the one where a row
   * that made its checkbox unreachable would be invisible to every other test:
   * a pointer never notices a tab order.
   *
   * A project of its own, because a compare wants two environments that differ
   * and the worker's seed is read-only. Nothing here promotes; the button only
   * has to be reachable and armed.
   */
  test('the promote screen is walkable from the scope form to Promote', async ({ page }) => {
    const slug = await createProject(page.request, {
      slug: `a11yp-${unique()}`,
      name: 'Promotion',
      defaultLocale: 'en-US',
      locales: ['en-US'],
    })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Hello' },
      title: 'Hero',
    })
    await publishDocuments(page.request, slug, [{ key: 'landing/hero', locale: 'en-US' }])
    const cloned = await page.request.post(`/api/v1/projects/${slug}/environments`, {
      data: { key: 'staging', name: 'Staging', cloneFrom: 'prod' },
    })
    expect(cloned.ok(), `clone answered ${cloned.status()}`).toBe(true)
    await putDocument(page.request, {
      slug,
      env: 'staging',
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Hello there' },
      title: 'Hero',
    })

    await page.goto(`/p/${slug}/promote`)
    const setup = page.getByRole('form', { name: 'What to compare' })
    await expect(setup).toBeVisible()

    // From the first control of the setup, Tab reaches the button that runs
    // the comparison — and Enter runs it, because it is a submit.
    await setup.getByLabel('From', { exact: true }).focus()
    await tabUntil(page, (active) => active.tag === 'button' && active.text === 'Compare')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('checkbox', { name: 'landing/hero (en-US)' })).toBeVisible()

    // On through the filters and the Select menu to a row's own checkbox,
    // which Space ticks: a checkbox that could only be reached with a pointer
    // would make the whole table pointer-only.
    await setup.getByLabel('From', { exact: true }).focus()
    await tabUntil(
      page,
      (active) => active.role === 'checkbox' && active.name === 'landing/hero (en-US)',
    )
    await page.keyboard.press('Space')
    await expect(page.getByRole('checkbox', { name: 'landing/hero (en-US)' })).toBeChecked()

    // And from the row to the footer, where the button now counts what it
    // would promote rather than refusing to say.
    await tabUntil(page, (active) => active.text === 'Promote 1 document')
    const promote = page.getByRole('button', { name: 'Promote 1 document' })
    await expect(promote).toBeFocused()
    await expect(promote).not.toHaveAttribute('aria-disabled', 'true')
  })
})
