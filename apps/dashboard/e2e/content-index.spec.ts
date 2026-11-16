import AxeBuilder from '@axe-core/playwright'
import { createProject, expect, expectToFit, putDocument, signIn, test, unique } from './helpers'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * The content index (spec §5) and the left panel's tree split by kind (§4).
 *
 * One project of its own, holding one of each kind, because what is being
 * tested is that the three are told apart — and the worker's shared seed is
 * read-only.
 */
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

/** A component, an instance of it, and a document answering to nothing. */
async function aProjectOfEachKind(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `index-${unique()}`, name: 'Index' })
  await putDocument(request, {
    slug,
    key: '_schemas/hero',
    type: 'json',
    content: {
      type: 'object',
      title: 'Hero',
      properties: { title: { type: 'string' } },
      required: ['title'],
      additionalProperties: false,
    },
  })
  await putDocument(request, {
    slug,
    key: 'landing/_index',
    type: 'json',
    content: { defaultSchema: 'hero' },
  })
  await putDocument(request, {
    slug,
    key: 'landing/spring',
    type: 'json',
    content: { title: 'Spring' },
    title: 'Spring hero',
  })
  await putDocument(request, {
    slug,
    key: 'notes/plain',
    type: 'json',
    content: { note: 'nothing binds this' },
    title: 'A plain note',
  })
  return slug
}

/** The audit every new screen is held to (spec §9.4 of the CMS design). */
async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

test('indexes every kind, narrows it, and opens the right editor', async ({ page }) => {
  test.slow()
  const slug = await aProjectOfEachKind(page.request)
  await page.goto(`/p/${slug}/content`)

  const table = page.getByRole('table', { name: 'Content' })
  await expect(table).toBeVisible()

  // One row of each kind, each saying what it is.
  await expect(table.getByRole('row', { name: /_schemas\/hero/ })).toContainText('Schema')
  const spring = table.getByRole('row', { name: /landing\/spring/ })
  await expect(spring).toContainText('Component instance')
  // And which component it answers to.
  await expect(spring).toContainText('hero')
  await expect(table.getByRole('row', { name: /notes\/plain/ })).toContainText('Document')

  await expectToFit(page)
  await axeIsClean(page)

  // Narrowed by the search, and the URL says so — a filtered view is a link.
  await page.getByLabel('Search').fill('spring')
  await expect(page).toHaveURL(/q=spring/)
  await expect(table.getByRole('row')).toHaveCount(2) // header + one
  await page.getByLabel('Search').fill('')

  // A schema row opens the builder rather than the document editor (§5.3).
  // Its link is its name now, with the key on the line under it.
  await table
    .getByRole('row', { name: /_schemas\/hero/ })
    .getByRole('link', { name: 'hero' })
    .click()
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/components/hero`))
})

test('the left panel files each kind under its own section', async ({ page }) => {
  test.slow()
  const slug = await aProjectOfEachKind(page.request)
  await page.goto(`/p/${slug}/content`)
  await expect(page.getByRole('table', { name: 'Content' })).toBeVisible()

  // Schemas is rooted at `_schemas/`, so its rows are the components.
  await expect(
    page.getByRole('tree', { name: 'Schemas' }).getByRole('treeitem', { name: 'hero' }),
  ).toBeVisible()
  // `landing/` holds an instance; `notes/` holds a plain document.
  const instances = page.getByRole('tree', { name: 'Component instances' })
  await expect(instances.getByRole('treeitem', { name: 'landing' })).toBeVisible()
  const documents = page.getByRole('tree', { name: 'Documents' })
  await expect(documents.getByRole('treeitem', { name: 'notes' })).toBeVisible()
  await expect(documents.getByRole('treeitem', { name: 'landing' })).toHaveCount(0)

  // A folder opens in place, under itself: the page beside the tree stays the
  // page it was, and Schemas stays where it is (§4.1, §4.2).
  await instances.getByRole('treeitem', { name: 'landing' }).getByRole('button').click()
  await expect(instances.getByRole('treeitem', { name: 'spring' })).toBeVisible()
  await expect(page).not.toHaveURL(/prefix=/)
  await expect(page.getByRole('table', { name: 'Content' })).toBeVisible()
  await expect(
    page.getByRole('tree', { name: 'Schemas' }).getByRole('treeitem', { name: 'hero' }),
  ).toBeVisible()
})
