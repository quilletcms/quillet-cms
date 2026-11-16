import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { APIRequestContext, Page } from '@playwright/test'
import {
  createDeliveryKey,
  createProject,
  expect,
  expectPublished,
  putDocument,
  shot,
  signIn,
  test,
  unique,
  uploadAsset,
  type DeliveryKey,
} from './helpers'

/**
 * A Markdown document written in a browser (spec §7, last bullet).
 *
 * The whole claim of this feature in one walk: a writer opens a document that
 * has never been touched, types prose and gets structure, puts a picture in
 * from the media library, reads the Markdown that will be stored, saves,
 * publishes, and a delivery key reads back the same bytes with the picture
 * named in `_meta.assets`. Everything below it is the half of the feature no
 * component test can reach — a real ProseMirror view with a real layout, so a
 * click on a picture is a node selection and a drop has coordinates.
 *
 * A project per test, because every line here writes and the worker's seed is
 * shared and read-only.
 */
test.beforeEach(async ({ page, seed }) => {
  await signIn(page.request, seed.owner)
})

const FIXTURES = path.resolve(import.meta.dirname, 'fixtures')
const fixture = (name: string) => path.join(FIXTURES, name)

/** The one surface, under the name both editors give it. */
const contentBox = (page: Page) => page.getByRole('textbox', { name: 'Document content' })

/** A project with one empty Markdown document in it, and a key to read it back. */
async function aMarkdownDocument(
  request: APIRequestContext,
  body = '',
): Promise<{ slug: string; delivery: DeliveryKey }> {
  const slug = await createProject(request, { slug: `md-${unique()}`, name: 'Markdown' })
  await putDocument(request, {
    slug,
    key: 'guides/intro',
    type: 'md',
    content: body,
    title: 'Intro',
  })
  const delivery = await createDeliveryKey(request, slug)
  return { slug, delivery }
}

/** The editor, at the address the tree links to. */
const editorPath = (slug: string) => `/p/${slug}/content/guides/intro?locale=en-US`

/** Publishes the document on screen, through its own confirmation. */
async function publishFromEditor(page: Page): Promise<void> {
  // `exact`, because "Publishing actions" beside it contains this name.
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Publish this document?' })
    .getByRole('button', { name: 'Publish' })
    .click()
}

/** What delivery answers for a document whose body is a string. */
interface DeliveredText {
  content: string
  _meta: { assets: { path: string; id: string; missing?: true }[] }
}

/**
 * One published Markdown document, read the way a website reads it.
 *
 * Its own reader rather than `readDelivery`, for two reasons that are both
 * about this feature: `Delivered.content` is the object a JSON body is, and
 * what is asserted here is that a string came back as a string — and the
 * request goes through the dashboard's own origin, which is the address
 * `api.env` gives the API as `BASE_URL` and therefore the origin every asset
 * URL in the body was built from. Reading it anywhere else would be reading it
 * from a host the body does not mention.
 */
async function deliverContent(
  request: APIRequestContext,
  key: DeliveryKey,
  slug: string,
  documentKey: string,
  locale = 'en-US',
): Promise<DeliveredText> {
  const credentials = Buffer.from(`${key.keyId}:${key.secret}`).toString('base64')
  const response = await request.get(`/d/v1/${slug}/prod/content/${documentKey}?locale=${locale}`, {
    headers: { authorization: `Basic ${credentials}` },
  })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as DeliveredText
}

/** A `DataTransfer` carrying one real PNG, built in the page. */
async function pictureTransfer(page: Page, name: string) {
  return page.evaluateHandle(
    (bytes) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array(bytes)], 'one.png', { type: 'image/png' }))
      return transfer
    },
    Array.from(await readFile(fixture(name))),
  )
}

test.describe('Markdown authoring', () => {
  test('a writer builds a document in Visual, checks the Markdown and publishes it', async ({
    page,
  }) => {
    test.slow()
    const { slug, delivery } = await aMarkdownDocument(page.request)
    const assetId = await uploadAsset(page.request, slug, 'one.png', { alt: 'A dot' })

    await page.goto(editorPath(slug))
    const surface = contentBox(page)
    await expect(page.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-selected', 'true')
    await expect(surface).toBeVisible()

    // Typed as Markdown, drawn as structure: the input rules are the half of
    // this feature a writer who already knows Markdown never has to unlearn.
    await surface.click()
    await page.keyboard.type('# Guide\n')
    await page.keyboard.type('An intro paragraph.\n')
    await page.keyboard.type('- One\nTwo\n')
    // The second Enter on an empty item is what lifts the caret out of the
    // list and into a paragraph of its own.
    await page.keyboard.press('Enter')

    await page.getByRole('button', { name: 'Image', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })
    await picker.getByRole('option', { name: 'one.png' }).click()
    await picker.getByRole('button', { name: 'Choose' }).click()
    await expect(picker).toBeHidden()

    await page.getByRole('button', { name: 'Table', exact: true }).click()

    await expect(surface.getByRole('heading', { level: 1, name: 'Guide' })).toBeVisible()
    await expect(surface.getByRole('listitem')).toHaveCount(2)
    await expect(surface.getByRole('img', { name: 'A dot' })).toBeVisible()
    await expect(surface.getByRole('table')).toBeVisible()
    await shot(page, 'markdown-visual-populated')

    // The strip follows the caret: a toolbar that answered about the selection
    // it was first drawn with would be a toolbar that lies from the second
    // click onwards.
    const style = page.getByRole('combobox', { name: 'Text style' })
    await surface.getByRole('heading', { level: 1, name: 'Guide' }).click()
    await expect(style).toHaveValue('h1')
    await surface.getByText('An intro paragraph.').click()
    await expect(style).toHaveValue('p')

    // The same document as the bytes that will be stored.
    await page.getByRole('tab', { name: 'Source' }).click()
    const source = contentBox(page)
    await expect(source).toContainText('# Guide')
    await expect(source).toContainText('- One')
    await expect(source).toContainText(`![A dot](`)
    await expect(source).toContainText(`/assets/${assetId}`)
    // A GFM table, header row and delimiter line: the construct the serialiser
    // has syntax for, rather than the HTML a rich text editor would have left.
    await expect(source).toContainText('| --- |')
    await shot(page, 'markdown-source-populated')

    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Saved.')).toBeVisible()
    await publishFromEditor(page)
    await expectPublished(page, 2)

    // What delivery serves is the string, and `_meta.assets` names the image.
    const served = await deliverContent(page.request, delivery, slug, 'guides/intro')
    expect(typeof served.content).toBe('string')
    expect(served.content).toContain('# Guide')
    expect(served.content).toContain(`/assets/${assetId}`)
    expect(served._meta.assets).toContainEqual({ path: '', id: assetId })
  })

  test('a picture is described by clicking it, and a dropped one lands where it was dropped', async ({
    page,
  }) => {
    test.slow()
    // The two gestures jsdom cannot make, which is why they were held for this
    // file: a click on a picture is a `NodeSelection`, and a drop has
    // coordinates for `posAtCoords` to answer from.
    const { slug } = await aMarkdownDocument(page.request, 'Alpha\n\nOmega\n')
    await uploadAsset(page.request, slug, 'photo.jpg', { alt: 'A photograph' })

    await page.goto(editorPath(slug))
    const surface = contentBox(page)
    await expect(surface.getByText('Alpha')).toBeVisible()

    // --- A picture, dropped onto the first paragraph -------------------------
    const transfer = await pictureTransfer(page, 'one.png')
    const alpha = surface.getByText('Alpha')
    const box = (await alpha.boundingBox())!
    await surface.dispatchEvent('drop', {
      dataTransfer: transfer,
      clientX: Math.round(box.x + box.width / 2),
      clientY: Math.round(box.y + box.height / 2),
    })

    // It went up public and landed between the two paragraphs rather than at
    // the caret, which had never moved. Located by `src` rather than by role:
    // an uploaded file has no `alt` of its own, and an image with an empty
    // `alt` is `presentation` — which is correct, and is why `role=img` would
    // find nothing here and does find the described one further down.
    const dropped = surface.locator('img[src*="/assets/"]')
    await expect(dropped).toHaveCount(1)
    // A delivery path rather than an address with a host in it: what is stored
    // says which picture it is, not which origin was serving it (`15862db`).
    await page.getByRole('tab', { name: 'Source' }).click()
    await expect(contentBox(page)).toHaveText(
      new RegExp(`Alpha\\s*!\\[]\\(/d/v1/${slug}/assets/[a-z2-7]{26}\\)\\s*Omega`),
    )

    // --- The same picture, described by clicking it --------------------------
    await page.getByRole('tab', { name: 'Visual' }).click()
    const picture = contentBox(page).locator('img[src*="/assets/"]').first()
    // A click, which is what makes a `NodeSelection` — the arm of `pictureAt`
    // no component test can reach, because jsdom draws nothing for
    // `posAtCoords` to answer from.
    await picture.click()

    const describe = page.getByRole('button', { name: 'Image description' })
    // Reachable now, because there is a picture selected to describe.
    await expect(describe).not.toHaveAttribute('aria-disabled', 'true')
    await describe.click()
    const popover = page.locator('[data-slot="popover-content"]')
    await expect(popover).toBeVisible()
    await popover.getByLabel('Alt text').fill('A single dot')
    await popover.getByLabel('Title').fill('Dot')
    await shot(page, 'markdown-image-attributes')
    await popover.getByRole('button', { name: 'Apply' }).click()
    await expect(popover).toBeHidden()

    await page.getByRole('tab', { name: 'Source' }).click()
    await expect(contentBox(page)).toContainText('![A single dot](')
    await expect(contentBox(page)).toContainText('"Dot")')
  })

  test('a private file is listed and refused, and the Upload tab puts a picture in', async ({
    page,
  }) => {
    test.slow()
    const { slug } = await aMarkdownDocument(page.request)
    await uploadAsset(page.request, slug, 'photo.jpg', { visibility: 'private' })

    await page.goto(editorPath(slug))
    await expect(contentBox(page)).toBeVisible()
    await page.getByRole('button', { name: 'Image', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Choose an image' })

    // Listed rather than filtered away: somebody who uploaded it five minutes
    // ago has to learn why it cannot be used, not be told it is not there.
    const refused = picker.getByRole('option', { name: 'photo.jpg, Private' })
    await expect(refused).toBeVisible()
    await expect(refused).toHaveAttribute('aria-disabled', 'true')
    await expect(refused).toHaveAccessibleDescription(
      /Private files can't be used in Markdown; make it public or use a component field\./,
    )
    // Forced, because Playwright refuses to click an `aria-disabled` control
    // of its own accord — which is half the point, and the other half is that
    // even a click that gets through highlights nothing.
    await refused.click({ force: true })
    // Highlighting it is harmless — what may not happen is taking it, and
    // Choose refuses a refused tile like any other.
    await expect(picker.getByRole('button', { name: 'Choose' })).toBeDisabled()
    await shot(page, 'markdown-picker-private-refused')

    // --- And the way in that does work: the Upload tab, public, no question --
    await picker.getByRole('button', { name: 'Upload' }).click()
    const upload = page.getByRole('dialog', { name: 'Upload files' })
    await upload.locator('input[type="file"]').setInputFiles(fixture('one.png'))
    await upload.getByRole('button', { name: /^Upload \d+ file/ }).click()

    // The dialog closes itself once its files are home, and what it gathered
    // goes into the body on the way out.
    await expect(picker).toBeHidden()
    // By `src`, because a file uploaded with no description of its own is
    // `![](…)` — an image with an empty `alt`, which is `presentation`.
    await expect(contentBox(page).locator('img[src*="/assets/"]')).toHaveCount(1)
    await page.getByRole('tab', { name: 'Source' }).click()
    await expect(contentBox(page)).toContainText(`/d/v1/${slug}/assets/`)
  })

  test('Details gives the body the whole width, and Escape gives it back', async ({ page }) => {
    const { slug } = await aMarkdownDocument(page.request, '# Guide\n\nSome prose.\n')

    await page.goto(editorPath(slug))
    await expect(contentBox(page)).toBeVisible()
    const aside = page.getByRole('complementary', { name: 'About this document' })
    await expect(aside).toBeVisible()

    const details = page.getByRole('button', { name: 'Details' })
    await details.click()
    await expect(details).toHaveAttribute('aria-expanded', 'false')
    // Out of the accessibility tree, and out of sight — but the form inside it
    // is still mounted, which is what keeps a half-typed title.
    await expect(aside).toBeHidden()
    await shot(page, 'markdown-expanded')

    // A width is not an edit.
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveAttribute(
      'aria-disabled',
      'true',
    )

    // Escape with the caret in the text, which is where it is actually
    // pressed. It reaches the surface's own keyboard shortcut before
    // `prosemirror-view` calls `preventDefault()` on it, and the keyboard
    // comes back to the button that took the width away.
    await contentBox(page).click()
    await page.keyboard.press('Escape')
    await expect(details).toBeFocused()
    await expect(aside).toBeVisible()

    // And from anywhere else in the editor region, which is the listener
    // rather than the shortcut: the same answer, asked by the other half.
    await details.click()
    await expect(details).toHaveAttribute('aria-expanded', 'false')
    await page.getByRole('tab', { name: 'Source' }).click()
    // Below 1280 px the button's name is a tooltip, and one still fading out
    // is a layer with first claim on Escape — so the key waits for it to go.
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(details).toBeFocused()
    await expect(aside).toBeVisible()

    // Closed is remembered: the next document opens with the room it was left.
    await details.click()
    await page.reload()
    await expect(contentBox(page)).toBeVisible()
    await expect(aside).toBeHidden()
  })

  test('Source shows the text, the rendered Markdown, or both', async ({ page }, testInfo) => {
    // Offered only where Source is two panes. At 1024 it is already tabs whose
    // Preview tab is the same thing at the same width, so there is nothing
    // here to choose (§3.3).
    test.skip(
      testInfo.project.name === 'narrow',
      'Below the breakpoint Source is tabs, and the layout is not offered.',
    )
    const { slug } = await aMarkdownDocument(page.request, '# Guide\n\nSome prose.\n')

    await page.goto(editorPath(slug))
    await expect(contentBox(page)).toBeVisible()
    await page.getByRole('tab', { name: 'Source' }).click()

    const layout = page.getByRole('radiogroup', { name: 'Source layout' })
    const preview = page.getByRole('region', { name: 'Preview' })
    await expect(layout.getByRole('radio', { name: 'Split' })).toBeChecked()
    await expect(preview).toBeVisible()
    await expect(contentBox(page)).toBeVisible()

    await layout.getByRole('radio', { name: 'Preview' }).click()
    await expect(preview.getByRole('heading', { level: 1, name: 'Guide' })).toBeVisible()
    // The source pane is gone, not merely narrow: "alone" is the point.
    await expect(contentBox(page)).toHaveCount(0)
    await shot(page, 'markdown-preview-only')

    await layout.getByRole('radio', { name: 'Editor' }).click()
    await expect(contentBox(page)).toBeVisible()
    await expect(preview).toHaveCount(0)
    await shot(page, 'markdown-editor-only')
  })

  test('a document with raw HTML opens in Source and keeps every byte', async ({ page }) => {
    const body = '# Title\n\n<div class="callout">Raw</div>\n'
    const { slug, delivery } = await aMarkdownDocument(page.request, body)

    await page.goto(editorPath(slug))
    await expect(page.getByRole('tab', { name: 'Source' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tab', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByRole('status')).toContainText(
      "This document uses Markdown the visual editor can't represent (raw HTML), so it opens in Source to keep it intact.",
    )
    await expect(contentBox(page)).toContainText('<div class="callout">Raw</div>')
    await shot(page, 'markdown-source-only')

    // Nothing to save: opening it changed nothing.
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveAttribute(
      'aria-disabled',
      'true',
    )

    // And byte for byte on the way out, which is the promise the notice makes.
    await publishFromEditor(page)
    await expectPublished(page, 1)
    const served = await deliverContent(page.request, delivery, slug, 'guides/intro')
    expect(served.content).toBe(body)
  })
})
