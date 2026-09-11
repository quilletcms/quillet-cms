import AxeBuilder from '@axe-core/playwright'
import type { APIRequestContext, Page } from '@playwright/test'
import {
  createProject,
  expect,
  expectBoxToFit,
  expectFitsWhenNarrow,
  openRowMenu,
  pathIs,
  putDocument,
  SERVER_ERROR,
  serverError,
  settle,
  shot,
  signIn,
  stall,
  test,
  typeIntoEditor,
  unique,
} from './helpers'

/**
 * The screens the schemas and references work added, photographed in each state
 * they have and audited where they stand (spec §9.5).
 *
 * The division of labour with `schemas.spec.ts`, `editor-schema.spec.ts`,
 * `form-view.spec.ts` and `references.spec.ts` is deliberate: those four say
 * what the screens *do* — a picker writes a key, a refusal lands under the
 * field it is about, a rename is blocked — and this one says what they *look
 * like* while they do it. So there is nothing here about behaviour: each test
 * arrives at a screen, waits for the one thing that proves it has arrived,
 * photographs it, checks it fits the narrow width and hands it to axe. That is
 * also why the same screen can appear in both files without either duplicating
 * the other.
 *
 * Two of the four states are moments rather than data — a request still in
 * flight and one that failed — and are produced with `page.route` against the
 * screen's own query, exactly as `states.spec.ts` does it. The rest is real: a
 * project per written scenario, because the worker's `seed` is shared and
 * read-only and half of what is below needs a reference saved into a document.
 *
 * Every state here is measured at 1024 and audited, with one exception either
 * way: a screen that is still loading is skeletons and an `aria-busy` region —
 * furniture `states.spec.ts` already stands in front of on every screen in the
 * dashboard, and auditing it here would be auditing `LoadingState` for the
 * eighteenth time. It is still photographed, because a wait is something
 * somebody sees.
 */

test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

const schemasIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/main/schemas`)
const referencesTo = (slug: string, key: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/main/references/${key}`)

/** The audit every screen in this file is held to (spec §9.4). */
async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

// --- The project every editor screen below is photographed on ---------------

/** What a hero holds. Bound to `heroes/`, so every document there is one. */
const HERO = {
  type: 'object',
  properties: { title: { type: 'string' }, cta: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

/** One property of every kind a form can draw, the reference included. */
const PAGE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    blurb: { type: 'string', 'x-quillet': { widget: 'textarea', label: 'Blurb' } },
    tags: { type: 'array', items: { type: 'string' } },
    featured: { type: 'boolean' },
    hero: { type: 'object', 'x-quillet': { ref: 'hero', label: 'Hero' } },
  },
  required: ['title'],
}

/** A schema no form can be generated from — the JSON view's own screen. */
const ROWS = {
  type: 'object',
  properties: { rows: { type: 'array', items: { type: 'object', properties: {} } } },
}

const NOT_SIMPLE_REASON = 'Arrays of objects are not editable as a form yet.'

/**
 * Two schemas a form can be drawn from, one it cannot, and documents under all
 * three — one of which points at another.
 *
 * Its own project every time. Every screen below this line is reached by
 * writing something: binding a folder, saving a reference, breaking a body.
 */
async function aProjectWithEverything(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `states-${unique()}`, name: 'States' })
  await putDocument(request, { slug, key: '_schemas/hero', type: 'json', content: HERO })
  await putDocument(request, { slug, key: '_schemas/page', type: 'json', content: PAGE })
  await putDocument(request, { slug, key: '_schemas/table', type: 'json', content: ROWS })

  await putDocument(request, {
    slug,
    key: 'heroes/_index',
    type: 'json',
    content: { defaultSchema: 'hero' },
  })
  await putDocument(request, {
    slug,
    key: 'heroes/spring',
    type: 'json',
    content: { title: 'Spring', cta: 'Go' },
    title: 'Spring hero',
  })
  // The hero nobody points at: the Used by panel's empty state is a real
  // document with nothing using it, not a staged answer.
  await putDocument(request, {
    slug,
    key: 'heroes/summer',
    type: 'json',
    content: { title: 'Summer', cta: 'Go' },
    title: 'Summer hero',
  })

  await putDocument(request, {
    slug,
    key: 'pages/_index',
    type: 'json',
    content: { defaultSchema: 'page' },
  })
  await putDocument(request, {
    slug,
    key: 'pages/home',
    type: 'json',
    content: {
      title: 'Home',
      blurb: 'Everything in the shop, twenty per cent off until April.',
      tags: ['spring', 'sale'],
      featured: true,
      hero: { $ref: 'heroes/spring' },
    },
    title: 'Home',
  })

  await putDocument(request, {
    slug,
    key: 'tables/_index',
    type: 'json',
    content: { defaultSchema: 'table' },
  })
  await putDocument(request, { slug, key: 'tables/rows', type: 'json', content: { rows: [] } })
  return slug
}

// --- The Schemas page -------------------------------------------------------

test.describe('the schemas page', () => {
  test('loading', async ({ page, seed }) => {
    const loading = page.getByRole('status', { name: 'Loading schemas' })
    await stall(page, schemasIn(seed.full), { loading })
    await page.goto(`/p/${seed.full}/schemas`)
    await expect(loading).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'schemas-loading')
  })

  test('empty', async ({ page, seed }) => {
    // A project nobody has written a schema in, which is the only way this
    // screen is really empty.
    await page.goto(`/p/${seed.empty}/schemas`)
    await expect(page.getByText('No schemas yet')).toBeVisible()
    // The empty state carries the action that ends it, and is the only place
    // offering it while there is nothing to list.
    await expect(page.getByRole('button', { name: 'New schema' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'schemas-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, schemasIn(seed.full))
    await page.goto(`/p/${seed.full}/schemas`)
    const alert = page.getByRole('alert')
    await expect(alert).toContainText(SERVER_ERROR.message)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'schemas-error')
    await axeIsClean(page)
  })

  test('populated', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/schemas`)
    const table = page.getByRole('table', { name: 'Schemas' })

    // Published once and edited since: a draft over a live version.
    const hero = table.getByRole('row', { name: /^hero/ })
    await expect(hero.getByRole('link', { name: 'hero' })).toBeVisible()
    await expect(hero).toContainText('v2')
    await expect(hero).toContainText('v1')

    // And one nobody has published, which says so rather than showing a dash.
    await expect(table.getByRole('row', { name: /^cta/ })).toContainText('Not published')

    await expectFitsWhenNarrow(page)
    await shot(page, 'schemas-populated')
    await axeIsClean(page)
  })
})

// --- The New schema dialog --------------------------------------------------

test('the new-schema dialog, as it opens and with its problems listed', async ({ page, seed }) => {
  await page.goto(`/p/${seed.full}/schemas`)
  await page.getByRole('button', { name: 'New schema' }).click()

  const dialog = page.getByRole('dialog', { name: 'New schema' })
  const editor = dialog.getByRole('textbox', { name: 'Schema' })
  await expect(editor).toContainText('"additionalProperties": false')
  // The page can fit while what is drawn over it does not, so the dialog is
  // measured on its own — at both widths, because a dialog has a width of its
  // own rather than the sidebar-and-content split the page check is about.
  await expectBoxToFit(page, dialog)
  await shot(page, 'schemas-new')
  await settle(dialog)
  await axeIsClean(page)

  // And with the meta-validation on screen, which is the half of this dialog
  // drawn in the destructive colour and the only half worth auditing twice.
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('{"type": "object", "properties": {"a": {"type": "strng"}}}')
  await expect(dialog.getByLabel('Problems')).toBeVisible()
  await expectBoxToFit(page, dialog)
  await shot(page, 'schemas-new-invalid')
  await axeIsClean(page)
})

// --- The editor's two views -------------------------------------------------

test.describe('the editor', () => {
  test('the form view, populated', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await page.goto(`/p/${slug}/docs/pages/home`)

    // Exact, because the metadata form beside it has a Title of its own.
    await expect(page.getByRole('textbox', { name: 'title', exact: true })).toHaveValue('Home')
    await expect(page.getByRole('tab', { name: 'Form' })).toHaveAttribute('aria-selected', 'true')

    // A checkbox the width of a checkbox. A vertical `Field` stretches every
    // direct child to its full width, which drew this one as a filled bar
    // across the whole column with a tick in the middle — a defect no
    // assertion in the suite could see, because it was still a checkbox, still
    // checked and still toggling. Measured rather than described, since what
    // was wrong with it was only ever its size.
    const box = await page.getByRole('checkbox', { name: 'featured' }).boundingBox()
    expect(box?.width ?? 0, 'the checkbox is drawn as a bar').toBeLessThanOrEqual(24)

    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-form-view')
    await axeIsClean(page)
  })

  test('the form view, with a refusal under a field', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await page.goto(`/p/${slug}/docs/pages/home`)

    const title = page.getByRole('textbox', { name: 'title', exact: true })
    await expect(title).toHaveValue('Home')
    await title.fill('')
    const refused = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.status() === 422,
    )
    await page.getByRole('button', { name: 'Save' }).click()
    await refused

    await expect(title).toHaveAttribute('aria-invalid', 'true')
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-form-refused')
    await axeIsClean(page)
  })

  test('the JSON view, with markers and a problem list', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await page.goto(`/p/${slug}/docs/pages/home`)
    await page.getByRole('tab', { name: 'JSON' }).click()

    // Two problems rather than one, so the list is a list in the photograph:
    // a required field gone, and a field holding the wrong kind of thing.
    await typeIntoEditor(page, '{"tags": "spring"}')
    const problems = page.getByRole('region', { name: /problem/ })
    await expect(problems).toBeVisible()
    // Under the editor, which at the narrow width is under the fold: typing
    // scrolls the text into view and leaves the list of what is wrong with it
    // off the bottom of the photograph.
    await problems.scrollIntoViewIfNeeded()
    // The markers are the other half of this screen, and they are drawn by
    // CodeMirror's linter rather than by us — so the shot is only worth taking
    // once they are on the text.
    await expect(page.locator('.cm-lintRange').first()).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-schema-problems')
    await axeIsClean(page)
  })

  test('the notice for a schema no form can be drawn from', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await page.goto(`/p/${slug}/docs/tables/rows`)

    await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText('"rows"')
    await expect(page.getByRole('tab', { name: 'Form' })).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByText(NOT_SIMPLE_REASON)).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-form-unavailable')
    await axeIsClean(page)
  })
})

// --- The Used by panel ------------------------------------------------------

test.describe('the used-by panel', () => {
  test('loading', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    // Long enough that the skeletons are still on screen while the shot is
    // taken: the document itself arrives first, so the wait being photographed
    // is the panel's alone.
    const loading = page.getByRole('status', { name: 'Loading references' })
    await stall(page, referencesTo(slug, 'heroes/spring'), { ms: 3000, loading })
    await page.goto(`/p/${slug}/docs/heroes/spring`)
    await expect(loading).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'used-by-loading')
  })

  test('empty', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    // The hero nothing points at — a real empty answer rather than a staged one.
    await page.goto(`/p/${slug}/docs/heroes/summer`)
    await expect(page.getByText('Not referenced.')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'used-by-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await serverError(page, referencesTo(slug, 'heroes/spring'))
    await page.goto(`/p/${slug}/docs/heroes/spring`)
    // Scoped to the panel: the editor around it loaded perfectly well, and an
    // unscoped `getByRole` could not say which half had failed.
    const panel = page.getByRole('region', { name: 'Used by' })
    await expect(panel.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expect(panel.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'used-by-error')
    await axeIsClean(page)
  })

  test('populated', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await page.goto(`/p/${slug}/docs/heroes/spring`)
    const usedBy = page.getByRole('region', { name: 'Used by' })
    await expect(usedBy.getByRole('link', { name: 'pages/home' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-used-by')
    await axeIsClean(page)
  })
})

// --- The reference picker ---------------------------------------------------

test('the reference picker, with candidates and with none', async ({ page }) => {
  const slug = await aProjectWithEverything(page.request)
  await page.goto(`/p/${slug}/docs/pages/home`)

  const picker = page.getByRole('combobox', { name: 'Hero' })
  await expect(picker).toHaveValue('Spring hero')
  await picker.click()
  const list = page.getByRole('listbox', { name: 'Hero' })
  // Both heroes and nothing else: the schemas, the `_index` documents and the
  // page doing the pointing are not things a `hero` slot can hold.
  await expect(list.getByRole('option')).toHaveCount(2)
  await expectBoxToFit(page, list)
  await expectFitsWhenNarrow(page)
  await shot(page, 'editor-ref-picker')
  await axeIsClean(page)

  // And the other thing the popup can say, which is not an error: a search
  // with nothing under it.
  await picker.fill('zzz')
  // The drawn copy rather than the announced one: the same sentence is in the
  // picker's live region, which is visually hidden and has no box to measure.
  const sentence = page.locator('p[aria-hidden="true"]', { hasText: 'No documents match.' })
  await expect(sentence).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('No documents match.')
  // The same absolutely-positioned box as the list above, and the same
  // question: it is drawn over the column rather than in it.
  await expectBoxToFit(page, sentence)
  await expectFitsWhenNarrow(page)
  await shot(page, 'editor-ref-picker-empty')
  await axeIsClean(page)
})

// --- The refusal a reference produces ---------------------------------------

test('the delete a reference takes away', async ({ page }) => {
  const slug = await aProjectWithEverything(page.request)
  await page.goto(`/p/${slug}/docs/heroes/spring`)
  // The panel beside it has already asked who uses this document, so the row's
  // menu knows without asking again — and the item is refused before it is
  // picked.
  await expect(page.getByRole('region', { name: 'Used by' }).getByRole('link')).toBeVisible()

  const remove = (await openRowMenu(page, 'spring')).getByRole('menuitem', {
    name: 'Delete (Del)',
  })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  // Forced, because Playwright will not click an `aria-disabled` control —
  // which is the point: it opens the reason rather than the question.
  await remove.click({ force: true })

  const refusal = page.getByRole('dialog')
  await expect(refusal.getByRole('alert')).toContainText(
    'This document is referenced by other documents; remove those references first. pages/home.',
  )
  await expectBoxToFit(page, refusal)
  await shot(page, 'docs-delete-refused')
  // Audited once it has stopped fading in: axe reads computed colour, and a
  // sentence half-blended into the overlay is a contrast failure about an
  // animation rather than about the dialog.
  await settle(refusal)
  await axeIsClean(page)
})

// --- The tree ---------------------------------------------------------------

test('the schemas folder in the tree', async ({ page, seed }) => {
  // Opened at `_schemas/`, because the icon is the one thing that says a
  // document there is a rule rather than content — and it is only on screen
  // once the folder is.
  await page.goto(`/p/${seed.full}/docs?prefix=_schemas/`)
  const tree = page.getByRole('tree', { name: 'Documents' })
  await expect(tree.getByRole('treeitem', { name: /^hero/ })).toBeVisible()
  // One per schema, and none on anything else in view.
  await expect(tree.getByRole('img', { name: 'Schema' })).toHaveCount(2)
  await expectFitsWhenNarrow(page)
  await shot(page, 'tree-schemas')
  // The only place the tree is audited with `_schemas/` open: `a11y.spec.ts`
  // walks addresses without a `?prefix=`, so the icons these rows draw instead
  // of a file are off screen there.
  await axeIsClean(page)
})
