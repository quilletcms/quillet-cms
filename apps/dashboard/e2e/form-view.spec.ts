import AxeBuilder from '@axe-core/playwright'
import type { APIRequestContext } from '@playwright/test'
import { createProject, expect, putDocument, signIn, test, typeIntoEditor, unique } from './helpers'
import { bindLandingSchema } from './seeders'

/**
 * A structured document edited as a form (design §6): the two views over one
 * draft, a refusal under the field it is about, and the schema that gets no
 * form at all.
 *
 * On a project of its own rather than on the worker's seed, which is shared and
 * read-only: this test writes its own schemas, binds folders to them and then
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

/** A schema no form can be generated from: an array of inline objects. */
const ROWS = {
  type: 'object',
  properties: { rows: { type: 'array', items: { type: 'object', properties: {} } } },
}

/**
 * And one §3.7 still refuses for a different reason.
 *
 * v2 made an array of *components* editable — that is what a block list is —
 * so the sentence above is no longer the only way a schema gets no form, and a
 * constraint no control here can hold is the one that outlives the change: a
 * form cannot stop a body leaving out every field, so it would offer to save
 * what a `minProperties` refuses.
 */
const COUNTED = {
  type: 'object',
  properties: { code: { type: 'string' } },
  minProperties: 1,
}

/**
 * A text field with a `pattern`, which the form now draws: the validator says
 * a value that fails it under the box, so the box never takes what the schema
 * will refuse without saying so.
 */
const PATTERNED = {
  type: 'object',
  properties: { code: { type: 'string', pattern: '^[a-z]+$' } },
}

const NOT_SIMPLE_REASON = 'Arrays of objects are not editable as a form yet.'
const MIN_PROPERTIES_REASON = 'Schemas using minProperties are not editable as a form yet.'
const PATTERN_MISMATCH = 'Does not match the expected format.'

async function aProjectWithBothKinds(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `form-${unique()}`, name: 'Form' })
  await putDocument(request, { slug, key: '_schemas/page', type: 'json', content: SIMPLE })
  await putDocument(request, { slug, key: '_schemas/table', type: 'json', content: ROWS })
  await bindLandingSchema(request, slug, 'page')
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
  await putDocument(request, { slug, key: '_schemas/patterned', type: 'json', content: PATTERNED })
  await putDocument(request, {
    slug,
    key: 'codes/_index',
    type: 'json',
    content: { defaultSchema: 'patterned' },
  })
  await putDocument(request, { slug, key: 'codes/one', type: 'json', content: { code: 'abc' } })
  await putDocument(request, { slug, key: '_schemas/counted', type: 'json', content: COUNTED })
  await putDocument(request, {
    slug,
    key: 'counted/_index',
    type: 'json',
    content: { defaultSchema: 'counted' },
  })
  await putDocument(request, { slug, key: 'counted/one', type: 'json', content: { code: 'abc' } })
  return slug
}

test('keeps one draft across the two views, whichever it was typed in', async ({ page }) => {
  const slug = await aProjectWithBothKinds(page.request)
  await page.goto(`/p/${slug}/content/landing/hero`)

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
  await page.goto(`/p/${slug}/content/landing/hero`)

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
  await page.goto(`/p/${slug}/content/tables/rows`)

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

  // The same refusal for the reason that outlived v2: a keyword no control
  // here can hold, named in the sentence rather than described.
  await page.goto(`/p/${slug}/content/counted/one`)
  await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText('"code"')
  const counted = page.getByRole('tab', { name: 'Form' })
  await expect(counted).toHaveAttribute('aria-disabled', 'true')
  await expect(counted).toHaveAttribute('aria-description', MIN_PROPERTIES_REASON)
  await expect(page.getByText(MIN_PROPERTIES_REASON)).toBeVisible()
})

test('draws a text field with a pattern, and says a value that fails it under the box', async ({
  page,
}) => {
  const slug = await aProjectWithBothKinds(page.request)
  await page.goto(`/p/${slug}/content/codes/one`)

  const form = page.getByRole('tab', { name: 'Form' })
  await expect(form).toHaveAttribute('aria-selected', 'true')
  await expect(form).not.toHaveAttribute('aria-disabled', 'true')
  const code = page.getByRole('textbox', { name: 'code', exact: true })
  await expect(code).toHaveValue('abc')
  await expect(code).not.toHaveAccessibleDescription(PATTERN_MISMATCH)

  // Upper case is what `^[a-z]+$` refuses, and the box says so in the
  // validator's words, under the field it is about.
  await code.fill('ABC')
  await expect(code).toHaveAttribute('aria-invalid', 'true')
  await expect(code).toHaveAccessibleDescription(PATTERN_MISMATCH)

  // And put right, the sentence goes.
  await code.fill('abcd')
  await expect(code).not.toHaveAccessibleDescription(PATTERN_MISMATCH)
})

/**
 * The four kinds §3.5 added, each drawn against the real browser.
 *
 * Here rather than in a unit test because each of them is a *chunk*: rich text
 * carries ProseMirror, code carries CodeMirror and a grammar, and both arrive
 * behind `React.lazy` — jsdom proves the field is asked for, and only a browser
 * proves the thing that arrives can be typed in and saved.
 */
const KINDS = {
  type: 'object',
  title: 'Kinds',
  properties: {
    prose: { type: 'string', 'x-quillet': { widget: 'richtext', label: 'Prose' } },
    snippet: {
      type: 'string',
      'x-quillet': { widget: 'code', language: 'json', label: 'Snippet' },
    },
    published: { type: 'string', format: 'date', 'x-quillet': { label: 'Published' } },
    more: { type: 'object', 'x-quillet': { widget: 'link', label: 'More' } },
  },
  additionalProperties: false,
  'x-quillet': { order: ['prose', 'snippet', 'published', 'more'] },
}

async function aProjectWithEveryKind(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `kinds-${unique()}`, name: 'Kinds' })
  await putDocument(request, { slug, key: '_schemas/kinds', type: 'json', content: KINDS })
  await putDocument(request, {
    slug,
    key: 'pages/_index',
    type: 'json',
    content: { defaultSchema: 'kinds' },
  })
  await putDocument(request, { slug, key: 'pages/home', type: 'json', content: {}, title: 'Home' })
  // Something for a link to point at that is not the document holding it.
  await putDocument(request, { slug, key: 'support/contact', type: 'json', content: {} })
  return slug
}

test('a rich text field shows the sanitised body the API stored, not the one it sent', async ({
  page,
}) => {
  const slug = await aProjectWithEveryKind(page.request)
  await page.goto(`/p/${slug}/content/pages/home`)

  // Written as text, because a `<script>` is not something the editor can be
  // made to produce — which is the point: the API sanitises whatever arrives.
  await page.getByRole('tab', { name: 'JSON' }).click()
  await typeIntoEditor(page, '{"prose":"<p>Hi <em>there</em></p><script>alert(1)</script>"}')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  // The stored body, not the sent one: the answer carries what was kept.
  const editor = page.getByRole('textbox', { name: 'Document content' })
  await expect(editor).toContainText('<em>there</em>')
  await expect(editor).not.toContainText('script')

  // And the form draws it: the rich text chunk arrives, and what it holds is
  // the text with its emphasis and none of the script.
  await page.getByRole('tab', { name: 'Form' }).click()
  const prose = page.getByRole('textbox', { name: 'Prose' })
  await expect(prose).toContainText('Hi there')
  await expect(prose.locator('em')).toHaveText('there')

  // Typed into, it round-trips — the defect this pins is a stale value pushed
  // back in, which arrived as "thr" for a typed "there".
  await prose.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' again')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Prose' })).toContainText('Hi there again')
})

test('a code field says its language and keeps what was typed in it', async ({ page }) => {
  const slug = await aProjectWithEveryKind(page.request)
  await page.goto(`/p/${slug}/content/pages/home`)

  const snippet = page.getByRole('textbox', { name: 'Snippet' })
  await snippet.click()
  await page.keyboard.type('{"a": 1}')
  // The schema chose the language and the editor gives no other sign of it.
  // Inside the form, because the view toggle beside it is also called JSON.
  await expect(
    page.getByRole('tabpanel', { name: 'Form' }).getByText('JSON', { exact: true }),
  ).toBeVisible()

  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await page.reload()
  // Exactly what was typed, brackets and all: a code field is source, and the
  // sanitiser that runs over rich text must not have run over this.
  await expect(page.getByRole('textbox', { name: 'Snippet' })).toHaveText('{"a": 1}')
})

test('a date field holds a plain date, and says so about one it cannot', async ({ page }) => {
  const slug = await aProjectWithEveryKind(page.request)
  await page.goto(`/p/${slug}/content/pages/home`)

  await page.getByLabel('Published').fill('2026-04-01')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Published')).toHaveValue('2026-04-01')

  // A stored value the box cannot hold is drawn as text with a sentence rather
  // than shifted or truncated into one it can.
  await page.getByRole('tab', { name: 'JSON' }).click()
  await typeIntoEditor(page, '{"published":"the first of April"}')
  await page.getByRole('tab', { name: 'Form' }).click()
  await expect(page.getByLabel('Published')).toHaveValue('the first of April')
  await expect(
    page.getByText('This date is not a plain YYYY-MM-DD date; edit it as text.'),
  ).toBeVisible()
})

test('a link field holds an address or a document, and never both', async ({ page }) => {
  const slug = await aProjectWithEveryKind(page.request)
  await page.goto(`/p/${slug}/content/pages/home`)

  const more = page.getByRole('group', { name: 'More' })
  await more.getByRole('textbox', { name: 'Label' }).fill('Read on')
  await more.getByRole('textbox', { name: 'Address' }).fill('https://example.com/more')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  await page.getByRole('tab', { name: 'JSON' }).click()
  await expect(page.getByRole('textbox', { name: 'Document content' })).toContainText(
    '"href": "https://example.com/more"',
  )

  // Choosing the other kind *removes* the one that was there: the API refuses
  // a link carrying both, so offering both boxes would be offering that body.
  await page.getByRole('tab', { name: 'Form' }).click()
  await more.getByRole('radio', { name: 'A document in this project' }).check()
  await more.getByRole('combobox', { name: 'Document' }).click()
  await page.getByRole('option', { name: /support\/contact/ }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  await page.getByRole('tab', { name: 'JSON' }).click()
  const body = page.getByRole('textbox', { name: 'Document content' })
  await expect(body).toContainText('"ref": "support/contact"')
  await expect(body).not.toContainText('href')
})
