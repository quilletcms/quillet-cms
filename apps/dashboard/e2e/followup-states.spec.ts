import AxeBuilder from '@axe-core/playwright'
import type { APIRequestContext, Page } from '@playwright/test'
import {
  addMember,
  createProject,
  expect,
  expectBoxToFit,
  expectFitsWhenNarrow,
  openRowMenu,
  pathIs,
  putDocument,
  settle,
  shot,
  signIn,
  stall,
  test,
  typeIntoEditor,
  unique,
} from './helpers'
import { bindLandingSchema } from './seeders'

/**
 * The states the v1 follow-ups added or reworded, photographed and audited
 * (spec §9.5) — the same division of labour as `component-states.spec.ts`: the
 * feature specs say what these screens *do*, and this file says what they
 * look like while they do it. Nothing below asserts a behaviour another spec
 * already asserts; each test arrives, waits for the one thing that proves it
 * has arrived, photographs it, checks it fits 1024 px and hands it to axe.
 *
 * What is here and why it is not in `states.spec.ts`: that file walks every
 * screen through its four states on the worker's shared seed, and half of what
 * the follow-ups changed is a *fifth* state of a screen it already covers — a
 * viewer on the keys panel, a save refused by a role, a translation with an
 * inherited problem, a closure cut off at its bound. Each of those is reached
 * by writing, so each gets a project of its own; the two that need nobody's
 * ownership read the seed.
 *
 * A screen that is still loading is photographed and not audited, as in the
 * rest of the suite: `LoadingState` is audited on every screen already.
 */

test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

/** The audit every screen in this file is held to (spec §9.4). */
async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

const documentAt = (slug: string, key: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/prod/documents/${key}`)

/** One required string, so a form can be drawn and a field can go missing. */
const PAGE = {
  type: 'object',
  properties: { title: { type: 'string' }, subtitle: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

/**
 * A project the seed's editor is only a *viewer* of.
 *
 * The seed's editor is an editor on the seed's own project, which is one role
 * too many for the states below: the keys panel refuses every non-owner, but
 * the member list refuses viewers alone. A project of its own, with that same
 * person added lower down, is what puts both refusals on screen.
 */
async function aProjectViewedBy(request: APIRequestContext, viewer: string): Promise<string> {
  const slug = await createProject(request, { slug: `viewer-${unique()}`, name: 'Viewed' })
  await putDocument(request, { slug, key: 'notes/plain', type: 'text', content: 'Words.' })
  await addMember(request, slug, viewer, 'viewer')
  return slug
}

/** A folder bound to `page`, and a document in it that satisfies it. */
async function aProjectWithAForm(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `form-${unique()}`, name: 'Form' })
  await putDocument(request, { slug, key: '_schemas/page', type: 'json', content: PAGE })
  await bindLandingSchema(request, slug, 'page')
  await putDocument(request, {
    slug,
    key: 'landing/hero',
    type: 'json',
    content: { title: 'Hello' },
    title: 'Hero',
  })
  return slug
}

// --- Settings, by role -------------------------------------------------------

test.describe('settings, as somebody who is not an owner', () => {
  test('the keys panel, for a viewer', async ({ page, seed }) => {
    const slug = await aProjectViewedBy(page.request, seed.editor)
    await signIn(page.request, seed.editor)
    await page.goto(`/p/${slug}/settings/keys`)
    // The role state, not a failed request: no alert and nothing to retry.
    await expect(page.getByRole('heading', { name: "You can't manage API keys" })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-keys-viewer')
    await axeIsClean(page)
  })

  test('the members panel, for a viewer', async ({ page, seed }) => {
    const slug = await aProjectViewedBy(page.request, seed.editor)
    await signIn(page.request, seed.editor)
    await page.goto(`/p/${slug}/settings/members`)
    await expect(page.getByRole('heading', { name: "You can't see the member list" })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-members-viewer')
    await axeIsClean(page)
  })

  test('the members panel, for an editor, without the add button', async ({ page, seed }) => {
    await signIn(page.request, seed.editor)
    await page.goto(`/p/${seed.full}/settings/members`)
    const list = page.getByRole('main')
    await expect(list.getByText('Ada Lovelace')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add member' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-members-readonly')
    await axeIsClean(page)
  })
})

// --- The new-key dialog, refusing ---------------------------------------------

test('the new-key dialog with the scopes group described by its error', async ({ page, seed }) => {
  await page.goto(`/p/${seed.full}/settings/keys`)
  await page.getByRole('button', { name: 'New key' }).click()
  const dialog = page.getByRole('dialog', { name: 'New key' })
  await dialog.getByRole('checkbox', { name: 'content:read' }).uncheck()
  await dialog.getByRole('button', { name: 'Create key' }).click()
  await expect(dialog.getByText('Choose at least one thing this key may do.')).toBeVisible()
  await expectBoxToFit(page, dialog)
  // Audited in `a11y.spec.ts`; this is the photograph of it.
  await shot(page, 'keys-new-scopes-error')
})

/**
 * The same dialog in a window too short for it. The frame is capped at the
 * window and its body scrolls; the title, the buttons and Close must be in
 * reach wherever the person is — at the top, where a scrolled-away Create key
 * was the bug, and at the bottom, where a scrolled-away title would be.
 */
test('a dialog taller than the window keeps its title, its buttons and Close in reach', async ({
  page,
  seed,
}) => {
  await page.setViewportSize({ width: 1024, height: 480 })
  await page.goto(`/p/${seed.full}/settings/keys`)
  await page.getByRole('button', { name: 'New key' }).click()
  const dialog = page.getByRole('dialog', { name: 'New key' })
  const body = dialog.locator('[data-slot="dialog-body"]')
  const title = dialog.getByRole('heading', { name: 'New key' })
  const create = dialog.getByRole('button', { name: 'Create key' })
  const close = dialog.getByRole('button', { name: 'Close' })

  // Taller than the window, so the body has something to scroll.
  await expect(body).toBeVisible()
  expect(await body.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  await expectBoxToFit(page, dialog)
  await expect(title).toBeInViewport()
  await expect(create).toBeInViewport()
  await expect(close).toBeInViewport()
  await shot(page, 'keys-new-short-window-top')

  await body.evaluate((element) => element.scrollTo(0, element.scrollHeight))
  await expect(title).toBeInViewport()
  await expect(create).toBeInViewport()
  await expect(close).toBeInViewport()
  await shot(page, 'keys-new-short-window-bottom')
})

// --- The editor's follow-up states -------------------------------------------

test.describe('the editor', () => {
  test('one skeleton on the way into the form view', async ({ page }) => {
    const slug = await aProjectWithAForm(page.request)
    // The document arrives; the schema that decides its view is what is held.
    const loading = page.getByRole('status', { name: 'Loading the editor' })
    await stall(page, documentAt(slug, '_schemas/page'), { loading })
    await page.goto(`/p/${slug}/content/landing/hero`)
    await expect(loading).toBeVisible()
    // One, and the document's own is gone: the form view is not drawn behind a
    // second skeleton, and the text is not mounted only to be thrown away.
    await expect(loading).toHaveCount(1)
    await expect(page.getByRole('status', { name: 'Loading the document' })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Document content' })).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-form-loading')
  })

  test('the parse error, in plain words', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content/landing/hero`)
    await typeIntoEditor(page, '{"title" "x"}')
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('a colon was expected after the property name.')
    await expect(alert).not.toContainText(/SyntaxError|JSON\.parse|position \d/)
    await expect(page.getByRole('button', { name: 'Pretty-print' })).toBeDisabled()
    // Typing scrolls the content area to the text, and the sentence above it
    // is what the photograph is for.
    await alert.scrollIntoViewIfNeeded()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-json-parse-error')
    await axeIsClean(page)
  })

  test('a save refused by the role, said above the editor', async ({ page, seed }) => {
    const slug = await aProjectViewedBy(page.request, seed.editor)
    await signIn(page.request, seed.editor)
    await page.goto(`/p/${slug}/content/notes/plain`)
    const body = page.getByRole('textbox', { name: 'Document content' })
    await expect(body).toBeVisible()
    await body.fill('Mine.')
    await page.getByRole('button', { name: 'Save' }).click()

    // Above the grid rather than in the aside: the alert is not inside the
    // Details column, and it carries the API's own sentence.
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('Could not save this document')
    await expect(alert).toContainText('This needs the')
    await expect(
      page.getByRole('complementary', { name: 'About this document' }),
    ).not.toContainText('Could not save this document')
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-save-refused-banner')
    await axeIsClean(page)
  })

  test('the conflict, the reload it asks about, and the edit it offers back', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `conflict-${unique()}` })
    await putDocument(page.request, { slug, key: 'notes/plain', type: 'text', content: 'Words.' })
    await page.goto(`/p/${slug}/content/notes/plain`)
    const body = page.getByRole('textbox', { name: 'Document content' })
    await expect(body).toBeVisible()

    await putDocument(page.request, { slug, key: 'notes/plain', type: 'text', content: 'Theirs.' })
    await body.fill('Mine.')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('alert')).toContainText('Someone else saved this document')
    // `states.spec.ts` photographs the banner; this audits it, with the button
    // in the box and out of the live region.
    await axeIsClean(page)

    // Reloading over an unsaved edit asks first, naming the document.
    await page.getByRole('button', { name: 'Reload' }).click()
    const confirm = page.getByRole('dialog', { name: 'Discard your changes?' })
    await expect(confirm).toContainText('notes/plain')
    await expectBoxToFit(page, confirm)
    await shot(page, 'editor-conflict-reload-confirm')
    await settle(confirm)
    await axeIsClean(page)

    // Their version, and the way back to what was typed.
    await confirm.getByRole('button', { name: 'Discard and reload' }).click()
    await expect(body).toHaveValue('Theirs.')
    const discarded = page
      .getByRole('status')
      .filter({ hasText: 'Your previous edits were discarded.' })
    await expect(discarded).toBeVisible()
    await expect(discarded.getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Restore them' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-restore-offer')
    await axeIsClean(page)

    await page.getByRole('button', { name: 'Restore them' }).click()
    await expect(body).toHaveValue('Mine.')
  })

  test('leaving with unsaved details, named as such', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content/readme`)
    await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()
    await page.getByLabel('Title').fill('Read me first, please')
    await page
      .getByRole('navigation', { name: 'Project sections' })
      .getByRole('link', {
        name: 'Components',
      })
      .click()
    const dialog = page.getByRole('dialog', { name: 'Leave without saving?' })
    await expect(dialog).toContainText('readme')
    await expect(dialog).toContainText(
      'The title, tags and other details of this document have unsaved changes.',
    )
    await expectBoxToFit(page, dialog)
    await shot(page, 'editor-leave-dialog')
    await settle(dialog)
    await axeIsClean(page)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
  })

  test('a closure cut off at its bound', async ({ page }) => {
    // Thirty-three schemas, bound at the root that names them all: the closure
    // keeps thirty-two and notices the ones past the bound.
    //
    // A FAN-OUT rather than a chain. The bound this test exists to prove is
    // `MAX_SCHEMAS = 32` in `use-document-schema.ts` — a *count* of schemas in
    // one closure, not a depth — and the fixture used to reach it by chaining
    // `s0 → s1 → … → s32`. The API has since grown `MAX_EMBED_DEPTH = 5`
    // (`schemas/composition.ts`), so the sixth link of that chain is refused
    // on save and the fixture could no longer be built: both widths of this
    // test failed in seeding, before a browser was involved, with
    // `Embedding \`s6\` here would nest components 6 levels deep`.
    //
    // Thirty-three siblings hanging off one root are two levels deep, which
    // the API accepts, and they are thirty-three names in one closure, which
    // is what the dashboard's bound is about. The leaves go first so the root
    // is measured against schemas that already exist.
    const slug = await createProject(page.request, { slug: `fanout-${unique()}`, name: 'Fan-out' })
    const leaves = 33
    for (let at = 1; at <= leaves; at += 1) {
      await putDocument(page.request, {
        slug,
        key: `_schemas/s${at}`,
        type: 'json',
        content: { type: 'object', properties: {} },
      })
    }
    await putDocument(page.request, {
      slug,
      key: '_schemas/s0',
      type: 'json',
      content: {
        type: 'object',
        properties: Object.fromEntries(
          Array.from({ length: leaves }, (_, i) => [`f${i + 1}`, { $ref: `s${i + 1}` }]),
        ),
      },
    })
    await bindLandingSchema(page.request, slug, 's0')
    await putDocument(page.request, { slug, key: 'landing/hero', type: 'json', content: {} })

    await page.goto(`/p/${slug}/content/landing/hero`)
    await expect(page.getByRole('alert')).toContainText(
      'This schema refers to more than 32 schemas; the fields past that are not checked.',
    )
    // The text stays editable under it: a document nobody can check is still
    // one somebody can save.
    await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-schema-truncated')
    await axeIsClean(page)
  })
})

// --- Translations -------------------------------------------------------------

test.describe('a translation', () => {
  test('of a Markdown document that does not exist yet, marked as inherited', async ({
    page,
    seed,
  }) => {
    await page.goto(`/p/${seed.full}/content/guides/intro?locale=de-DE`)
    await expect(
      page.getByRole('heading', { name: 'This document has no de-DE translation yet.' }),
    ).toBeVisible()
    // The whole document is what is inherited, so the badge sits over the body.
    await expect(page.getByText('Inherited from en-US')).toBeVisible()
    // The read-only body is fetched with its editor: the photograph is of the
    // text being served, not of the skeleton drawn while the editor loads.
    await expect(page.getByRole('textbox', { name: 'en-US content, read-only' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-md-untranslated')
    await axeIsClean(page)
  })

  test('of a plain-text document that does not exist yet', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content/notes/plain?locale=de-DE`)
    await expect(
      page.getByRole('heading', { name: 'This document has no de-DE translation yet.' }),
    ).toBeVisible()
    await expect(page.getByText('Inherited from en-US')).toBeVisible()
    // The read-only body is fetched with its editor: the photograph is of the
    // text being served, not of the skeleton drawn while the editor loads.
    await expect(page.getByRole('textbox', { name: 'en-US content, read-only' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-text-untranslated')
    await axeIsClean(page)
  })

  test('with a problem it inherited from the default locale', async ({ page }) => {
    const slug = await aProjectWithAForm(page.request)
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      locale: 'de-DE',
      type: 'json',
      content: {},
    })
    // The rule moves on after the translation exists: the default locale is
    // now the one place the missing field can be added.
    await putDocument(page.request, {
      slug,
      key: '_schemas/page',
      type: 'json',
      content: {
        ...PAGE,
        properties: { ...PAGE.properties, summary: { type: 'string' } },
        required: ['title', 'summary'],
      },
    })

    await page.goto(`/p/${slug}/content/landing/hero?locale=de-DE`)
    await page.getByRole('tab', { name: 'JSON' }).click()
    // The text editor is fetched on the way to this view: the photograph is
    // of the text with its marker, not of the skeleton drawn while it loads.
    await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()
    const problems = page.getByRole('region', { name: '1 problem' })
    await expect(problems).toContainText('Inherited from en-US: Missing `summary`.')
    // Under the editor, which is under the fold once the editor has taken
    // focus: the sentence is what the photograph is for.
    await problems.scrollIntoViewIfNeeded()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-translation-inherited-problem')
    await axeIsClean(page)
  })

  test('asked for in a locale the project does not have', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content/landing/hero?locale=fr-FR`)
    await expect(
      page.getByRole('heading', { name: 'This project has no fr-FR locale.' }),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open the en-US version' })).toBeVisible()
    // Nothing was fetched for it: no editor, and no failure dressed as one.
    await expect(page.getByRole('textbox', { name: 'Document content' })).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-unknown-locale')
    await axeIsClean(page)
  })
})

// --- The tree ----------------------------------------------------------------

test.describe('the tree', () => {
  test('inside a folder', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content?prefix=landing/`)
    const tree = page.getByRole('tree', { name: 'Documents' })
    await expect(tree.getByRole('treeitem', { name: 'hero' })).toBeVisible()
    // The folder the address names is open in place, with its rows under it.
    await expect(tree.getByRole('treeitem', { name: 'landing' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expectFitsWhenNarrow(page)
    await shot(page, 'tree-folder')
    await axeIsClean(page)
  })

  test('with the open document marked, and its menu open', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content/landing/hero`)
    await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()
    const row = page
      .getByRole('tree', { name: 'Documents' })
      .getByRole('treeitem', { name: 'hero' })
    await expect(row).toHaveAttribute('aria-current', 'page')
    const menu = await openRowMenu(page, 'hero')
    await expect(menu.getByRole('menuitem', { name: 'Delete (Del)' })).toBeVisible()
    await expectBoxToFit(page, menu)
    // Audited in `a11y.spec.ts`; this is the photograph of it.
    await shot(page, 'tree-row-menu')
  })

  test('the skip link, once it has focus', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content`)
    await expect(page.getByRole('tree', { name: 'Documents' })).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
    // Over the page rather than pushing it: the link appearing must not give
    // the shell a scrollbar it did not have.
    await expectFitsWhenNarrow(page)
    // Audited in `a11y.spec.ts`; this is the photograph of it.
    await shot(page, 'skip-link')
  })
})

// --- The history sheet, across two pages ---------------------------------------

test('the history sheet lists a document that has more versions than one page', async ({
  page,
}) => {
  test.slow()
  const slug = await createProject(page.request, { slug: `paged-${unique()}`, name: 'Paged' })
  // One over the page the sheet asks for, so the second page is what puts the
  // first version on screen.
  const versions = 51
  for (let at = 1; at <= versions; at += 1) {
    await putDocument(page.request, {
      slug,
      key: 'notes/plain',
      type: 'text',
      content: `Words, take ${at}.`,
    })
  }

  await page.goto(`/p/${slug}/content/notes/plain`)
  await page.getByRole('button', { name: 'History' }).click()
  const sheet = page.getByRole('dialog', { name: 'History' })
  await expect(sheet.getByText(`v${versions}`, { exact: true })).toBeVisible()
  await expect(sheet.getByText('v1', { exact: true })).toBeVisible()
  await expect(sheet.getByRole('listitem')).toHaveCount(versions)
  await expectFitsWhenNarrow(page)
  await shot(page, 'history-paged')
  await settle(sheet)
  await axeIsClean(page)
})
