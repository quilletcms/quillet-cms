import AxeBuilder from '@axe-core/playwright'
import type { APIRequestContext } from '@playwright/test'
import { createProject, expect, putDocument, signIn, test, typeIntoEditor, unique } from './helpers'

/**
 * A structured document edited as a form (design §6): the two views over one
 * draft, a refusal under the field it is about, and the schema that gets no
 * form at all.
 *
 * On a project of its own rather than on the worker's seed, which is shared and
 * read-only: this test writes two schemas, binds two folders to them and then
 * saves a body that the API refuses.
 *
 * The screens themselves are photographed and audited in
 * `component-states.spec.ts`, which owns every state of everything this work
 * added; what is here is behaviour.
 */
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

/** Every kind the form can draw, and one required field to break. */
const SIMPLE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    subtitle: { type: 'string', 'x-quillet': { widget: 'textarea', label: 'Subtitle' } },
    tags: { type: 'array', items: { type: 'string' } },
    featured: { type: 'boolean' },
  },
  required: ['title'],
  additionalProperties: false,
}

/** A schema no form can be generated from. */
const ROWS = {
  type: 'object',
  properties: { rows: { type: 'array', items: { type: 'object', properties: {} } } },
}

const NOT_SIMPLE_REASON = 'Arrays of objects are not editable as a form yet.'

async function aProjectWithBothKinds(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `form-${unique()}`, name: 'Form' })
  await putDocument(request, { slug, key: '_schemas/page', type: 'json', content: SIMPLE })
  await putDocument(request, { slug, key: '_schemas/table', type: 'json', content: ROWS })
  await putDocument(request, {
    slug,
    key: 'landing/_index',
    type: 'json',
    content: { defaultSchema: 'page' },
  })
  await putDocument(request, {
    slug,
    key: 'landing/hero',
    type: 'json',
    content: { title: 'Hello', tags: ['one', 'two'] },
    title: 'Hero',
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

test('keeps one draft across the two views, whichever it was typed in', async ({ page }) => {
  const slug = await aProjectWithBothKinds(page.request)
  await page.goto(`/p/${slug}/docs/landing/hero`)

  // The form, because the schema allows one — no toggling to get here. Exact,
  // because the metadata form beside it has a Title of its own and `Subtitle`
  // contains the word: a substring match here would resolve to three boxes.
  const title = page.getByRole('textbox', { name: 'title', exact: true })
  await expect(title).toHaveValue('Hello')
  await expect(page.getByRole('tab', { name: 'Form' })).toHaveAttribute('aria-selected', 'true')

  await title.fill('Hello there')
  await page.getByRole('textbox', { name: 'Subtitle' }).fill('Under it')
  await page.getByRole('checkbox', { name: 'featured' }).click()

  // Every one of those is in the text, because there is one draft.
  await page.getByRole('tab', { name: 'JSON' }).click()
  const editor = page.getByRole('textbox', { name: 'Document content' })
  await expect(editor).toContainText('Hello there')
  await expect(editor).toContainText('Under it')
  await expect(editor).toContainText('"featured": true')

  // And the other way round: what is typed as text is what the form shows.
  await typeIntoEditor(page, '{"title": "Rewritten", "tags": ["a", "b"]}')
  await page.getByRole('tab', { name: 'Form' }).click()
  await expect(title).toHaveValue('Rewritten')
  await expect(page.getByRole('button', { name: 'Remove a', exact: true })).toBeVisible()

  // The list is editable with the keyboard alone, reorder included.
  await page.getByRole('button', { name: 'Remove b', exact: true }).focus()
  await page.keyboard.press('Alt+ArrowUp')
  await page.getByRole('tab', { name: 'JSON' }).click()
  await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText('"b",')

  // One draft means one save: the document goes up as the form left it.
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
})

test('puts what the API refused under the field it is about', async ({ page }) => {
  const slug = await aProjectWithBothKinds(page.request)
  await page.goto(`/p/${slug}/docs/landing/hero`)

  const title = page.getByRole('textbox', { name: 'title', exact: true })
  await expect(title).toHaveValue('Hello')
  await title.fill('')

  // Advisory while it is only the browser's opinion, so the save can still be
  // attempted — and is refused, by the API, in the API's own words.
  const save = page.getByRole('button', { name: 'Save' })
  await expect(save).toBeEnabled()
  const refused = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.status() === 422,
  )
  await save.click()
  await refused

  await expect(title).toHaveAttribute('aria-invalid', 'true')
  const describedBy = await title.getAttribute('aria-describedby')
  await expect(page.locator(`#${describedBy?.split(' ').at(-1)}`)).toContainText('Missing `title`.')

  // Under the field and nowhere else: no list below repeating it out of reach
  // of the box it is about.
  await expect(page.getByRole('region', { name: /problem/ })).toHaveCount(0)

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])

  // And filled in again, the same save lands.
  await title.fill('Hello again')
  await save.click()
  await expect(page.getByText('Saved.')).toBeVisible()
})

test('says in one sentence why a schema gets no form, and shows the JSON', async ({ page }) => {
  const slug = await aProjectWithBothKinds(page.request)
  await page.goto(`/p/${slug}/docs/tables/rows`)

  await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText('"rows"')
  const form = page.getByRole('tab', { name: 'Form' })
  await expect(form).toHaveAttribute('aria-disabled', 'true')
  await expect(form).toHaveAttribute('aria-description', NOT_SIMPLE_REASON)
  await expect(page.getByText(NOT_SIMPLE_REASON)).toBeVisible()

  // Pressing it changes nothing: the JSON view is the escape hatch and this is
  // a document that only has one. Forced, because Playwright will not click an
  // `aria-disabled` control — which is the point being made.
  await form.click({ force: true })
  await expect(page.getByRole('textbox', { name: 'Document content' })).toBeVisible()

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
})
