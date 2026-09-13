import AxeBuilder from '@axe-core/playwright'
import {
  createProject,
  expect,
  pathIs,
  putDocument,
  SERVER_ERROR,
  serverError,
  settle,
  shot,
  signIn,
  test,
  unique,
} from './helpers'
import type { APIRequestContext } from '@playwright/test'
import { bindLandingSchema } from './seeders'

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

const typesIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/main/types`)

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
  await expect(hero).toContainText('v1 · draft ahead')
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
    await page.getByRole('button', { name: '1 instance' }).click()

    const sheet = page.getByRole('dialog', { name: 'Instances of Hero' })
    await expect(sheet).toBeVisible()
    // Labelled by the component's preview field, with the key under it.
    const row = sheet.getByRole('link', { name: 'Hello' })
    await expect(row).toBeVisible()
    await expect(sheet).toContainText('landing/hero')
    await expect(sheet).toContainText('en-US')
    // The document satisfies the component, so the verdict is a word.
    await expect(sheet).toContainText('Valid')
    await shot(page, 'components-instances')

    await row.click()
    await expect(page).toHaveURL(new RegExp(`/p/${slug}/docs/landing/hero`))
  })

  test('say so on the row when there are none', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/components`)
    const table = page.getByRole('table', { name: 'Components' })

    await expect(table.getByRole('row', { name: /^cta/ })).toContainText('No instances')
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
    expect(file.suggestedFilename()).toBe(`quillet-${seed.full}-main.d.ts`)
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
    await page.getByRole('button', { name: 'New component' }).click()

    const dialog = page.getByRole('dialog', { name: 'New component' })
    await expect(dialog).toBeVisible()
    const name = dialog.getByLabel('Name')

    // The grammar, said while the person is still looking at the box.
    await name.fill('FAQ')
    await dialog.getByRole('button', { name: 'Create component' }).click()
    await expect(dialog).toContainText('Use lowercase letters, digits and dashes')

    // And the reserved name the generated module already uses (§8.7).
    await name.fill('link')
    await dialog.getByRole('button', { name: 'Create component' }).click()
    await expect(dialog).toContainText('`link` is reserved for the generated types.')

    // And the one it accepts, which is written and opened on the builder.
    await name.fill('faq')
    await dialog.getByRole('button', { name: 'Create component' }).click()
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

    await expect(page).toHaveURL(new RegExp(`/p/${slug}/docs/first-hero`))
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
test('the sheet and the dialog are clean too', async ({ page }) => {
  // With a row in the list: the empty sheet is the half with nothing in it.
  const slug = await aProjectWithHeroInForce(page.request)
  await page.goto(`/p/${slug}/components`)

  await page.getByRole('button', { name: '1 instance' }).click()
  const sheet = page.getByRole('dialog', { name: 'Instances of Hero' })
  await expect(sheet).toBeVisible()
  // Once it has finished sliding in: axe reads computed colour, and anything
  // mid-animation is measured half-blended into what is behind it.
  await settle(sheet)
  const listed = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(listed.violations, JSON.stringify(listed.violations, null, 2)).toEqual([])

  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'New component' }).click()
  const dialog = page.getByRole('dialog', { name: 'New component' })
  await expect(dialog).toBeVisible()
  // With a refusal on screen: the message under the Name box is the one thing
  // in this dialog drawn in the destructive colour, and an audit without it
  // would be an audit of the half that is only ever black on white.
  await dialog.getByLabel('Name').fill('Hero')
  await dialog.getByRole('button', { name: 'Create component' }).click()
  await expect(dialog).toContainText('Use lowercase letters, digits and dashes')
  await settle(dialog)
  const written = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(written.violations, JSON.stringify(written.violations, null, 2)).toEqual([])
})
