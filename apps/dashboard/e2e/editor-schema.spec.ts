import AxeBuilder from '@axe-core/playwright'
import type { APIRequestContext } from '@playwright/test'
import { createProject, expect, putDocument, signIn, test, typeIntoEditor, unique } from './helpers'

/**
 * A document refused by its schema, both ways round (spec §5.4): what the
 * browser says while somebody is typing, and what the API says when they save
 * it anyway.
 *
 * On a project of its own rather than on the worker's seed, which is shared and
 * read-only: this test writes a schema that refuses things, binds a folder to
 * it and then breaks a document under it — three writes no other test would
 * survive.
 *
 * The screens themselves are photographed and audited in
 * `component-states.spec.ts`, which owns every state of everything this work
 * added; what is here is behaviour.
 */
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

/** One required string, and nothing the schema did not name. */
const STRICT = {
  type: 'object',
  properties: { title: { type: 'string' }, subtitle: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

async function aProjectThatValidates(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `strict-${unique()}`, name: 'Strict' })
  await putDocument(request, { slug, key: '_schemas/page', type: 'json', content: STRICT })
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
    content: { title: 'Hello' },
    title: 'Hero',
  })
  return slug
}

test('says what the schema is missing, before and after the save is refused', async ({ page }) => {
  const slug = await aProjectThatValidates(page.request)
  await page.goto(`/p/${slug}/docs/landing/hero`)
  // `STRICT` is a schema a form can be generated from, so the editor opens as
  // one — and this test is about the other view. One click, which is how
  // somebody who wants the text gets there too.
  await page.getByRole('tab', { name: 'JSON' }).click()
  await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText('"title"')

  // The required field, gone: nothing has been sent anywhere, and the editor
  // already knows.
  await typeIntoEditor(page, '{"subtitle": "Hi"}')
  const problems = page.getByRole('region', { name: '1 problem' })
  await expect(problems).toBeVisible()
  await expect(problems).toContainText('Missing `title`.')

  // Advisory, so the save can still be attempted — and is refused, in the same
  // list and in the API's own words.
  const save = page.getByRole('button', { name: 'Save' })
  await expect(save).toBeEnabled()

  const refused = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.status() === 422,
  )
  await save.click()
  await refused
  await expect(page.getByRole('region', { name: '1 problem' })).toContainText('Missing `title`.')

  // The problem list is the refusal's home: there is no banner over it saying
  // the same thing where it cannot point at a field.
  await expect(page.getByRole('alert')).toHaveCount(0)

  // A field the schema never named is refused too, and named.
  await typeIntoEditor(page, '{"title": "Hi", "nope": 1}')
  const unknown = page.getByRole('region', { name: '1 problem' })
  await expect(unknown).toContainText('Unknown field `nope`.')

  // The list is a way into the document: its row puts the cursor on the field.
  await unknown.getByRole('button').click()
  await expect(page.getByRole('textbox', { name: 'Document content' })).toBeFocused()

  // Axe here rather than in `a11y.spec.ts`, which walks addresses on the shared
  // seed: this screen only exists after three writes and a broken body.
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])

  // And once the body is what the schema asks for, there is nothing to say and
  // the save lands.
  await typeIntoEditor(page, '{"title": "Hi"}')
  await expect(page.getByRole('region', { name: /problem/ })).toHaveCount(0)
  await save.click()
  await expect(page.getByText('Saved.')).toBeVisible()
})
