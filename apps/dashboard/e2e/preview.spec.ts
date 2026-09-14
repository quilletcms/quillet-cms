import AxeBuilder from '@axe-core/playwright'
import {
  createProject,
  expect,
  expectToFit,
  openComponent,
  publishDocuments,
  putDocument,
  signIn,
  test,
  unique,
} from './helpers'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * The builder's Preview tab end to end (design §7.1): the component drawn as a
 * page would show it, from a placeholder or from a real instance, at every
 * width the picker offers.
 *
 * On a project of its own, for the same reason `references.spec.ts` keeps
 * one: the worker's shared seed is read-only, and `landing/hero` there is not
 * bound to a schema — nothing this test could pick as an instance.
 */
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

/** What a hero holds: one required heading and one line beneath it. */
const HERO = {
  type: 'object',
  properties: { title: { type: 'string' }, subtitle: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

async function aProjectWithAHero(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `preview-${unique()}`, name: 'Preview' })
  await putDocument(request, { slug, key: '_schemas/hero', type: 'json', content: HERO })
  // Published before anything is bound to it, as `references.spec.ts` does:
  // the API refuses to publish a document whose schema has never been live.
  await publishDocuments(request, slug, [{ key: '_schemas/hero', locale: 'en-US' }])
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
    content: { title: 'Spring sale', subtitle: 'Everything must go' },
    title: 'Spring hero',
  })
  return slug
}

/**
 * The audit every new screen is held to (spec §9.4) — with the preview frame
 * excluded. `PreviewFrame`'s `sandbox="allow-same-origin"` carries no
 * `allow-scripts` on purpose (RULING B): axe-core has to run a content script
 * inside a frame to audit it, so a frame that cannot run any script at all is
 * one it can never finish scanning, whatever is drawn inside it. Confirmed by
 * running this suite without the exclusion first: `analyze()` hung until the
 * test's own timeout tore the browser context down from underneath it.
 */
async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .exclude('iframe[title="Preview"]')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

test('draws the component as a page would, from a placeholder or a real instance', async ({
  page,
}) => {
  test.slow()
  const slug = await aProjectWithAHero(page.request)
  await openComponent(page, slug, 'hero')

  await page.getByRole('tab', { name: 'Preview' }).click()
  const frameElement = page.locator('iframe[title="Preview"]')
  const frame = page.frameLocator('iframe[title="Preview"]')
  // The default is the placeholder: `title` is the component's only plain
  // string, so it is drawn as the heading, filled from its own label.
  await expect(frame.locator('body')).toContainText('Title')
  await expectToFit(page)
  await axeIsClean(page)

  // Switched to the seeded instance: its own text, not the placeholder's.
  await page.getByRole('combobox', { name: 'Preview data' }).click()
  await page.getByRole('option', { name: /heroes\/spring/ }).click()
  await expect(frame.locator('body')).toContainText('Spring sale')
  await expect(frame.locator('body')).not.toContainText('Title')

  // Phone narrows the frame to the width the device actually reports.
  await page.getByRole('radio', { name: 'Phone' }).click()
  await expect(frameElement).toHaveCSS('width', '390px')
})
