import AxeBuilder from '@axe-core/playwright'
import {
  createProject,
  expect,
  expectToFit,
  openRowMenu,
  publishDocuments,
  putDocument,
  settle,
  signIn,
  test,
  unique,
} from './helpers'
import type { APIRequestContext, Page } from '@playwright/test'
import { API_ORIGIN } from './origin'

/**
 * References end to end (spec §6): choosing one in the form, reading it back
 * through delivery inlined, and being told — by the panel and by the button —
 * what would break if the document it points at went away.
 *
 * On a project of its own, because everything here writes: two schemas, two
 * bound folders, a save, a publish and a delivery key. The worker's seed is
 * shared and read-only.
 *
 * The screens themselves are photographed and audited in
 * `component-states.spec.ts`, which owns every state of everything this work
 * added; what is here is behaviour.
 */
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

/** What a hero holds. Bound to `heroes/`, so every document there is one. */
const HERO = {
  type: 'object',
  properties: { title: { type: 'string' }, cta: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

/** A page with a slot that may only hold a hero — the reference itself. */
const PAGE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    hero: { type: 'object', 'x-quillet': { ref: 'hero', label: 'Hero' } },
  },
  required: ['title'],
}

async function aProjectWithHeroes(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `refs-${unique()}`, name: 'Refs' })
  await putDocument(request, { slug, key: '_schemas/hero', type: 'json', content: HERO })
  await putDocument(request, { slug, key: '_schemas/page', type: 'json', content: PAGE })
  // Published before anything is bound to them: the API refuses to publish a
  // document whose schema has never been live, because delivery would then be
  // serving a body nothing had checked.
  await publishDocuments(request, slug, [
    { key: '_schemas/hero', locale: 'en-US' },
    { key: '_schemas/page', locale: 'en-US' },
  ])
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
    content: { title: 'Home' },
    title: 'Home',
  })
  return slug
}

/** The audit this file holds every new screen to (spec §9.4). */
async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

test('points a page at a hero, and delivery serves the hero inside the page', async ({
  page,
  request,
}) => {
  test.slow()
  const slug = await aProjectWithHeroes(page.request)
  await page.goto(`/p/${slug}/content/pages/home`)

  // The form, because the page's schema is one a form can be generated from.
  // The reference is a combobox: the documents that fit, searched by name.
  const picker = page.getByRole('combobox', { name: 'Hero' })
  await expect(picker).toHaveValue('')
  await picker.click()
  const options = page.getByRole('listbox', { name: 'Hero' }).getByRole('option')
  await expect(options).toHaveCount(1)
  await expect(options.first()).toContainText('heroes/spring')
  await expectToFit(page)
  await axeIsClean(page)

  // Chosen from the keyboard, which is the whole reason it is a combobox. The
  // arrow is not decoration: an opened list has nothing active, so Enter alone
  // writes nothing.
  await page.keyboard.press('Enter')
  await expect(picker).toHaveValue('')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(picker).toHaveValue('Spring hero')
  await expect(page.getByRole('listbox')).toHaveCount(0)

  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  // --- Read it back the way a site would -----------------------------------
  await publishDocuments(page.request, slug, [
    { key: 'heroes/spring', locale: 'en-US' },
    { key: 'pages/home', locale: 'en-US' },
  ])
  const minted = await page.request.post(`/api/v1/projects/${slug}/keys`, {
    data: { name: 'Website', kind: 'delivery', scopes: ['content:read'], env: 'prod' },
  })
  expect(minted.ok(), await minted.text()).toBe(true)
  const { keyId, secret } = (await minted.json()) as { keyId: string; secret: string }

  const credentials = Buffer.from(`${keyId}:${secret}`).toString('base64')
  const delivered = await request.get(`${API_ORIGIN}/d/v1/${slug}/prod/content/pages/home`, {
    headers: { authorization: `Basic ${credentials}` },
  })
  expect(delivered.status(), await delivered.text()).toBe(200)

  const resolved = (await delivered.json()) as {
    content: Record<string, unknown>
    _meta: { refs: { path: string; key: string; resolvedLocale?: string; version?: number }[] }
  }

  // The slot holds the hero's own body rather than the `$ref` that was saved:
  // the picker wrote a key and a reader gets a document.
  expect(resolved.content).toEqual({ title: 'Home', hero: { title: 'Spring', cta: 'Go' } })
  expect(resolved._meta.refs).toEqual([
    { path: 'hero', key: 'heroes/spring', resolvedLocale: 'en-US', version: 1 },
  ])
})

test('says who uses a hero, and will not let it be deleted while they do', async ({ page }) => {
  test.slow()
  const slug = await aProjectWithHeroes(page.request)
  await putDocument(page.request, {
    slug,
    key: 'pages/home',
    type: 'json',
    content: { title: 'Home', hero: { $ref: 'heroes/spring' } },
    title: 'Home',
  })

  // The other direction: the hero knows nothing about the page until this.
  await page.goto(`/p/${slug}/content/heroes/spring`)
  const usedBy = page.getByRole('region', { name: 'Used by' })
  await expect(usedBy.getByRole('link', { name: 'pages/home' })).toBeVisible()
  await expect(usedBy.getByText('hero', { exact: true })).toBeVisible()
  await expectToFit(page)
  await axeIsClean(page)

  // And the tree refuses to delete it: the API would answer 409, and this is
  // that answer said early — the panel beside it has already asked, so the
  // row's menu knows without asking again.
  const remove = (await openRowMenu(page, 'spring', 'Component instances')).getByRole('menuitem', {
    name: 'Delete (Del)',
  })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveAttribute('aria-description', 'Used by 1 document')
  // Forced, because Playwright will not click an `aria-disabled` control. It
  // opens the reason rather than the question: a refusal nobody can see is a
  // key press that did nothing.
  await remove.click({ force: true })
  const refusal = page.getByRole('dialog')
  await expect(refusal.getByRole('alert')).toContainText(
    'This document is referenced by other documents; remove those references first. pages/home.',
  )
  await expect(refusal.getByRole('button', { name: 'Delete document' })).toBeDisabled()
  await settle(refusal)
  await axeIsClean(page)
  await page.keyboard.press('Escape')
  await expect(refusal).toHaveCount(0)

  // The rename is refused for the same reason: it is a copy and a delete.
  await expect(
    (await openRowMenu(page, 'spring', 'Component instances')).getByRole('menuitem', {
      name: 'Rename (F2)',
    }),
  ).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')

  // Once nothing points at it any more, both are available again.
  await putDocument(page.request, {
    slug,
    key: 'pages/home',
    type: 'json',
    content: { title: 'Home' },
    title: 'Home',
  })
  await page.reload()
  // No documents group once nothing points here, waited for through the
  // editor and the references' own loading. The card itself stays: since data
  // lakes it is drawn on every copy, for Add to data lake (data lakes spec
  // §16.11).
  await expect(page.getByRole('region', { name: 'Change note' })).toBeVisible()
  await expect(page.getByRole('status', { name: 'Loading references' })).toHaveCount(0)
  await expect(usedBy.getByText('Not in any data lake.')).toBeVisible()
  await expect(usedBy.getByRole('region', { name: 'In documents' })).toHaveCount(0)
  await expect(
    (await openRowMenu(page, 'spring', 'Component instances')).getByRole('menuitem', {
      name: 'Delete (Del)',
    }),
  ).not.toHaveAttribute('aria-disabled', 'true')
})

test('the JSON view inserts a reference at the cursor', async ({ page }) => {
  test.slow()
  const slug = await aProjectWithHeroes(page.request)
  await page.goto(`/p/${slug}/content/pages/home`)
  // The page's schema is simple, so it opens as a form; this is about the
  // other view, which is the one with no field to pick a reference in.
  await page.getByRole('tab', { name: 'JSON' }).click()
  const editor = page.getByRole('textbox', { name: 'Document content' })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('{"title": "Home", "hero": ')

  await page.getByRole('button', { name: 'Insert component…' }).click()
  const picker = page.getByRole('dialog', { name: 'Insert a component' })
  // The dialog opens on New block; this is about the reference mode.
  await picker.getByRole('tab', { name: 'Reference' }).click()
  const list = picker.getByRole('listbox', { name: 'Documents' })
  // Every json document a reference resolves to and nothing else: the hero,
  // but not the two `_index` bodies, not the schemas, and not this page —
  // which would be inlined into itself until delivery ran out of depth.
  await expect(list.getByRole('option')).toHaveCount(1)
  await expect(list.getByRole('option')).toContainText('heroes/spring')
  // The component beside the name, which is what makes a row an instance.
  await expect(list.getByRole('option')).toContainText('hero')
  await expectToFit(page)
  await axeIsClean(page)

  // From the keyboard: the list is the tab stop, and an opened dialog has
  // nothing armed — so Enter alone writes nothing.
  await list.focus()
  await page.keyboard.press('Enter')
  await expect(picker).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')

  await expect(editor).toContainText('"hero": { "$ref": "heroes/spring" }')
  // And the person is back in the text they were typing in, not on the button
  // they passed through.
  await expect(editor).toBeFocused()

  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
})

test('the JSON view inserts a component as a block', async ({ page }) => {
  test.slow()
  const slug = await aProjectWithHeroes(page.request)
  // A document with no schema at all: the state a project is in before
  // anything is bound, and the one where neither affordance used to exist.
  await putDocument(page.request, { slug, key: 'notes/loose', type: 'json', content: {} })
  await page.goto(`/p/${slug}/content/notes/loose`)
  const editor = page.getByRole('textbox', { name: 'Document content' })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('{"blocks": [')

  await page.getByRole('button', { name: 'Insert component…' }).click()
  const picker = page.getByRole('dialog', { name: 'Insert a component' })
  // New block is the mode that opens: nothing has to exist for it to work.
  const components = picker.getByRole('listbox', { name: 'Components' })
  await expect(components.getByRole('option')).toHaveCount(2)
  await expectToFit(page)
  await axeIsClean(page)

  await components.getByRole('option', { name: /hero/ }).click()
  // The marker and the component's required fields, indented where the cursor
  // was — and the person back in the text they were typing in.
  await expect(editor).toContainText('"_component": "hero"')
  await expect(editor).toBeFocused()
})
