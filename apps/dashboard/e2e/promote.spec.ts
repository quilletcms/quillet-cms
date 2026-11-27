import type { APIRequestContext } from '@playwright/test'
import {
  createDeliveryKey,
  createProject,
  expect,
  expectFitsWhenNarrow,
  publishDocuments,
  putDocument,
  registerAccount,
  shot,
  signIn,
  test,
  unique,
  type DeliveryKey,
} from './helpers'

/**
 * Moving content between two environments, in a browser (promotion design §11).
 *
 * The walk that crosses every piece of this feature: clone an environment from
 * the dialog, change it, compare it back, promote part of it as drafts,
 * promote the rest with publish, read the published body through delivery, and
 * find the promotion in the audit panel and in the document's own history.
 * Then the refusal that makes the whole thing safe — a promotion measured
 * against a head somebody has moved since.
 *
 * Two tests rather than one per step, for the reason `flow.spec.ts` is one
 * test: every step here is only meaningful on the state the one before it left
 * behind, and there is no "promote a selection" without a compare and no
 * compare without two environments that differ. They are two rather than one
 * because the stale base is a *different* story with a different ending, and a
 * single test that told both would have to undo the first one to start the
 * second.
 *
 * What goes through the browser is what this file is about — the clone dialog,
 * the scope form, the table, the row diff, the confirmation, the results, the
 * audit panel, the history. The content each one operates on is written
 * through the API, as everywhere else in this suite: forty saves through the
 * editor would be `flow.spec.ts` run forty times.
 */

/** The project both tests start from: three documents, written and published. */
async function aPublishedProject(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, {
    slug: `promo-${unique()}`,
    name: 'Promotion',
    defaultLocale: 'en-US',
    // One locale, deliberately: the scope form's locale picker is
    // `scope-form.test.tsx`'s subject, and a second locale here would only
    // double every row in the report this file reads.
    locales: ['en-US'],
  })
  await putDocument(request, {
    slug,
    key: 'landing/hero',
    type: 'json',
    content: { title: 'Hello', cta: 'Go' },
    title: 'Hero',
  })
  await putDocument(request, {
    slug,
    key: 'guides/intro',
    type: 'md',
    content: '# Introduction\n\nWelcome.',
    title: 'Introduction',
  })
  await putDocument(request, {
    slug,
    key: 'notes/old',
    type: 'text',
    content: 'Something we will stop publishing.',
    title: 'An old note',
  })
  await publishDocuments(request, slug, [
    { key: 'landing/hero', locale: 'en-US' },
    { key: 'guides/intro', locale: 'en-US' },
    { key: 'notes/old', locale: 'en-US' },
  ])
  return slug
}

/**
 * One published document, read the way a website reads it — through the origin
 * the browser is already on.
 *
 * `helpers.readDelivery` addresses the API directly, which is the address a
 * real site is given and what `flow.spec.ts` is proving. Here the same request
 * goes through Vite's `/d` proxy instead, so this file follows whichever API
 * the dashboard it is driving was configured against rather than naming a port
 * of its own.
 */
async function deliver(
  request: APIRequestContext,
  key: DeliveryKey,
  slug: string,
  documentKey: string,
  env = 'prod',
): Promise<{ content: Record<string, unknown> }> {
  const credentials = Buffer.from(`${key.keyId}:${key.secret}`).toString('base64')
  const response = await request.get(`/d/v1/${slug}/${env}/content/${documentKey}`, {
    headers: { authorization: `Basic ${credentials}` },
  })
  expect(
    response.status(),
    `deliver ${documentKey} answered ${response.status()}: ${await response.text()}`,
  ).toBe(200)
  return (await response.json()) as { content: Record<string, unknown> }
}

test('clones an environment, promotes a selection into prod, and reads it back', async ({
  page,
  request,
}) => {
  test.slow()

  const email = await registerAccount(page.request, 'Ada Lovelace')
  await signIn(page.request, email)
  const slug = await aPublishedProject(page.request)
  const delivery = await createDeliveryKey(page.request, slug)

  // --- Clone prod into staging, from the dialog ----------------------------
  await page.goto(`/p/${slug}/settings/environments`)
  await page.getByRole('button', { name: 'Clone Prod' }).click()
  const clone = page.getByRole('dialog')
  await expect(clone.getByRole('heading', { name: 'Clone prod' })).toBeVisible()
  // The source is a field and not a sentence, and it is not typed into.
  await expect(clone.getByLabel('From')).toHaveValue('prod')
  await clone.getByLabel('Key').fill('staging')
  await clone.getByLabel('Name').fill('Staging')
  await clone.getByRole('checkbox', { name: 'Include unpublished drafts' }).click()
  await shot(page, 'promote-clone-dialog')
  await clone.getByRole('button', { name: 'Clone environment' }).click()

  await expect(clone).toBeHidden()
  // For this session, which is all the API gives the panel to say it with.
  await expect(page.getByText('Cloned from prod')).toBeVisible()
  await expectFitsWhenNarrow(page)

  // --- Make staging differ, three ways -------------------------------------
  await putDocument(page.request, {
    slug,
    env: 'staging',
    key: 'landing/hero',
    type: 'json',
    content: { title: 'Hello there', cta: 'Go now' },
    title: 'Hero',
    message: 'Reworded the headline',
  })
  await putDocument(page.request, {
    slug,
    env: 'staging',
    key: 'landing/spring',
    type: 'json',
    content: { title: 'Spring', cta: 'Shop' },
    title: 'Spring',
  })
  const deleted = await page.request.delete(
    `/api/v1/projects/${slug}/envs/staging/documents/notes/old?locale=en-US`,
  )
  expect(deleted.ok(), `delete notes/old answered ${deleted.status()}`).toBe(true)

  // --- Compare staging into prod -------------------------------------------
  // From the environments panel's own way in, which opens the screen with the
  // environment the dashboard is on as the target.
  await page.getByRole('link', { name: 'Compare & promote' }).click()
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/promote$`))
  await expect(page.getByRole('heading', { name: 'Choose what to compare' })).toBeVisible()
  await shot(page, 'promote-before-compare')

  const setup = page.getByRole('form', { name: 'What to compare' })
  await expect(setup.getByLabel('From', { exact: true })).toHaveValue('staging')
  await expect(setup.getByLabel('To', { exact: true })).toHaveValue('prod')
  await setup.getByRole('button', { name: 'Compare' }).click()

  // Every status §4.3 can answer, on one report. `Unchanged` is off by
  // default, so the fourth is asked for.
  await expect(page.getByRole('checkbox', { name: 'landing/spring (en-US)' })).toBeVisible()
  await page.getByRole('button', { name: 'Unchanged' }).click()

  const rowOf = (key: string) =>
    page.getByRole('row').filter({ has: page.getByRole('checkbox', { name: `${key} (en-US)` }) })
  await expect(rowOf('landing/spring')).toContainText('Added')
  await expect(rowOf('landing/hero')).toContainText('Changed')
  await expect(rowOf('notes/old')).toContainText('Removed')
  await expect(rowOf('guides/intro')).toContainText('Unchanged')
  await expectFitsWhenNarrow(page)
  await shot(page, 'promote-report')

  // --- One row's two bodies ------------------------------------------------
  await rowOf('landing/hero').getByRole('button', { name: 'Show diff' }).click()
  const diff = page.getByRole('group', { name: /^prod · v\d+ compared with staging · v\d+$/ })
  await expect(diff).toBeVisible()
  await expect(diff).toContainText('Hello there')
  await shot(page, 'promote-row-diff')
  await rowOf('landing/hero').getByRole('button', { name: 'Show diff' }).click()
  await expect(diff).toBeHidden()

  // --- Promote the added row as a draft ------------------------------------
  await page.getByRole('button', { name: 'Select', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Select all added' }).click()
  await page.getByRole('button', { name: 'Promote 1 document' }).click()

  const confirm = page.getByRole('dialog')
  await expect(
    confirm.getByRole('heading', { name: 'Promote 1 document from staging to prod?' }),
  ).toBeVisible()
  await expect(confirm).toContainText('1 will be added and 0 changed in prod.')
  await expect(confirm).toContainText('New drafts are created in prod; nothing is published.')
  await shot(page, 'promote-confirm-drafts')
  await confirm.getByRole('button', { name: 'Promote', exact: true }).click()

  const created = page.getByRole('list', { name: 'Promoted 1 document into prod.' })
  await expect(created).toContainText('landing/spring (en-US)')
  await expect(created).toContainText('Created')
  // A draft promotion publishes nothing, and the row says so by saying nothing.
  await expect(created.getByText('Published')).toHaveCount(0)
  await expectFitsWhenNarrow(page)
  await shot(page, 'promote-results-drafts')

  // --- And the changed row with publish ------------------------------------
  await page.getByRole('button', { name: 'Compare again' }).click()
  await expect(page.getByRole('checkbox', { name: 'landing/hero (en-US)' })).toBeVisible()
  await page.getByRole('button', { name: 'Select', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Select all changed' }).click()
  await page.getByRole('checkbox', { name: 'Publish after promoting' }).click()
  await page.getByRole('button', { name: 'Promote 1 document' }).click()

  const publishing = page.getByRole('dialog')
  await expect(publishing).toContainText(
    'They are published in prod as soon as the promotion finishes.',
  )
  await shot(page, 'promote-confirm-publish')
  await publishing.getByRole('button', { name: 'Promote and publish' }).click()

  const promoted = page.getByRole('list', { name: 'Promoted 1 document into prod.' })
  await expect(promoted).toContainText('landing/hero (en-US)')
  await expect(promoted).toContainText('Updated')
  await expect(promoted.getByText('Published')).toBeVisible()
  await shot(page, 'promote-results-published')

  // --- What a website now serves -------------------------------------------
  // The assertion the whole file exists for: the body somebody edited in
  // staging is the body `prod`'s delivery API answers with, and nothing in the
  // browser was told to publish it a second time.
  const live = await deliver(request, delivery, slug, 'landing/hero')
  expect(live.content).toEqual({ title: 'Hello there', cta: 'Go now' })

  // --- The trail -----------------------------------------------------------
  const recent = page.getByRole('button', { name: 'Recent promotions into Prod' })
  await expect(recent).toHaveAttribute('aria-expanded', 'true')
  const trail = page.getByRole('region', { name: 'Recent promotions into Prod' })
  // Two records, newest first: the draft promotion and the published one. The
  // clone is not among them and should not be — a record belongs to the
  // environment it wrote *into*, and the clone wrote into `staging`.
  await expect(trail.getByRole('listitem')).toHaveCount(2)
  const newest = trail.getByRole('listitem').first()
  await expect(newest).toContainText('staging')
  await expect(newest).toContainText('1 changed')
  await expect(newest).toContainText('published')
  await expectFitsWhenNarrow(page)
  await shot(page, 'promote-recent')

  // And the clone's own row, on the trail of the environment it created. A
  // clone says what it copied and how much of it, where a promotion says what
  // it changed (§9.7).
  await page.goto(`/p/${slug}/promote?env=staging`)
  const cloneTrail = page.getByRole('region', { name: 'Recent promotions into Staging' })
  await expect(cloneTrail.getByText(/^Cloned from prod · \d+ documents$/)).toBeVisible()

  // --- And the document's own history --------------------------------------
  await page.goto(`/p/${slug}/content/landing/hero`)
  await page.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'History' })
  await expect(history.getByText(/^Promoted from staging \(v\d+\)$/)).toBeVisible()
  await shot(page, 'promote-history')
})

test('refuses a promotion whose base moved, and recovers with Compare again', async ({ page }) => {
  test.slow()

  const email = await registerAccount(page.request, 'Ada Lovelace')
  await signIn(page.request, email)
  const slug = await aPublishedProject(page.request)

  // Two environments that differ in one document, made without the dialog:
  // the dialog is the test above's subject and a clone here would be a minute
  // spent re-proving it.
  const cloned = await page.request.post(`/api/v1/projects/${slug}/environments`, {
    data: { key: 'staging', name: 'Staging', cloneFrom: 'prod' },
  })
  expect(cloned.ok(), `clone answered ${cloned.status()}`).toBe(true)
  await putDocument(page.request, {
    slug,
    env: 'staging',
    key: 'landing/hero',
    type: 'json',
    content: { title: 'From staging', cta: 'Go' },
    title: 'Hero',
  })

  await page.goto(`/p/${slug}/promote`)
  const setup = page.getByRole('form', { name: 'What to compare' })
  await setup.getByRole('button', { name: 'Compare' }).click()
  await expect(page.getByRole('checkbox', { name: 'landing/hero (en-US)' })).toBeVisible()

  await page.getByRole('button', { name: 'Select', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Select all changed' }).click()

  // Somebody else edits the same document in the target, between the compare
  // and the promotion. This is the whole point of `baseHash`.
  await putDocument(page.request, {
    slug,
    key: 'landing/hero',
    type: 'json',
    content: { title: 'Edited in prod', cta: 'Go' },
    title: 'Hero',
    message: 'Somebody else got here first',
  })

  await page.getByRole('button', { name: 'Promote 1 document' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Promote', exact: true }).click()

  // §9.6: a banner over the table, and the row that moved marked with the head
  // it has now — not a dialog, and not a sentence about the request.
  const refusal = page.getByTestId('promote-refusal')
  await expect(refusal).toContainText('Changed in prod since you compared')
  await expect(
    page
      .getByRole('row')
      .filter({ has: page.getByRole('checkbox', { name: 'landing/hero (en-US)' }) }),
  ).toContainText('Changed in prod')
  await expectFitsWhenNarrow(page)
  await shot(page, 'promote-base-mismatch')

  // Nothing was applied: prod still serves what the other writer left.
  const head = await page.request.get(
    `/api/v1/projects/${slug}/envs/prod/documents/landing/hero?locale=en-US`,
  )
  expect(((await head.json()) as { content: { title: string } }).content.title).toBe(
    'Edited in prod',
  )

  // And the way out is the one the banner offers.
  await refusal.getByRole('button', { name: 'Compare again' }).click()
  await expect(refusal).toBeHidden()
  await expect(page.getByRole('checkbox', { name: 'landing/hero (en-US)' })).toBeVisible()
})
