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
 * What the Schemas page is *for* (spec §6): the report a check produces, the
 * types file the environment generates, and the dialog that writes a new
 * schema.
 *
 * All three driven through the page rather than through the API, because all
 * three are a gesture — a sheet that has to open, a download the browser has to
 * be handed, a body typed into an editor — and none is proven by the endpoint
 * answering. The screen's own four states are photographed next door in
 * `component-states.spec.ts`, which is where every state of every screen this
 * work added lives.
 */

test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

const typesIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/main/types`)

test('opens a schema in the ordinary document editor', async ({ page, seed }) => {
  await page.goto(`/p/${seed.full}/schemas`)
  await page.getByRole('link', { name: 'hero' }).click()

  await expect(page).toHaveURL(new RegExp(`/p/${seed.full}/docs/_schemas/hero`))
  await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText(
    '"properties"',
  )
})

/**
 * A schema with a document in force for it, on a project of this file's own.
 *
 * The worker's seed holds the schema and the document and binds nothing — a
 * folder default changes what every document under it is, for every spec on
 * the worker — so the report with a row in it is arranged here, by the one
 * file that reads it.
 */
async function aProjectWithHeroInForce(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `inforce-${unique()}`, name: 'In force' })
  await putDocument(request, {
    slug,
    key: '_schemas/hero',
    type: 'json',
    content: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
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

test.describe('validating every document a schema is in force for', () => {
  test('reports each one in a sheet, with a way to go and fix it', async ({ page }) => {
    const slug = await aProjectWithHeroInForce(page.request)
    await page.goto(`/p/${slug}/schemas`)
    await page.getByRole('button', { name: 'Validate all hero documents' }).click()

    const results = page.getByRole('dialog', { name: 'Validation results' })
    await expect(results).toBeVisible()
    const row = results.getByRole('link', { name: `landing/hero (en-US)` })
    await expect(row).toBeVisible()
    // The document satisfies the schema, so the report is clean.
    await expect(results).toContainText('Valid')
    await shot(page, 'schemas-validate')

    await row.click()
    await expect(page).toHaveURL(new RegExp(`/p/${slug}/docs/landing/hero`))
  })

  test('says so when nothing is bound to the schema', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/schemas`)
    await page.getByRole('button', { name: 'Validate all cta documents' }).click()

    await expect(page.getByText('No documents use this schema')).toBeVisible()
  })
})

test.describe('the generated types', () => {
  test('are handed to the browser as a file', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/schemas`)

    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download types' }).click()
    await page.getByRole('menuitem', { name: 'Download published types' }).click()

    const file = await download
    expect(file.suggestedFilename()).toBe(`quillet-${seed.full}-main.d.ts`)
  })

  test('report a failure on the page rather than saving an error', async ({ page, seed }) => {
    await serverError(page, typesIn(seed.full))
    await page.goto(`/p/${seed.full}/schemas`)

    await page.getByRole('button', { name: 'Download types' }).click()
    await page.getByRole('menuitem', { name: 'Download draft types' }).click()

    await expect(page.getByRole('alert')).toContainText(SERVER_ERROR.message)
  })
})

/**
 * A project of its own for the one test here that *writes*.
 *
 * The worker's seed is shared and read-only: a schema written into it is a
 * schema every other spec assigned to that worker then sees — and
 * `component-states.spec.ts` counts the icons in exactly that tree, so the two
 * files would pass or fail on which of them Playwright happened to run first.
 * One schema, so the page opens with its table and its header buttons rather
 * than the empty state.
 */
async function aProjectWithOneSchema(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `schemas-${unique()}`, name: 'Schemas' })
  await putDocument(request, {
    slug,
    key: '_schemas/hero',
    type: 'json',
    content: { type: 'object', properties: { title: { type: 'string' } } },
  })
  return slug
}

test.describe('writing a new schema', () => {
  test('starts from a minimal schema, refuses one that is not, and opens what it made', async ({
    page,
  }) => {
    const slug = await aProjectWithOneSchema(page.request)
    await page.goto(`/p/${slug}/schemas`)
    await page.getByRole('button', { name: 'New schema' }).click()

    const dialog = page.getByRole('dialog', { name: 'New schema' })
    await expect(dialog).toBeVisible()
    const editor = dialog.getByRole('textbox', { name: 'Schema' })
    await expect(editor).toContainText('"additionalProperties": false')

    // A body that is not a schema is marked, and cannot be sent.
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('{"type": "objekt"}')
    await expect(dialog.getByLabel('Problems')).toContainText('type')
    await expect(dialog.getByRole('button', { name: 'Create schema' })).toBeDisabled()

    // And a mistake *inside* the schema, which is the one the meta-schema only
    // reaches through `$dynamicRef` — the keyword the validator does not
    // implement, and the reason the vendored documents are rewritten before
    // they are used. A root-only check passes this body.
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('{"type": "object", "properties": {"a": {"type": "strng"}}}')
    await expect(dialog.getByLabel('Problems')).toContainText('properties.a.type')
    // And marked in the text as well as listed under it: the editor is 16rem
    // tall and the path is somewhere in the middle of what is being typed.
    await expect(dialog.locator('.cm-lintRange').first()).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Create schema' })).toBeDisabled()

    // And once it is one again, it is written and opened.
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('{"type": "object", "properties": {}}')
    await dialog.getByLabel('Name').fill('faq')
    await dialog.getByRole('button', { name: 'Create schema' }).click()

    await expect(page).toHaveURL(new RegExp(`/p/${slug}/docs/_schemas/faq`))
  })
})

/**
 * The one accessibility check that belongs beside this screen rather than in
 * `a11y.spec.ts`: what a sheet and a dialog do to a page is not visible on the
 * page they open over, and neither is audited by walking the addresses.
 */
test('the sheet and the dialog are clean too', async ({ page }) => {
  // With a row in the report: the empty sheet is the half with nothing in it.
  const slug = await aProjectWithHeroInForce(page.request)
  await page.goto(`/p/${slug}/schemas`)

  await page.getByRole('button', { name: 'Validate all hero documents' }).click()
  const results = page.getByRole('dialog', { name: 'Validation results' })
  await expect(results).toBeVisible()
  // Once it has finished sliding in: axe reads computed colour, and anything
  // mid-animation is measured half-blended into what is behind it.
  await settle(results)
  const sheet = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(sheet.violations, JSON.stringify(sheet.violations, null, 2)).toEqual([])

  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'New schema' }).click()
  const editor = page.getByRole('textbox', { name: 'Schema' })
  await expect(editor).toBeVisible()
  // With the problem list on screen: it is the one thing in the dialog drawn in
  // the destructive colour, and an audit of the dialog without it would be an
  // audit of the half that is only ever black on white.
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('{"type": "objekt"}')
  await expect(page.getByLabel('Problems')).toBeVisible()
  await settle(page.getByRole('dialog', { name: 'New schema' }))
  const dialog = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(dialog.violations, JSON.stringify(dialog.violations, null, 2)).toEqual([])
})
