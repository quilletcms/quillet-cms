import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import {
  createEnvironment,
  createProject,
  expect,
  expectBoxToFit,
  expectFitsWhenNarrow,
  mintKey,
  pathIs,
  putDocument,
  serverError,
  settle,
  shot,
  signIn,
  stall,
  test,
  unique,
} from './helpers'

/**
 * The locale picker and the environment delete, in a real browser at both
 * widths (spec §9.5): what they do, what they look like while doing it, and
 * whether axe has anything to say.
 *
 * The division of labour with the unit tests is the one `component-states.spec.ts`
 * describes: those say what the picker and the dialog *do* — which sentence
 * lands under which field, which tag the API keeps — and this file says what
 * they look like while doing it, and that they are reachable and audit clean
 * where they stand. So each test arrives at a screen, waits for the one thing
 * that proves it is there, photographs it, measures it at 1024 and hands it to
 * axe.
 *
 * Every test here writes — a locale added, an environment removed — so each
 * one makes a project of its own rather than touching the worker's shared
 * `seed`, which every other suite reads and none may change. The two states
 * that cannot be produced on demand, a request in flight and one that failed,
 * come from `page.route` against the one query each screen depends on.
 */

test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

const localesList = pathIs('/api/v1/locales')
const environmentDetail = (slug: string, env: string) =>
  pathIs(`/api/v1/projects/${slug}/environments/${env}`)

/** The audit every screen in this file is held to (spec §9.4). */
async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

test.describe('the locale picker', () => {
  test('adds a locale from the keyboard, and the API keeps it', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `locales-${unique()}` })
    await page.goto(`/p/${slug}/settings`)

    const box = page.getByRole('combobox', { name: 'Locales' })
    const list = page.getByRole('listbox', { name: 'Locales' })
    await box.fill('French')
    await expect(list).toBeVisible()
    await expectBoxToFit(page, list)
    await shot(page, 'settings-locales-searching')
    await axeIsClean(page)

    // Narrowed to one entry before the keyboard takes it: the catalogue is
    // language-and-region throughout, so "French" alone offers seventeen
    // countries and Enter would take whichever sorts first. Typing aims at the
    // first match, which is why no ArrowDown is needed here.
    await box.fill('fr-FR')
    await expect(list.getByRole('option')).toHaveCount(1)
    await page.keyboard.press('Enter')

    await expect(page.getByRole('button', { name: 'Remove French (France)' })).toBeVisible()
    await expect(box).toHaveValue('')
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-locales-populated')
    await axeIsClean(page)

    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Saved.')).toBeVisible()
    const project = await page.request.get(`/api/v1/projects/${slug}`)
    expect((await project.json()).locales).toEqual(['en-US', 'de-DE', 'fr-FR'])
  })

  test('refuses to remove a locale that still has documents, under the field', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `in-use-${unique()}` })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      locale: 'de-DE',
      type: 'json',
      content: { title: 'Hallo' },
    })
    await page.goto(`/p/${slug}/settings`)
    await page.getByRole('button', { name: 'Remove German (Germany)' }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()

    await expect(page.getByRole('combobox', { name: 'Locales' })).toHaveAccessibleDescription(
      /Remove the 1 document in de-DE first\. Among them: landing\/hero\./,
    )
    // A refusal about one input is not page-level news (spec §9.2).
    await expect(page.getByTestId('form-banner')).toHaveCount(0)
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-locales-refused')
    await axeIsClean(page)
  })

  test('loading', async ({ page, seed }) => {
    // Held from the moment the form is on screen rather than from the request,
    // so a route the dev server is still compiling does not eat the wait: the
    // chips are drawn from the project's own tags and are there before the
    // catalogue is.
    const chip = page.getByRole('button', { name: 'Remove en-US' })
    await stall(page, localesList, { ms: 2500, loading: chip })
    await page.goto(`/p/${seed.full}/settings`)
    // Chips are drawn from the tags while the names are still on their way,
    // and stay removable.
    await expect(chip).toBeVisible()
    await page.getByRole('combobox', { name: 'Locales' }).click()
    // The sentence is in the page twice — once announced, once drawn — so it
    // is asserted through the live region rather than by text.
    await expect(page.getByRole('status').filter({ hasText: 'Loading locales…' })).toHaveCount(1)
    await shot(page, 'settings-locales-loading')
  })

  test('error', async ({ page, seed }) => {
    await serverError(page, localesList)
    await page.goto(`/p/${seed.full}/settings`)
    const box = page.getByRole('combobox', { name: 'Locales' })
    await expect(box).toHaveAccessibleDescription(/Could not load the list of locales\./)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    // Not a page-level failure: the form is still there to be used.
    await expect(page.getByRole('button', { name: 'Remove en-US' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-locales-error')
    await axeIsClean(page)
  })

  test('the same picker on the create form, with the default following the first pick', async ({
    page,
  }) => {
    await page.goto('/projects/new')
    await page.getByLabel('Name').fill('Acme')
    await page.getByLabel('Slug').fill(`new-${unique()}`)

    const box = page.getByRole('combobox', { name: 'Locales' })
    for (const tag of ['en-US', 'de-DE']) {
      await box.fill(tag)
      await expect(page.getByRole('listbox', { name: 'Locales' }).getByRole('option')).toHaveCount(
        1,
      )
      await page.keyboard.press('Enter')
    }
    await expect(page.getByRole('button', { name: 'Remove English (United States)' })).toBeVisible()
    // Photographed with a default on it rather than blank: the first locale
    // picked becomes it, which is the state this screen is always in by the
    // time somebody reaches the button.
    await expect(page.getByLabel('Default locale')).toHaveValue('en-US')
    await expectFitsWhenNarrow(page)
    await shot(page, 'projects-new-locales')
    await axeIsClean(page)
  })
})

test.describe('deleting an environment', () => {
  /** A project with a `staging` that holds one document and one key. */
  async function projectWithStaging(page: Page): Promise<string> {
    const slug = await createProject(page.request, { slug: `envs-${unique()}` })
    await createEnvironment(page.request, slug, 'staging', 'Staging')
    await putDocument(page.request, {
      slug,
      env: 'staging',
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Hi' },
    })
    await mintKey(page.request, slug, {
      name: 'Staging site',
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'staging',
    })
    return slug
  }

  test('names what goes, deletes it, and the switcher forgets it', async ({ page }) => {
    const slug = await projectWithStaging(page)
    await page.goto(`/p/${slug}/settings/environments?env=staging`)
    await expect(page.getByRole('combobox', { name: 'Environment' })).toHaveText('Staging')

    await page.getByRole('button', { name: 'Delete Staging' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete staging?' })
    await expect(dialog).toContainText(
      'Its 1 document and 1 key go with it. This cannot be undone.',
    )
    await settle(dialog)
    await expectBoxToFit(page, dialog)
    await shot(page, 'settings-environment-delete')
    await axeIsClean(page)

    await dialog.getByRole('button', { name: 'Delete environment' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('main').getByText('Staging', { exact: true })).toHaveCount(0)
    await expect(page).toHaveURL(/env=main/)
    await expect(page.getByRole('combobox', { name: 'Environment' })).toHaveText('Main')
    await expectFitsWhenNarrow(page)
    await shot(page, 'settings-environments-after-delete')

    const environments = await page.request.get(`/api/v1/projects/${slug}/environments`)
    expect((await environments.json()).map((env: { key: string }) => env.key)).toEqual(['main'])
  })

  test('a count that failed is retried inside the dialog', async ({ page }) => {
    const slug = await projectWithStaging(page)
    // Held in a const: `page.unroute` removes a route by the same matcher
    // reference, and `environmentDetail(…)` builds a new function each call.
    const detail = environmentDetail(slug, 'staging')
    await serverError(page, detail)
    await page.goto(`/p/${slug}/settings/environments`)
    await page.getByRole('button', { name: 'Delete Staging' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Could not count what goes with it.')
    await expect(dialog.getByRole('button', { name: 'Delete environment' })).toBeDisabled()
    await settle(dialog)
    await shot(page, 'settings-environment-delete-error')
    await axeIsClean(page)

    await page.unroute(detail)
    await dialog.getByRole('button', { name: 'Try again' }).click()
    await expect(dialog).toContainText('Its 1 document and 1 key go with it.')
    await expect(dialog.getByRole('button', { name: 'Delete environment' })).toBeEnabled()
  })

  test('the keys it took with it read as revoked on the screen that lists them', async ({
    page,
  }) => {
    const slug = await projectWithStaging(page)
    // Read first, so the key is in the browser's cache as a live key bound to
    // staging *before* anything deletes it: a delete that only dropped what it
    // could see would leave this screen offering to revoke a key the API has
    // already revoked, which is the one thing this test is here to catch.
    await page.goto(`/p/${slug}/settings/keys`)
    await expect(page.getByRole('button', { name: 'Revoke Staging site' })).toBeVisible()

    await page.getByRole('link', { name: 'Environments' }).click()
    await page.getByRole('button', { name: 'Delete Staging' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete staging?' })
    await expect(dialog).toContainText('Its 1 document and 1 key go with it.')
    await dialog.getByRole('button', { name: 'Delete environment' }).click()
    await expect(dialog).toHaveCount(0)

    // The Keys panel was not on screen while any of that happened, so what it
    // draws is whatever the delete left behind in the cache — and the API
    // revoked that key on the way out and unbound it from the environment.
    await page.getByRole('link', { name: 'Keys' }).click()
    const row = page.getByRole('row').filter({ hasText: 'Staging site' })
    await expect(row).toContainText('Revoked')
    await expect(row).toContainText('Every environment')
    await expect(page.getByRole('button', { name: 'Revoke Staging site' })).toHaveCount(0)
    await shot(page, 'settings-keys-after-delete')
  })

  test('main has no Delete, and an editor sees none at all', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/settings/environments`)
    await expect(page.getByRole('button', { name: 'Delete Staging' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delete Main' })).toHaveCount(0)

    await signIn(page.request, seed.editor)
    await page.goto(`/p/${seed.full}/settings/environments`)
    await expect(page.getByText('Staging', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0)
  })
})
