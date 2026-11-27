import { expect, expectPublished, PASSWORD, shot, test, typeIntoEditor, unique } from './helpers'
import { API_ORIGIN } from './origin'

/**
 * One person, one project, from having no account to reading the result through
 * the delivery API (spec §14, criteria 9–11).
 *
 * A single test rather than nine, because each step is only meaningful on the
 * state the one before it left behind: there is no "publish a document" without
 * a document, and splitting it would mean seeding through the API the very
 * screens this test exists to exercise. Everything here goes through the
 * browser — the only request the suite makes itself is the last one, which is
 * the point of the whole file.
 *
 * The last assertion is what makes it worth running. The dashboard marks the
 * fields a `de-DE` draft is inheriting by comparing two drafts in the browser; the
 * API marks them by merging two *published* documents on the server. They are
 * two implementations of one rule, and this is the only place the two answers
 * are ever put side by side.
 */
test('a person registers, publishes a document, and a delivery key reads it back', async ({
  page,
  request,
}) => {
  test.slow()

  const token = unique()
  const email = `e2e+${token}@example.com`
  const slug = `acme-${token}`

  // --- Register ------------------------------------------------------------
  await page.goto('/register')
  await page.getByLabel('Name').fill('Ada Lovelace')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Create account' }).click()

  // Creating an account does not create a session — the sign-in page says so.
  await expect(page.getByText('Account created — sign in to continue.')).toBeVisible()

  // --- Sign in -------------------------------------------------------------
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()

  // --- An empty project list ----------------------------------------------
  await expect(page.getByRole('heading', { name: 'No projects yet' })).toBeVisible()
  await shot(page, 'flow-projects-empty')

  // --- Create the project --------------------------------------------------
  await page.getByRole('link', { name: 'Create a project' }).click()
  await page.getByLabel('Name').fill('Acme')
  await page.getByLabel('Slug').fill(slug)
  const locales = page.getByRole('combobox', { name: 'Locales' })
  await locales.fill('English (United States)')
  await page.getByRole('option', { name: /· en-US$/ }).click()
  await locales.fill('German (Germany)')
  await page.getByRole('option', { name: /· de-DE$/ }).click()
  await page.getByLabel('Default locale').selectOption('en-US')

  // A second environment, chosen on the form rather than added afterwards.
  // `prod` is already there — it is what the form starts with, and what a
  // project gets when nobody says otherwise.
  await page.getByLabel('Environment key').fill('staging')
  await page.getByRole('button', { name: 'Add' }).click()
  await expect(page.getByRole('button', { name: 'Remove Staging' })).toBeVisible()
  await page.getByRole('button', { name: 'Create project' }).click()

  await expect(page).toHaveURL(new RegExp(`/p/${slug}/content$`))

  // Both environments exist, `prod` is the one the project opened in, and the
  // switcher offers the other — which is the whole of what the form promised.
  // The switcher is a Radix select: a button showing the current name, and a
  // listbox of every environment only while it is open.
  const environments = page.getByRole('combobox', { name: 'Environment' })
  await expect(environments).toHaveText('Prod')
  await environments.click()
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Prod', 'Staging'])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)

  // --- An empty project ---------------------------------------------------
  // Said once, on arrival: what was made, and the slug the CLI will want —
  // which is the one typed into Slug above, not one derived from the name.
  const ready = page.getByRole('status').filter({ hasText: 'Acme is ready' })
  await expect(ready).toBeVisible()
  await expect(ready).toContainText(`The CLI calls it ${slug}.`)
  await expect(page.getByRole('heading', { name: 'Start here' })).toBeVisible()
  await shot(page, 'flow-docs-empty')

  // --- A new structured document ------------------------------------------
  // Exact: Start here's "New page" is a button too, and "New" matches it by
  // substring.
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Document' }).click()
  await page.getByLabel('Key').fill('landing/hero')
  await page.getByRole('button', { name: 'Create document' }).click()

  await expect(page).toHaveURL(new RegExp(`/p/${slug}/content/landing/hero`))

  // --- Edit and save -------------------------------------------------------
  await typeIntoEditor(page, '{"title":"Hello","cta":"Go"}')
  const save = page.getByRole('button', { name: 'Save' })
  await expect(save).toBeEnabled()
  await save.click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await shot(page, 'flow-editor-json-populated')

  // --- Publish -------------------------------------------------------------
  // v2, not v1: the dialog created the document empty and that was a version of
  // it. A save is a version whether or not anybody has published one yet.
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Publish this document?' })
    .getByRole('button', { name: 'Publish' })
    .click()
  await expectPublished(page, 2)

  // --- The same document in a locale nobody has written --------------------
  await page.getByRole('combobox', { name: 'Locale' }).click()
  await page.getByRole('option', { name: 'de-DE (not translated)' }).click()

  await expect(
    page.getByRole('heading', { name: 'This document has no de-DE translation yet.' }),
  ).toBeVisible()
  await shot(page, 'flow-editor-not-translated')

  // --- Start the translation ----------------------------------------------
  // The translation opens empty, which is what puts every field on the
  // inherited list: nothing has been translated yet, and the panel says so.
  await page.getByRole('button', { name: 'Start the de-DE translation' }).click()
  const body = page.getByRole('textbox', { name: 'Document content' })
  await expect(body).toContainText('{}')

  const inherited = page.getByRole('region', { name: 'Inherited fields' })
  await expect(
    inherited.getByRole('heading', { name: '2 fields inherited from en-US' }),
  ).toBeVisible()
  await expect(inherited.getByRole('button', { name: 'title' })).toBeVisible()
  await expect(inherited.getByRole('button', { name: 'cta' })).toBeVisible()
  await shot(page, 'flow-editor-fallbacks')

  // Adding a field takes it off the list immediately — measured against the
  // draft, not against what was last published.
  await inherited.getByRole('button', { name: 'title' }).click()
  await expect(
    inherited.getByRole('heading', { name: '1 field inherited from en-US' }),
  ).toBeVisible()
  await expect(inherited.getByRole('button', { name: 'cta' })).toBeVisible()

  // And now translate it, leaving `cta` to fall back.
  await typeIntoEditor(page, '{"title":"Hallo"}')
  await expect(save).toBeEnabled()
  await save.click()
  await expect(page.getByText('Saved.')).toBeVisible()

  // --- History -------------------------------------------------------------
  await page.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'History' })
  await expect(history.getByText('v2')).toBeVisible()
  await expect(history.getByText('v1')).toBeVisible()
  await shot(page, 'flow-history')
  await page.keyboard.press('Escape')
  await expect(history).toBeHidden()

  // Publishing is per locale: `de-DE` has to be published in its own right before
  // a reader asking for `de-DE` gets anything but the English document.
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Publish this document?' })
    .getByRole('button', { name: 'Publish' })
    .click()
  await expectPublished(page, 2)

  // --- Mint a delivery key -------------------------------------------------
  await page.goto(`/p/${slug}/settings/keys`)
  await page.getByRole('button', { name: 'New key' }).click()
  await page.getByLabel('Name').fill('Website')
  await page.getByRole('radio', { name: 'Delivery' }).check()
  await page.getByRole('button', { name: 'Create key' }).click()

  // The one moment the secret exists on screen.
  const secretField = page.getByRole('textbox', { name: 'Secret' })
  await expect(secretField).toBeVisible()
  const secret = await secretField.inputValue()
  // The public half has a field of its own beside the secret (`c027492a`).
  const keyId = await page.getByRole('textbox', { name: 'Key ID' }).inputValue()
  await shot(page, 'flow-keys-secret')

  await page.getByRole('button', { name: 'I have copied the secret' }).click()
  // The key is in the listing, and its secret is not: the row offers a revoke
  // and nothing else.
  await expect(page.getByRole('button', { name: 'Revoke Website' })).toBeVisible()
  await expect(page.getByText(secret)).toHaveCount(0)

  // --- Read it back the way a site would -----------------------------------
  const credentials = Buffer.from(`${keyId}:${secret}`).toString('base64')
  const delivered = await request.get(
    `${API_ORIGIN}/d/v1/${slug}/prod/content/landing/hero?locale=de-DE`,
    { headers: { authorization: `Basic ${credentials}` } },
  )
  expect(delivered.status(), await delivered.text()).toBe(200)

  const resolved = (await delivered.json()) as {
    content: Record<string, unknown>
    _meta: { resolvedLocale: string; fallbackLocale: string | null; fallbacks: string[] }
  }

  expect(resolved.content).toEqual({ title: 'Hallo', cta: 'Go' })
  expect(resolved._meta.resolvedLocale).toBe('de-DE')
  expect(resolved._meta.fallbackLocale).toBe('en-US')
  // The whole point: the panel said `cta` was inherited, and so does the API.
  expect(resolved._meta.fallbacks).toEqual(['cta'])
})
