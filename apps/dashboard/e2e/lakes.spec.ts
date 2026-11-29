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
import { seedLakeProject, seedLargeLake } from './seeders'

/**
 * A data lake from nothing to a site reading it (data lakes spec §15, criteria
 * 1 and 3), its fields as paths (nested lake paths spec §13, criteria 1, 2
 * and 5).
 *
 * The copies are written through the API, because writing a copy is what
 * every other spec in this suite already proves; the lake is built in the
 * browser, because the lake screens are what this file is about. The last
 * reads are a website's: the lake through `/lake/:name`, a tree of the paths,
 * and one of its copies on its own through `/content/:key` — a copy gathered
 * into a lake is still a document a site can load by itself.
 *
 * One test rather than seven, for `flow.spec.ts`'s reason: each step is only
 * meaningful on the state the one before it left behind.
 */
test('an editor builds a nested data lake from two copies and a folder, publishes it, and delivery serves it as a tree in Ukrainian', async ({
  page,
  seed,
}) => {
  test.slow()

  // --- Four copies, published ---------------------------------------------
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
  await putDocument(page.request, {
    slug,
    key: 'general/buttons/add',
    type: 'text',
    content: 'Add',
  })
  await putDocument(page.request, {
    slug,
    key: 'general/buttons/dialog/close',
    type: 'text',
    content: 'Close',
  })
  await publishDocuments(page.request, slug, [
    { key: 'common/done', locale: 'en-US' },
    { key: 'common/done', locale: 'uk-UA' },
    { key: 'errors/card-declined', locale: 'en-US' },
    { key: 'general/buttons/add', locale: 'en-US' },
    { key: 'general/buttons/dialog/close', locale: 'en-US' },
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

  // --- Two copies and a folder, each given the path its key spells --------
  await page.getByRole('button', { name: 'Add copies' }).click()
  const picker = page.getByRole('dialog', { name: 'Add copies' })
  const copies = picker.getByRole('group', { name: 'Copies' })
  await copies.getByRole('checkbox', { name: 'common/done' }).click()
  await copies.getByRole('checkbox', { name: 'errors/card-declined' }).click()
  await expect(picker.getByRole('textbox', { name: 'Path for common/done' })).toHaveValue(
    'common.done',
  )
  await expect(picker.getByRole('textbox', { name: 'Path for errors/card-declined' })).toHaveValue(
    'errors.card-declined',
  )
  // Every copy under the folder, at any depth, in one action (§13.5).
  await picker.getByLabel('Add a folder').selectOption({ label: 'general/buttons/ (2)' })
  await picker.getByRole('button', { name: 'Add folder' }).click()
  await expect(picker.getByRole('textbox', { name: 'Path for general/buttons/add' })).toHaveValue(
    'general.buttons.add',
  )
  await expect(
    picker.getByRole('textbox', { name: 'Path for general/buttons/dialog/close' }),
  ).toHaveValue('general.buttons.dialog.close')
  await picker.getByRole('button', { name: 'Add 4 copies' }).click()
  await expect(picker).toHaveCount(0)

  const table = page.getByRole('table', { name: 'Fields' })
  const paths = table.getByRole('textbox', { name: /^Path for / })
  const drawn = () =>
    paths.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))
  await expect(paths).toHaveCount(4)
  await expect
    .poll(drawn)
    .toEqual([
      'common.done',
      'errors.card-declined',
      'general.buttons.add',
      'general.buttons.dialog.close',
    ])

  // --- A row moves when its edit is committed, and only then --------------
  // Enter moves the row to where its path sorts and keeps the caret in it;
  // typing on holds it there; Tab lets it take its new place.
  const close = table.getByRole('textbox', { name: 'Path for general/buttons/dialog/close' })
  await close.fill('a.close')
  await expect
    .poll(drawn)
    .toEqual(['common.done', 'errors.card-declined', 'general.buttons.add', 'a.close'])
  await close.press('Enter')
  await expect
    .poll(drawn)
    .toEqual(['a.close', 'common.done', 'errors.card-declined', 'general.buttons.add'])
  await expect(close).toBeFocused()
  await close.press('Home')
  await page.keyboard.type('z')
  await expect(close).toHaveValue('za.close')
  await expect(close).toBeFocused()
  await expect
    .poll(drawn)
    .toEqual(['za.close', 'common.done', 'errors.card-declined', 'general.buttons.add'])
  await page.keyboard.press('Tab')
  await expect
    .poll(drawn)
    .toEqual(['common.done', 'errors.card-declined', 'general.buttons.add', 'za.close'])
  await close.fill('general.buttons.dialog.close')
  await close.press('Tab')
  await expect
    .poll(drawn)
    .toEqual([
      'common.done',
      'errors.card-declined',
      'general.buttons.add',
      'general.buttons.dialog.close',
    ])

  // --- A copy and a group at once cannot be saved (§13.2) -----------------
  const save = page.getByRole('button', { name: 'Save', exact: true })
  const donePath = table.getByRole('textbox', { name: 'Path for common/done' })
  const declined = table.getByRole('textbox', { name: 'Path for errors/card-declined' })
  await donePath.fill('errors')
  await expect(donePath).toHaveAttribute('aria-invalid', 'true')
  await expect(donePath).toHaveAccessibleDescription(
    '"errors.card-declined" is inside this path, so it is a group. A path is a copy or a group, not both.',
  )
  await expect(declined).toHaveAttribute('aria-invalid', 'true')
  await expect(declined).toHaveAccessibleDescription(
    'This is inside "errors", which is already a copy. A path is a copy or a group, not both.',
  )
  await expect(save).toHaveAccessibleDescription('Fix the paths first')

  // --- Named back, saved and published ------------------------------------
  await donePath.fill('common.done')
  await expect(declined).not.toHaveAttribute('aria-invalid', 'true')
  await save.click()
  // Saved: the fields route describes the rows now, so the marks are drawn.
  await expect(
    table.getByRole('list', { name: 'Translations of errors.card-declined' }),
  ).toBeVisible()

  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Publish this data lake?' })
  // Every copy is live in the default locale, so nothing is named as empty.
  await expect(confirm.getByText(/will be empty in/)).toHaveCount(0)
  await confirm.getByRole('button', { name: 'Publish' }).click()
  await expectPublished(page)
  await shot(page, 'lakes-flow-published')

  // --- Read back, as a site reads it --------------------------------------
  const key = await createDeliveryKey(page.request, slug)
  const lake = await readLake(page.request, key, slug, 'checkout-errors', 'uk-UA')
  // A tree of the paths (§13.1, §13.5): Ukrainian where it is translated,
  // the default locale's where it is not.
  expect(lake.fields).toEqual({
    common: { done: 'Готово' },
    errors: { 'card-declined': 'Card declined' },
    general: { buttons: { add: 'Add', dialog: { close: 'Close' } } },
  })
  // `_meta` stays flat, by path, in the order the fields were added.
  expect(Object.keys(lake._meta.fields)).toEqual([
    'common.done',
    'errors.card-declined',
    'general.buttons.add',
    'general.buttons.dialog.close',
  ])

  // The copy is still served on its own (§15.3).
  const done = await readDelivery(page.request, key, slug, 'common/done', 'uk-UA')
  expect(done.content).toBe('Готово')

  // --- The copy knows it is in the lake -----------------------------------
  await page.goto(`/p/${slug}/content/common/done`)
  const inLakes = page
    .getByRole('region', { name: 'Used by' })
    .getByRole('region', { name: 'In data lakes' })
  await expect(inLakes.getByRole('link', { name: 'checkout-errors' })).toBeVisible()
  await expect(inLakes.getByText('as common.done', { exact: true })).toBeVisible()

  // …and so its delete is refused, naming the lake.
  const remove = (await openRowMenu(page, 'done')).getByRole('menuitem', { name: 'Delete (Del)' })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveAttribute('aria-description', 'In 1 data lake')
  await remove.click({ force: true })
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'This copy is in the data lake checkout-errors. Remove it from that data lake first.',
  )
})

/**
 * A lake saved on CMS 1.4.0, before fields were paths (§13.3): its camelCase
 * names are one-segment paths, so it opens with nothing to fix and nothing to
 * save, and a rename saves it with every other name as it was, in the order
 * it was stored.
 */
test('a lake saved with 1.4.0 names opens and saves unchanged', async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
  const slug = await seedLakeProject(page.request)
  await page.goto(`/p/${slug}/lakes/checkout-errors`)
  const table = page.getByRole('table', { name: 'Fields' })
  await expect(table.getByRole('textbox', { name: /^Path for / })).toHaveCount(4)
  await expect(table.locator('input[aria-invalid="true"]')).toHaveCount(0)
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toHaveAttribute('aria-disabled', 'true')

  await table.getByRole('textbox', { name: 'Path for errors/retry' }).fill('retryLater')
  await save.click()
  await expect(save).toHaveAttribute('aria-disabled', 'true')

  const stored = async () => {
    const response = await page.request.get(
      `/api/v1/projects/${slug}/envs/prod/documents/_lakes/checkout-errors?locale=en-US`,
    )
    expect(response.ok()).toBe(true)
    const { content } = (await response.json()) as { content: Record<string, unknown> }
    return Object.keys(content)
  }
  await expect.poll(stored).toEqual(['done', 'cardDeclined', 'expired', 'retryLater'])
})

/**
 * A lake at the cap (10 000 fields) is drawn a window at a time and stays
 * usable: a table of 10 000 rows by its count, a far row reached by scrolling,
 * its path changed and saved, and Tab carrying on past the rows first drawn.
 * The full 10 000 rather than a few thousand: the lake is one write and one
 * read, and the page draws the same window either way, so the cap itself
 * costs the suite little.
 */
test('a lake of 10 000 fields scrolls to a far row, takes its new path and saves it', async ({
  page,
  seed,
}) => {
  test.slow()
  await signIn(page.request, seed.owner)
  const slug = await createProject(page.request, { slug: `lake-big-${unique()}`, name: 'Big' })
  await seedLargeLake(page.request, slug, 'big', 10_000)

  await page.goto(`/p/${slug}/lakes/big`)
  const table = page.getByRole('table', { name: 'Fields' })
  const first = table.getByRole('textbox', { name: 'Path for bulk/copy-0' })
  await expect(first).toHaveValue('group-0.item-0')
  await expect(table).toHaveAttribute('aria-rowcount', '10001')
  // A window, not ten thousand rows.
  expect(await table.locator('tbody tr[data-row]').count()).toBeLessThan(80)

  // --- Tab goes on past the rows first drawn --------------------------------
  await first.focus()
  // Three stops a row — the path, the copy, the row's menu — so 120 presses
  // land forty rows down, past the twenty drawn when the page opened.
  for (let i = 0; i < 120; i++) await page.keyboard.press('Tab')
  const reached = await page.evaluate(() =>
    Number(document.activeElement?.closest('tr')?.getAttribute('aria-rowindex')),
  )
  expect(reached).toBeGreaterThan(40)

  // --- And Shift+Tab back up, past where the window started -----------------
  // Thirty rows back: the rows above the window are drawn as it moves, so
  // every press lands on the stop before — in the same column, thirty up.
  for (let i = 0; i < 90; i++) await page.keyboard.press('Shift+Tab')
  const back = await page.evaluate(() =>
    Number(document.activeElement?.closest('tr')?.getAttribute('aria-rowindex')),
  )
  expect(back).toBe(reached - 30)

  const box = table.locator('xpath=..')
  /** Whether `field` is inside what the scroll box shows, below its sticky header. */
  const inView = (field: typeof first) =>
    field.evaluate((element) => {
      const scroller = element.closest('table')?.parentElement as HTMLElement
      const view = scroller.getBoundingClientRect()
      const header = scroller.querySelector('thead')?.getBoundingClientRect().height ?? 0
      const own = element.getBoundingClientRect()
      return own.top >= view.top + header - 1 && own.bottom <= view.bottom + 1
    })

  // --- Enter takes a row to where its new path sorts, and focus with it -----
  await box.evaluate((element) => element.scrollTo({ top: 0 }))
  await first.fill('group-99.item-9998-moved')
  await first.press('Enter')
  await expect(first).toBeFocused()
  await expect(first.locator('xpath=ancestor::tr')).toHaveAttribute('aria-rowindex', '10000')
  await expect.poll(() => inView(first)).toBe(true)
  // And back to the top the same way.
  await first.fill('group-0.item-0')
  await first.press('Enter')
  await expect(first).toBeFocused()
  await expect(first.locator('xpath=ancestor::tr')).toHaveAttribute('aria-rowindex', '2')
  await expect.poll(() => inView(first)).toBe(true)

  // --- A Tab out of a path moves the row too, and says where ----------------
  // The row moves as its path loses focus, before the Tab lands on the row's
  // copy, so the copy takes focus where the row now is — not `<body>`.
  await first.fill('group-99.item-9998-moved')
  await page.keyboard.press('Tab')
  const link = table.getByRole('link', { name: 'bulk/copy-0', exact: true })
  await expect(link).toBeFocused()
  await expect(first.locator('xpath=ancestor::tr')).toHaveAttribute('aria-rowindex', '10000')
  await expect(page.getByText('Moved to row 10 000.')).toBeVisible()
  await expect.poll(() => inView(link)).toBe(true)
  await first.fill('group-0.item-0')
  await first.press('Enter')
  await expect(first.locator('xpath=ancestor::tr')).toHaveAttribute('aria-rowindex', '2')

  // --- A Save the paths block goes to the first row that says why -----------
  const second = table.getByRole('textbox', { name: 'Path for bulk/copy-1', exact: true })
  await second.fill('group-50.item-5000')
  // `aria-disabled` already, which Playwright will not click unforced; a
  // person can, and hears why it did nothing — and is taken to the row.
  await page.getByRole('button', { name: 'Save', exact: true }).click({ force: true })
  // Stored before bulk/copy-5000, the renamed row is the first of the two.
  await expect(second).toBeFocused()
  await expect(second).toHaveAttribute('aria-invalid', 'true')
  await expect.poll(() => inView(second)).toBe(true)
  await second.fill('group-0.item-1')
  await second.press('Enter')
  await expect(second).toBeFocused()

  // --- The last row, scrolled to, renamed and saved -------------------------
  await box.evaluate((element) => element.scrollTo({ top: element.scrollHeight }))
  const far = table.getByRole('textbox', { name: 'Path for bulk/copy-9999' })
  await expect(far).toHaveValue('group-99.item-9999')
  await expect(far.locator('xpath=ancestor::tr')).toHaveAttribute('aria-rowindex', '10001')
  await shot(page, 'lakes-lake-large-scrolled')
  await far.fill('zz.far')
  await far.press('Enter')
  await expect(far).toBeFocused()
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await save.click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await expect(save).toHaveAttribute('aria-disabled', 'true')

  // --- Read back --------------------------------------------------------------
  const response = await page.request.get(
    `/api/v1/projects/${slug}/envs/prod/documents/_lakes/big?locale=en-US`,
  )
  expect(response.ok()).toBe(true)
  const { content } = (await response.json()) as { content: Record<string, { $ref: string }> }
  expect(Object.keys(content)).toHaveLength(10_000)
  expect(content['zz.far']).toEqual({ $ref: 'bulk/copy-9999' })
  expect(content['group-99.item-9999']).toBeUndefined()
  // Stored order is kept: the renamed field is still the last one stored.
  expect(Object.keys(content).at(-1)).toBe('zz.far')

  // And the page draws it there after a reload.
  await page.reload()
  await expect(first).toHaveValue('group-0.item-0')
  await box.evaluate((element) => element.scrollTo({ top: element.scrollHeight }))
  await expect(far).toHaveValue('zz.far')
})

/**
 * Add copies' list of picks is a window too. A pick taken out by its own
 * button hands focus to the next one, which the list goes to — by the place
 * that pick has once the removal is drawn, not the place it had before it.
 */
test('a pick removed from a long Add copies list hands focus to the next pick, in view', async ({
  page,
  seed,
}) => {
  await signIn(page.request, seed.owner)
  const request = page.request
  const slug = await seedLakeProject(request)
  const count = 40
  const key = (n: number) => `many/item-${String(n).padStart(2, '0')}`
  for (let n = 0; n < count; n++) {
    await putDocument(request, {
      slug,
      key: key(n),
      locale: 'en-US',
      type: 'text',
      title: `Item ${n}`,
      content: `Item ${n}`,
    })
  }
  await page.goto(`/p/${slug}/lakes/checkout-errors`)
  await page.getByRole('button', { name: 'Add copies' }).click()
  const picker = page.getByRole('dialog', { name: 'Add copies' })
  await picker.getByLabel('Add a folder').selectOption({ label: `many/ (${count})` })
  await picker.getByRole('button', { name: 'Add folder' }).click()

  const first = picker.getByRole('button', { name: `Remove ${key(0)}` })
  const next = picker.getByRole('button', { name: `Remove ${key(1)}` })
  await first.focus()
  // To the end of the list: the first pick stays drawn, holding focus, and
  // the one after it is not drawn at all.
  await first.evaluate((element) => {
    const list = element.closest('.overflow-y-auto') as HTMLElement
    list.scrollTo({ top: list.scrollHeight })
  })
  await expect(next).toHaveCount(0)
  await expect(first).toBeFocused()

  await page.keyboard.press('Space')
  await expect(first).toHaveCount(0)
  await expect(next).toBeFocused()
  await expect
    .poll(() =>
      next.evaluate((element) => {
        const list = element.closest('.overflow-y-auto') as HTMLElement
        const view = list.getBoundingClientRect()
        const own = element.getBoundingClientRect()
        return own.top >= view.top - 1 && own.bottom <= view.bottom + 1
      }),
    )
    .toBe(true)
})
