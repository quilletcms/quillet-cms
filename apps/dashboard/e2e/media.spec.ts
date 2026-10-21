import { readFile } from 'node:fs/promises'
import path from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { createProject, expect, putDocument, signIn, test, unique } from './helpers'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * Files end to end (spec §9, §15.1, §15.4): a real JPEG through the file
 * chooser and a PNG by drop, listed with its dimensions, refused when it is a
 * renamed executable or over the cap, opened, described, its URL copied and
 * fetched as a variant, placed in a document through the form view, named
 * under Used by, refused a delete, released, deleted — and its URL gone with
 * it. Then the JSON view's own way to a file.
 *
 * On a project of its own, because everything here writes. The screens are
 * photographed and audited in `component-states.spec.ts`; what is here is
 * behaviour.
 */
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

const FIXTURES = path.resolve(import.meta.dirname, 'fixtures')
const fixture = (name: string) => path.join(FIXTURES, name)

/** A page whose schema takes a cover image, so the form view draws the field. */
const PAGE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    cover: { type: 'object', 'x-quillet': { widget: 'image', label: 'Cover' } },
  },
  required: ['title'],
}

async function aProjectWithAPage(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `media-${unique()}`, name: 'Media' })
  await putDocument(request, { slug, key: '_schemas/page', type: 'json', content: PAGE })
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

/** The audit every new screen is held to (spec §9). */
async function axeIsClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
}

/** What the clipboard holds, which is the only place Copy URL puts the URL. */
async function copiedText(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText())
}

/**
 * Opens the upload dialog, puts files into it through its own Add files
 * input, and confirms.
 *
 * The page has no file input and no drop target of its own: the button opens
 * an empty dialog, the files are chosen inside it, and nothing is sent until
 * the confirm is clicked.
 */
type UploadPayload = { name: string; mimeType: string; buffer: Buffer }

async function uploadThrough(
  page: Page,
  // Either paths or in-memory payloads, not a mix — which is what
  // `setInputFiles` itself takes.
  ...files: string[] | UploadPayload[]
): Promise<void> {
  await page.getByRole('button', { name: 'Upload files' }).click()
  const dialog = page.getByRole('dialog', { name: 'Upload files' })
  await expect(dialog).toBeVisible()
  await dialog.locator('input[type="file"]').setInputFiles(files)
  await dialog.getByRole('button', { name: /^Upload \d+ file/ }).click()
}

test('uploads, describes, embeds, is refused a delete, and deletes', async ({ page, request }) => {
  test.slow()
  const slug = await aProjectWithAPage(page.request)
  await page.goto(`/p/${slug}/media`)
  await expect(page.getByText('No files yet')).toBeVisible()

  // --- Through the dialog --------------------------------------------------
  await uploadThrough(page, fixture('photo.jpg'))
  const row = page.getByRole('listitem', { name: 'photo.jpg' })
  await expect(row.getByRole('progressbar', { name: 'Uploading photo.jpg' })).toBeVisible()
  await expect(row.getByText('Uploaded')).toBeVisible()
  const list = page.getByRole('list', { name: 'Files' })
  const tile = list.getByRole('button', { name: 'photo.jpg', exact: true })
  await expect(tile).toBeVisible()
  // The dimensions the API read out of the bytes, which is the one thing on a
  // tile that nothing in the browser could have known.
  await expect(tile).toHaveAccessibleDescription(/· 2400 × 1350$/)

  // --- By drop into the dialog, and the same bytes again is one asset ------
  // A `DataTransfer` built in the page from the fixture's bytes: Playwright
  // has no drop-a-file gesture of its own.
  const dataTransfer = await page.evaluateHandle(
    (bytes) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array(bytes)], 'one.png', { type: 'image/png' }))
      return transfer
    },
    Array.from(await readFile(fixture('one.png'))),
  )

  // The listing takes nothing: an upload is started deliberately, and the
  // dialog is the only surface that accepts a dropped file.
  await page.getByRole('list', { name: 'Files' }).dispatchEvent('drop', { dataTransfer })
  await expect(page.getByRole('dialog', { name: 'Upload files' })).toHaveCount(0)

  const dropInto = async () => {
    await page.getByRole('button', { name: 'Upload files' }).click()
    const dialog = page.getByRole('dialog', { name: 'Upload files' })
    const zone = dialog.getByTestId('upload-dialog-drop-target')
    await zone.dispatchEvent('dragenter', { dataTransfer })
    // Exact: the overlay the drag draws, and not the empty list's sentence
    // under it, which begins with the same three words.
    await expect(dialog.getByText('Drop files here', { exact: true })).toBeVisible()
    await zone.dispatchEvent('drop', { dataTransfer })
    await dialog.getByRole('button', { name: /^Upload \d+ file/ }).click()
  }
  await dropInto()
  await expect(page.getByRole('listitem', { name: 'one.png' }).getByText('Uploaded')).toBeVisible()
  await dropInto()
  await expect(
    page.getByRole('listitem', { name: 'one.png' }).last().getByText('Already in this project'),
  ).toBeVisible()
  await expect(list.getByRole('listitem')).toHaveCount(2)

  // --- A renamed executable is refused under its row, in the API's words --
  await uploadThrough(page, fixture('not-an-image.png'))
  await expect(
    page.getByRole('listitem', { name: 'not-an-image.png' }).getByRole('alert'),
  ).toHaveText('Files of type "application/x-msdownload" are not allowed.')

  // --- And one over the cap never leaves the browser -----------------------
  // Refused before the dialog's own Upload button is even enabled, so this
  // never reaches the queue at all — the dialog's row is where the refusal
  // shows, and Cancel is the only way out of it.
  const cap = (await page.request.get(`/api/v1/projects/${slug}`).then((r) => r.json())) as {
    limits: { assetMaxBytes: number }
  }
  await page.getByRole('button', { name: 'Upload files' }).click()
  const oversizeDialog = page.getByRole('dialog', { name: 'Upload files' })
  await expect(oversizeDialog).toBeVisible()
  await oversizeDialog.locator('input[type="file"]').setInputFiles({
    name: 'huge.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(cap.limits.assetMaxBytes + 1),
  })
  await expect(
    oversizeDialog.getByRole('listitem').filter({ hasText: 'huge.png' }).getByRole('alert'),
  ).toHaveText('Files may be at most 25 MB.')
  await expect(oversizeDialog.getByRole('button', { name: /^Upload \d+ file/ })).toBeDisabled()
  await oversizeDialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('dialog', { name: 'Upload files' })).toHaveCount(0)

  // --- The sheet: alt text, copy URL, the variant ---------------------------
  // Labelled Description on screen and `alt` on the wire (`71be858`).
  await tile.click()
  const sheet = page.getByRole('dialog', { name: 'photo.jpg' })
  await sheet.getByLabel('Description').fill('A wide orange field')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet.getByRole('img', { name: 'A wide orange field' })).toBeVisible()
  await axeIsClean(page)

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await sheet.getByRole('button', { name: 'Copy URL' }).click()
  // One of two live regions in the sheet now: the visibility control says
  // who can open the file in its own (`469e925`).
  await expect(sheet.getByRole('status').filter({ hasText: /^Copied$/ })).toBeVisible()
  const url = await copiedText(page)
  expect(url).toMatch(new RegExp(`/d/v1/${slug}/assets/[a-z2-7]{26}$`))

  const variant = await request.get(`${url}?w=320&f=webp`)
  expect(variant.status()).toBe(200)
  expect(variant.headers()['content-type']).toBe('image/webp')
  expect(variant.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
  await page.keyboard.press('Escape')

  // --- Placed in a document through the form view ---------------------------
  await page.goto(`/p/${slug}/content/pages/home`)
  const cover = page.getByRole('group', { name: 'Cover' })
  await cover.getByRole('button', { name: 'Choose an image' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose an image' })
  // Two, not three: the PDF is never fetched, because an `image` widget sends
  // `image/*` as the listing's filter.
  await expect(picker.getByRole('option')).toHaveCount(2)
  await picker.getByRole('listbox', { name: 'Files' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(picker.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(cover.getByText(/\.(jpg|png)$/)).toBeVisible()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  // --- Used by knows, and the delete is refused before the attempt ---------
  const chosen = (await cover.getByText(/\.(jpg|png)$/).textContent())!
  await page.goto(`/p/${slug}/media`)
  await page
    .getByRole('list', { name: 'Files' })
    .getByRole('button', { name: chosen, exact: true })
    .click()
  const open = page.getByRole('dialog', { name: chosen })
  await expect(open.getByRole('link', { name: 'prod · pages/home · en-US' })).toBeVisible()
  // The property the pointer sits in, as the API reports it: a path with no
  // `content.` in front of it.
  await expect(open.getByText('cover', { exact: true })).toBeVisible()
  const remove = open.getByRole('button', { name: 'Delete file' })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveAttribute('aria-description', 'Used by 1 document')
  await remove.click({ force: true })
  const refusal = page.getByRole('dialog', { name: 'Delete this file?' })
  await expect(refusal.getByRole('alert')).toContainText(
    'This file is used by documents; remove it from them first. prod · pages/home.',
  )
  await expect(refusal.getByRole('button', { name: 'Delete file' })).toBeDisabled()
  await page.keyboard.press('Escape')

  // --- Released, deleted, and the URL 404s ---------------------------------
  await putDocument(page.request, {
    slug,
    key: 'pages/home',
    type: 'json',
    content: { title: 'Home' },
    title: 'Home',
  })
  // The sheet survives the reload rather than being opened again: the open
  // file is `?asset=` in the address since `258c2c3`, and the listing is
  // behind it.
  await page.reload()
  const released = page.getByRole('dialog', { name: chosen })
  await expect(released.getByText('Not used by any document.')).toBeVisible()
  // This file's own URL, whichever of the two the picker's first option was.
  await released.getByRole('button', { name: 'Copy URL' }).click()
  const chosenUrl = await copiedText(page)

  await released.getByRole('button', { name: 'Delete file' }).click()
  await page
    .getByRole('dialog', { name: 'Delete this file?' })
    .getByRole('button', { name: 'Delete file' })
    .click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(
    page.getByRole('list', { name: 'Files' }).getByRole('button', { name: chosen }),
  ).toHaveCount(0)
  expect((await request.get(chosenUrl)).status()).toBe(404)
})

test('a project that has filled its quota is refused under the file', async ({ page }) => {
  // The 409 `quota_exceeded`, against the real API rather than the double.
  // It was unit-only because the default quota is 5 GB and no test can fill
  // one; `api.env` sets 1 MB for the suite, which every other project here
  // stays fifty times under.
  const slug = await createProject(page.request, { slug: `quota-${unique()}`, name: 'Quota' })
  await page.goto(`/p/${slug}/media`)

  // Padded PDFs, because the type is sniffed from the header and the padding
  // never reaches `sharp`. Different fill bytes, or the second would be a
  // dedup — a 200 and "Already in this project" — rather than an upload.
  const pdf = await readFile(fixture('note.pdf'))
  const padded = (fill: number, bytes: number) => ({
    name: `big-${fill}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.concat([pdf, Buffer.alloc(bytes, fill)]),
  })

  await uploadThrough(page, padded(0x20, 700_000))
  await expect(
    page.getByRole('listitem', { name: 'big-32.pdf' }).getByText('Uploaded'),
  ).toBeVisible()

  await uploadThrough(page, padded(0x41, 700_000))
  // The API's own sentence, under the file it is about — a 409 carries no
  // `fields`, so the envelope's `message` is what the row shows (§9.2).
  await expect(page.getByRole('listitem', { name: 'big-65.pdf' }).getByRole('alert')).toHaveText(
    /^This project has used .+ of its 1 MB; delete something first\.$/,
  )
  // Not retryable: the same bytes will not fit any more than they just did.
  await expect(
    page.getByRole('listitem', { name: 'big-65.pdf' }).getByRole('button', { name: /^Retry/ }),
  ).toHaveCount(0)
  // The one that did go up is untouched, and the counter never moved for the
  // one that did not (§5.2 step 6 reverses it).
  await expect(page.getByRole('list', { name: 'Files' }).getByRole('listitem')).toHaveCount(1)
  await expect(page.getByTestId('media-usage')).toHaveText(/of 1 MB used\.$/)
})

test('the JSON view inserts a pointer at the cursor', async ({ page }) => {
  const slug = await aProjectWithAPage(page.request)
  await page.goto(`/p/${slug}/media`)
  await uploadThrough(page, fixture('note.pdf'))
  await expect(page.getByRole('listitem', { name: 'note.pdf' }).getByText('Uploaded')).toBeVisible()

  await page.goto(`/p/${slug}/content/pages/home`)
  await page.getByRole('tab', { name: 'JSON' }).click()
  const editor = page.getByRole('textbox', { name: 'Document content' })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('{"title": "Home", "brochure": ')
  await page.getByRole('button', { name: 'Insert file…' }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a file' })
  // Every file, not only the images: the text has no schema to ask.
  await expect(picker.getByRole('option', { name: 'note.pdf' })).toBeVisible()
  await axeIsClean(page)
  await picker.getByRole('option', { name: 'note.pdf' }).click()
  await picker.getByRole('button', { name: 'Choose' }).click()
  await expect(editor).toContainText('"brochure": { "$asset": "')
  // And the person is back in the text they were typing in, not on the button
  // they passed through.
  await expect(editor).toBeFocused()
})
