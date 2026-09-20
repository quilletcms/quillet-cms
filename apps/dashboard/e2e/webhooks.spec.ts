import {
  addMember,
  createProject,
  createWebhook,
  expect,
  publishDocuments,
  putDocument,
  signIn,
  startReceiver,
  test,
  unique,
  verifyQuilletSignature,
  type Receiver,
} from './helpers'

/**
 * The webhook loop, end to end, with a consumer that is really listening
 * (spec §11, §16.1 and §16.3).
 *
 * A project of its own and a receiver of its own per test: the worker's shared
 * seed is read by every other suite and none may change it, and a receiver
 * recording somebody else's deliveries would make every assertion here a
 * coincidence.
 */
test.describe('webhooks', () => {
  let receiver: Receiver

  test.beforeEach(async ({ page, seed }) => {
    receiver = await startReceiver()
    await signIn(page.request, seed.owner)
  })

  test.afterEach(async () => {
    await receiver.close()
  })

  test('an owner creates one, tests it, sees a publish arrive and redelivers a failure', async ({
    page,
  }) => {
    const slug = await createProject(page.request, { slug: `hooks-${unique()}`, name: 'Hooks' })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Hello' },
      title: 'Hero',
    })

    await page.goto(`/p/${slug}/settings/webhooks`)
    await page.getByRole('button', { name: 'New webhook' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('Local receiver')
    await dialog.getByLabel('URL').fill(`${receiver.url}/hook`)
    // Exact, because "Unpublished" and "Schema published" both contain the
    // word and Playwright matches an accessible name by substring.
    await dialog.getByRole('checkbox', { name: 'Published', exact: true }).check()
    await dialog.getByRole('button', { name: 'Create webhook' }).click()

    // The secret, once — and the snippet the server itself tested.
    const secret = await dialog.getByRole('textbox', { name: 'Secret' }).inputValue()
    expect(secret).toMatch(/^whsec_/)
    await expect(dialog.getByText('How to verify a delivery')).toBeVisible()
    await expect(dialog.locator('pre')).toContainText('verifyQuilletSignature')
    await dialog.getByRole('button', { name: 'I have copied the secret' }).click()

    // A test event, delivered while the request is open.
    await page.getByRole('button', { name: 'Actions for Local receiver' }).click()
    await page.getByRole('menuitem', { name: 'Send test event' }).click()
    await expect(page.getByRole('status', { name: 'Test event' })).toContainText(
      /Delivered — Local receiver answered 204/,
    )
    expect(receiver.received.at(-1)?.event).toBe('ping')

    // A publish, and the delivery it raises — verified under the snippet's own
    // function, with the secret the dashboard showed (§16.1, §16.2).
    await publishDocuments(page.request, slug, [{ key: 'landing/hero', locale: 'en-US' }])
    await expect(async () => {
      const published = receiver.received.find((row) => row.event === 'content.published')
      expect(published).toBeDefined()
      expect(verifyQuilletSignature(published!.body, published!.signature, secret)).toBe(true)
      // The delivery this request is one attempt at: the header carries the id
      // of the row the sheet below shows — a ULID — and the envelope says
      // which attempt it is, which is how a consumer tells a retry from a
      // first try without keeping a log of its own.
      expect(published!.delivery).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
      expect(JSON.parse(published!.body)).toMatchObject({
        type: 'content.published',
        attempt: 1,
        project: slug,
        // `prod` is the environment every project here is created with and the
        // one `publishDocuments` defaults to.
        env: 'prod',
        data: { items: [{ key: 'landing/hero' }] },
      })
    }).toPass({ timeout: 15_000 })

    // The log says the same thing the receiver saw.
    await page.getByRole('button', { name: 'Local receiver', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Deliveries · Local receiver' })
    await expect(sheet.getByText('Published').first()).toBeVisible()

    // Turn the endpoint sour, redeliver, and watch it fail with the sentence.
    //
    // The ping rather than the publish: a `content.published` that answers 503
    // is retried at +1 minute and reads "Waiting · 503" until six attempts
    // have gone (§6.4), while a test event is one attempt and no more
    // (`PING_MAX_ATTEMPTS`), so its redelivery is terminal the moment the
    // receiver refuses it — which is the row §16.3 asks to see.
    receiver.answer(503)
    const row = sheet.getByRole('group').filter({ hasText: 'Test event' }).first()
    await row.getByText('Test event').click()
    await row.getByRole('button', { name: 'Redeliver' }).click()
    await expect(sheet.getByText('Queued a new delivery.')).toBeAttached()
    await expect(async () => {
      await sheet.getByLabel('Status').selectOption('failed')
      await expect(sheet.getByText('Failed · 503').first()).toBeVisible({ timeout: 2_000 })
      await expect(sheet.getByText('The endpoint answered 503.').first()).toBeVisible({
        timeout: 2_000,
      })
    }).toPass({ timeout: 30_000 })
  })

  test('rotates the secret, turns it off over a waiting delivery, and deletes it', async ({
    page,
  }) => {
    const slug = await createProject(page.request, { slug: `hooks-${unique()}`, name: 'Hooks' })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Hello' },
      title: 'Hero',
    })
    // Seeded through the API: the gestures below are what this test is about,
    // and the create form is proved by the test above.
    const { secret } = await createWebhook(page.request, slug, {
      name: 'Local receiver',
      url: `${receiver.url}/hook`,
      events: ['content.published'],
    })

    await page.goto(`/p/${slug}/settings/webhooks`)

    // Rotate: the question first, then the answer, shown the way a create
    // shows it (§10.4).
    await page.getByRole('button', { name: 'Actions for Local receiver' }).click()
    await page.getByRole('menuitem', { name: 'Rotate secret' }).click()
    const rotate = page.getByRole('dialog')
    await expect(rotate).toContainText('Rotate the secret for “Local receiver”?')
    await rotate.getByRole('button', { name: 'Rotate secret' }).click()
    const rotated = await rotate.getByRole('textbox', { name: 'Secret' }).inputValue()
    expect(rotated).toMatch(/^whsec_/)
    expect(rotated).not.toBe(secret)
    await rotate.getByRole('button', { name: 'I have copied the secret' }).click()

    // A delivery the endpoint refuses is not finished: one 503 leaves it
    // `pending` with the next attempt a minute away (§6.4), which is exactly
    // the row "any still waiting are cancelled" is a promise about.
    receiver.answer(503)
    await publishDocuments(page.request, slug, [{ key: 'landing/hero', locale: 'en-US' }])
    await expect(async () => {
      expect(receiver.received.some((row) => row.event === 'content.published')).toBe(true)
    }).toPass({ timeout: 15_000 })

    await page.getByRole('button', { name: 'Actions for Local receiver' }).click()
    await page.getByRole('menuitem', { name: 'Turn off' }).click()
    const off = page.getByRole('dialog')
    await expect(off).toContainText('Turn off “Local receiver”?')
    await expect(off).toContainText(
      'No new deliveries will be sent, and any still waiting are cancelled. You can turn it on again at any time.',
    )
    await off.getByRole('button', { name: 'Turn off' }).click()

    const row = page.getByRole('row', { name: /Local receiver/ })
    await expect(row.getByText('Off', { exact: true })).toBeVisible()

    // And the log says what became of it, in the API's own words.
    await page.getByRole('button', { name: 'Local receiver', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Deliveries · Local receiver' })
    await expect(sheet.getByText('Cancelled: the subscription was turned off.')).toBeVisible()
    await page.keyboard.press('Escape')

    // Delete takes the log with it, and the empty state takes the row's place.
    await page.getByRole('button', { name: 'Actions for Local receiver' }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    const remove = page.getByRole('dialog')
    await expect(remove).toContainText('Delete “Local receiver”?')
    await remove.getByRole('button', { name: 'Delete webhook' }).click()
    await expect(page.getByText('No webhooks yet')).toBeVisible()
  })

  test('an editor is not offered the tab and is refused by address', async ({ page, seed }) => {
    const slug = await createProject(page.request, { slug: `hooks-${unique()}`, name: 'Hooks' })
    await addMember(page.request, slug, seed.editor, 'editor')
    await signIn(page.request, seed.editor)

    await page.goto(`/p/${slug}/settings`)
    const sections = page.getByRole('navigation', { name: 'Settings sections' })
    await expect(sections.getByRole('link', { name: 'Webhooks' })).toHaveCount(0)

    await page.goto(`/p/${slug}/settings/webhooks`)
    await expect(page.getByText("You can't manage webhooks")).toBeVisible()
  })
})
