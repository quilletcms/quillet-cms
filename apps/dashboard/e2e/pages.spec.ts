import AxeBuilder from '@axe-core/playwright'
import {
  createProject,
  expect,
  expectToFit,
  fieldRow,
  putDocument,
  settle,
  signIn,
  test,
  unique,
} from './helpers'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * A page, end to end (design §3–§7): a page component made in one step from
 * the library, a page made from it in one more, and the SEO card it carries.
 *
 * The click-through between the form and the preview is unit-tested
 * (`test/editor/preview-pane.test.tsx`) rather than here — the mechanism is
 * React reaching into the frame's DOM, which jsdom exercises exactly as
 * faithfully as a browser does, and nothing about it needs a real one.
 *
 * On projects of its own throughout, for the same reason `references.spec.ts`
 * keeps one: every flow here writes a component, and the worker's shared seed
 * is read-only.
 */
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

/** The audit every new screen is held to (spec §9.4), the suite's own copy.
 *
 * `iframe[title="Preview"]` excluded exactly as `preview.spec.ts` does:
 * `PreviewFrame`'s sandbox carries no `allow-scripts` on purpose,
 * so axe-core's own content script can never finish auditing it — confirmed
 * by running this suite without the exclusion first, which hung until the
 * test's timeout tore the browser context down from underneath it.
 */
async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .exclude('iframe[title="Preview"]')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

/**
 * Lands on the frame, whichever layout the width is holding.
 *
 * Side by side above the 1024px breakpoint, the frame is already on screen.
 * At 1024px itself `document-editor.tsx` switches to Edit/Preview tabs with
 * Edit selected, and Radix unmounts the tab that is not — so the "open"
 * choice this suite is about and the tab that happens to be selected are two
 * different facts, and only the narrow project has a tab to select at all.
 */
async function goToPreviewTab(page: Page): Promise<void> {
  // The pane first: it is closed until somebody asks for it, and remembered
  // per document once they have — so the menu is asked rather than assumed.
  // Exact: with the pane open there is a "Close preview" on it too.
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  const item = page.getByRole('menuitemcheckbox', { name: 'Content preview' })
  if ((await item.getAttribute('aria-checked')) === 'true') await page.keyboard.press('Escape')
  else await item.click()
  await expect(item).toBeHidden()
  // The `narrow` project is the only one with a tab to select — `expectToFit`
  // reads the same project name for the same reason (`helpers.ts`). Asking
  // the DOM instead (`getByRole('tab', …).count()`) races the editor's own
  // loading skeleton: right after a `goto` it is reliably zero whichever
  // layout is coming, which is silence, not an answer.
  if (test.info().project.name !== 'narrow') return
  await page.getByRole('tab', { name: 'Content preview' }).click()
  // Below 1280 px the Preview button's name is a tooltip, shown while the
  // button has the focus the menu handed back. The click above took it, and
  // axe would read a tooltip halfway through its fade as low contrast.
  await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0)
}

/** The other side of the same pair, to reach a form field the Preview tab hid. */
async function goToEditTab(page: Page): Promise<void> {
  if (test.info().project.name !== 'narrow') return
  await page.getByRole('tab', { name: 'Edit' }).click()
}

test('a page component is made in one step, seeded with an SEO group', async ({ page }) => {
  test.slow()
  const slug = await createProject(page.request, { slug: `pagec-${unique()}`, name: 'Pages' })
  await page.goto(`/p/${slug}/components`)

  await page.getByRole('button', { name: 'New' }).click()
  await page.getByRole('menuitem', { name: 'Page' }).click()
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/components/new\\?.*kind=page`))

  // Seeded rather than blank: the SEO group is already on the field
  // list, by its property name — `pageSeedSchema` calls it `seo`.
  await expect(fieldRow(page, 'seo')).toBeVisible()
  await expectToFit(page)
  await axeIsClean(page)

  const name = page.getByLabel('Name')
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await name.fill('landing-page')
  await save.click()

  // Written and opened on the builder, exactly as an ordinary new component
  // is (`components.spec.ts`, which asserts the same way and no further: the
  // create navigates onto a freshly mounted route, and the "Saved." banner
  // belongs to the instance that is gone by the time it would be read).
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/components/landing-page`))
  const saved = await page.request.get(
    `/api/v1/projects/${slug}/envs/prod/documents/_schemas%2Flanding-page?locale=en-US`,
  )
  expect(saved.ok(), await saved.text()).toBe(true)
  const body = (await saved.json()) as {
    content: {
      'x-quillet'?: { page?: boolean }
      properties: { seo?: { 'x-quillet'?: { role?: string } } }
    }
  }
  expect(body.content['x-quillet']?.page).toBe(true)
  // The builder used to drop `x-quillet.role` on every save, which meant
  // the seeded SEO group looked right on screen but saved as an ordinary
  // group — `readSeo` would never find it again.
  expect(body.content.properties.seo?.['x-quillet']?.role).toBe('seo')
})

/** A page component and an ordinary one, side by side, for the filter test. */
async function aProjectWithAPageComponent(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `page-${unique()}`, name: 'Pages' })
  await putDocument(request, {
    slug,
    key: '_schemas/hero',
    type: 'json',
    content: {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
      additionalProperties: false,
    },
    title: 'Hero',
  })
  await putDocument(request, {
    slug,
    key: '_schemas/landing-page',
    type: 'json',
    content: {
      type: 'object',
      properties: {
        headline: { type: 'string', 'x-quillet': { label: 'Headline' } },
        seo: {
          type: 'object',
          'x-quillet': { role: 'seo', label: 'SEO' },
          properties: {
            title: { type: 'string', 'x-quillet': { label: 'Title' } },
            description: {
              type: 'string',
              'x-quillet': { label: 'Description', widget: 'textarea' },
            },
            noIndex: { type: 'boolean', 'x-quillet': { label: 'Hide from search engines' } },
          },
          additionalProperties: false,
        },
      },
      required: ['headline'],
      additionalProperties: false,
      'x-quillet': { page: true, order: ['headline', 'seo'] },
    },
    title: 'Landing page',
  })
  return slug
}

test('a page is made from Content, offered only page components, and previews when asked', async ({
  page,
}) => {
  test.slow()
  const slug = await aProjectWithAPageComponent(page.request)
  await page.goto(`/p/${slug}/content`)

  // Exact: with no page written yet, Start here offers a "New page" button,
  // and "New" matches it by substring.
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Page' }).click()
  const dialog = page.getByRole('dialog', { name: 'New page' })
  await expect(dialog).toBeVisible()

  // `hero` is a component like any other; `landing-page` is the one flagged
  // a page (§3.5) — and this list is the one place that flag is a filter
  // rather than a fact reported after the fact.
  const picker = dialog.getByRole('combobox', { name: 'Component' })
  await picker.click()
  // The open listbox itself carries no accessible name of its own (Radix
  // names the trigger, not the popup it opens) — the select being open at
  // all is what makes `getByRole('listbox')` unambiguous here.
  const options = page.getByRole('listbox').getByRole('option')
  await expect(options).toHaveCount(1)
  await expect(options.first()).toHaveText('Landing page')
  await options.first().click()

  const key = dialog.getByLabel('Key')
  await key.fill('pages/about')
  // The button arms only once the key is checked, and fades from its
  // disabled look as it does. Under load the check can land after a first
  // settle, and axe then reads the colour halfway through the fade — so
  // wait for it armed, then for the fade to end.
  const create = dialog.getByRole('button', { name: 'Create instance' })
  await expect(create).toBeEnabled()
  await expect(create).not.toHaveAttribute('aria-disabled', 'true')
  await settle(dialog)
  await axeIsClean(page)
  await expectToFit(page)

  await create.click()
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/content/pages/about`))

  // Closed until asked for, on a page as on anything else: the pane takes half
  // the editor, and the form is what the screen is for.
  await expect(page.getByLabel('Headline')).toBeVisible()
  await expect(page.getByTitle('Preview')).toHaveCount(0)
  const frame = page.frameLocator('iframe[title="Preview"]')
  await goToPreviewTab(page)
  await expect(page.getByTitle('Preview')).toBeVisible()
  await expectToFit(page)
  await axeIsClean(page)

  // Typed into, and the frame redraws with it — the whole reason for a
  // pane beside the form rather than a page to go and look at. Back on
  // Edit first: at 1024px the two are tabs, and typing into a field Radix has
  // unmounted writes nothing.
  await goToEditTab(page)
  await page.getByLabel('Headline').fill('About our team')
  await goToPreviewTab(page)
  await expect(frame.locator('body')).toContainText('About our team')
})

test('the SEO card warns past 60 characters, and says a noIndex page is excluded from search', async ({
  page,
}) => {
  test.slow()
  const slug = await aProjectWithAPageComponent(page.request)
  // Bound through the folder rather than a per-document `schema` (`putDocument`
  // carries no such field, matching every other seeder in this suite,
  // e.g. `references.spec.ts`'s `heroes/_index`) — `pages/about` then answers
  // to `landing-page` the same way a document made through the New dialog does.
  await putDocument(page.request, {
    slug,
    key: 'pages/_index',
    type: 'json',
    content: { defaultSchema: 'landing-page' },
  })
  await putDocument(page.request, {
    slug,
    key: 'pages/about',
    type: 'json',
    content: { headline: 'About us', seo: {} },
    title: 'About',
  })
  await page.goto(`/p/${slug}/content/pages/about`)

  const frame = page.frameLocator('iframe[title="Preview"]')
  await goToPreviewTab(page)
  await expect(page.getByTitle('Preview')).toBeVisible()
  await expectToFit(page)
  await axeIsClean(page)

  // The form and the card are two tabs at 1024px — Edit for the
  // field, Preview for what it says about it.
  await goToEditTab(page)
  const seoGroup = page.getByRole('group', { name: 'SEO' })
  const title = seoGroup.getByRole('textbox', { name: 'Title' })
  // Sixty is Google's own cutoff (design §6), not a length this schema
  // refuses — the counter is the only thing that reacts to it.
  await title.fill('A title written to run well past the sixty character search limit')
  await goToPreviewTab(page)
  await expect(frame.getByText('May be cut off in search results.')).toBeVisible()

  // Unchecked, the card says nothing about being excluded — only a page that
  // actually is one gets the sentence.
  await expect(frame.getByText('Excluded from search results.')).toHaveCount(0)
  await goToEditTab(page)
  await seoGroup.getByRole('checkbox', { name: 'Hide from search engines' }).click()
  await goToPreviewTab(page)
  await expect(frame.getByText('Excluded from search results.')).toBeVisible()
})
