import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  createProject,
  expect,
  fieldRow,
  openComponent,
  publishDocuments,
  putDocument,
  signIn,
  test,
  typeIntoComponent,
  unique,
} from './helpers'
import { bindLandingSchema } from './seeders'
import type { Page } from '@playwright/test'

/**
 * The README's walkthrough of the builder and the library, checked against the
 * screens it describes (spec §9.5, and Task 7's own honest note).
 *
 * Those two sections quote the dashboard's copy word for word — a help
 * sentence, a refusal, what a column says — and none of it is a transformation
 * a unit test can perform: it is screen text, so the only thing that can tell
 * whether the README is still true is a browser standing in front of the
 * screen. Seven of its claims were false before Task 7 rewrote it, two of them
 * describing controls that do not behave that way at all.
 *
 * So: every double-quoted run in those two sections is pulled out of the file
 * and has to appear somewhere on the walk below. Nothing is hard-coded here
 * except the walk — a sentence added to the README is a sentence this test
 * starts requiring, and a sentence the dashboard rewords is a test failure
 * pointing at the paragraph that now lies.
 */

const README = path.resolve(import.meta.dirname, '../../../README.md')

/**
 * The two quoted strings that are not screen text.
 *
 * `$asset` and `<id>` are the *stored* shape of a media value — what the README
 * says an instance holds, which is a fact about a body rather than a word
 * anybody reads on a screen. Everything else in those two sections is copy.
 */
const NOT_ON_SCREEN = new Set(['$asset', '<id>'])

/** Every sentence the README puts in quotes, in the two sections about this. */
async function quotedCopy(): Promise<string[]> {
  const text = await readFile(README, 'utf8')
  const from = text.indexOf('### The builder')
  const to = text.indexOf('### What the generated types look like')
  expect(from, 'the README no longer has a "The builder" section').toBeGreaterThan(-1)
  expect(to, 'the README no longer has a section after "The library"').toBeGreaterThan(from)
  // Fenced blocks are transcripts rather than copy, and the diff block in §6.7
  // is the generated sentences rather than anything quoted.
  const section = text.slice(from, to).replace(/```[\s\S]*?```/g, '')
  const quotes = [...section.replace(/\n/g, ' ').matchAll(/"([^"]+)"/g)].map((match) =>
    match[1].replace(/\s+/g, ' ').trim(),
  )
  expect(quotes.length, 'nothing is quoted in those sections any more').toBeGreaterThan(20)
  return [...new Set(quotes)].filter((quote) => !NOT_ON_SCREEN.has(quote))
}

/**
 * Picks one option of an open select, from the keyboard.
 *
 * By keyboard rather than by clicking it: the Type list is twenty-two items in
 * five groups, which is taller than 768 px — so at the narrow width Radix
 * scrolls it under its own scroll buttons, and a click that lands on one of
 * those is a click the select never sees. Focus and Enter is what a keyboard
 * user does anyway, and it cannot land on the wrong thing.
 */
async function chooseOption(page: Page, name: string): Promise<void> {
  await page.getByRole('option', { name, exact: true }).press('Enter')
}

/** Everything on screen right now, including what only a screen reader gets. */
async function seen(page: Page, into: string[]): Promise<void> {
  // `textContent` rather than `innerText`: half of what the README quotes is a
  // help sentence a screen reader reads and a pointer never sees, and an
  // `sr-only` paragraph is exactly the thing `innerText` leaves out.
  into.push((await page.evaluate(() => document.body.textContent)) ?? '')
}

test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

test('the README still describes the builder and the library', async ({ page }) => {
  test.slow()
  const copy = await quotedCopy()
  const said: string[] = []

  const slug = await createProject(page.request, { slug: `readme-${unique()}`, name: 'Readme' })

  // A library with one of each thing the README's table describes: a component
  // published behind its draft, one never published, one that embeds two
  // others and has instances, and a singleton nobody has opened.
  const cta = {
    type: 'object',
    title: 'CTA',
    properties: { label: { type: 'string' } },
    required: ['label'],
    additionalProperties: false,
    'x-quillet': { preview: 'label', order: ['label'] },
  }
  await putDocument(page.request, { slug, key: '_schemas/cta', type: 'json', content: cta })
  await putDocument(page.request, {
    slug,
    key: '_schemas/cta',
    type: 'json',
    content: { ...cta, description: 'A call to action.' },
  })
  await publishDocuments(page.request, slug, [{ key: '_schemas/cta', locale: 'en-US' }])
  // A third save, so the row reads "v2 · draft ahead" rather than "v2".
  await putDocument(page.request, {
    slug,
    key: '_schemas/cta',
    type: 'json',
    content: { ...cta, description: 'A call to action, reworded.' },
  })
  await putDocument(page.request, {
    slug,
    key: '_schemas/hero',
    type: 'json',
    content: {
      type: 'object',
      title: 'Hero',
      properties: { headline: { type: 'string' }, cta: { $ref: 'cta' } },
      required: ['headline'],
      additionalProperties: false,
      'x-quillet': { preview: 'headline', order: ['headline', 'cta'] },
    },
  })
  await putDocument(page.request, {
    slug,
    key: '_schemas/page',
    type: 'json',
    content: {
      type: 'object',
      title: 'Page',
      properties: {
        title: { type: 'string' },
        sections: {
          type: 'array',
          items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
          maxItems: 20,
        },
      },
      required: ['title'],
      additionalProperties: false,
      'x-quillet': { preview: 'title', order: ['title', 'sections'] },
    },
  })
  await putDocument(page.request, {
    slug,
    key: '_schemas/settings',
    type: 'json',
    content: {
      type: 'object',
      title: 'Site settings',
      properties: { siteName: { type: 'string' } },
      required: ['siteName'],
      additionalProperties: false,
      'x-quillet': { preview: 'siteName', singleton: true, order: ['siteName'] },
    },
  })
  // Two instances of `page`, bound by the folder: the Instances column counts
  // the documents a folder default binds exactly as it counts the rest.
  await bindLandingSchema(page.request, slug, 'page')
  for (const key of ['landing/spring', 'landing/summer']) {
    await putDocument(page.request, { slug, key, type: 'json', content: { title: key } })
  }

  // --- The library --------------------------------------------------------
  await page.goto(`/p/${slug}/components`)
  await expect(page.getByRole('table', { name: 'Components' })).toBeVisible()
  await seen(page, said)

  await page
    .getByRole('row', { name: /^Page/ })
    .getByRole('button', { name: 'Actions for Page' })
    .click()
  await expect(page.getByRole('menu')).toBeVisible()
  await seen(page, said)
  await page.getByRole('menuitem', { name: 'New instance' }).click()
  await expect(page.getByRole('dialog', { name: 'New instance of Page' })).toBeVisible()
  await seen(page, said)
  await page.keyboard.press('Escape')

  // A link to the component's own Instances tab, at every count — the sheet it
  // used to open is gone, so this navigates rather than layering over.
  await page.getByRole('link', { name: '2 instances' }).click()
  await expect(page.getByRole('tabpanel', { name: /Instances/ })).toBeVisible()
  await seen(page, said)
  // Back to the library, which the steps after this one are about.
  await page.goto(`/p/${slug}/components`)
  await expect(page.getByRole('table', { name: 'Components' })).toBeVisible()

  // --- The singleton's one instance ---------------------------------------
  await page
    .getByRole('row', { name: /^Site settings/ })
    .getByRole('button', { name: 'Actions for Site settings' })
    .click()
  await page.getByRole('menuitem', { name: 'Open instance' }).click()
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/content/_singletons/settings`))
  await expect(page.getByRole('textbox', { name: 'siteName', exact: true })).toBeVisible()
  await seen(page, said)

  // --- A component that does not exist yet --------------------------------
  await page.goto(`/p/${slug}/components/new`)
  await expect(page.getByRole('button', { name: 'Add field' })).toBeVisible()
  await seen(page, said)

  // The refusal the README now quotes, and the stop it describes: `PUT` is an
  // upsert, so a Save under a name this environment already holds would
  // replace that component rather than make this one.
  await page.getByLabel('Name').fill('cta')
  await expect(
    page.getByText('A component with this name already exists in this environment.'),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await seen(page, said)
  await page.getByLabel('Name').fill('')

  await page.getByRole('button', { name: 'Add field' }).click()
  await page.getByLabel('Name').last().fill('media')
  const row = fieldRow(page, 'media')
  await seen(page, said)

  // One field, retyped through the three the README says are worth words: the
  // settings each one carries are what it describes.
  await row.getByRole('combobox', { name: 'Type' }).click()
  await chooseOption(page, 'Image')
  await expect(fieldRow(page, 'media').getByLabel('Accept')).toBeVisible()
  await seen(page, said)

  await fieldRow(page, 'media').getByRole('combobox', { name: 'Type' }).click()
  await chooseOption(page, 'Reference')
  await fieldRow(page, 'media').getByRole('combobox', { name: 'Target' }).click()
  await expect(page.getByRole('option', { name: 'Any component' })).toBeVisible()
  await seen(page, said)
  await page.keyboard.press('Escape')

  await fieldRow(page, 'media').getByRole('combobox', { name: 'Type' }).click()
  await chooseOption(page, 'Block list')
  await expect(
    fieldRow(page, 'media').getByRole('combobox', { name: 'Allowed components' }),
  ).toBeVisible()
  await seen(page, said)

  // --- A component that does ----------------------------------------------
  await openComponent(page, slug, 'cta')
  await fieldRow(page, 'label').getByRole('button', { name: 'Edit label' }).click()
  await expect(fieldRow(page, 'label').getByLabel('Help')).toBeVisible()
  await seen(page, said)

  await page.getByRole('tab', { name: 'JSON' }).click()
  await expect(page.getByRole('textbox', { name: 'Component' })).toContainText('"type"')
  await seen(page, said)

  // The keyword the builder has no control for, on the field the README names.
  await typeIntoComponent(
    page,
    '{"type":"object","title":"CTA","properties":{"label":{"type":"string","examples":["Hi"]}}}',
  )
  await expect(page.getByRole('tab', { name: 'Builder' })).toHaveAttribute('aria-disabled', 'true')
  await seen(page, said)

  // And text that is not JSON at all, which says something else again.
  await typeIntoComponent(page, '{"type":')
  await expect(page.getByText('Fix the JSON first.')).toBeVisible()
  await seen(page, said)

  // --- A block list with nothing to offer ---------------------------------
  // Its own project, because the sentence only exists in an environment that
  // holds no component but the one being built.
  const alone = await createProject(page.request, { slug: `alone-${unique()}`, name: 'Alone' })
  await putDocument(page.request, {
    slug: alone,
    key: '_schemas/only',
    type: 'json',
    content: {
      type: 'object',
      title: 'Only',
      properties: { headline: { type: 'string' } },
      additionalProperties: false,
      'x-quillet': { order: ['headline'] },
    },
  })
  await openComponent(page, alone, 'only')
  await fieldRow(page, 'headline').getByRole('button', { name: 'Edit headline' }).click()
  await fieldRow(page, 'headline').getByRole('combobox', { name: 'Type' }).click()
  await chooseOption(page, 'Block list')
  await expect(
    page.getByText('This environment has no other component to allow yet.'),
  ).toBeVisible()
  await seen(page, said)

  const everything = said.join('\n')
  const missing = copy.filter((sentence) => !everything.includes(sentence))
  expect(
    missing,
    `The README quotes copy no screen on this walk says:\n${missing.map((line) => `  • ${line}`).join('\n')}`,
  ).toEqual([])
})
