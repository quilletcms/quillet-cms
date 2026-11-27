import {
  createDeliveryKey,
  createProject,
  expect,
  expectPublished,
  openRowMenu,
  publishDocuments,
  putDocument,
  readDelivery,
  readLake,
  shot,
  signIn,
  test,
  unique,
} from './helpers'

/**
 * A data lake from nothing to a site reading it (data lakes spec §15, criteria
 * 1 and 3).
 *
 * The copies are written through the API, because writing a copy is what
 * every other spec in this suite already proves; the lake is built in the
 * browser, because the lake screens are what this file is about. The last
 * reads are a website's: the lake through `/lake/:name`, and one of its copies
 * on its own through `/content/:key` — a copy gathered into a lake is still a
 * document a site can load by itself.
 *
 * One test rather than seven, for `flow.spec.ts`'s reason: each step is only
 * meaningful on the state the one before it left behind.
 */
test('an editor builds a data lake from two copies, publishes it, and delivery serves it in Ukrainian', async ({
  page,
  seed,
}) => {
  test.slow()

  // --- Two copies, published ----------------------------------------------
  await signIn(page.request, seed.owner)
  const slug = await createProject(page.request, {
    slug: `lake-flow-${unique()}`,
    name: 'Lake flow',
    locales: ['en-US', 'uk-UA', 'de-DE'],
  })
  await putDocument(page.request, { slug, key: 'common/done', type: 'text', content: 'Done' })
  await putDocument(page.request, {
    slug,
    key: 'common/done',
    locale: 'uk-UA',
    type: 'text',
    content: 'Готово',
  })
  await putDocument(page.request, {
    slug,
    key: 'errors/card-declined',
    type: 'text',
    content: 'Card declined',
  })
  await publishDocuments(page.request, slug, [
    { key: 'common/done', locale: 'en-US' },
    { key: 'common/done', locale: 'uk-UA' },
    { key: 'errors/card-declined', locale: 'en-US' },
  ])

  // --- A new data lake ----------------------------------------------------
  await page.goto(`/p/${slug}/content`)
  await page
    .getByRole('navigation', { name: 'Project sections' })
    .getByRole('link', { name: 'Data lakes' })
    .click()
  await page.getByRole('button', { name: 'New data lake' }).click()
  const create = page.getByRole('dialog', { name: 'New data lake' })
  await create.getByLabel('Name').fill('checkout-errors')
  await create.getByLabel('Title').fill('Checkout errors')
  await create.getByRole('button', { name: 'Create data lake' }).click()
  await expect(page).toHaveURL(/\/lakes\/checkout-errors(\?|$)/)
  await expect(page.getByText('No copies in this data lake yet')).toBeVisible()

  // --- Two copies, named, saved and published -----------------------------
  await page.getByRole('button', { name: 'Add copies' }).click()
  const picker = page.getByRole('dialog', { name: 'Add copies' })
  const copies = picker.getByRole('group', { name: 'Copies' })
  await copies.getByRole('checkbox', { name: 'common/done' }).click()
  await copies.getByRole('checkbox', { name: 'errors/card-declined' }).click()
  await expect(picker.getByRole('textbox', { name: 'Field name for common/done' })).toHaveValue(
    'done',
  )
  await expect(
    picker.getByRole('textbox', { name: 'Field name for errors/card-declined' }),
  ).toHaveValue('cardDeclined')
  await picker.getByRole('button', { name: 'Add 2 copies' }).click()
  await expect(picker).toHaveCount(0)

  const table = page.getByRole('table', { name: 'Fields' })
  await expect(table.getByRole('textbox', { name: /^Field name for / })).toHaveCount(2)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  // Saved: the fields route describes the rows now, so the marks are drawn.
  await expect(table.getByRole('list', { name: 'Translations of cardDeclined' })).toBeVisible()

  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Publish this data lake?' })
  // Both copies are live in the default locale, so nothing is named as empty.
  await expect(confirm.getByText(/will be delivered empty/)).toHaveCount(0)
  await confirm.getByRole('button', { name: 'Publish' }).click()
  await expectPublished(page)
  await shot(page, 'lakes-flow-published')

  // --- Read back, as a site reads it --------------------------------------
  const key = await createDeliveryKey(page.request, slug)
  const lake = await readLake(page.request, key, slug, 'checkout-errors', 'uk-UA')
  // Ukrainian where it is translated, the default locale's where it is not,
  // and in the order the fields were added (§15.1).
  expect(lake.fields).toEqual({ done: 'Готово', cardDeclined: 'Card declined' })
  expect(Object.keys(lake.fields)).toEqual(['done', 'cardDeclined'])

  // The copy is still served on its own (§15.3).
  const done = await readDelivery(page.request, key, slug, 'common/done', 'uk-UA')
  expect(done.content).toBe('Готово')

  // --- The copy knows it is in the lake -----------------------------------
  await page.goto(`/p/${slug}/content/common/done`)
  const inLakes = page
    .getByRole('region', { name: 'Used by' })
    .getByRole('region', { name: 'In data lakes' })
  await expect(inLakes.getByRole('link', { name: 'checkout-errors' })).toBeVisible()
  await expect(inLakes.getByText('as done', { exact: true })).toBeVisible()

  // …and so its delete is refused, naming the lake.
  const remove = (await openRowMenu(page, 'done')).getByRole('menuitem', { name: 'Delete (Del)' })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveAttribute('aria-description', 'In 1 data lake')
  await remove.click({ force: true })
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'This copy is in the data lake checkout-errors. Remove it from that data lake first.',
  )
})
