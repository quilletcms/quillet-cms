import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import {
  expect,
  expectToFit,
  pathIs,
  SERVER_ERROR,
  serverError,
  shot,
  signIn,
  stall,
  test,
} from './helpers'

/**
 * The Schemas page (spec §6) in each of the four states of §9.2, at both widths.
 *
 * Built like `states.spec.ts`: **loading** and **error** are moments, produced
 * with `page.route` against the screen's own query, and **empty** and
 * **populated** are data — the two real projects `helpers.ts` seeds, one with
 * two schemas on it and one created a moment ago and never touched.
 *
 * The rest of the file is what the table is *for*: the report a check produces,
 * and the types file the environment generates. Both are driven through the
 * page rather than through the API, because both are a gesture — a sheet that
 * has to open and a download the browser has to be handed — and neither is
 * proven by the endpoint answering.
 */

test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

const schemasIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/main/schemas`)
const typesIn = (slug: string) => pathIs(`/api/v1/projects/${slug}/envs/main/types`)

/** What every populated screen owes the narrow width: no sideways scrollbar. */
async function expectFitsWhenNarrow(page: Page): Promise<void> {
  if (test.info().project.name === 'narrow') await expectToFit(page)
}

test.describe('the schemas page', () => {
  test('loading', async ({ page, seed }) => {
    await stall(page, schemasIn(seed.full))
    await page.goto(`/p/${seed.full}/schemas`)
    await expect(page.getByRole('status', { name: 'Loading schemas' })).toBeVisible()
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
    await shot(page, 'schemas-empty')
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, schemasIn(seed.full))
    await page.goto(`/p/${seed.full}/schemas`)
    const alert = page.getByRole('alert')
    await expect(alert).toContainText(SERVER_ERROR.message)
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible()
    await shot(page, 'schemas-error')
  })

  test('populated', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/schemas`)
    const table = page.getByRole('table', { name: 'Schemas' })

    // Published once and edited since: a draft over a live version, in force
    // for the one document `landing/` hands it to.
    const hero = table.getByRole('row', { name: /^hero/ })
    await expect(hero.getByRole('link', { name: 'hero' })).toBeVisible()
    await expect(hero).toContainText('v2')
    await expect(hero).toContainText('v1')

    // And one nobody has published, which says so rather than showing a dash.
    await expect(table.getByRole('row', { name: /^cta/ })).toContainText('Not published')

    await expectFitsWhenNarrow(page)
    await shot(page, 'schemas-populated')
  })

  test('opens a schema in the ordinary document editor', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/schemas`)
    await page.getByRole('link', { name: 'hero' }).click()

    await expect(page).toHaveURL(new RegExp(`/p/${seed.full}/docs/_schemas/hero`))
    await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText(
      '"properties"',
    )
  })
})

test.describe('validating every document a schema is in force for', () => {
  test('reports each one in a sheet, with a way to go and fix it', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/schemas`)
    await page.getByRole('button', { name: 'Validate all hero documents' }).click()

    const results = page.getByRole('dialog', { name: 'Validation results' })
    await expect(results).toBeVisible()
    const row = results.getByRole('link', { name: `landing/hero (en)` })
    await expect(row).toBeVisible()
    // The seeded document satisfies the seeded schema, so the report is clean.
    await expect(results).toContainText('Valid')
    await shot(page, 'schemas-validate')

    await row.click()
    await expect(page).toHaveURL(new RegExp(`/p/${seed.full}/docs/landing/hero`))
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

test.describe('writing a new schema', () => {
  test('starts from a minimal schema, refuses one that is not, and opens what it made', async ({
    page,
    seed,
  }) => {
    await page.goto(`/p/${seed.full}/schemas`)
    await page.getByRole('button', { name: 'New schema' }).click()

    const dialog = page.getByRole('dialog', { name: 'New schema' })
    await expect(dialog).toBeVisible()
    const editor = dialog.getByRole('textbox', { name: 'Schema' })
    await expect(editor).toContainText('"additionalProperties": false')
    await shot(page, 'schemas-new')

    // A body that is not a schema is marked, and cannot be sent.
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('{"type": "objekt"}')
    await expect(dialog.getByLabel('Problems')).toContainText('type')
    await expect(dialog.getByRole('button', { name: 'Create schema' })).toBeDisabled()
    await shot(page, 'schemas-new-invalid')

    // And a mistake *inside* the schema, which is the one the meta-schema only
    // reaches through `$dynamicRef` — the keyword the validator does not
    // implement, and the reason the vendored documents are rewritten before
    // they are used. A root-only check passes this body.
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('{"type": "object", "properties": {"a": {"type": "strng"}}}')
    await expect(dialog.getByLabel('Problems')).toContainText('properties.a.type')
    await expect(dialog.getByRole('button', { name: 'Create schema' })).toBeDisabled()

    // And once it is one again, it is written and opened.
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('{"type": "object", "properties": {}}')
    await dialog.getByLabel('Name').fill('faq')
    await dialog.getByRole('button', { name: 'Create schema' }).click()

    await expect(page).toHaveURL(new RegExp(`/p/${seed.full}/docs/_schemas/faq`))
  })
})

/**
 * The one accessibility check that belongs beside this screen rather than in
 * `a11y.spec.ts`: what a sheet and a dialog do to a page is not visible on the
 * page they open over, and neither is audited by walking the addresses.
 */
test('the sheet and the dialog are clean too', async ({ page, seed }) => {
  await page.goto(`/p/${seed.full}/schemas`)

  await page.getByRole('button', { name: 'Validate all hero documents' }).click()
  await expect(page.getByRole('dialog', { name: 'Validation results' })).toBeVisible()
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
  const dialog = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(dialog.violations, JSON.stringify(dialog.violations, null, 2)).toEqual([])
})
