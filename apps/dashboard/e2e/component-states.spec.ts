import { readFile } from 'node:fs/promises'
import path from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import {
  chooseNewComponent,
  createEnvironment,
  createProject,
  createWebhook,
  expect,
  expectBoxToFit,
  expectFitsWhenNarrow,
  fieldRow,
  openComponent,
  openRowMenu,
  pathIs,
  publishDocuments,
  putDocument,
  sendTestEvent,
  SERVER_ERROR,
  setPreviewUrl,
  serverError,
  settle,
  shot,
  signIn,
  stall,
  startReceiver,
  test,
  typeIntoComponent,
  typeIntoEditor,
  unique,
  uploadAsset,
  type Receiver,
} from './helpers'
import { bindLandingSchema, seedComponents, seedLakeProject, seedNestedLake } from './seeders'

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

/** The fixtures the file states are photographed with — real bytes, sniffed. */
const FIXTURES = path.resolve(import.meta.dirname, 'fixtures')

const componentsIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/prod/schemas`)
const referencesTo = (slug: string, key: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/prod/references/${key}`)
const assetsIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/assets`)
const assetIs = (slug: string, id: string) => pathIs(`/api/v1/projects/${slug}/assets/${id}`)
/** Every `…/assets/<id>/references`, whichever file the sheet was opened on. */
const assetReferences = (slug: string) => (url: URL) =>
  url.pathname.startsWith(`/api/v1/projects/${slug}/assets/`) &&
  url.pathname.endsWith('/references')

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
    greeting: {
      type: 'string',
      'x-quillet': { widget: 'template', label: 'Greeting', placeholders: ['name'] },
    },
    items: {
      type: 'object',
      'x-quillet': { widget: 'plural', label: 'Items', placeholders: ['count'] },
    },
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
      greeting: 'Welcome back, {{ name }}',
      items: { one: '{{ count }} item in your cart', other: '{{ count }} items in your cart' },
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

// --- The Components library -------------------------------------------------

test.describe('the components library', () => {
  test('loading', async ({ page, seed }) => {
    const loading = page.getByRole('status', { name: 'Loading components' })
    await stall(page, componentsIn(seed.full), { loading })
    await page.goto(`/p/${seed.full}/components`)
    await expect(loading).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'components-loading')
  })

  test('empty', async ({ page, seed }) => {
    // A project nobody has written a component in, which is the only way this
    // screen is really empty.
    await page.goto(`/p/${seed.empty}/components`)
    await expect(page.getByText('No components yet')).toBeVisible()
    // The empty state carries the action that ends it, and is the only place
    // offering it while there is nothing to list: one New menu, whose two
    // kinds are both the builder route.
    await expect(
      page.getByRole('main').getByRole('button', { name: 'New', exact: true }),
    ).toHaveCount(1)
    await expectFitsWhenNarrow(page)
    await shot(page, 'components-empty')
    await axeIsClean(page)

    await chooseNewComponent(page)
    await expect(page).toHaveURL(/\/components\/new/)
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, componentsIn(seed.full))
    await page.goto(`/p/${seed.full}/components`)
    const alert = page.getByRole('alert')
    await expect(alert).toContainText(SERVER_ERROR.message)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'components-error')
    await axeIsClean(page)
  })

  test('populated', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/components`)
    const table = page.getByRole('table', { name: 'Components' })

    // Published once and edited since: a draft over a live version, which the
    // Status column calls Changed, as the content index does (spec §5.5).
    const hero = table.getByRole('row', { name: /^hero/ })
    await expect(hero.getByRole('link', { name: 'hero' })).toBeVisible()
    await expect(hero).toContainText('3 fields')
    await expect(hero).toContainText('Changed')

    // And one nobody has published, which says so rather than showing a dash.
    await expect(table.getByRole('row', { name: /^cta/ })).toContainText('Draft')

    await expectFitsWhenNarrow(page)
    await shot(page, 'components-populated')
    await axeIsClean(page)
  })
})

// --- The door to a new component --------------------------------------------

test('the new-component screen, as it opens and with its refusal under the box', async ({
  page,
  seed,
}) => {
  await page.goto(`/p/${seed.full}/components`)
  // A link, not a dialog: the builder route is the door the spec names (§3.1),
  // and the dialog that used to stand in for it is gone. It sits behind the
  // New menu, beside Page.
  await chooseNewComponent(page)
  await expect(page).toHaveURL(/\/components\/new/)

  const name = page.getByLabel('Name')
  await expect(name).toBeEnabled()
  await expect(page.getByRole('heading', { name: 'New component' })).toBeVisible()
  await expectFitsWhenNarrow(page)
  await shot(page, 'components-new')
  await settle(page.getByRole('main'))
  await axeIsClean(page)

  // And with the refusal on screen, which is the one thing on this screen
  // drawn in the destructive colour and the only half worth auditing twice.
  // Save is refused with it, which is the whole of the guard: `PUT` is an
  // upsert and a create has no precondition to send.
  await name.fill('hero')
  await expect(page.getByText('A component with this name already exists')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await name.fill('Hero')
  await expect(page.getByText('Use lowercase letters, digits and dashes')).toBeVisible()
  await expectFitsWhenNarrow(page)
  await shot(page, 'components-new-invalid')
  await axeIsClean(page)
})

// --- The editor's two views -------------------------------------------------

test.describe('the editor', () => {
  test('the form view, populated', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await page.goto(`/p/${slug}/content/pages/home`)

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

    // A template with its placeholder at hand, and a plural form by form.
    await expect(page.getByRole('textbox', { name: 'Greeting' })).toHaveValue(
      'Welcome back, {{ name }}',
    )
    await expect(page.getByRole('button', { name: '{{ name }}' })).toBeVisible()
    const items = page.getByRole('group', { name: 'Items' })
    await expect(items.getByRole('textbox', { name: 'one · 1' })).toHaveValue(
      '{{ count }} item in your cart',
    )
    await expect(items.getByRole('textbox', { name: 'other · 2' })).toBeVisible()

    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-form-view')
    await axeIsClean(page)
  })

  test('the form view, with a refusal under a field', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await page.goto(`/p/${slug}/content/pages/home`)

    const title = page.getByRole('textbox', { name: 'title', exact: true })
    await expect(title).toHaveValue('Home')
    await title.fill('')
    const refused = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.status() === 422,
    )
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await refused

    await expect(title).toHaveAttribute('aria-invalid', 'true')
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-form-refused')
    await axeIsClean(page)
  })

  test('the JSON view, with markers and a problem list', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await page.goto(`/p/${slug}/content/pages/home`)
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
    await page.goto(`/p/${slug}/content/tables/rows`)

    await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText('"rows"')
    await expect(page.getByRole('tab', { name: 'Form' })).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByText(NOT_SIMPLE_REASON)).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'editor-form-unavailable')
    await axeIsClean(page)
  })
})

// --- The Markdown editor ----------------------------------------------------

/**
 * A body the visual editor can hold, spelt the way the serialiser spells it.
 *
 * Canonical on purpose: a body that is only *representable* draws a note under
 * the toolbar about spelling that is about to be rewritten, and a photograph
 * of the ordinary screen should not be a photograph of a warning.
 */
const PROSE = `# Introduction

Welcome to the handbook. It has **bold**, *italic* and a [link](https://example.com).

- One
- Two

> A quote worth reading.
`

/** A project with one Markdown document and one picture to put in it. */
async function aProjectWithProse(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `prose-${unique()}`, name: 'Prose' })
  await putDocument(request, {
    slug,
    key: 'guides/intro',
    type: 'md',
    content: PROSE,
    title: 'Introduction',
  })
  await uploadAsset(request, slug, 'one.png', { alt: 'A dot' })
  return slug
}

test.describe('the Markdown editor', () => {
  test('the visual surface, with its toolbar', async ({ page }) => {
    const slug = await aProjectWithProse(page.request)
    await page.goto(`/p/${slug}/content/guides/intro`)

    await expect(page.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-selected', 'true')
    const surface = page.getByRole('textbox', { name: 'Document content' })
    await expect(surface.getByRole('heading', { level: 1, name: 'Introduction' })).toBeVisible()
    await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible()
    // Nothing to warn about: the body is spelt the way it will be written back.
    await expect(page.getByText('Opening this in Visual will rewrite')).toHaveCount(0)

    await expectFitsWhenNarrow(page)
    await shot(page, 'markdown-visual')
    await axeIsClean(page)
  })

  test('the image picker, opened from the toolbar', async ({ page }) => {
    const slug = await aProjectWithProse(page.request)
    await page.goto(`/p/${slug}/content/guides/intro`)
    await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()

    await page.getByRole('button', { name: 'Image', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByRole('option')).toHaveCount(1)
    await expectBoxToFit(page, picker)
    await shot(page, 'markdown-picker')
    await settle(picker)
    await axeIsClean(page)
  })

  test('the body at the whole width', async ({ page }) => {
    const slug = await aProjectWithProse(page.request)
    await page.goto(`/p/${slug}/content/guides/intro`)
    await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()

    const details = page.getByRole('button', { name: 'Details' })
    await details.click()
    await expect(details).toHaveAttribute('aria-expanded', 'false')
    // Hidden rather than unmounted, which is what keeps a half-typed title —
    // and why the audit below is of a screen with a whole form in it that no
    // assistive technology may reach.
    await expect(page.getByRole('complementary', { name: 'About this document' })).toHaveCount(0)

    await expectFitsWhenNarrow(page)
    await shot(page, 'markdown-expanded-layout')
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
    await page.goto(`/p/${slug}/content/heroes/spring`)
    await expect(loading).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'used-by-loading')
  })

  test('empty', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    // The hero nothing points at — a real empty answer rather than a staged
    // one. Since data lakes the card is drawn on every copy, because Add to
    // data lake lives in it (data lakes spec §16.11): empty is its lakes group
    // saying so, and no documents group at all. Waited for through the
    // loading state going, so the answer is the answer rather than the moment
    // before it.
    await page.goto(`/p/${slug}/content/heroes/summer`)
    await expect(page.getByRole('region', { name: 'Change note' })).toBeVisible()
    await expect(page.getByRole('status', { name: 'Loading references' })).toHaveCount(0)
    const usedBy = page.getByRole('region', { name: 'Used by' })
    await expect(usedBy.getByText('Not in any data lake.')).toBeVisible()
    await expect(usedBy.getByRole('region', { name: 'In documents' })).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'used-by-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page }) => {
    const slug = await aProjectWithEverything(page.request)
    await serverError(page, referencesTo(slug, 'heroes/spring'))
    await page.goto(`/p/${slug}/content/heroes/spring`)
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
    await page.goto(`/p/${slug}/content/heroes/spring`)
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
  await page.goto(`/p/${slug}/content/pages/home`)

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
  await page.goto(`/p/${slug}/content/heroes/spring`)
  // The panel beside it has already asked who uses this document, so the row's
  // menu knows without asking again — and the item is refused before it is
  // picked.
  await expect(page.getByRole('region', { name: 'Used by' }).getByRole('link')).toBeVisible()

  const remove = (await openRowMenu(page, 'spring', 'Component instances')).getByRole('menuitem', {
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

test('the schemas section of the tree', async ({ page, seed }) => {
  // No `?prefix=` needed any more: the Schemas section is rooted at
  // `_schemas/` and lists the components wherever you are standing.
  await page.goto(`/p/${seed.full}/content`)
  const tree = page.getByRole('tree', { name: 'Schemas' })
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

test('the singletons folder in the tree', async ({ page }) => {
  // Its own project, because the worker's seed holds no singleton and putting
  // one in it would change the `_schemas/` count the test above is about.
  const slug = await createProject(page.request, { slug: `pinned-${unique()}`, name: 'Pinned' })
  await seedComponents(page.request, slug)
  await putDocument(page.request, {
    slug,
    key: '_singletons/settings',
    type: 'json',
    content: { siteName: 'Acme' },
  })

  await page.goto(`/p/${slug}/content?prefix=_singletons/`)
  // A singleton's instance is an instance: it is filed under that section.
  const tree = page.getByRole('tree', { name: 'Component instances' })
  await expect(tree.getByRole('treeitem', { name: /^settings/ })).toBeVisible()
  // A pin rather than the braces a component draws: the one instance of a
  // singleton is content, and the folder it lives in is served by delivery.
  await expect(tree.getByRole('img', { name: 'Singleton' })).toHaveCount(1)
  await expect(tree.getByRole('img', { name: 'Schema' })).toHaveCount(0)
  await expectFitsWhenNarrow(page)
  await shot(page, 'tree-singletons')
  await axeIsClean(page)
})

// --- The files of a project -------------------------------------------------

/**
 * A cover-image schema and two pages under it, plus three uploaded files — one
 * of them embedded.
 *
 * Its own project, like everything else below the seed: every screen here is
 * reached by writing something, and the file that a page points at has to be
 * the file this test opened.
 */
async function aProjectWithFiles(
  request: APIRequestContext,
): Promise<{ slug: string; embedded: string }> {
  const slug = await createProject(request, { slug: `media-${unique()}`, name: 'Media' })
  await putDocument(request, {
    slug,
    key: '_schemas/page',
    type: 'json',
    content: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        cover: {
          type: 'object',
          'x-quillet': {
            widget: 'image',
            label: 'Cover',
            accept: ['image/png', 'image/jpeg'],
            maxBytes: 10485760,
          },
        },
      },
      required: ['title'],
    },
  })
  await putDocument(request, {
    slug,
    key: 'pages/_index',
    type: 'json',
    content: { defaultSchema: 'page' },
  })
  // Declared as bytes rather than as a type: the API sniffs, and a fixture
  // that announced its own type would be proving the declaration instead.
  const ids: Record<string, string> = {}
  for (const name of ['one.png', 'photo.jpg', 'note.pdf']) {
    const response = await request.post(`/api/v1/projects/${slug}/assets`, {
      multipart: {
        file: {
          name,
          mimeType: 'application/octet-stream',
          buffer: await readFile(path.join(FIXTURES, name)),
        },
      },
    })
    expect(response.ok(), await response.text()).toBe(true)
    ids[name] = ((await response.json()) as { id: string }).id
  }
  await putDocument(request, {
    slug,
    key: 'pages/home',
    type: 'json',
    content: { title: 'Home', cover: { $asset: ids['photo.jpg'] } },
    title: 'Home',
  })
  // The page with no cover: the field's empty state, and the picker's own
  // screens, are reached from a document that really has nothing in the slot.
  await putDocument(request, {
    slug,
    key: 'pages/about',
    type: 'json',
    content: { title: 'About' },
    title: 'About',
  })
  return { slug, embedded: ids['photo.jpg'] }
}

// --- The Media page ---------------------------------------------------------

test.describe('the media page', () => {
  test('loading', async ({ page, seed }) => {
    const loading = page.getByRole('status', { name: 'Loading files' })
    await stall(page, assetsIn(seed.full), { loading })
    await page.goto(`/p/${seed.full}/media`)
    await expect(loading).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-loading')
  })

  test('empty', async ({ page, seed }) => {
    // A project nobody has uploaded anything into, which is the only way this
    // screen is really empty.
    await page.goto(`/p/${seed.empty}/media`)
    await expect(page.getByText('No files yet')).toBeVisible()
    // The one sentence in the dashboard that says assets are public (§10).
    await expect(
      page.getByText(
        'Files are public by default — anyone with the link can open one. Make a file private to serve it only through a link that expires.',
      ),
    ).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, assetsIn(seed.full))
    await page.goto(`/p/${seed.full}/media`)
    await expect(page.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    // Nothing that cannot act on a listing which never arrived: a search box,
    // a Type and a layout here would be three controls that change nothing,
    // and an Upload whose result the page has no way to show. The usage line
    // is already suppressed, and the rest of the row goes with it.
    await expect(page.getByRole('searchbox', { name: 'Search by name' })).toHaveCount(0)
    await expect(page.getByRole('combobox', { name: 'Type' })).toHaveCount(0)
    await expect(page.getByRole('radiogroup', { name: 'Layout' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Upload files' })).toHaveCount(0)
    await expect(page.getByTestId('media-usage')).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-error')
    await axeIsClean(page)
  })

  test('populated, as a grid and as a list', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    const list = page.getByRole('list', { name: 'Files' })
    await expect(list.getByRole('listitem')).toHaveCount(3)
    // The size and the dimensions are the tile's description rather than part
    // of its name, so a file is announced once and measured after.
    await expect(
      list.getByRole('button', { name: 'photo.jpg', exact: true }),
    ).toHaveAccessibleDescription(/2400 × 1350$/)
    // The quota this suite runs with (`api.env`), not the default one.
    await expect(page.getByTestId('media-usage')).toHaveText(/of 1 MB used\.$/)
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-grid')
    await axeIsClean(page)

    await page
      .getByRole('radiogroup', { name: 'Layout' })
      .getByRole('radio', { name: 'List' })
      .click()
    await expect(page.getByRole('table', { name: 'Files' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-list')
    await axeIsClean(page)
  })

  test('filter-empty', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('searchbox', { name: 'Search by name' }).fill('logo')
    await page.getByRole('combobox', { name: 'Type' }).selectOption('Fonts')
    await expect(page.getByText('No files match')).toBeVisible()
    await expect(page.getByText('Nothing here is called “logo” of that type.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Clear filters' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-filter-empty')
    await axeIsClean(page)
  })

  test('with the upload queue, one refused', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('button', { name: 'Upload files' }).click()
    const dialog = page.getByRole('dialog', { name: 'Upload files' })
    await expect(dialog).toBeVisible()
    await dialog
      .locator('input[type="file"]')
      .setInputFiles([path.join(FIXTURES, 'logo.svg'), path.join(FIXTURES, 'not-an-image.png')])
    await dialog.getByRole('button', { name: /^Upload \d+ file/ }).click()
    await expect(
      page.getByRole('listitem', { name: 'logo.svg' }).getByText('Uploaded'),
    ).toBeVisible()
    // The renamed executable, refused by the API's own sentence under its row.
    await expect(
      page.getByRole('listitem', { name: 'not-an-image.png' }).getByRole('alert'),
    ).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'media-uploads')
    await axeIsClean(page)
  })
})

// --- The detail sheet -------------------------------------------------------

test.describe('the detail sheet', () => {
  /**
   * Puts Used by in the frame before the photograph.
   *
   * The sheet's own body is what scrolls, and on a 768 px laptop the preview
   * and the two editable fields fill it — so a shot taken as the sheet opens
   * is a picture of the top of it and not of the state the test is named for.
   */
  async function showUsedBy(sheet: Locator): Promise<void> {
    await sheet.getByRole('heading', { name: 'Used by' }).scrollIntoViewIfNeeded()
  }

  test('used-by loading', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    const sheet = page.getByRole('dialog', { name: 'photo.jpg' })
    const loading = sheet.getByRole('status', { name: 'Checking where this file is used…' })
    await stall(page, assetReferences(slug), { ms: 3000, loading })
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('button', { name: 'photo.jpg', exact: true }).click()
    await expect(loading).toBeVisible()
    // Measured once it has finished sliding in. A `side="right"` sheet enters
    // translated 50 px past its own edge, so a box read the moment it appears
    // is 50 px off the right of the window — a measurement of the animation
    // rather than of the layout. (`shot` disables animations and never saw
    // it.) The skeletons inside pulse for ever and are left alone: `settle`
    // waits only for what ends.
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await showUsedBy(sheet)
    await shot(page, 'asset-sheet-loading')
  })

  test('used-by empty, with a PDF preview', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('button', { name: 'note.pdf', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'note.pdf' })
    await expect(sheet.getByText('Not used by any document.')).toBeVisible()
    // Before the box is measured, for the reason the loading state gives.
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'asset-sheet-empty')
    await axeIsClean(page)
  })

  test('no preview, for a type the browser cannot draw', async ({ page }) => {
    // A font, because it is the one type on the API's allow-list that is
    // neither an image, a PDF nor a media file — so it is the only way to
    // reach the sentence §9.3 gives everything else, and the only way to audit
    // the colour it is written in. (That colour is not `muted-foreground`: the
    // pairing measures 4.34:1 on this background and axe refuses it, which is
    // why the same class is on the tile's extension label.)
    const slug = await createProject(page.request, { slug: `font-${unique()}`, name: 'Font' })
    const response = await page.request.post(`/api/v1/projects/${slug}/assets`, {
      multipart: {
        file: {
          name: 'glyphs.woff2',
          mimeType: 'application/octet-stream',
          buffer: await readFile(path.join(FIXTURES, 'glyphs.woff2')),
        },
      },
    })
    expect(response.ok(), await response.text()).toBe(true)

    await page.goto(`/p/${slug}/media`)
    // The tile has no picture either: the icon and the extension, which is the
    // other place the same colour is drawn.
    await expect(page.getByRole('list', { name: 'Files' })).toContainText('WOFF2')
    await page.getByRole('button', { name: 'glyphs.woff2', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'glyphs.woff2' })
    await expect(sheet.getByText('No preview for this type.')).toBeVisible()
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'asset-sheet-no-preview')
    await axeIsClean(page)
  })

  test('used-by error', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await serverError(page, assetReferences(slug))
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('button', { name: 'photo.jpg', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'photo.jpg' })
    await expect(sheet.getByRole('alert')).toHaveText('Could not check where this file is used.')
    await expect(sheet.getByRole('button', { name: 'Retry' })).toBeVisible()
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await showUsedBy(sheet)
    await shot(page, 'asset-sheet-error')
    await axeIsClean(page)
  })

  test('populated, with the delete taken away and the refusal', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/media`)
    await page.getByRole('button', { name: 'photo.jpg', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'photo.jpg' })
    await expect(sheet.getByRole('img', { name: 'Preview of photo.jpg' })).toBeVisible()
    await expect(sheet.getByRole('link', { name: 'prod · pages/home · en-US' })).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Delete file' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'asset-sheet')
    // And the other half of the panel, which is below the fold at both widths:
    // the referrer as a link, and the delete the referrer takes away.
    await showUsedBy(sheet)
    await shot(page, 'asset-sheet-referrers')
    await axeIsClean(page)

    // Forced, because Playwright will not click an `aria-disabled` control —
    // which is the point: it opens the reason rather than the question.
    await sheet.getByRole('button', { name: 'Delete file' }).click({ force: true })
    const refusal = page.getByRole('dialog', { name: 'Delete this file?' })
    await expect(refusal.getByRole('alert')).toContainText('prod · pages/home')
    await settle(refusal)
    await expectBoxToFit(page, refusal)
    await shot(page, 'asset-delete-refused')
    await axeIsClean(page)
  })
})

// --- The asset picker -------------------------------------------------------

test.describe('the asset picker', () => {
  test('loading', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/content/pages/about`)
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    const loading = picker.getByRole('status', { name: 'Loading files' })
    // Routed after the page is on screen: the dialog is what asks for the
    // listing, and the editor around it should arrive the ordinary way.
    await stall(page, assetsIn(slug), { ms: 3000, loading })
    await page
      .getByRole('group', { name: 'Cover' })
      .getByRole('button', { name: 'Choose an image' })
      .click()
    await expect(loading).toBeVisible()
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-loading')
  })

  test('empty', async ({ page }) => {
    // A project with no files and a page whose schema wants one.
    const slug = await createProject(page.request, { slug: `pick-${unique()}`, name: 'Pick' })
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
    await page.goto(`/p/${slug}/content/pages/home`)
    await page
      .getByRole('group', { name: 'Cover' })
      .getByRole('button', { name: 'Choose an image' })
      .click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByText('No files in this project yet — upload one.')).toBeVisible()
    await expect(picker.getByRole('button', { name: 'Upload' })).toBeFocused()
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-empty')
    await settle(picker)
    await axeIsClean(page)
  })

  test('emptied by the field, in a project that holds files', async ({ page }) => {
    // The state `picker-empty` cannot reach: a project with three files, opened
    // through a field that takes none of them. It used to read "No files in
    // this project yet — upload one." three lines under its own "Showing MP4
    // files.", with the search box taken away as well.
    const { slug } = await aProjectWithFiles(page.request)
    await putDocument(page.request, {
      slug,
      key: '_schemas/clip',
      type: 'json',
      content: {
        type: 'object',
        properties: {
          clip: {
            type: 'object',
            'x-quillet': { widget: 'video', label: 'Clip', accept: ['video/mp4'] },
          },
        },
      },
    })
    // Bound through a folder of its own: `pages/` already defaults to `page`.
    await putDocument(page.request, {
      slug,
      key: 'clips/_index',
      type: 'json',
      content: { defaultSchema: 'clip' },
    })
    await putDocument(page.request, { slug, key: 'clips/one', type: 'json', content: {} })
    await page.goto(`/p/${slug}/content/clips/one`)
    // The third file widget draws its own field rather than taking the form:
    // an unrecognised one threw for the whole schema and disabled the tab.
    await expect(page.getByRole('tab', { name: 'Form' })).not.toHaveAttribute('aria-disabled')
    await page
      .getByRole('group', { name: 'Clip' })
      .getByRole('button', { name: 'Choose a video' })
      .click()
    const picker = page.getByRole('dialog', { name: 'Choose a video' })
    await expect(picker.getByText('Showing MP4 files.')).toBeVisible()
    await expect(picker.getByText('No files match')).toBeVisible()
    await expect(
      picker.getByText('Nothing in this project matches the type this field takes, shown above.'),
    ).toBeVisible()
    // The way out of a filter is the filter, so the search box stays.
    await expect(picker.getByRole('searchbox', { name: 'Search by name' })).toBeVisible()
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-limited')
    await settle(picker)
    await axeIsClean(page)
  })

  test('error', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/content/pages/about`)
    await serverError(page, assetsIn(slug))
    await page
      .getByRole('group', { name: 'Cover' })
      .getByRole('button', { name: 'Choose an image' })
      .click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expect(picker.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-error')
    await settle(picker)
    await axeIsClean(page)
  })

  test('populated, with a highlighted option, and no match', async ({ page }) => {
    const { slug } = await aProjectWithFiles(page.request)
    await page.goto(`/p/${slug}/content/pages/about`)
    await page
      .getByRole('group', { name: 'Cover' })
      .getByRole('button', { name: 'Choose an image' })
      .click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await expect(picker.getByText('Showing PNG and JPEG files up to 10 MB.')).toBeVisible()
    // Two images and not the PDF: `accept` went to the API as the filter.
    await expect(picker.getByRole('option')).toHaveCount(2)
    await picker.getByRole('listbox', { name: 'Files' }).focus()
    await page.keyboard.press('ArrowDown')
    await expect(picker.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-populated')
    await settle(picker)
    await axeIsClean(page)

    await picker.getByRole('searchbox', { name: 'Search by name' }).fill('zzz')
    await expect(picker.getByText('No files match')).toBeVisible()
    await expectBoxToFit(page, picker)
    await shot(page, 'picker-no-match')
    await axeIsClean(page)
  })
})

// --- The image field --------------------------------------------------------

test.describe('the image field', () => {
  test('empty, chosen, and not found', async ({ page }) => {
    const { slug, embedded } = await aProjectWithFiles(page.request)
    const cover = page.getByRole('group', { name: 'Cover' })

    await page.goto(`/p/${slug}/content/pages/about`)
    await expect(cover.getByRole('button', { name: 'Choose an image' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'field-empty')
    await axeIsClean(page)

    await page.goto(`/p/${slug}/content/pages/home`)
    await expect(cover.getByText('photo.jpg')).toBeVisible()
    await expect(cover.getByRole('button', { name: 'Change' })).toBeVisible()
    await expect(cover.getByRole('button', { name: 'Clear' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'field-chosen')
    await axeIsClean(page)

    // Staged, like the loading and error states: the API's target check (§8.3)
    // refuses a save that names a missing asset, so a document pointing at one
    // cannot be written — the field meets a 404 only when the file was deleted
    // after the save, which is what this answers.
    await page.route(assetIs(slug, embedded), (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'not_found', message: 'No such asset.' }),
      }),
    )
    await page.reload()
    await expect(cover.getByText('This file was not found or is not an image.')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'field-not-found')
    await axeIsClean(page)
  })

  test('the field loading', async ({ page }) => {
    const { slug, embedded } = await aProjectWithFiles(page.request)
    const cover = page.getByRole('group', { name: 'Cover' })
    // While the asset is on its way the field shows the id it holds and no
    // thumbnail; nothing is claimed about a file not yet seen.
    const held = cover.getByText(embedded)
    await stall(page, assetIs(slug, embedded), { ms: 3000, loading: held })
    await page.goto(`/p/${slug}/content/pages/home`)
    await expect(held).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'field-loading')
  })
})

// --- The builder ------------------------------------------------------------

/** §4.4's library, on a project of its own — every screen below writes. */
async function aProjectWithComponents(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `built-${unique()}`, name: 'Built' })
  await seedComponents(request, slug)
  return slug
}

test.describe('the builder', () => {
  test('loading', async ({ page }) => {
    const slug = await aProjectWithComponents(page.request)
    // The library listing, not the document: the builder's panel waits for it
    // before drawing anything, because the pickers need it to say what a field
    // may point at (§3.8).
    const loading = page.getByRole('status', { name: 'Loading the builder' })
    await stall(page, componentsIn(slug), { loading })
    await page.goto(`/p/${slug}/components/hero`)
    await expect(loading).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'builder-loading')
  })

  test('empty', async ({ page }) => {
    const slug = await aProjectWithComponents(page.request)
    await page.goto(`/p/${slug}/components/new`)
    // A component nobody has added a field to: the Name box is the only thing
    // on this screen that is enabled, and the list below it is an empty box.
    await expect(page.getByRole('textbox', { name: 'Name' })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Add field' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'builder-empty')
    await axeIsClean(page)
  })

  test('populated, with a field expanded', async ({ page }) => {
    const slug = await aProjectWithComponents(page.request)
    await openComponent(page, slug, 'hero')
    // Collapsed, a row is its name, its type and its badges; expanded it is a
    // dozen controls — and the second is the half no listing screenshot shows.
    await fieldRow(page, 'image').getByRole('button', { name: 'Edit image' }).click()
    await expect(fieldRow(page, 'image').getByLabel('Accept')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'builder-field')
    await axeIsClean(page)
  })

  test('the JSON tab, with a problem list', async ({ page }) => {
    const slug = await aProjectWithComponents(page.request)
    await openComponent(page, slug, 'hero')
    await page.getByRole('tab', { name: 'JSON' }).click()
    await typeIntoComponent(
      page,
      '{"type":"object","title":"Hero","properties":{"headline":{"type":"nope"}}}',
    )
    // Named "Problems" and counted in a live region under the editor, which is
    // where the dotted paths can be read beside the text they are about.
    const problems = page.getByRole('region', { name: 'Problems' })
    await expect(problems).toContainText('problem in this component')
    await expectFitsWhenNarrow(page)
    await shot(page, 'builder-json')
    await axeIsClean(page)
  })

  test('blocked, with the sentence naming the keyword', async ({ page }) => {
    const slug = await aProjectWithComponents(page.request)
    await openComponent(page, slug, 'hero')
    await page.getByRole('tab', { name: 'JSON' }).click()
    await typeIntoComponent(
      page,
      '{"type":"object","title":"Hero","properties":{"headline":{"type":"string","examples":["Hi"]}}}',
    )
    // Reachable and explaining itself rather than `disabled`, and carrying an
    // icon as a second signal: the muted colour alone measures 2.78:1 dimmed.
    await expect(page.getByRole('tab', { name: 'Builder' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await expect(page.getByText(/which the builder has no control for/)).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'builder-blocked')
    await axeIsClean(page)
  })
})

// --- The block editor -------------------------------------------------------

/**
 * A page instance made of two blocks, written through the API.
 *
 * Through the API because this file is about what the screen *looks* like:
 * `components.spec.ts` next door builds exactly this body through the form,
 * which is where the gestures belong.
 */
async function aProjectWithABlockedPage(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `blocked-${unique()}`, name: 'Blocked' })
  await seedComponents(request, slug)
  await bindLandingSchema(request, slug, 'page')
  // Something for a link to point at: a link may not name its own document.
  await putDocument(request, { slug, key: 'support/contact', type: 'json', content: {} })
  await putDocument(request, {
    slug,
    key: 'landing/spring',
    type: 'json',
    title: 'Spring',
    content: {
      title: 'Spring sale',
      audience: 'Everyone',
      sections: [
        {
          _component: 'hero',
          headline: 'Everything is 20% off',
          sku: 'SP-1',
          cta: { label: 'Shop now', link: { href: 'https://shop.example/sale' } },
        },
        { _component: 'cta', label: 'Questions?', link: { ref: 'support/contact' } },
      ],
    },
  })
  return slug
}

test.describe('the block editor', () => {
  test('populated, with two blocks and an embedded component', async ({ page }) => {
    const slug = await aProjectWithABlockedPage(page.request)
    await page.goto(`/p/${slug}/content/landing/spring`)
    await expect(page.getByRole('group', { name: 'Hero, block 1 of 2' })).toBeVisible()
    await expect(page.getByRole('group', { name: 'CTA, block 2 of 2' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'blocks-populated')
    await axeIsClean(page)
  })

  test('with the Add block menu open', async ({ page }) => {
    const slug = await aProjectWithABlockedPage(page.request)
    await page.goto(`/p/${slug}/content/landing/spring`)
    await page.getByRole('button', { name: 'Add block' }).click()
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: 'Hero' })).toBeVisible()
    await expectBoxToFit(page, menu)
    await shot(page, 'blocks-menu')
    // Settled first: axe reads computed colour, and a menu caught mid-fade is
    // measured half-blended into the form behind it.
    await settle(menu)
    await axeIsClean(page)
  })

  test('with a block refused under the field it is about', async ({ page }) => {
    const slug = await aProjectWithABlockedPage(page.request)
    await page.goto(`/p/${slug}/content/landing/spring`)
    const hero = page.getByRole('group', { name: 'Hero, block 1 of 2' })
    await hero.getByRole('textbox', { name: 'headline', exact: true }).fill('')

    const refused = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.status() === 422,
    )
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await refused
    // Under the box inside the block, not in a banner over a form five
    // fieldsets deep: the API files it at `content.sections.0.headline`.
    await expect(hero.getByText('Missing `headline`.')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'blocks-refused')
    await axeIsClean(page)
  })
})

// --- The Instances tab ------------------------------------------------------

const instancesOf = (slug: string, name: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/prod/schemas/${name}/validate`)

test.describe('the instances tab', () => {
  test('loading', async ({ page }) => {
    const slug = await aProjectWithABlockedPage(page.request)
    const loading = page.getByRole('status', { name: 'Loading instances' })
    await stall(page, instancesOf(slug, 'page'), { loading })
    await page.goto(`/p/${slug}/components`)
    // A link to the component's own tab now, at every count — the sheet it
    // used to open is gone.
    await page.getByRole('link', { name: '1 instance' }).click()
    await expect(loading).toBeVisible()
    await shot(page, 'instances-loading')
  })

  test('error', async ({ page }) => {
    const slug = await aProjectWithABlockedPage(page.request)
    await serverError(page, instancesOf(slug, 'page'))
    await page.goto(`/p/${slug}/components`)
    await page.getByRole('link', { name: '1 instance' }).click()
    const panel = page.getByRole('tabpanel', { name: /Instances/ })
    await expect(panel.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await settle(panel)
    await expectBoxToFit(page, panel)
    await shot(page, 'instances-error')
    await axeIsClean(page)
  })

  test('empty', async ({ page }) => {
    const slug = await aProjectWithComponents(page.request)
    await page.goto(`/p/${slug}/components`)
    // A component nobody has made an instance of says so on the row — and the
    // row is a link at that count too, which is the dead end the tab closed.
    const row = page.getByRole('row', { name: /^Hero/ })
    await expect(row).toContainText('Not used yet')
    await row.getByRole('link', { name: 'Not used yet' }).click()
    const panel = page.getByRole('tabpanel', { name: /Instances/ })
    await expect(panel).toContainText('No instances yet')
    await expect(panel.getByRole('button', { name: 'New instance' })).toBeVisible()
    await shot(page, 'instances-none')
  })
})

// --- The Versions sheet -----------------------------------------------------

const versionsOfComponent = (slug: string, name: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/prod/versions/_schemas/${name}`)

test.describe('the versions sheet', () => {
  test('loading', async ({ page }) => {
    const slug = await aProjectWithComponents(page.request)
    const loading = page.getByRole('status', { name: 'Loading the versions' })
    await stall(page, versionsOfComponent(slug, 'hero'), { loading })
    await openComponent(page, slug, 'hero')
    await page.getByRole('button', { name: 'Versions' }).click()
    await expect(loading).toBeVisible()
    await shot(page, 'component-versions-loading')
  })

  test('error', async ({ page }) => {
    const slug = await aProjectWithComponents(page.request)
    await serverError(page, versionsOfComponent(slug, 'hero'))
    await openComponent(page, slug, 'hero')
    await page.getByRole('button', { name: 'Versions' }).click()
    const sheet = page.getByRole('dialog', { name: 'Versions of Hero' })
    await expect(sheet.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'component-versions-error')
    await axeIsClean(page)
  })

  test('populated, with a diff open', async ({ page }) => {
    const slug = await aProjectWithComponents(page.request)
    // A second version, so there is something to compare the head against.
    await putDocument(page.request, {
      slug,
      key: '_schemas/cta',
      type: 'json',
      content: {
        type: 'object',
        title: 'CTA',
        properties: {
          label: { type: 'string' },
          link: { type: 'object', 'x-quillet': { widget: 'link' } },
          note: { type: 'string' },
        },
        required: ['label', 'link'],
        additionalProperties: false,
        'x-quillet': { preview: 'label', order: ['label', 'link', 'note'] },
      },
      message: 'Added a note',
    })
    await openComponent(page, slug, 'cta')
    await page.getByRole('button', { name: 'Versions' }).click()
    const sheet = page.getByRole('dialog', { name: 'Versions of CTA' })
    await sheet.getByRole('button', { name: 'What changed in v2' }).click()
    await expect(sheet.getByRole('group', { name: 'What changed in v2' })).toContainText('Added')
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'component-versions-populated')
    await axeIsClean(page)
  })
})

// --- The Webhooks tab and everything it opens -------------------------------

const webhooksIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/webhooks`)
const deliveriesOf = (slug: string, id: string) =>
  pathIs(`/api/v1/projects/${slug}/webhooks/${id}/deliveries`)
const testEventFor = (slug: string, id: string) =>
  pathIs(`/api/v1/projects/${slug}/webhooks/${id}/test`)

/** The five events of the populated row — one past `MAX_CHIPS`, so "+1 more". */
const SUBSCRIBED = [
  'content.published',
  'content.unpublished',
  'content.deleted',
  'schema.published',
  'asset.created',
]

/**
 * A project with one webhook pointing at a receiver in this process, and a
 * second environment so the dialog's environment list has a choice in it.
 *
 * Its own project every time, like everything else in this file: the worker's
 * seed is read by every other suite and a test event written into it would be
 * a delivery log somebody else's assertion counts.
 */
async function aProjectWithWebhooks(
  request: APIRequestContext,
  url: string,
): Promise<{ slug: string; id: string }> {
  const slug = await createProject(request, { slug: `hooks-${unique()}`, name: 'Hooks' })
  await createEnvironment(request, slug, 'staging', 'Staging')
  const { id } = await createWebhook(request, slug, {
    name: 'Marketing site',
    url,
    events: SUBSCRIBED,
    envs: ['prod'],
  })
  return { slug, id }
}

/**
 * A webhook the worker gave up on, which is a state no test can reach in the
 * time it has: twenty consecutive failures, each one a real attempt with a
 * real backoff between it and the last (§6.5). The listing is answered with
 * the row the API would have written, and nothing else about the screen is
 * changed.
 */
async function pauseTheRow(page: Page, slug: string): Promise<void> {
  await page.route(webhooksIn(slug), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const rows = (await response.json()) as Record<string, unknown>[]
    rows[0].active = false
    rows[0].paused = {
      at: new Date().toISOString(),
      reason:
        'Paused after 20 consecutive failed deliveries; the last was: The endpoint answered 503.',
    }
    await route.fulfill({ json: rows })
  })
}

test.describe('the webhooks tab', () => {
  let receiver: Receiver

  test.beforeEach(async () => {
    receiver = await startReceiver()
  })

  test.afterEach(async () => {
    await receiver.close()
  })

  test('loading', async ({ page, seed }) => {
    const loading = page.getByRole('status', { name: 'Loading webhooks' })
    await stall(page, webhooksIn(seed.full), { loading })
    await page.goto(`/p/${seed.full}/settings/webhooks`)
    await expect(loading).toBeVisible()
    // The header is drawn above the skeletons rather than replaced by them:
    // "New webhook" is offered before the listing has arrived.
    await expect(page.getByRole('button', { name: 'New webhook' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'webhooks-loading')
  })

  test('empty', async ({ page, seed }) => {
    await page.goto(`/p/${seed.empty}/settings/webhooks`)
    await expect(page.getByText('No webhooks yet')).toBeVisible()
    await expect(page.getByRole('button', { name: 'New webhook' })).toHaveCount(1)
    await expectFitsWhenNarrow(page)
    await shot(page, 'webhooks-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, webhooksIn(seed.full))
    await page.goto(`/p/${seed.full}/settings/webhooks`)
    await expect(page.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'webhooks-error')
    await axeIsClean(page)
  })

  test('populated, with a delivery behind it', async ({ page }) => {
    const { slug, id } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    // A real attempt against a real endpoint, so "Last delivery" is the API's
    // own answer rather than a fixture.
    await sendTestEvent(page.request, slug, id)

    await page.goto(`/p/${slug}/settings/webhooks`)
    const row = page.getByRole('row', { name: /Marketing site/ })
    await expect(row.getByText('Published', { exact: true })).toBeVisible()
    await expect(row.getByText('+1 more')).toBeVisible()
    await expect(row.getByText('prod', { exact: true })).toBeVisible()
    await expect(row.getByText('On', { exact: true })).toBeVisible()
    await expect(row.getByText(/^Delivered · 204 · /)).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'webhooks-populated')
    await axeIsClean(page)
  })

  test('the row menu open, on a row that can be turned off', async ({ page }) => {
    const { slug } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    await page.goto(`/p/${slug}/settings/webhooks`)
    await page.getByRole('button', { name: 'Actions for Marketing site' }).click()
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: 'Turn off' })).toBeVisible()
    await settle(menu)
    await expectBoxToFit(page, menu)
    await shot(page, 'webhooks-row-menu')
    await axeIsClean(page)
  })

  test('paused, with the reason in full and a Resume beside it', async ({ page }) => {
    const { slug } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    await pauseTheRow(page, slug)
    await page.goto(`/p/${slug}/settings/webhooks`)
    const row = page.getByRole('row', { name: /Marketing site/ })
    await expect(row.getByText('Paused', { exact: true })).toBeVisible()
    // The reason and its Resume span the table in the `<tr>` under the row,
    // rather than sitting in the Status cell — so they are on the page rather
    // than inside `row`.
    await expect(page.getByText(/^Paused after 20 consecutive failed deliveries/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Resume Marketing site' })).toBeVisible()
    // And the two columns to the right of Status are still on screen. This is
    // what the sentence used to cost when it set that column's width: at 1280,
    // where the table otherwise fits, "Last delivery" and the row menu — the
    // only way to Edit, Test, Rotate or Delete — were pushed out of the
    // window. At 1024 the box scrolls its last column by design, which is what
    // `expectFitsWhenNarrow` covers instead.
    if (test.info().project.name === 'wide') {
      await expectBoxToFit(page, page.getByRole('columnheader', { name: 'Last delivery' }))
      await expectBoxToFit(page, page.getByRole('button', { name: 'Actions for Marketing site' }))
    }
    await expectFitsWhenNarrow(page)
    await shot(page, 'webhooks-paused')
    await axeIsClean(page)
  })

  test('the role state, for somebody who is not the owner', async ({ page, seed }) => {
    await signIn(page.request, seed.editor)
    await page.goto(`/p/${seed.full}/settings/webhooks`)
    await expect(page.getByText("You can't manage webhooks")).toBeVisible()
    await expect(page.getByText('You need the owner role to manage webhooks.')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'webhooks-role')
    await axeIsClean(page)
  })
})

test.describe('the webhook dialog', () => {
  let receiver: Receiver

  test.beforeEach(async () => {
    receiver = await startReceiver()
  })

  test.afterEach(async () => {
    await receiver.close()
  })

  test('empty, and filled', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `hooks-${unique()}`, name: 'Hooks' })
    await createEnvironment(page.request, slug, 'staging', 'Staging')
    await page.goto(`/p/${slug}/settings/webhooks`)
    await page.getByRole('button', { name: 'New webhook' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'New webhook' })).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'webhooks-create-empty')
    await axeIsClean(page)

    await dialog.getByLabel('Name').fill('Marketing site')
    await dialog.getByLabel('URL').fill(`${receiver.url}/api/quillet/webhooks/incoming`)
    // Exact, because Playwright matches an accessible name by substring and
    // "Unpublished" and "Schema published" both carry the word.
    await dialog.getByRole('checkbox', { name: 'Published', exact: true }).check()
    await dialog.getByRole('checkbox', { name: 'Schema published' }).check()
    // Cleared, so the list under it is live and the screenshot shows both
    // halves of the environments group.
    await dialog.getByRole('checkbox', { name: 'All environments' }).uncheck()
    await dialog.getByRole('checkbox', { name: 'prod', exact: true }).check()
    await expectBoxToFit(page, dialog)
    await shot(page, 'webhooks-create-filled')
    await axeIsClean(page)
  })

  test('refused, under the field and under the group', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `hooks-${unique()}`, name: 'Hooks' })
    await page.goto(`/p/${slug}/settings/webhooks`)
    await page.getByRole('button', { name: 'New webhook' }).click()
    const dialog = page.getByRole('dialog')

    // The API's own sentence, under the field it is about: the dashboard does
    // not guess at the address rule, because it depends on the deployment
    // (§7.2, §10.2).
    await dialog.getByLabel('Name').fill('Marketing site')
    await dialog.getByLabel('URL').fill('ftp://example.invalid/hook')
    await dialog.getByRole('checkbox', { name: 'Published', exact: true }).check()
    await dialog.getByRole('button', { name: 'Create webhook' }).click()
    await expect(dialog.getByText('Use an http:// or https:// URL.')).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'webhooks-create-refused-url')
    await axeIsClean(page)

    // And the group's own, which the form refuses without asking the API:
    // there is no input for "one of these", so the fieldset is what carries it.
    await dialog.getByRole('checkbox', { name: 'Published', exact: true }).uncheck()
    await dialog.getByRole('button', { name: 'Create webhook' }).click()
    await expect(dialog.getByText('Choose at least one event.')).toBeVisible()
    await expectBoxToFit(page, dialog)
    await shot(page, 'webhooks-create-refused-events')
    await axeIsClean(page)
  })

  test('the twenty-webhook cap, as a banner inside the dialog', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `hooks-${unique()}`, name: 'Hooks' })
    // Twenty subscriptions is a fixture nobody would read; the refusal is what
    // this screen is about, and it is the API's own envelope (§9.2).
    await page.route(webhooksIn(slug), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await route.fulfill({
        status: 422,
        json: {
          error: 'validation_failed',
          message: 'Could not save the webhook.',
          fields: { _form: 'A project may have at most 20 webhooks.' },
        },
      })
    })
    await page.goto(`/p/${slug}/settings/webhooks`)
    await page.getByRole('button', { name: 'New webhook' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('Marketing site')
    await dialog.getByLabel('URL').fill('https://www.example.com/api/quillet')
    await dialog.getByRole('checkbox', { name: 'Published', exact: true }).check()
    await dialog.getByRole('button', { name: 'Create webhook' }).click()
    await expect(dialog.getByRole('alert')).toContainText('A project may have at most 20 webhooks.')
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'webhooks-create-capped')
    await axeIsClean(page)
  })
})

test.describe('the webhook secret', () => {
  let receiver: Receiver

  test.beforeEach(async ({ page }) => {
    receiver = await startReceiver()
    // Copy announces itself by changing its own label, and a denied clipboard
    // leaves it saying "Copy" forever — which is a screenshot of the wrong
    // state rather than a failure.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  })

  test.afterEach(async () => {
    await receiver.close()
  })

  test('shown once on creation, with the server’s snippet and both Copies', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `hooks-${unique()}`, name: 'Hooks' })
    await page.goto(`/p/${slug}/settings/webhooks`)
    await page.getByRole('button', { name: 'New webhook' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('Marketing site')
    await dialog.getByLabel('URL').fill(`${receiver.url}/api/quillet/webhooks/incoming`)
    await dialog.getByRole('checkbox', { name: 'Published', exact: true }).check()
    await dialog.getByRole('button', { name: 'Create webhook' }).click()

    await expect(dialog.getByRole('textbox', { name: 'Secret' })).toHaveValue(/^whsec_/)
    // Open by default: the code that uses the secret is what somebody is about
    // to go and write (§10.3).
    await expect(dialog.getByText('How to verify a delivery')).toBeVisible()
    await expect(dialog.locator('pre')).toContainText('verifyQuilletSignature')
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'webhooks-secret')
    await axeIsClean(page)

    await dialog.getByRole('button', { name: 'Copy', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Copied', exact: true })).toBeVisible()
    await shot(page, 'webhooks-secret-copied')
    await axeIsClean(page)
  })

  test('rotated, asked about first and then shown', async ({ page }) => {
    const { slug } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    await page.goto(`/p/${slug}/settings/webhooks`)
    await page.getByRole('button', { name: 'Actions for Marketing site' }).click()
    await page.getByRole('menuitem', { name: 'Rotate secret' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Rotate the secret for “Marketing site”?')
    await expect(dialog).toContainText(
      'The current secret keeps working for 24 hours, then only the new one does.',
    )
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'webhooks-rotate-confirm')
    await axeIsClean(page)

    await dialog.getByRole('button', { name: 'Rotate secret' }).click()
    await expect(dialog.getByRole('textbox', { name: 'Secret' })).toHaveValue(/^whsec_/)
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'webhooks-rotate-revealed')
    await axeIsClean(page)
  })
})

test.describe('the test-event banner', () => {
  let receiver: Receiver

  test.beforeEach(async () => {
    receiver = await startReceiver()
  })

  test.afterEach(async () => {
    await receiver.close()
  })

  /** "Send test event" from the row menu, which is the only way to it (§10.5). */
  async function sendFromTheMenu(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Actions for Marketing site' }).click()
    await page.getByRole('menuitem', { name: 'Send test event' }).click()
  }

  test('sending, and then what the endpoint answered', async ({ page }) => {
    const { slug, id } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    await page.goto(`/p/${slug}/settings/webhooks`)

    const banner = page.getByRole('status', { name: 'Test event' })
    await stall(page, testEventFor(slug, id), { loading: banner })
    await sendFromTheMenu(page)
    await expect(banner).toContainText('Sending a test event to Marketing site…')
    await expectFitsWhenNarrow(page)
    await shot(page, 'webhooks-test-sending')
    await axeIsClean(page)

    await expect(banner).toContainText(/^Delivered — Marketing site answered 204 in \d+ ms\.$/)
    await expectFitsWhenNarrow(page)
    await shot(page, 'webhooks-test-delivered')
    await axeIsClean(page)
  })

  test('failed, with the API’s sentence and a way to the log', async ({ page }) => {
    const { slug } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    receiver.answer(503)
    await page.goto(`/p/${slug}/settings/webhooks`)
    await sendFromTheMenu(page)

    const banner = page.getByRole('status', { name: 'Test event' })
    await expect(banner).toContainText('Failed — The endpoint answered 503.')
    // Beside the live region rather than inside it: a region is announced
    // whole each time it changes, so `Banner` keeps its action out of one
    // (spec §9.4) and the sentence is what interrupts.
    await expect(page.getByRole('button', { name: 'View deliveries' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'webhooks-test-failed')
    await axeIsClean(page)
  })
})

test.describe('the deliveries sheet', () => {
  let receiver: Receiver

  test.beforeEach(async () => {
    receiver = await startReceiver()
  })

  test.afterEach(async () => {
    await receiver.close()
  })

  /** Opened the way the screen's most-read gesture opens it: the row's name. */
  async function openTheSheet(page: Page, slug: string) {
    await page.goto(`/p/${slug}/settings/webhooks`)
    await page.getByRole('button', { name: 'Marketing site', exact: true }).click()
    return page.getByRole('dialog', { name: 'Deliveries · Marketing site' })
  }

  test('loading', async ({ page }) => {
    const { slug, id } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    const loading = page.getByRole('status', { name: 'Loading deliveries' })
    await stall(page, deliveriesOf(slug, id), { loading })
    await openTheSheet(page, slug)
    await expect(loading).toBeVisible()
    // Not measured: the sheet is still sliding in behind the skeletons, and a
    // box caught mid-transition is a measurement of the animation. The wait is
    // photographed because somebody sees it; the layout is held to account in
    // the states that have stopped moving — the file's rule everywhere else.
    await shot(page, 'webhooks-deliveries-loading')
  })

  test('empty, offering the gesture that ends it', async ({ page }) => {
    const { slug } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    const sheet = await openTheSheet(page, slug)
    await expect(sheet.getByText('No deliveries yet')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Send test event' })).toBeVisible()
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'webhooks-deliveries-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page }) => {
    const { slug, id } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    await serverError(page, deliveriesOf(slug, id))
    const sheet = await openTheSheet(page, slug)
    await expect(sheet.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expect(sheet.getByRole('button', { name: 'Try again' })).toBeVisible()
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'webhooks-deliveries-error')
    await axeIsClean(page)
  })

  test('populated, filtered to nothing, and one row opened', async ({ page }) => {
    const { slug, id } = await aProjectWithWebhooks(
      page.request,
      `${receiver.url}/api/quillet/webhooks/incoming`,
    )
    // Two real attempts against a real endpoint: one the receiver accepted
    // with a body to show under "Response", one it refused.
    receiver.answer(200, '{"ok":true}')
    await sendTestEvent(page.request, slug, id)
    receiver.answer(503, 'upstream is down')
    await sendTestEvent(page.request, slug, id)

    const sheet = await openTheSheet(page, slug)
    await expect(sheet.getByText('Failed · 503')).toBeVisible()
    await expect(sheet.getByText('Delivered · 200')).toBeVisible()
    await expect(sheet.getByText('The endpoint answered 503.')).toBeVisible()
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'webhooks-deliveries-populated')
    await axeIsClean(page)

    // Empty under a filter is a different sentence from an empty log, and
    // offers the way back rather than the way in (§10.6).
    await sheet.getByLabel('Status').selectOption('delivering')
    await expect(sheet.getByText('No deliveries match')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Show all' })).toBeVisible()
    await expectBoxToFit(page, sheet)
    await shot(page, 'webhooks-deliveries-filter-empty')
    await axeIsClean(page)

    await sheet.getByRole('button', { name: 'Show all' }).click()
    const row = sheet.getByRole('group').first()
    await row.locator('summary').click()
    await expect(row.getByRole('heading', { name: 'Payload' })).toBeVisible()
    await expect(row.getByRole('heading', { name: 'Attempts' })).toBeVisible()
    await expect(row.getByRole('heading', { name: 'Response' })).toBeVisible()
    await expect(row.getByText('upstream is down')).toBeVisible()
    await expect(row.getByRole('button', { name: 'Redeliver' })).toBeVisible()
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'webhooks-deliveries-expanded')
    await axeIsClean(page)
  })
})

/**
 * The environment dialog and the button it exists for (draft-preview §7).
 *
 * Both halves of one feature: the box where a preview URL is set, and the
 * control on the editor that is dead until it has been. The disabled state is
 * the interesting one to photograph — an enabled button is a button — and it
 * carries a tooltip, which is a portal no audit of a static screen ever sees.
 */
test.describe('the environment dialog', () => {
  test('empty, and filled', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `envs-${unique()}`, name: 'Envs' })
    await page.goto(`/p/${slug}/settings/environments`)
    // `Prod`, from `prod`: a project created with no environments named gets
    // one, and its display name is derived from its key.
    await page.getByRole('button', { name: 'Edit Prod' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Edit prod' })).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'environments-edit-empty')
    await axeIsClean(page)

    await dialog.getByLabel('Website preview URL').fill('https://example.com/api/preview')
    await expectBoxToFit(page, dialog)
    await shot(page, 'environments-edit-filled')
    await axeIsClean(page)
  })

  test('refused, under the URL field', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `envs-${unique()}`, name: 'Envs' })
    await page.goto(`/p/${slug}/settings/environments`)
    await page.getByRole('button', { name: 'Edit Prod' }).click()
    const dialog = page.getByRole('dialog')
    // The API's own sentence, under the field it is about: the dashboard does
    // not guess at the address rule, because it depends on the deployment.
    await dialog.getByLabel('Website preview URL').fill('ftp://example.com/preview')
    await dialog.getByRole('button', { name: 'Save environment' }).click()
    await expect(dialog.getByText('Use an http:// or https:// URL.')).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'environments-edit-refused-url')
    await axeIsClean(page)
  })

  // Preview › On website (spec §5.3): the reason is written in the menu, under
  // the unavailable item, where a tooltip used to hold it.
  test('Preview › On website, with nowhere to preview', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/content/landing/hero`)
    await page.getByRole('main').getByRole('button', { name: 'Preview', exact: true }).click()
    const menu = page.getByRole('menu')
    const item = menu.getByRole('menuitem', { name: 'On website' })
    await expect(item).toHaveAttribute('aria-disabled', 'true')
    await expect(
      menu.getByText('Set a website preview URL in Settings › Environments.'),
    ).toBeVisible()
    await settle(menu)
    await expectBoxToFit(page, menu)
    await shot(page, 'editor-website-preview-disabled')
    await axeIsClean(page)
  })

  test('Preview › On website, ready to press', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `prevst-${unique()}`, name: 'Preview' })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Drafted' },
      title: 'Hero',
    })
    await setPreviewUrl(page.request, {
      slug,
      env: 'prod',
      previewUrl: 'http://127.0.0.1:4599/api/preview',
    })
    await page.goto(`/p/${slug}/content/landing/hero`)
    await page.getByRole('main').getByRole('button', { name: 'Preview', exact: true }).click()
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: 'On website' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await settle(menu)
    await expectBoxToFit(page, menu)
    await shot(page, 'editor-website-preview-ready')
    await axeIsClean(page)
  })
})

// --- Promotion --------------------------------------------------------------

/** The compare, the trail and one document, per environment. */
const compareIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/prod/compare`)
const promotionsIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/prod/promotions`)
const documentIn = (slug: string, env: string, key: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/${env}/documents/${key}`)

/**
 * Two environments that differ in every way §4.3 can name.
 *
 * `prod` is written and published, `staging` is a clone of it, and then three
 * edits in `staging` produce one `added`, one `changed`, one `removed` and —
 * by leaving `guides/intro` alone — one `unchanged`. A project of its own
 * because every screen below writes into it.
 */
async function aProjectToPromote(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, {
    slug: `promost-${unique()}`,
    name: 'Promotion',
    defaultLocale: 'en-US',
    locales: ['en-US'],
  })
  await putDocument(request, {
    slug,
    key: 'landing/hero',
    type: 'json',
    content: { title: 'Hello' },
    title: 'Hero',
  })
  await putDocument(request, {
    slug,
    key: 'guides/intro',
    type: 'md',
    content: '# Introduction\n\nWelcome.',
    title: 'Introduction',
  })
  await putDocument(request, {
    slug,
    key: 'notes/old',
    type: 'text',
    content: 'Something we will stop publishing.',
    title: 'An old note',
  })
  await publishDocuments(request, slug, [
    { key: 'landing/hero', locale: 'en-US' },
    { key: 'guides/intro', locale: 'en-US' },
    { key: 'notes/old', locale: 'en-US' },
  ])

  const cloned = await request.post(`/api/v1/projects/${slug}/environments`, {
    data: { key: 'staging', name: 'Staging', cloneFrom: 'prod' },
  })
  expect(cloned.ok(), `clone answered ${cloned.status()}`).toBe(true)

  await putDocument(request, {
    slug,
    env: 'staging',
    key: 'landing/hero',
    type: 'json',
    content: { title: 'Hello there', cta: 'Go now' },
    title: 'Hero',
  })
  await putDocument(request, {
    slug,
    env: 'staging',
    key: 'landing/spring',
    type: 'json',
    content: { title: 'Spring' },
    title: 'Spring',
  })
  const deleted = await request.delete(
    `/api/v1/projects/${slug}/envs/staging/documents/notes/old?locale=en-US`,
  )
  expect(deleted.ok(), `delete answered ${deleted.status()}`).toBe(true)
  return slug
}

/** Submits the setup form, whatever state the screen is in. */
async function pressCompare(page: Page): Promise<void> {
  await page
    .getByRole('form', { name: 'What to compare' })
    .getByRole('button', { name: 'Compare' })
    .click()
}

/**
 * Arrives on the screen and compares, from a fresh load.
 *
 * The load is not incidental: both bodies of a row are cached under
 * `qk.document` and a report under its own request, so a state staged with
 * `page.route` has to be reached by a page that has not asked yet.
 */
async function compareInto(page: Page, slug: string): Promise<void> {
  await page.goto(`/p/${slug}/promote`)
  await pressCompare(page)
  await expect(page.getByRole('checkbox', { name: 'landing/spring (en-US)' })).toBeVisible()
}

/** One row of the report, found by the checkbox that names it. */
function reportRow(page: Page, key: string): Locator {
  return page
    .getByRole('row')
    .filter({ has: page.getByRole('checkbox', { name: `${key} (en-US)` }) })
}

/**
 * The Promote screen in each of its states (promotion design §9.2 to §9.7).
 *
 * `promote.spec.ts` says what the screen *does* — clone, compare, promote,
 * read it back, be refused. This says what it looks like while it does it, in
 * the division of labour the rest of this file already keeps.
 */
test.describe('the promote screen', () => {
  test('before a compare, waiting for one, and refused', async ({ page }) => {
    const slug = await aProjectToPromote(page.request)
    // One matcher, reused: `page.unroute` removes a route by the identity of
    // the matcher it was registered with, so a fresh `compareIn(slug)` would
    // leave the old handler in place and every later state would be answered
    // by it.
    const compare = compareIn(slug)

    // Nothing asked for yet: the one state of this screen that is reached by
    // arriving rather than by doing anything.
    await page.goto(`/p/${slug}/promote`)
    await expect(page.getByRole('heading', { name: 'Choose what to compare' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-idle')
    await axeIsClean(page)

    // The wait: photographed, not audited, for the reason every wait in this
    // file is not.
    const loading = page.getByTestId('compare-skeleton-row').first()
    await stall(page, compare, { loading })
    await pressCompare(page)
    await expect(loading).toBeVisible()
    await shot(page, 'promote-loading')
    // Let the held request land before the route comes off: `stall` continues
    // it after the delay, and a page that has navigated away by then leaves
    // `route.continue()` with nothing to continue.
    await expect(page.getByRole('checkbox', { name: 'landing/spring (en-US)' })).toBeVisible()
    await page.unroute(compare)

    // Refused — over a fresh load, because the wait above ended in a report
    // and a second Compare over the same scope would be answered out of the
    // cache with no request to fail.
    await serverError(page, compare)
    await page.goto(`/p/${slug}/promote`)
    await pressCompare(page)
    await expect(page.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-error')
    await axeIsClean(page)
  })

  test('the report, a row diff, and the filters emptying it', async ({ page }) => {
    const slug = await aProjectToPromote(page.request)
    await compareInto(page, slug)

    // All four statuses at once: `Unchanged` is off by default, and a report
    // photographed without it would be a report missing a quarter of itself.
    await page.getByRole('button', { name: 'Unchanged' }).click()
    await expect(reportRow(page, 'notes/old')).toContainText('Removed')
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-report-populated')
    await axeIsClean(page)

    // The row diff, which is the one part of this screen that mounts a second
    // editor library behind a `lazy()` (§9.4).
    await reportRow(page, 'landing/hero').getByRole('button', { name: 'Show diff' }).click()
    const diff = page.getByRole('group', { name: /compared with/ })
    await expect(diff).toBeVisible()
    await expect(diff).toContainText('Hello there')
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-row-diff')
    await axeIsClean(page)

    // And the same row where one side does not exist: a sentence in place of
    // a pane, never an empty editor (R27).
    await reportRow(page, 'landing/hero').getByRole('button', { name: 'Show diff' }).click()
    await reportRow(page, 'landing/spring').getByRole('button', { name: 'Show diff' }).click()
    await expect(page.getByText('Nothing in prod.')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-row-diff-absent')
    await axeIsClean(page)
    await reportRow(page, 'landing/spring').getByRole('button', { name: 'Show diff' }).click()

    // Every row hidden is a different empty state from an empty report, and
    // offers the way back rather than the way in (§9.3).
    await page.getByLabel('Filter by key').fill('nothing-matches-this')
    await expect(page.getByRole('heading', { name: 'No rows match' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Show all' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-report-filtered-empty')
    await axeIsClean(page)
  })

  test('a row diff that cannot be loaded, and one deleted since the compare', async ({ page }) => {
    const slug = await aProjectToPromote(page.request)
    const sourceBody = documentIn(slug, 'staging', 'landing/hero')
    const targetBody = documentIn(slug, 'prod', 'landing/hero')
    const openHeroDiff = () =>
      reportRow(page, 'landing/hero').getByRole('button', { name: 'Show diff' }).click()

    // The wait inside a row, which is a wait like any other: photographed only.
    const loading = page.getByRole('status', { name: 'Loading both versions…' })
    await stall(page, sourceBody, { loading })
    await compareInto(page, slug)
    await openHeroDiff()
    await expect(loading).toBeVisible()
    await shot(page, 'promote-row-diff-loading')
    // As above: the held request is continued after the delay, so it is waited
    // out rather than navigated away from.
    await expect(loading).toBeHidden()
    await page.unroute(sourceBody)

    // Each state below arrives on a fresh load, because both bodies are cached
    // under `qk.document` once a row has been opened and a second open would
    // never ask again.
    await serverError(page, targetBody)
    await compareInto(page, slug)
    await openHeroDiff()
    await expect(page.getByText('Could not load this document.')).toBeVisible()
    await expect(reportRow(page, 'landing/hero')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-row-diff-error')
    await axeIsClean(page)
    await page.unroute(targetBody)

    // A 404 on a side the report said was there is a report that has gone out
    // of date, and no number of retries changes that answer (§9.4).
    await page.route(targetBody, (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'not_found', message: 'No such document.' }),
      }),
    )
    await compareInto(page, slug)
    await openHeroDiff()
    await expect(
      page.getByText('This document has changed since you compared; compare again.'),
    ).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-row-diff-stale')
    await axeIsClean(page)
  })

  test('nothing to compare', async ({ page }) => {
    // Two environments with nothing in either: the empty state that is about
    // the scope rather than about the filters.
    const slug = await createProject(page.request, {
      slug: `promoe-${unique()}`,
      name: 'Empty',
      defaultLocale: 'en-US',
      locales: ['en-US'],
    })
    await createEnvironment(page.request, slug, 'staging', 'Staging')
    await page.goto(`/p/${slug}/promote`)
    await page
      .getByRole('form', { name: 'What to compare' })
      .getByRole('button', { name: 'Compare' })
      .click()
    await expect(page.getByRole('heading', { name: 'Nothing to compare' })).toBeVisible()
    await expect(
      page.getByText('Neither staging nor prod has documents in these folders.'),
    ).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-report-empty')
    await axeIsClean(page)
  })

  test('the confirmation, both ways, and the result list', async ({ page }) => {
    const slug = await aProjectToPromote(page.request)
    await compareInto(page, slug)

    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Select all added' }).click()
    await page.getByRole('button', { name: 'Promote 1 document' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('New drafts are created in prod; nothing is published.')
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'promote-confirm-drafts')
    await axeIsClean(page)

    // The same dialog with the checkbox on, which changes both the last
    // sentence and the button (§9.5).
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await page.getByRole('checkbox', { name: 'Publish after promoting' }).click()
    await page.getByRole('button', { name: 'Promote 1 document' }).click()
    await expect(dialog).toContainText(
      'They are published in prod as soon as the promotion finishes.',
    )
    await expect(dialog.getByRole('button', { name: 'Promote and publish' })).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'promote-confirm-publish')
    await axeIsClean(page)

    await dialog.getByRole('button', { name: 'Promote and publish' }).click()
    const results = page.getByRole('list', { name: 'Promoted 1 document into prod.' })
    await expect(results).toContainText('Created')
    await expect(results.getByText('Published')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-results')
    await axeIsClean(page)
  })

  test('recent promotions: empty, waiting, refused, and a record opened', async ({ page }) => {
    const slug = await aProjectToPromote(page.request)
    // One matcher for the reason the compare has one: `unroute` matches by
    // identity, and a second `promotionsIn(slug)` would leave the 500 in place
    // for the populated state below.
    const promotions = promotionsIn(slug)

    // Nothing has been promoted into `prod` yet, and the panel is open by
    // default — so this is the state somebody meets first.
    await page.goto(`/p/${slug}/promote`)
    await expect(page.getByRole('heading', { name: 'No promotions yet' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-recent-empty')
    await axeIsClean(page)

    const panel = page.getByRole('region', { name: 'Recent promotions into Prod' })
    const waiting = panel.getByRole('status', { name: 'Loading the recent promotions' })
    await stall(page, promotions, { loading: waiting })
    await page.goto(`/p/${slug}/promote`)
    await expect(waiting).toBeVisible()
    await shot(page, 'promote-recent-loading')
    await expect(waiting).toBeHidden()
    await page.unroute(promotions)

    await serverError(page, promotions)
    await page.goto(`/p/${slug}/promote`)
    await expect(panel.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-recent-error')
    await axeIsClean(page)
    await page.unroute(promotions)

    // And the populated panel, over a promotion this test really made.
    await compareInto(page, slug)
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Select all changed' }).click()
    await page.getByRole('button', { name: 'Promote 1 document' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Promote', exact: true }).click()
    await expect(page.getByRole('list', { name: 'Promoted 1 document into prod.' })).toBeVisible()

    await expect(panel.getByText('1 changed')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-recent-populated')
    await axeIsClean(page)

    // One record's entries, in the sheet §9.7 opens them in.
    await panel.getByRole('listitem').first().getByRole('button').click()
    const sheet = page.getByRole('dialog', { name: 'Recent promotions into Prod' })
    await expect(sheet.getByText('landing/hero (en-US)')).toBeVisible()
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'promote-record-sheet')
    await axeIsClean(page)
  })
})

/**
 * The dialog that starts an environment as a copy of another (§9.8).
 *
 * Its own describe rather than a state of the environments panel, because it
 * is a form with a pending state long enough to photograph: the request copies
 * every published document in the source and the dialog says so while it does.
 */
test.describe('the clone dialog', () => {
  test('empty, filled, and refused under the key', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `clone-${unique()}`, name: 'Clone' })
    await createEnvironment(page.request, slug, 'staging', 'Staging')
    await page.goto(`/p/${slug}/settings/environments`)

    await page.getByRole('button', { name: 'Clone Prod' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Clone prod' })).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'clone-dialog-empty')
    await axeIsClean(page)

    await dialog.getByLabel('Key').fill('preview')
    await dialog.getByLabel('Name').fill('Preview')
    await dialog.getByRole('checkbox', { name: 'Include unpublished drafts' }).click()
    await expectBoxToFit(page, dialog)
    await shot(page, 'clone-dialog-filled')
    await axeIsClean(page)

    // The API's own sentence, under the field it names: a key somebody else
    // already took is the refusal §9.8 is about, and it reaches the browser
    // because `CloneService.keyIsTaken` checks for it before anything is
    // copied — the unique index behind that check is only the backstop for
    // two clones racing on one key, which is what `global-setup.ts` emptying
    // the database instead of dropping it now keeps in place for this test.
    await dialog.getByLabel('Key').fill('staging')
    await dialog.getByRole('button', { name: 'Clone environment' }).click()
    await expect(
      dialog.getByText('This project already has an environment with that key.'),
    ).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'clone-dialog-refused')
    await axeIsClean(page)
  })
})

// --- Data lakes -------------------------------------------------------------

const lakeListing = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/prod/documents`)
const lakeDocument = (slug: string, name: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/prod/documents/_lakes/${name}`)
const lakeFields = (slug: string, name: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/prod/lakes/${name}/fields`)
/** The whole environment's listing, unprefixed — the one the Add copies picker reads. */
const rootListing = (slug: string) => (url: URL) =>
  lakeListing(slug)(url) && !url.searchParams.has('prefix')

/** One lake's page, waited for through its field table. */
async function openLake(page: Page, slug: string, name: string, query = ''): Promise<Locator> {
  await page.goto(`/p/${slug}/lakes/${name}${query}`)
  const table = page.getByRole('table', { name: 'Fields' })
  await expect(table).toBeVisible()
  return table
}

test.describe('the data lakes list', () => {
  test('loading', async ({ page, seed }) => {
    const loading = page.getByRole('status', { name: 'Loading data lakes' })
    await stall(page, lakeListing(seed.full), { loading })
    await page.goto(`/p/${seed.full}/lakes`)
    await expect(loading).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-loading')
  })

  test('empty', async ({ page, seed }) => {
    await page.goto(`/p/${seed.empty}/lakes`)
    await expect(page.getByText('No data lakes yet')).toBeVisible()
    // The empty state carries the one door, and the header offers none.
    await expect(page.getByRole('main').getByRole('button', { name: 'New data lake' })).toHaveCount(
      1,
    )
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, lakeListing(seed.full))
    await page.goto(`/p/${seed.full}/lakes`)
    const main = page.getByRole('main')
    await expect(main.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expect(main.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-error')
    await axeIsClean(page)
  })

  test('populated', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/lakes`)
    const row = page.getByRole('table', { name: 'Data lakes' }).getByRole('row', {
      name: /^checkout-errors/,
    })
    await expect(row.getByRole('link', { name: 'checkout-errors' })).toBeVisible()
    await expect(row).toContainText('Checkout errors')
    await expect(row).toContainText('Unpublished changes')
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-populated')
    await axeIsClean(page)
  })
})

test('the new-data-lake dialog, empty and refused', async ({ page }) => {
  const slug = await seedLakeProject(page.request)
  await page.goto(`/p/${slug}/lakes`)
  await page.getByRole('button', { name: 'New data lake' }).click()
  const dialog = page.getByRole('dialog', { name: 'New data lake' })
  await expect(dialog.getByLabel('Name')).toBeVisible()
  await settle(dialog)
  await expectBoxToFit(page, dialog)
  await shot(page, 'lakes-new-empty')
  await axeIsClean(page)

  // A name the environment already holds, refused under the field it is about.
  await dialog.getByLabel('Name').fill('checkout-errors')
  await dialog.getByRole('button', { name: 'Create data lake' }).click()
  await expect(
    dialog.getByText('A data lake with this name already exists in this environment.'),
  ).toBeVisible()
  await expect(dialog.getByLabel('Name')).toHaveAttribute('aria-invalid', 'true')
  await settle(dialog)
  await expectBoxToFit(page, dialog)
  await shot(page, 'lakes-new-refused')
  await axeIsClean(page)
})

test.describe('a data lake', () => {
  test('loading', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    const loading = page.getByRole('status', { name: 'Loading the data lake' })
    await stall(page, lakeDocument(slug, 'checkout-errors'), { loading })
    await page.goto(`/p/${slug}/lakes/checkout-errors`)
    await expect(loading).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-loading')
  })

  test('error', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await serverError(page, lakeFields(slug, 'checkout-errors'))
    const table = await openLake(page, slug, 'checkout-errors')
    // The paths come from the lake itself, so a failed fields read still
    // draws every one of them, in path order; only the columns it describes
    // are missing.
    const paths = table.getByRole('textbox', { name: /^Path for / })
    await expect(paths).toHaveCount(4)
    for (const [i, [key, path]] of [
      ['errors/card-declined', 'cardDeclined'],
      ['common/done', 'done'],
      ['errors/expired', 'expired'],
      ['errors/retry', 'retry'],
    ].entries()) {
      await expect(paths.nth(i)).toHaveAccessibleName(`Path for ${key}`)
      await expect(paths.nth(i)).toHaveValue(path)
    }
    const card = page.getByRole('main').getByRole('alert')
    await expect(card).toContainText(SERVER_ERROR.message)
    await expect(page.getByRole('main').getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-error')
    await axeIsClean(page)
  })

  test('not found', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/lakes/nope`)
    await expect(
      page.getByText('There is no data lake called nope in this environment.'),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to Data lakes' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-not-found')
    await axeIsClean(page)
  })

  test('empty', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await putDocument(page.request, { slug, key: '_lakes/onboarding', type: 'json', content: {} })
    await page.goto(`/p/${slug}/lakes/onboarding`)
    await expect(page.getByText('No copies in this data lake yet')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add copies' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-empty')
    await axeIsClean(page)
  })

  test('every row removed, unsaved', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    const table = await openLake(page, slug, 'checkout-errors')
    for (const name of ['done', 'cardDeclined', 'expired', 'retry']) {
      await table.getByRole('button', { name: `Actions for ${name}` }).click()
      await page.getByRole('menuitem', { name: 'Remove field' }).click()
    }
    // Not the onboarding state: the lake has fields saved, and Save is the
    // way to empty it.
    await expect(
      page.getByText('No fields left. Save to empty this data lake, or add copies.'),
    ).toBeVisible()
    await expect(page.getByText('No copies in this data lake yet')).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-all-removed')
    await axeIsClean(page)
  })

  test('populated in uk-UA', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    const table = await openLake(page, slug, 'checkout-errors', '?locale=uk-UA')
    await expect(table.getByRole('columnheader', { name: 'Value (uk-UA)' })).toBeVisible()

    const row = (key: string) =>
      table.getByRole('row').filter({ has: page.getByRole('link', { name: key, exact: true }) })
    const done = row('common/done')
    await expect(done).toContainText('Готово')
    // The visible pair, and the words that stand in for it.
    const marks = done.getByRole('list', { name: 'Translations of done' })
    await expect(marks.getByText('uk-UA ✓', { exact: true })).toBeVisible()
    await expect(marks.getByRole('listitem', { name: 'uk-UA: published' })).toBeVisible()
    await expect(marks.getByRole('listitem', { name: 'de-DE: inherited from en-US' })).toBeVisible()

    // And the three other kinds of row: a value inherited from the default
    // locale, a copy that does not exist, and one with nothing published.
    const declined = row('errors/card-declined')
    await expect(declined).toContainText('Card declined')
    await expect(declined).toContainText('inherited from en-US')
    const expired = row('errors/expired')
    await expect(expired).toContainText('Missing')
    const retry = row('errors/retry')
    await expect(retry).toContainText('not published')

    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-populated-uk')
    await axeIsClean(page)
  })

  test('an invalid path, unsaved', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    const table = await openLake(page, slug, 'checkout-errors')
    const path = table.getByRole('textbox', { name: 'Path for common/done' })
    await path.fill('bad..path')
    await expect(path).toHaveAttribute('aria-invalid', 'true')
    await expect(path).toHaveAccessibleDescription(
      'Use letters, numbers, - and _ between the dots — errors.card-declined.',
    )
    await expect(
      page.getByRole('button', { name: 'Save', exact: true }),
    ).toHaveAccessibleDescription('Fix the paths first')
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-invalid-name')
    await axeIsClean(page)
  })

  test('nested, sorted by path', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await seedNestedLake(page.request, slug)
    const table = await openLake(page, slug, 'site')
    // Stored as errors.card-declined, done, general.buttons.add; drawn by path.
    const paths = table.getByRole('textbox', { name: /^Path for / })
    await expect(paths).toHaveCount(3)
    for (const [i, path] of ['done', 'errors.card-declined', 'general.buttons.add'].entries()) {
      await expect(paths.nth(i)).toHaveValue(path)
    }
    await expect(table.getByRole('list', { name: 'Translations of done' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-nested')
    await axeIsClean(page)
  })

  test('a copy and a group, unsaved', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await seedNestedLake(page.request, slug)
    const table = await openLake(page, slug, 'site')
    const copyRow = table.getByRole('textbox', { name: 'Path for common/done' })
    await copyRow.fill('errors')
    const inside = table.getByRole('textbox', { name: 'Path for errors/card-declined' })
    // Both rows, each naming the other path.
    await expect(copyRow).toHaveAttribute('aria-invalid', 'true')
    await expect(copyRow).toHaveAccessibleDescription(
      '"errors.card-declined" is inside this path, so it is a group. A path is a copy or a group, not both.',
    )
    await expect(inside).toHaveAttribute('aria-invalid', 'true')
    await expect(inside).toHaveAccessibleDescription(
      'This is inside "errors", which is already a copy. A path is a copy or a group, not both.',
    )
    await expect(
      page.getByRole('button', { name: 'Save', exact: true }),
    ).toHaveAccessibleDescription('Fix the paths first')
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-path-clash')
    await axeIsClean(page)
  })

  test('conflict', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    const table = await openLake(page, slug, 'checkout-errors')
    await table.getByRole('textbox', { name: 'Path for common/done' }).fill('doneLabel')

    // Somebody else's save, behind the page's back.
    await putDocument(page.request, {
      slug,
      key: '_lakes/checkout-errors',
      type: 'json',
      title: 'Checkout errors',
      content: { done: { $ref: 'common/done' } },
      message: 'Theirs',
    })
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('This data lake moved on')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-conflict')
    await axeIsClean(page)

    await page.getByRole('button', { name: 'Compare and resolve' }).click()
    const comparison = page.getByRole('region', { name: 'Resolve the conflict' })
    await expect(comparison.getByRole('heading', { name: 'Latest saved' })).toBeVisible()
    await expect(comparison.getByRole('heading', { name: 'Your edits' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-lake-conflict-compare')
    await settle(comparison)
    await axeIsClean(page)
  })

  test('the history sheet', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await openLake(page, slug, 'checkout-errors')
    await page.getByRole('button', { name: 'History' }).click()
    const sheet = page.getByRole('dialog', { name: 'History' })
    // Two saves: the one that added retry, and the published one under it.
    await expect(sheet.getByText('Added retry')).toBeVisible()
    await expect(sheet.getByText('Created', { exact: true })).toBeVisible()
    await settle(sheet)
    await expectBoxToFit(page, sheet)
    await shot(page, 'lakes-lake-history')
    await axeIsClean(page)
  })
})

test.describe('adding copies', () => {
  test('the picker, with two picks named', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await openLake(page, slug, 'checkout-errors')
    await page.getByRole('button', { name: 'Add copies' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add copies' })
    const copies = dialog.getByRole('group', { name: 'Copies' })
    await copies.getByRole('checkbox', { name: /common\/done/ }).click()
    await copies.getByRole('checkbox', { name: /errors\/retry/ }).click()
    // Both copies are in the lake already, but under 1.4.0 names: neither
    // path their keys give is in the lake yet, so each is taken as it is.
    await expect(dialog.getByRole('textbox', { name: 'Path for common/done' })).toHaveValue(
      'common.done',
    )
    await expect(dialog.getByRole('textbox', { name: 'Path for errors/retry' })).toHaveValue(
      'errors.retry',
    )
    await expect(dialog.getByRole('button', { name: 'Add 2 copies' })).toBeEnabled()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'lakes-add-copies-picked')
    await axeIsClean(page)
  })

  test('a folder added', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await seedNestedLake(page.request, slug)
    await openLake(page, slug, 'site')
    await page.getByRole('button', { name: 'Add copies' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add copies' })
    await dialog.getByLabel('Add a folder').selectOption({ label: 'general/buttons/ (3)' })
    await dialog.getByRole('button', { name: 'Add folder' }).click()
    // general/buttons/add is in the lake already, so the other two come in.
    await expect(dialog.getByRole('status')).toHaveText(
      'Added 2 copies from general/buttons/. 1 already in this data lake was skipped.',
    )
    await expect(
      dialog.getByRole('textbox', { name: 'Path for general/buttons/cancel' }),
    ).toHaveValue('general.buttons.cancel')
    await expect(
      dialog.getByRole('textbox', { name: 'Path for general/buttons/dialog/close' }),
    ).toHaveValue('general.buttons.dialog.close')
    await expect(dialog.getByRole('textbox', { name: /^Path for / })).toHaveCount(2)
    await expect(dialog.getByRole('button', { name: 'Add 2 copies' })).toBeEnabled()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'lakes-add-folder')
    await axeIsClean(page)
  })

  test('no match', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await openLake(page, slug, 'checkout-errors')
    await page.getByRole('button', { name: 'Add copies' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add copies' })
    await dialog.getByLabel('Search copies').fill('zzz')
    await expect(dialog.getByText('No copies match.')).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'lakes-add-copies-no-match')
    await axeIsClean(page)
  })

  test('loading', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    const loading = page.getByRole('status', { name: 'Loading copies' })
    await stall(page, rootListing(slug), { ms: 4000, loading })
    await openLake(page, slug, 'checkout-errors')
    await page.getByRole('button', { name: 'Add copies' }).click()
    await expect(loading).toBeVisible()
    // Measured as the other dialog states are: it is drawn over the page.
    const dialog = page.getByRole('dialog', { name: 'Add copies' })
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'lakes-add-copies-loading')
  })
})

test('the publish confirmation, naming the fields that will be empty', async ({ page }) => {
  const slug = await seedLakeProject(page.request)
  await openLake(page, slug, 'checkout-errors')
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Publish this data lake?' })
  await expect(dialog.getByText('2 fields will be empty in some or all locales:')).toBeVisible()
  await expect(dialog.getByText('expired — errors/expired, no such copy')).toBeVisible()
  await expect(
    dialog.getByText('retry — errors/retry, not published in en-US, the default locale'),
  ).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Publish' })).toBeEnabled()
  await settle(dialog)
  await expectBoxToFit(page, dialog)
  await shot(page, 'lakes-publish-confirm')
  await axeIsClean(page)
})

test('the delete confirmation for a data lake', async ({ page }) => {
  const slug = await seedLakeProject(page.request)
  await openLake(page, slug, 'checkout-errors')
  await page.getByRole('button', { name: 'Data lake actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete data lake' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete this data lake?' })
  await expect(dialog.getByText('_lakes/checkout-errors')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Delete data lake' })).toBeEnabled()
  await settle(dialog)
  await expectBoxToFit(page, dialog)
  await shot(page, 'lakes-delete-confirm')
  await axeIsClean(page)
})

test('the edit-title dialog for a data lake', async ({ page }) => {
  const slug = await seedLakeProject(page.request)
  await openLake(page, slug, 'checkout-errors')
  await page.getByRole('button', { name: 'Data lake actions' }).click()
  await page.getByRole('menuitem', { name: 'Edit title' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit title' })
  await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('Checkout errors')
  await expect(dialog.getByRole('button', { name: 'Save title' })).toBeEnabled()
  await settle(dialog)
  await expectBoxToFit(page, dialog)
  await shot(page, 'lakes-edit-title')
  await axeIsClean(page)
})

test('the data lake actions menu with Edit title held back by a field edit', async ({ page }) => {
  const slug = await seedLakeProject(page.request)
  const table = await openLake(page, slug, 'checkout-errors')
  await table.getByRole('textbox', { name: 'Path for common/done' }).fill('finished')
  await page.getByRole('button', { name: 'Data lake actions' }).click()
  const menu = page.getByRole('menu')
  const item = menu.getByRole('menuitem', { name: 'Edit title' })
  await expect(item).toHaveAttribute('aria-disabled', 'true')
  await expect(menu.getByText('Save or discard your field changes first.')).toBeVisible()
  await settle(menu)
  await shot(page, 'lakes-actions-title-held')
  await axeIsClean(page)
})

test.describe('a copy in data lakes', () => {
  test('the Used by card with its lake', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/content/common/done`)
    const usedBy = page.getByRole('region', { name: 'Used by' })
    const inLakes = usedBy.getByRole('region', { name: 'In data lakes' })
    await expect(inLakes.getByRole('link', { name: 'checkout-errors' })).toBeVisible()
    await expect(inLakes.getByText('as done', { exact: true })).toBeVisible()
    await expect(inLakes.getByRole('button', { name: 'Add to data lake' })).toBeEnabled()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-copy-used-by')
    await axeIsClean(page)
  })

  test('the Used by card on a copy in no data lake', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await putDocument(page.request, {
      slug,
      key: 'common/cancel',
      type: 'text',
      title: 'Cancel button',
      content: 'Cancel',
    })
    await page.goto(`/p/${slug}/content/common/cancel`)
    const usedBy = page.getByRole('region', { name: 'Used by' })
    await expect(usedBy.getByText('Not in any data lake.')).toBeVisible()
    await expect(usedBy.getByRole('button', { name: 'Add to data lake' })).toBeEnabled()
    await expectFitsWhenNarrow(page)
    await shot(page, 'lakes-copy-used-by-none')
    await axeIsClean(page)
  })

  test('Add to data lake, filled and added', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/content/common/done`)
    await page
      .getByRole('region', { name: 'Used by' })
      .getByRole('button', { name: 'Add to data lake' })
      .click()
    const dialog = page.getByRole('dialog', { name: 'Add to data lake' })
    await expect(dialog.getByRole('combobox', { name: 'Data lake' })).toHaveValue('checkout-errors')
    // Already there as `done`, which the path from its key is not, and the
    // dialog says so.
    await expect(dialog.getByLabel('Path')).toHaveValue('common.done')
    await expect(dialog.getByText(/^Already in this data lake as done\./)).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'lakes-add-to-lake-filled')
    await axeIsClean(page)

    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(
      dialog.getByText(
        'Added to checkout-errors as common.done. The data lake has to be published before sites get it.',
      ),
    ).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'Open checkout-errors' })).toBeVisible()
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'lakes-add-to-lake-added')
    await axeIsClean(page)
  })

  test('the delete refused, naming the lake', async ({ page }) => {
    const slug = await seedLakeProject(page.request)
    await page.goto(`/p/${slug}/content/common/done`)
    // The card has asked who holds this copy, so the row's menu already knows.
    await expect(
      page.getByRole('region', { name: 'In data lakes' }).getByRole('link', {
        name: 'checkout-errors',
      }),
    ).toBeVisible()
    const remove = (await openRowMenu(page, 'done')).getByRole('menuitem', {
      name: 'Delete (Del)',
    })
    await expect(remove).toHaveAttribute('aria-disabled', 'true')
    await expect(remove).toHaveAttribute('aria-description', 'In 1 data lake')
    await remove.click({ force: true })
    const refusal = page.getByRole('dialog')
    await expect(refusal.getByRole('alert')).toContainText(
      'This copy is in the data lake checkout-errors. Remove it from that data lake first.',
    )
    await settle(refusal)
    await expectBoxToFit(page, refusal)
    await shot(page, 'lakes-copy-delete-refused')
    await axeIsClean(page)
  })
})
