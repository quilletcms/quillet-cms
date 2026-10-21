import AxeBuilder from '@axe-core/playwright'
import {
  addBlock,
  chooseNewComponent,
  createDeliveryKey,
  createProject,
  expect,
  expectPublished,
  expectStatus,
  fieldRow,
  openComponent,
  pathIs,
  publishDocuments,
  putDocument,
  readDelivery,
  SERVER_ERROR,
  serverError,
  settle,
  shot,
  signIn,
  test,
  typeIntoComponent,
  unique,
  uploadAsset,
} from './helpers'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { bindLandingSchema, seedComponents } from './seeders'

/**
 * What the Components library is *for* (§6.1): the components an environment
 * holds, the instances made from each, the types file it generates, and the
 * dialog that writes a new one.
 *
 * All four driven through the page rather than through the API, because all
 * four are a gesture — a sheet that has to open, a download the browser has to
 * be handed, a name typed into a dialog — and none is proven by the endpoint
 * answering. The screen's own four states are photographed next door in
 * `component-states.spec.ts`, which is where every state of every screen this
 * work added lives.
 */

test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

const typesIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/prod/types`)

test('links each component to the builder, and keeps the old address working', async ({
  page,
  seed,
}) => {
  // The address this page used to have: every link into it is one somebody
  // already has, and it keeps its environment on the way.
  await page.goto(`/p/${seed.full}/schemas`)
  await expect(page).toHaveURL(new RegExp(`/p/${seed.full}/components$`))

  const table = page.getByRole('table', { name: 'Components' })
  // Titleless in the seed, so the name is what the row is called.
  await expect(table.getByRole('link', { name: 'hero' })).toHaveAttribute(
    'href',
    new RegExp(`/p/${seed.full}/components/hero`),
  )
  // Three properties on the draft, and a live version under it.
  const hero = table.getByRole('row', { name: /^hero/ })
  await expect(hero).toContainText('3 fields')
  await expect(hero).toContainText('Changed')
})

/**
 * A component with a document in force for it, on a project of this file's own.
 *
 * The worker's seed holds the component and the document and binds nothing — a
 * folder default changes what every document under it is, for every spec on
 * the worker — so the row with an instance in it is arranged here, by the one
 * file that reads it.
 */
async function aProjectWithHeroInForce(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `inforce-${unique()}`, name: 'In force' })
  await putDocument(request, {
    slug,
    key: '_schemas/hero',
    type: 'json',
    content: {
      type: 'object',
      title: 'Hero',
      properties: { title: { type: 'string' } },
      required: ['title'],
      'x-quillet': { preview: 'title' },
    },
  })
  await bindLandingSchema(request, slug)
  await putDocument(request, {
    slug,
    key: 'landing/hero',
    type: 'json',
    content: { title: 'Hello' },
    title: 'Hero',
  })
  return slug
}

test.describe('the instances of one component', () => {
  test('are listed with what is wrong with each, and link into the editor', async ({ page }) => {
    const slug = await aProjectWithHeroInForce(page.request)
    await page.goto(`/p/${slug}/components`)
    // A link now, to the component's own Instances tab: a place with an
    // address rather than a sheet that is dismissed.
    await page.getByRole('link', { name: '1 instance' }).click()
    await expect(page).toHaveURL(/tab=instances/)

    const panel = page.getByRole('tabpanel', { name: /Instances/ })
    await expect(panel).toBeVisible()
    // Labelled by the component's preview field, with the key under it.
    const row = panel.getByRole('link', { name: 'Hello' })
    await expect(row).toBeVisible()
    await expect(panel).toContainText('landing/hero')
    await expect(panel).toContainText('en-US')
    // The document satisfies the component, so the verdict is a word.
    await expect(panel).toContainText('Valid')
    await shot(page, 'components-instances')

    await row.click()
    await expect(page).toHaveURL(new RegExp(`/p/${slug}/content/landing/hero`))
  })

  test('are a way in even when there are none', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/components`)
    const table = page.getByRole('table', { name: 'Components' })
    const row = table.getByRole('row', { name: /^cta/ })
    await expect(row).toContainText('Not used yet')

    // The dead end this closes: the one moment somebody goes looking for
    // instances is when they have none and wonder why.
    await row.getByRole('link', { name: 'Not used yet' }).click()
    await expect(page).toHaveURL(/tab=instances/)
    await expect(page.getByRole('tabpanel', { name: /Instances/ })).toContainText(
      'No instances yet',
    )
  })
})

test.describe('the generated types', () => {
  test('are handed to the browser as a file', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/components`)

    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download types' }).click()
    // Where the file belongs, said where somebody about to download it looks.
    await expect(page.getByRole('menu')).toContainText(
      'Saved as quillet/types.d.ts in your repository.',
    )
    await page.getByRole('menuitem', { name: 'Download published types' }).click()

    const file = await download
    expect(file.suggestedFilename()).toBe(`quillet-${seed.full}-prod.d.ts`)
  })

  test('report a failure on the page rather than saving an error', async ({ page, seed }) => {
    await serverError(page, typesIn(seed.full))
    await page.goto(`/p/${seed.full}/components`)

    await page.getByRole('button', { name: 'Download types' }).click()
    await page.getByRole('menuitem', { name: 'Download draft types' }).click()

    await expect(page.getByRole('alert')).toContainText(SERVER_ERROR.message)
  })
})

/**
 * A project of its own for the one test here that *writes*.
 *
 * The worker's seed is shared and read-only: a component written into it is a
 * component every other spec assigned to that worker then sees — and
 * `component-states.spec.ts` counts the icons in exactly that tree, so the two
 * files would pass or fail on which of them Playwright happened to run first.
 * One component, so the page opens with its table and its header buttons rather
 * than the empty state.
 */
async function aProjectWithOneComponent(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `components-${unique()}`, name: 'Components' })
  await putDocument(request, {
    slug,
    key: '_schemas/hero',
    type: 'json',
    content: { type: 'object', properties: { title: { type: 'string' } } },
  })
  return slug
}

test.describe('writing a new component', () => {
  test('refuses a name the API would, and writes the one it accepts', async ({ page }) => {
    const slug = await aProjectWithOneComponent(page.request)
    await page.goto(`/p/${slug}/components`)
    await chooseNewComponent(page)
    await expect(page).toHaveURL(new RegExp(`/p/${slug}/components/new`))

    const name = page.getByLabel('Name')
    const save = page.getByRole('button', { name: 'Save', exact: true })

    // The grammar, said while the person is still looking at the box.
    await name.fill('FAQ')
    await expect(page.getByText('Use lowercase letters, digits and dashes')).toBeVisible()
    await expect(save).toHaveAttribute('aria-disabled', 'true')

    // And the reserved name the generated module already uses (§8.7).
    await name.fill('link')
    await expect(page.getByText('`link` is reserved for the generated types.')).toBeVisible()
    await expect(save).toHaveAttribute('aria-disabled', 'true')

    // And the name this environment already holds, which is the one that
    // matters most here: `PUT` is an upsert and a create has no precondition
    // to send, so a Save that went through would replace `hero`'s own schema
    // with this empty one. Against the real API, which upserts exactly so.
    await name.fill('hero')
    await expect(page.getByText('A component with this name already exists')).toBeVisible()
    await expect(save).toHaveAttribute('aria-disabled', 'true')
    // Forced, because `aria-disabled` is not `disabled`: the button is
    // reachable and explains itself (§9.4), and what has to hold is that
    // pressing it does nothing at all.
    await save.click({ force: true })
    await expect(page).toHaveURL(new RegExp(`/p/${slug}/components/new`))
    const kept = await page.request.get(
      `/api/v1/projects/${slug}/envs/prod/documents/_schemas%2Fhero?locale=en-US`,
    )
    expect(
      ((await kept.json()) as { content: { properties: unknown } }).content.properties,
    ).toEqual({ title: { type: 'string' } })

    // And the one it accepts, which is written and opened on the builder.
    await name.fill('faq')
    await save.click()
    await expect(page).toHaveURL(new RegExp(`/p/${slug}/components/faq`))
  })
})

test.describe('what a row can be done to', () => {
  test('an instance is seeded from the component and opens as a form', async ({ page }) => {
    const slug = await aProjectWithOneComponent(page.request)
    await page.goto(`/p/${slug}/components`)
    await page.getByRole('button', { name: 'Actions for hero' }).click()
    await page.getByRole('menuitem', { name: 'New instance' }).click()

    const dialog = page.getByRole('dialog', { name: 'New instance of hero' })
    // Pre-filled from the component's own name, slugified.
    await expect(dialog.getByLabel('Key')).toHaveValue('hero')
    await dialog.getByLabel('Key').fill('first-hero')
    await dialog.getByLabel('Title').fill('First hero')
    await dialog.getByRole('button', { name: 'Create instance' }).click()

    await expect(page).toHaveURL(new RegExp(`/p/${slug}/content/first-hero`))
    // The document has a component in force, so the editor opens on its form
    // rather than on the text — which is the point of seeding it at all.
    await expect(page.getByRole('textbox', { name: 'title', exact: true })).toBeVisible()
  })

  test('a copy is a draft of its own, and says so before it is made', async ({ page }) => {
    const slug = await aProjectWithOneComponent(page.request)
    await page.goto(`/p/${slug}/components`)
    await page.getByRole('button', { name: 'Actions for hero' }).click()
    await page.getByRole('menuitem', { name: 'Duplicate' }).click()

    const dialog = page.getByRole('dialog', { name: 'Duplicate hero' })
    await expect(dialog.getByLabel('Name')).toHaveValue('hero-copy')
    await expect(dialog).toContainText('The copy has no published version and no instances.')
    await dialog.getByRole('button', { name: 'Duplicate component' }).click()

    await expect(page).toHaveURL(new RegExp(`/p/${slug}/components/hero-copy`))
  })

  test('a component with an instance says so instead of offering a delete', async ({ page }) => {
    const slug = await aProjectWithHeroInForce(page.request)
    await page.goto(`/p/${slug}/components`)
    await page.getByRole('button', { name: 'Actions for Hero' }).click()

    const remove = page.getByRole('menuitem', { name: 'Delete' })
    // Reachable and explaining itself, rather than a control that cannot be
    // reached and never says why it is there.
    await expect(remove).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByRole('menu')).toContainText('Used by 1 instance')
  })

  test('an unused component is deleted after the confirmation names it', async ({ page }) => {
    const slug = await aProjectWithOneComponent(page.request)
    await page.goto(`/p/${slug}/components`)
    await page.getByRole('button', { name: 'Actions for hero' }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()

    const dialog = page.getByRole('dialog', { name: 'Delete this component?' })
    await expect(dialog).toContainText('_schemas/hero')
    await dialog.getByRole('button', { name: 'Delete component' }).click()

    await expect(page.getByText('No components yet')).toBeVisible()
  })
})

/**
 * The one accessibility check that belongs beside this screen rather than in
 * `a11y.spec.ts`: what a sheet and a dialog do to a page is not visible on the
 * page they open over, and neither is audited by walking the addresses.
 */
test('the instances tab and the dialog are clean too', async ({ page }) => {
  // With a row in the list: an empty panel is the half with nothing in it.
  const slug = await aProjectWithHeroInForce(page.request)
  await page.goto(`/p/${slug}/components`)

  await page.getByRole('link', { name: '1 instance' }).click()
  const sheet = page.getByRole('tabpanel', { name: /Instances/ })
  await expect(sheet).toBeVisible()
  // Once it has settled: axe reads computed colour, and anything mid-animation
  // is measured half-blended into what is behind it.
  await settle(sheet)
  const listed = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(listed.violations, JSON.stringify(listed.violations, null, 2)).toEqual([])

  // Back to the library: the instances are a page of their own now rather
  // than a sheet over the table, so the row menu is not on screen there.
  await page.goto(`/p/${slug}/components`)
  // The New component dialog this used to audit is gone — the door is the
  // builder route now — so the dialog audited here is Duplicate, which asks
  // for a name under the same rules and draws the same refusal.
  await page.getByRole('button', { name: 'Actions for Hero' }).click()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  const dialog = page.getByRole('dialog', { name: 'Duplicate Hero' })
  await expect(dialog).toBeVisible()
  // With a refusal on screen: the message under the Name box is the one thing
  // in this dialog drawn in the destructive colour, and an audit without it
  // would be an audit of the half that is only ever black on white.
  await dialog.getByLabel('Name').fill('Hero')
  await dialog.getByRole('button', { name: 'Duplicate component' }).click()
  await expect(dialog).toContainText('Use lowercase letters, digits and dashes')
  await settle(dialog)
  const written = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(written.violations, JSON.stringify(written.violations, null, 2)).toEqual([])
})

/**
 * What the builder and the composition rules are *for* (design §3–§6).
 *
 * Driven through the screen rather than through the API, because every one of
 * these is a gesture — a field added and moved, a tab that refuses itself, a
 * block chosen from a menu, a restore — and none is proven by the endpoint
 * answering. The screens' four states are photographed next door in
 * `component-states.spec.ts`.
 *
 * Every test below creates a project of its own. The worker's shared seed is
 * read-only, and a component written into it is a component every other spec
 * assigned to that worker then sees — `component-states.spec.ts` counts icons
 * in exactly that tree.
 */

/**
 * The builder's own JSON tab, parsed — for a component short enough to read.
 *
 * CodeMirror draws the lines that are on screen and no others, so the DOM holds
 * a *window* onto the document rather than the document: a body past about
 * thirty lines comes back truncated and parses as nothing. So the whole-body
 * equality is made on the one component that fits, and the two longer ones are
 * compared against what the API stored — which is the same draft serialised by
 * the same emitter — with the JSON tab held to showing it.
 */
async function emittedSchema(page: Page): Promise<unknown> {
  const editor = await openJsonTab(page)
  const text = (await editor.textContent()) ?? ''
  return JSON.parse(text)
}

/** The JSON tab, with its editor holding something. */
async function openJsonTab(page: Page): Promise<Locator> {
  await page.getByRole('tab', { name: 'JSON' }).click()
  const editor = page.getByRole('textbox', { name: 'Component' })
  // Not merely on screen: CodeMirror mounts empty and is handed the document a
  // tick later, and an editor that has arrived without its text is an empty
  // string to parse rather than a schema.
  await expect(editor).toContainText('"type"')
  return editor
}

/** The body the API stored for one component, which is what the CLI pulls. */
async function savedSchema(
  request: APIRequestContext,
  slug: string,
  name: string,
): Promise<unknown> {
  const response = await request.get(
    `/api/v1/projects/${slug}/envs/prod/documents/_schemas/${name}?locale=en-US`,
  )
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { content: unknown }).content
}

/** Opens the builder on a component that did not exist, through §3.1's route. */
async function newComponent(page: Page, slug: string, name: string): Promise<void> {
  await page.goto(`/p/${slug}/components`)
  await chooseNewComponent(page)
  await page.getByLabel('Name').fill(name)
  // The first save is the create, and it lands on the component's own address.
  // Exact: a field's settings carry their own `Save <field>` buttons since
  // `8414c5a`, and "Save" matches those by substring.
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/components/${name}`))
  // The saved component's own builder, and not the new-component screen it
  // replaces: both draw a Title box and Add field, and under load a title
  // typed into the one on its way out was lost with it. Only a saved
  // component has a status to show.
  await expectStatus(page, 'Draft')
  // The Add field button rather than the list it fills: a component with no
  // fields draws an `<ol>` with nothing in it, and a box with no height is not
  // something Playwright — or anybody — can see.
  await expect(page.getByRole('button', { name: 'Add field' })).toBeVisible()
}

/** Appends a field and names it; the new row opens with its Name box focused. */
async function addField(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Add field' }).first().click()
  await page.getByLabel('Name').last().fill(name)
  const row = fieldRow(page, name)
  await expect(row).toBeVisible()
  return row
}

/** Saves the open component and waits for the word that says it landed. */
async function saveComponent(page: Page): Promise<void> {
  // Exact: a field's settings carry their own `Save <field>` buttons since
  // `8414c5a`, and "Save" matches those by substring.
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
}

test('builds §4.4’s three components through the form, and the JSON tab shows the emission', async ({
  page,
}) => {
  // Three components, each saved and published before the next one points at
  // it: the API refuses to publish a component whose bare `$ref`s are not live.
  test.slow()
  const slug = await createProject(page.request, { slug: `builder-${unique()}`, name: 'Builder' })

  // --- cta: a label and a link -------------------------------------------
  await newComponent(page, slug, 'cta')
  await page.getByLabel('Title').fill('CTA')
  await addField(page, 'label')
  await fieldRow(page, 'label').getByRole('checkbox', { name: 'Required' }).check()
  const link = await addField(page, 'link')
  await link.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Link', exact: true }).click()
  await fieldRow(page, 'link').getByRole('checkbox', { name: 'Required' }).check()
  await page.getByRole('combobox', { name: 'Preview field' }).click()
  await page.getByRole('option', { name: 'label', exact: true }).click()
  await saveComponent(page)

  // Exactly §3.5's emission, keyword for keyword, read out of the tab itself —
  // which is the contract the CLI pulls and the API stores, not a rendering.
  expect(await emittedSchema(page)).toEqual({
    type: 'object',
    title: 'CTA',
    properties: {
      label: { type: 'string' },
      link: { type: 'object', 'x-quillet': { widget: 'link' } },
    },
    required: ['label', 'link'],
    additionalProperties: false,
    'x-quillet': { preview: 'label', order: ['label', 'link'] },
  })
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Publish this document?' })
    .getByRole('button', { name: 'Publish' })
    .click()
  await expectPublished(page)

  // --- hero: a headline, an image, the embedded cta, and a shared field ---
  await newComponent(page, slug, 'hero')
  await page.getByLabel('Title').fill('Hero')
  await addField(page, 'headline')
  await fieldRow(page, 'headline').getByRole('checkbox', { name: 'Required' }).check()

  const image = await addField(page, 'image')
  await image.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Image', exact: true }).click()
  await fieldRow(page, 'image').getByLabel('Accept').fill('image/*')
  await fieldRow(page, 'image').getByRole('button', { name: 'Add type' }).click()

  const embedded = await addField(page, 'cta')
  await embedded.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Component', exact: true }).click()
  await fieldRow(page, 'cta').getByRole('combobox', { name: 'Target' }).click()
  await page.getByRole('option', { name: /^CTA/ }).click()

  // Shared across locales, which is the flag §5 is about: off, not absent.
  const sku = await addField(page, 'sku')
  await sku.getByRole('checkbox', { name: 'Translatable' }).uncheck()

  await page.getByRole('combobox', { name: 'Preview field' }).click()
  await page.getByRole('option', { name: 'headline', exact: true }).click()
  await saveComponent(page)

  const heroTab = await openJsonTab(page)
  await expect(heroTab).toContainText('"$ref": "cta"')
  expect(await savedSchema(page.request, slug, 'hero')).toEqual({
    type: 'object',
    title: 'Hero',
    properties: {
      headline: { type: 'string' },
      image: { type: 'object', 'x-quillet': { widget: 'image', accept: ['image/*'] } },
      // The one shape with no `x-quillet` at all: a Component field emits a
      // bare reference, which is why the builder offers it no Label or Help.
      cta: { $ref: 'cta' },
      sku: { type: 'string', 'x-quillet': { translatable: false } },
    },
    required: ['headline'],
    additionalProperties: false,
    'x-quillet': { preview: 'headline', order: ['headline', 'image', 'cta', 'sku'] },
  })
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Publish this document?' })
    .getByRole('button', { name: 'Publish' })
    .click()
  await expectPublished(page)

  // --- page: a title and a block list of the other two --------------------
  await newComponent(page, slug, 'page')
  await page.getByLabel('Title').fill('Page')
  await addField(page, 'title')
  await fieldRow(page, 'title').getByRole('checkbox', { name: 'Required' }).check()

  const sections = await addField(page, 'sections')
  await sections.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Block list', exact: true }).click()
  for (const allowed of [/^Hero/, /^CTA/]) {
    await fieldRow(page, 'sections').getByRole('combobox', { name: 'Allowed components' }).click()
    await page.getByRole('option', { name: allowed }).click()
  }
  await fieldRow(page, 'sections').getByLabel('Maximum items').fill('20')

  const audience = await addField(page, 'audience')
  await audience.getByRole('checkbox', { name: 'Translatable' }).uncheck()

  await page.getByRole('combobox', { name: 'Preview field' }).click()
  await page.getByRole('option', { name: 'title', exact: true }).click()
  await saveComponent(page)

  const pageTab = await openJsonTab(page)
  await expect(pageTab).toContainText('"oneOf"')
  expect(await savedSchema(page.request, slug, 'page')).toEqual({
    type: 'object',
    title: 'Page',
    properties: {
      title: { type: 'string' },
      sections: {
        type: 'array',
        items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
        maxItems: 20,
      },
      audience: { type: 'string', 'x-quillet': { translatable: false } },
    },
    required: ['title'],
    additionalProperties: false,
    'x-quillet': { preview: 'title', order: ['title', 'sections', 'audience'] },
  })
  await shot(page, 'builder-page')
})

test('a keyboard reorder survives the save and the reload', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `order-${unique()}`, name: 'Order' })
  await seedComponents(page.request, slug)
  await openComponent(page, slug, 'hero')

  // Exact, because "Remove image" contains "Move image": the row's two
  // buttons would otherwise both answer to the handle's name.
  await fieldRow(page, 'image').getByRole('button', { name: 'Move image', exact: true }).focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.getByText('image moved to position 1 of 4.')).toBeVisible()
  await saveComponent(page)

  // The regression §2.2 exists for: `contentHash` canonicalises by sorted key,
  // so an order in key position would hash equal to the head and the save
  // would be a no-op. Reloaded, the order has to be the one that was set.
  await page.reload()
  const rows = page.getByRole('list', { name: 'Fields' }).getByRole('listitem')
  await expect(rows.first()).toHaveAccessibleName(/^image, /)
})

test('a hand-edited keyword closes the builder tab and says which one', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `keyword-${unique()}`, name: 'Keyword' })
  await seedComponents(page.request, slug)
  await openComponent(page, slug, 'hero')

  await page.getByRole('tab', { name: 'JSON' }).click()
  await typeIntoComponent(
    page,
    '{"type":"object","title":"Hero","properties":{"headline":{"type":"string","examples":["Hi"]}}}',
  )

  const builder = page.getByRole('tab', { name: 'Builder' })
  await expect(builder).toHaveAttribute('aria-disabled', 'true')
  await expect(
    page.getByText(
      'This component uses `examples` on `headline`, which the builder has no control for. Edit it as JSON.',
    ),
  ).toBeVisible()
  await shot(page, 'builder-json-only')
})

test('refuses a component that would contain itself, under the target', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `cycle-${unique()}`, name: 'Cycle' })
  await seedComponents(page.request, slug)
  await openComponent(page, slug, 'hero')

  const row = await addField(page, 'self')
  await row.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Component', exact: true }).click()
  // The picker excludes this component, so a cycle has to be made through
  // another one: `page` embeds `hero`, so `hero` embedding `page` closes it.
  await fieldRow(page, 'self').getByRole('combobox', { name: 'Target' }).click()
  await page.getByRole('option', { name: /^Page/ }).click()

  const refused = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.status() === 422,
  )
  // Exact: a field's settings carry their own `Save <field>` buttons since
  // `8414c5a`, and "Save" matches those by substring.
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await refused

  // Under the control the cycle was made with, not in a banner over the page:
  // the API files it at `content.properties.self.$ref`, which is the Target.
  // The second name is the component the edge points at rather than the field
  // it was made on — `page` is what closes the loop, whatever the row is called.
  await expect(
    fieldRow(page, 'self').getByText('`hero` would contain itself through `page`.'),
  ).toBeVisible()
})

/**
 * A project holding §4.4's library, a file, a document to link at and a folder
 * bound to `page`.
 *
 * `landing/intro` is not decoration: the New instance dialog builds its folder
 * list out of the folders the environment's *documents* make, and an `_index`
 * is not a document — so a folder holding nothing but its own settings row is
 * not yet a folder anybody can pick.
 */
async function aProjectReadyForAPage(request: APIRequestContext): Promise<{
  slug: string
  asset: string
}> {
  const slug = await createProject(request, { slug: `blocks-${unique()}`, name: 'Blocks' })
  await seedComponents(request, slug)
  await bindLandingSchema(request, slug, 'page')
  const asset = await uploadAsset(request, slug, 'one.png')
  await putDocument(request, { slug, key: 'support/contact', type: 'json', content: {} })
  await publishDocuments(request, slug, [{ key: 'support/contact', locale: 'en-US' }])
  await putDocument(request, {
    slug,
    key: 'landing/intro',
    type: 'json',
    content: { title: 'Intro' },
    title: 'Intro',
  })
  return { slug, asset }
}

test('makes a page out of two blocks, publishes it, and delivery answers §4.4’s shape', async ({
  page,
  request,
}) => {
  test.slow()
  const { slug, asset } = await aProjectReadyForAPage(page.request)

  await page.goto(`/p/${slug}/components`)
  await page
    .getByRole('row', { name: /^Page/ })
    .getByRole('button', { name: 'Actions for Page' })
    .click()
  await page.getByRole('menuitem', { name: 'New instance' }).click()
  const dialog = page.getByRole('dialog', { name: 'New instance of Page' })
  await dialog.getByRole('combobox', { name: 'Folder' }).click()
  await page.getByRole('option', { name: 'landing/', exact: true }).click()
  await dialog.getByLabel('Key').fill('spring')
  await dialog.getByRole('button', { name: 'Create instance' }).click()
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/content/landing/spring`))

  await page.getByRole('textbox', { name: 'title', exact: true }).fill('Spring sale')
  // Shared across locales (§5): written here because here is the only place it
  // can be written, which is what the translation below is about.
  await page.getByRole('textbox', { name: 'audience', exact: true }).fill('Everyone')

  const hero = await addBlock(page, 'Hero')
  await hero.getByRole('textbox', { name: 'headline', exact: true }).fill('Everything is 20% off')
  await hero.getByRole('button', { name: 'Choose an image' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose an image' })
  await picker.getByRole('option', { name: 'one.png' }).click()
  await picker.getByRole('button', { name: 'Choose', exact: true }).click()
  await expect(picker).toBeHidden()
  // The embedded component's own fields, inline and under its own name: nothing
  // is referenced and nothing is fetched (§4.1).
  const cta = hero.getByRole('group', { name: 'cta', exact: true })
  await cta.getByRole('textbox', { name: 'label', exact: true }).fill('Shop now')
  await cta.getByRole('textbox', { name: 'Address' }).fill('https://shop.example/sale')

  const second = await addBlock(page, 'CTA')
  await second.getByRole('textbox', { name: 'label', exact: true }).fill('Questions?')
  await second.getByRole('radio', { name: 'A document in this project' }).check()
  await second.getByRole('combobox', { name: 'Document' }).click()
  await page.getByRole('option', { name: /support\/contact/ }).click()

  // Exact: a field's settings carry their own `Save <field>` buttons since
  // `8414c5a`, and "Save" matches those by substring.
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Publish this document?' })
    .getByRole('button', { name: 'Publish' })
    .click()
  await expectPublished(page)
  await shot(page, 'instance-blocks')

  const key = await createDeliveryKey(page.request, slug)
  const delivered = await readDelivery(request, key, slug, 'landing/spring')
  const sections = delivered.content.sections as Record<string, unknown>[]
  expect(sections[0]).toMatchObject({
    _component: 'hero',
    headline: 'Everything is 20% off',
    // Inlined, as file storage §6.2 says — the stored body holds `$asset`.
    image: { id: asset, mime: 'image/png' },
    cta: { label: 'Shop now', link: { href: 'https://shop.example/sale' } },
  })
  expect(sections[1]).toMatchObject({
    _component: 'cta',
    label: 'Questions?',
    // A link's `ref` stays a key (§8.4): the site routes with it.
    link: { ref: 'support/contact' },
  })
  expect(delivered._meta.assets).toContainEqual({ path: 'sections.0.image', id: asset })
  // Empty, and that is the assertion: a link is in the document's own `refs[]`
  // for the delete guard, and is never one of the references delivery inlines.
  expect(delivered._meta.refs).toEqual([])
})

test('a shared field is hidden on a translation and served from the default locale', async ({
  page,
  request,
}) => {
  test.slow()
  const { slug, asset } = await aProjectReadyForAPage(page.request)
  // Written through the API: this test is about the *translation*, and §4.4's
  // body is what `components.spec.ts` builds through the form next door.
  await putDocument(page.request, {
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
          image: { $asset: asset },
          sku: 'SP-1',
          cta: { label: 'Shop now', link: { href: 'https://shop.example/sale' } },
        },
      ],
    },
  })
  await publishDocuments(page.request, slug, [{ key: 'landing/spring', locale: 'en-US' }])

  await page.goto(`/p/${slug}/content/landing/spring?locale=de-DE`)
  await page.getByRole('button', { name: 'Start the de-DE translation' }).click()
  await page.getByRole('textbox', { name: 'title', exact: true }).fill('Frühjahrsangebot')

  // `page.audience` is shared, so on a translation there is no control for it
  // and no inherited row either — what stands in its place is one sentence.
  await expect(page.getByRole('textbox', { name: 'audience', exact: true })).toHaveCount(0)
  await expect(page.getByText('Shared across locales.')).toBeVisible()

  // Inside a block list the flag is inert, because v1 merges an array whole:
  // `hero.sku` is shared and is still drawn here, on the translation's own
  // block, because the translation owns the whole array or none of it.
  const hero = await addBlock(page, 'Hero')
  await expect(hero.getByRole('textbox', { name: 'sku', exact: true })).toBeVisible()
  await hero.getByRole('textbox', { name: 'headline', exact: true }).fill('Alles 20 % günstiger')

  // Exact: a field's settings carry their own `Save <field>` buttons since
  // `8414c5a`, and "Save" matches those by substring.
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Publish this document?' })
    .getByRole('button', { name: 'Publish' })
    .click()
  await expectPublished(page)

  const key = await createDeliveryKey(page.request, slug)
  const delivered = await readDelivery(request, key, slug, 'landing/spring', 'de-DE')
  expect(delivered.content.title).toBe('Frühjahrsangebot')
  // Served from `en-US` — and *not* listed as a fallback, which is the whole
  // difference between a shared field and an untranslated one (§5).
  expect(delivered.content.audience).toBe('Everyone')
  expect(delivered._meta.fallbacks).not.toContain('audience')
})

test('Versions says what changed and restores an old body as a new draft', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `versions-${unique()}`, name: 'Versions' })
  await seedComponents(page.request, slug)
  // Three versions of one component, each a version because each body differs:
  // a save equal to the head is a no-op rather than an empty version.
  const headline = { type: 'string' }
  const base = {
    type: 'object',
    title: 'Card',
    additionalProperties: false,
    required: ['headline'],
  }
  await putDocument(page.request, {
    slug,
    key: '_schemas/card',
    type: 'json',
    content: {
      ...base,
      properties: { headline },
      'x-quillet': { preview: 'headline', order: ['headline'] },
    },
  })
  await putDocument(page.request, {
    slug,
    key: '_schemas/card',
    type: 'json',
    content: {
      ...base,
      properties: { headline, blurb: { type: 'string' } },
      'x-quillet': { preview: 'headline', order: ['headline', 'blurb'] },
    },
    message: 'Added a blurb',
  })
  await putDocument(page.request, {
    slug,
    key: '_schemas/card',
    type: 'json',
    content: {
      ...base,
      properties: { headline, blurb: { type: 'string' }, cta: { $ref: 'cta' } },
      'x-quillet': { preview: 'headline', order: ['headline', 'blurb', 'cta'] },
    },
    message: 'Added a call to action',
  })

  await page.goto(`/p/${slug}/components`)
  await page
    .getByRole('row', { name: /^Card/ })
    .getByRole('button', { name: 'Actions for Card' })
    .click()
  await page.getByRole('menuitem', { name: 'Versions' }).click()

  const sheet = page.getByRole('dialog', { name: 'Versions of Card' })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'What changed in v3' }).click()
  // The sentence is drawn rather than written: §6.7's backticks are a `<code>`
  // and its bold is a `<strong>`, so the assertion is on the words.
  const changed = sheet.getByRole('group', { name: 'What changed in v3' })
  await expect(changed).toContainText('Added')
  await expect(changed).toContainText('cta')
  await expect(changed).toContainText('(Component: cta)')
  await shot(page, 'component-versions')

  // A restore appends rather than rewinds: v2's body arrives as v4, and the
  // sheet closes onto the builder holding it.
  await sheet
    .getByRole('listitem', { name: 'v2' })
    .getByRole('button', { name: 'Restore as new draft' })
    .click()
  await expect(sheet).toBeHidden()
  // Never published, so the bar's pill says Draft, and its tooltip the
  // version the restore made (dashboard redesign §5.5).
  await expectStatus(page, 'Draft', 'Version 4')
  // The old body is a *version*, not a rewind: the history says where it came
  // from, and v3 is still there above it.
  await page.getByRole('main').getByRole('button', { name: 'Versions' }).click()
  await expect(sheet.getByRole('listitem', { name: 'v4' })).toContainText('Restored v2')
  await expect(sheet.getByRole('listitem', { name: 'v3' })).toBeVisible()
})

test('Delete is refused while a component is embedded, and allowed once it is not', async ({
  page,
}) => {
  const slug = await createProject(page.request, { slug: `delete-${unique()}`, name: 'Delete' })
  await seedComponents(page.request, slug)
  await page.goto(`/p/${slug}/components`)

  await page
    .getByRole('row', { name: /^Hero/ })
    .getByRole('button', { name: 'Actions for Hero' })
    .click()
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await expect(page.getByRole('menu')).toContainText('Embedded by Page')
  await page.keyboard.press('Escape')

  // Delete `page` first, then `hero` is free.
  await page
    .getByRole('row', { name: /^Page/ })
    .getByRole('button', { name: 'Actions for Page' })
    .click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete component' }).click()
  await expect(page.getByRole('row', { name: /^Page/ })).toHaveCount(0)

  await page
    .getByRole('row', { name: /^Hero/ })
    .getByRole('button', { name: 'Actions for Hero' })
    .click()
  await expect(page.getByRole('menuitem', { name: 'Delete' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  )
})

test('a singleton has one instance, and no way to make another', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `single-${unique()}`, name: 'Single' })
  await seedComponents(page.request, slug)
  await page.goto(`/p/${slug}/components`)

  const row = page.getByRole('row', { name: /^Settings/ })
  // The link rather than the words: a phone's stacked line repeats them.
  await expect(row.getByRole('link', { name: 'Singleton · not created yet' })).toBeVisible()
  await row.getByRole('button', { name: 'Actions for Settings' }).click()
  await expect(page.getByRole('menuitem', { name: 'New instance' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Open instance' }).click()

  await expect(page).toHaveURL(new RegExp(`/p/${slug}/content/_singletons/settings`))
  // Where the Schema select would be: there is nothing to choose, because the
  // key is the binding and the API refuses a `schema` on it (§6.6).
  await expect(page.getByText('This is the one instance of the Settings component.')).toBeVisible()
  await page.getByRole('textbox', { name: 'siteName', exact: true }).fill('Acme')
  // Exact: a field's settings carry their own `Save <field>` buttons since
  // `8414c5a`, and "Save" matches those by substring.
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  await page.goto(`/p/${slug}/components`)
  await expect(row.getByRole('link', { name: 'Singleton' })).toBeVisible()
})

test('an instance is made from Content, without a trip to the library', async ({ page, seed }) => {
  test.slow()
  await page.goto(`/p/${seed.full}/content`)

  // The kind first, then the form that suits it.
  await page.getByRole('button', { name: 'New' }).click()
  await page.getByRole('menuitem', { name: 'Component instance' }).click()
  const dialog = page.getByRole('dialog', { name: 'New component instance' })
  await expect(dialog).toBeVisible()

  await dialog.getByRole('combobox', { name: 'Component' }).click()
  await page.getByRole('option', { name: 'Hero' }).click()
  const key = dialog.getByLabel('Key')
  await key.fill('from-content')
  await settle(dialog)
  await axeIsCleanHere(page)
  await dialog.getByRole('button', { name: 'Create instance' }).click()

  // Straight into the editor, on a body already seeded from the component —
  // which is what stops the API refusing `{}` for a required field.
  await expect(page).toHaveURL(new RegExp(`/p/${seed.full}/content/from-content`))
  await expect(page.getByRole('tab', { name: 'Form' })).toBeVisible()
})

/** The audit this file holds every new screen to (spec §9.4). */
async function axeIsCleanHere(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}
