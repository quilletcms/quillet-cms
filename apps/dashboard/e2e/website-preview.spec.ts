import { createProject, expect, putDocument, setPreviewUrl, signIn, test, unique } from './helpers'

/**
 * The site the preview URL points at, for the one assertion this file makes.
 *
 * A loopback literal rather than a name, for the reason the seeded webhook uses
 * one: the API resolves a *host* before it saves an address (§5, webhooks
 * §7.2) and no test in this suite may depend on DNS. Nothing is listening on
 * the port — the browser answers the request itself — so nothing leaves this
 * machine either way.
 */
const SITE = 'http://127.0.0.1:4599/api/preview'

/**
 * Preview › **On website**, against a token the real API minted (spec §7).
 *
 * The component test has an msw double answering a token-shaped string, which
 * proves the dashboard reads the answer and proves nothing about the answer.
 * Here the press reaches `POST …/preview-tokens` for real, and the assertion is
 * the address the browser was actually sent to: origin, path, `key`, `locale`
 * and a `qp_<payload>.<signature>` this API composed.
 *
 * A project of its own per test: the worker's shared seed is read by every
 * other suite and a preview URL set on it would change a screen half of them
 * photograph.
 */
test.describe('website preview', () => {
  test.beforeEach(async ({ page, seed }) => {
    await signIn(page.request, seed.owner)
  })

  test('an editor opens a draft on the site, with a token minted by the real API', async ({
    page,
  }) => {
    const slug = await createProject(page.request, { slug: `prev-${unique()}`, name: 'Preview' })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Drafted' },
      title: 'Hero',
    })
    // Never published: the whole point of the feature.
    await setPreviewUrl(page.request, { slug, env: 'prod', previewUrl: SITE })

    // Nothing leaves the machine: the site in the URL is answered here, and the
    // assertion is about the address the dashboard opened, not about a page.
    // Answered rather than aborted, because an aborted navigation leaves the
    // new tab sitting on `about:blank` — which is to say, on no address to
    // assert about.
    await page.context().route('http://127.0.0.1:4599/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>The site</title><h1>The site</h1>',
      }),
    )

    await page.goto(`/p/${slug}/content/landing/hero?locale=en-US`)
    await page.getByRole('main').getByRole('button', { name: 'Preview', exact: true }).click()
    const [tab] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('menuitem', { name: 'On website' }).click(),
    ])
    await tab.waitForURL(/127\.0\.0\.1:4599/)

    const url = new URL(tab.url())
    expect(url.origin + url.pathname).toBe(SITE)
    expect(url.searchParams.get('key')).toBe('landing/hero')
    expect(url.searchParams.get('locale')).toBe('en-US')
    expect(url.searchParams.get('token')).toMatch(/^qp_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    await tab.close()
  })

  test('says what to do when the environment has no preview URL', async ({ page }) => {
    const slug = await createProject(page.request, { slug: `noprev-${unique()}`, name: 'None' })
    await putDocument(page.request, {
      slug,
      key: 'landing/hero',
      type: 'json',
      content: { title: 'Drafted' },
      title: 'Hero',
    })

    await page.goto(`/p/${slug}/content/landing/hero?locale=en-US`)
    await page.getByRole('main').getByRole('button', { name: 'Preview', exact: true }).click()
    const item = page.getByRole('menuitem', { name: 'On website' })
    await expect(item).toHaveAttribute('aria-disabled', 'true')
    // Written in the menu under the item, and the item's description too.
    await expect(page.getByRole('menu')).toContainText(
      'Set a website preview URL in Settings › Environments.',
    )
  })
})
