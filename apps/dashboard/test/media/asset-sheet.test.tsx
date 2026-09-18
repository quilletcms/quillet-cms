import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { formatBytes } from '@/lib/format-bytes'

const REFERENCES = '/api/v1/projects/:project/assets/:id/references'
const ASSET = '/api/v1/projects/:project/assets/:id'

async function openSheet(name = 'dot.png') {
  await renderRoute('/p/acme/media')
  await userEvent.click(await screen.findByRole('button', { name }))
  return screen.findByRole('dialog', { name })
}

/**
 * jsdom has no clipboard at all — `navigator.clipboard` is simply absent — so
 * a Copy button would throw rather than copy. The same stand-in the keys
 * screen's test uses, and the way this one sees what was copied.
 */
function stubClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

/**
 * The body of every asset PATCH the double is sent, as it went on the wire.
 *
 * Read off the request rather than off `state`, because the thing worth
 * pinning here is a *distinction the state cannot show*: `folderId: null`
 * moves a file to the root, and a body that leaves `folderId` out entirely
 * asks for the folder not to be touched. A double that ignores an absent key
 * leaves the same file in the same place either way, so a test that only
 * looked at where the file ended up would pass against a patch that never
 * sent the field.
 */
function watchPatchBodies(): Record<string, unknown>[] {
  const seen: Record<string, unknown>[] = []
  server.events.on('request:start', ({ request }) => {
    if (request.method !== 'PATCH') return
    if (!/\/assets\/[^/]+$/.test(new URL(request.url).pathname)) return
    void request
      .clone()
      .json()
      .then((body) => seen.push(body as Record<string, unknown>))
  })
  return seen
}

// The listeners above are per-test and msw keeps them across one, so a later
// test would otherwise be pushing into an array nobody reads.
afterEach(() => server.events.removeAllListeners())

/**
 * A page in `main` pointing at the seeded PNG from two slots, and its German
 * translation pointing at it from one.
 *
 * The locales are the fixture's own — `en-US` and `de-DE` — because the
 * double answers with each document's real locale, and a row named by a
 * locale no document has would be a link to nothing.
 */
function pointAtDot() {
  const id = state.assets[0].id
  state.documents.set(
    documentId('landing/spring', 'en-US'),
    fx.documentView({
      key: 'landing/spring',
      content: { hero: { $asset: id }, footer: { logo: { $asset: id } } },
    }),
  )
  state.documents.set(
    documentId('landing/spring', 'de-DE'),
    fx.documentView({
      key: 'landing/spring',
      locale: 'de-DE',
      content: { hero: { $asset: id } },
    }),
  )
  return id
}

describe('the detail sheet', () => {
  it('opens from a tile, titled with the file, with a preview and the details', async () => {
    const sheet = await openSheet()
    expect(within(sheet).getByRole('img', { name: 'Preview of dot.png' })).toHaveAttribute(
      'src',
      state.assets[0].url,
    )
    const details = within(sheet).getByRole('region', { name: 'Details' })
    expect(details).toHaveTextContent('Typeimage/png')
    expect(details).toHaveTextContent(`Size${formatBytes(state.assets[0].size)}`)
    expect(details).toHaveTextContent('Dimensions1 × 1')
    expect(details).toHaveTextContent(/Uploaded.*by you/)
    expect(within(details).getByText(state.assets[0].url)).toBeInTheDocument()
  })

  it("uses the alt text as the preview's name once there is one, and asks for a 960 WebP", async () => {
    state.assets[0].alt = 'A single dark pixel'
    state.assets[0].variants = { widths: [320, 640, 960], formats: ['webp'] }
    const sheet = await openSheet()
    const img = within(sheet).getByRole('img', { name: 'A single dark pixel' })
    expect(img).toHaveAttribute('src', `${state.assets[0].url}?w=960&f=webp`)
  })

  it('draws a PDF in its own element, and says so for a type it cannot draw', async () => {
    state.assets.push(
      fx.storedAsset({
        name: 'brand.woff2',
        mime: 'font/woff2',
        width: null,
        height: null,
        variants: null,
      }),
    )
    const pdf = await openSheet('note.pdf')
    expect(pdf.querySelector('object[type="application/pdf"]')).toHaveAttribute(
      'data',
      state.assets[1].url,
    )
    await userEvent.keyboard('{Escape}')

    await userEvent.click(await screen.findByRole('button', { name: 'brand.woff2' }))
    const font = await screen.findByRole('dialog', { name: 'brand.woff2' })
    expect(within(font).getByText('No preview for this type.')).toBeInTheDocument()
    // The alt text is still editable — the API takes one on any asset and
    // delivery inlines it — but a WOFF2 is not asked to "describe the image".
    expect(within(font).getByLabelText('Description')).toHaveAccessibleDescription(
      'Describes the file to someone who cannot see it. Leave it empty for a decorative image.',
    )
  })

  it('saves the name and the alt text, with Save enabled only while something changed', async () => {
    const sheet = await openSheet()
    const save = within(sheet).getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    const alt = within(sheet).getByLabelText('Description')
    expect(alt).toHaveAccessibleDescription(
      'Describes the image to someone who cannot see it. Leave it empty for a decorative image.',
    )
    await userEvent.type(alt, 'One pixel')
    expect(save).toBeEnabled()
    await userEvent.click(save)
    await waitFor(() => expect(state.assets[0].alt).toBe('One pixel'))
    await waitFor(() => expect(save).toBeDisabled())
    // The preview reads the alt text the moment it exists: it is what the
    // field is for, and this sheet is where it was written.
    expect(within(sheet).getByRole('img', { name: 'One pixel' })).toBeInTheDocument()
  })

  it('shows the name the API stored rather than the one that was typed', async () => {
    const sheet = await openSheet()
    const name = within(sheet).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, '  Site  logo  ')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    // §3.1 collapses the run of spaces; what delivery serves is this.
    await waitFor(() => expect(state.assets[0].name).toBe('Site logo'))
    await waitFor(() => expect(name).toHaveValue('Site logo'))
    expect(within(sheet).getByRole('heading', { name: 'Site logo' })).toBeInTheDocument()
    // And the tile behind it, without a reload. Asserted once the sheet is
    // out of the way: a modal hides the page behind it from assistive
    // technology, and a role query is that same view of the page.
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Site logo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'dot.png' })).toBeNull()
  })

  it('puts a 422 under the field it names', async () => {
    const sheet = await openSheet()
    const name = within(sheet).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, ' ')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'))
    expect(name).toHaveAccessibleDescription('Enter a name.')
    expect(within(sheet).queryByTestId('form-banner')).toBeNull()
  })

  it('puts a 422 the API alone knows about under its field too', async () => {
    server.use(
      http.patch(ASSET, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the file.',
            fields: { alt: 'Use at most 500 characters.' },
          },
          { status: 422 },
        ),
      ),
    )
    const sheet = await openSheet()
    const alt = within(sheet).getByLabelText('Description')
    await userEvent.type(alt, 'Something')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(alt).toHaveAttribute('aria-invalid', 'true'))
    expect(alt).toHaveAccessibleDescription(/Use at most 500 characters\./)
    expect(within(sheet).queryByTestId('form-banner')).toBeNull()
  })

  it('puts a refusal it cannot place in the form banner', async () => {
    server.use(
      http.patch(ASSET, () =>
        HttpResponse.json(
          { error: 'forbidden', message: 'You cannot change files in this project.' },
          { status: 403 },
        ),
      ),
    )
    const sheet = await openSheet()
    await userEvent.type(within(sheet).getByLabelText('Description'), 'One pixel')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await within(sheet).findByTestId('form-banner')).toHaveTextContent(
      'You cannot change files in this project.',
    )
  })

  it('copies the URL and the JSON pointer, and announces it', async () => {
    const writeText = stubClipboard()
    const sheet = await openSheet()
    // Settled first: the Used by panel's own status region is the wait, and
    // the announcement below is the only one left in the Details region once
    // it has gone. Scoped to that region rather than the whole sheet: Task 13
    // added a visibility control whose own help text is a second, permanent
    // `role="status"` elsewhere in the sheet.
    await within(sheet).findByText('Not used by any document.')
    const details = within(sheet).getByRole('region', { name: 'Details' })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Copy URL' }))
    expect(writeText).toHaveBeenCalledWith(state.assets[0].url)
    expect(await within(details).findByRole('status')).toHaveTextContent('Copied')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Copy as JSON' }))
    expect(writeText).toHaveBeenLastCalledWith(`{ "$asset": "${state.assets[0].id}" }`)
  })

  it('says so, as something wrong, when the clipboard refuses', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockRejectedValue(new Error('no'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const sheet = await openSheet()
    await within(sheet).findByText('Not used by any document.')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Copy URL' }))
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('Could not copy.')
  })

  it('says where the file is used, per document and environment, with the paths under it', async () => {
    pointAtDot()
    const sheet = await openSheet()
    const usedBy = within(sheet).getByRole('region', { name: 'Used by' })
    const en = await within(usedBy).findByRole('link', { name: 'main · landing/spring · en-US' })
    expect(en).toHaveAttribute(
      'href',
      '/p/acme/content/landing/spring?locale=en-US&prefix=landing%2F',
    )
    expect(en.closest('li')).toHaveTextContent('hero')
    expect(en.closest('li')).toHaveTextContent('footer.logo')
    expect(
      within(usedBy).getByRole('link', { name: 'main · landing/spring · de-DE' }),
    ).toBeInTheDocument()
  })

  it('carries the environment into the link when it is not the default one', async () => {
    const id = pointAtDot()
    server.use(
      http.get(REFERENCES, () =>
        HttpResponse.json({
          usedBy: [{ env: 'staging', key: 'landing/spring', locale: 'en-US', path: 'hero' }],
        }),
      ),
    )
    const sheet = await openSheet()
    const link = await within(sheet).findByRole('link', {
      name: 'staging · landing/spring · en-US',
    })
    expect(link).toHaveAttribute(
      'href',
      '/p/acme/content/landing/spring?env=staging&locale=en-US&prefix=landing%2F',
    )
    expect(id).toBe(state.assets[0].id)
  })

  it('has the four states of Used by', async () => {
    server.use(http.get(REFERENCES, () => delay('infinite') as never))
    const waiting = await openSheet()
    expect(
      within(waiting).getByRole('status', { name: 'Checking where this file is used…' }),
    ).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    // The second file rather than the same one again: a request that never
    // answers is still in flight after a sheet closes, and reopening the same
    // file joins the one already running rather than starting another.
    server.resetHandlers()
    server.use(
      http.get(REFERENCES, () =>
        HttpResponse.json({ error: 'internal', message: 'No.' }, { status: 500 }),
      ),
    )
    await userEvent.click(await screen.findByRole('button', { name: 'note.pdf' }))
    const sheet = await screen.findByRole('dialog', { name: 'note.pdf' })
    const usedBy = within(sheet).getByRole('region', { name: 'Used by' })
    expect(await within(usedBy).findByRole('alert')).toHaveTextContent(
      'Could not check where this file is used.',
    )
    server.resetHandlers()
    await userEvent.click(within(usedBy).getByRole('button', { name: 'Retry' }))
    expect(await within(usedBy).findByText('Not used by any document.')).toBeInTheDocument()
  })

  it('caps the places at fifty and counts the rest', async () => {
    server.use(
      http.get(REFERENCES, () =>
        HttpResponse.json({
          usedBy: Array.from({ length: 60 }, (_, i) => ({
            env: 'main',
            key: `p/${i}`,
            locale: 'en-US',
            path: 'hero',
          })),
        }),
      ),
    )
    const sheet = await openSheet()
    const usedBy = within(sheet).getByRole('region', { name: 'Used by' })
    await within(usedBy).findByRole('link', { name: 'main · p/0 · en-US' })
    expect(within(usedBy).getAllByRole('link')).toHaveLength(50)
    expect(within(usedBy).getByText('and 10 more')).toBeInTheDocument()
  })

  it('takes Delete away while the file is used, saying why, and names the documents in the dialog', async () => {
    pointAtDot()
    const sheet = await openSheet()
    const remove = within(sheet).getByRole('button', { name: 'Delete file' })
    await waitFor(() => expect(remove).toHaveAttribute('aria-disabled', 'true'))
    expect(remove).toHaveAttribute('aria-description', 'Used by 1 document')
    await userEvent.click(remove)
    const dialog = await screen.findByRole('dialog', { name: 'Delete this file?' })
    expect(dialog).toHaveTextContent('dot.png')
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'This file is used by documents; remove it from them first. main · landing/spring.',
    )
    expect(within(dialog).getByRole('button', { name: 'Delete file' })).toBeDisabled()
  })

  it('deletes an unused file after a confirmation that names it', async () => {
    const sheet = await openSheet('note.pdf')
    const usedBy = within(sheet).getByRole('region', { name: 'Used by' })
    await within(usedBy).findByText('Not used by any document.')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Delete file' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this file?' })
    expect(dialog).toHaveTextContent('note.pdf')
    expect(dialog).toHaveTextContent('Its URL will stop working everywhere it is embedded.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete file' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.assets.some((asset) => asset.name === 'note.pdf')).toBe(false)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'note.pdf' })).toBeNull())
  })

  it('shows a 409 that comes back anyway inside the dialog, with the documents named', async () => {
    const sheet = await openSheet('note.pdf')
    await within(within(sheet).getByRole('region', { name: 'Used by' })).findByText(
      'Not used by any document.',
    )
    server.use(
      http.delete(ASSET, () =>
        HttpResponse.json(
          {
            error: 'in_use',
            message: 'This file is used by documents; remove it from them first.',
            usedBy: [{ env: 'staging', key: 'pages/about', locale: 'en-US' }],
          },
          { status: 409 },
        ),
      ),
    )
    await userEvent.click(within(sheet).getByRole('button', { name: 'Delete file' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this file?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete file' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This file is used by documents; remove it from them first. staging · pages/about.',
    )
    expect(dialog).toBeInTheDocument()
  })
})

describe('visibility', () => {
  // Scoped to the sheet throughout: the Media page's header (Task 12) already
  // has its own upload-time `VisibilityToggle`, labelled "Visibility" too, so
  // an unscoped `screen.getByLabelText('Visibility')` matches that control
  // instead of the sheet's and silently tests the wrong thing.
  it('warns before making a public file private, naming what cannot be recalled', async () => {
    const sheet = await openSheet()
    await userEvent.selectOptions(within(sheet).getByLabelText('Visibility'), 'private')
    expect(within(sheet).getByRole('alert')).toHaveTextContent(
      /link stops working straight away.*cached copies.*up to a year/i,
    )
  })

  it('does not warn going the other way, where nothing is lost', async () => {
    state.assets[0].visibility = 'private'
    const sheet = await openSheet()
    await userEvent.selectOptions(within(sheet).getByLabelText('Visibility'), 'public')
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not warn until the choice actually moves', async () => {
    const sheet = await openSheet()
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
  })

  // The save now goes through the impact confirmation, so this walks the
  // whole way: the question is asked, answered, and the file really moved.
  it('saves the new visibility', async () => {
    const sheet = await openSheet()
    await userEvent.selectOptions(within(sheet).getByLabelText('Visibility'), 'private')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    const dialog = await screen.findByRole('dialog', { name: 'Make this file private?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make private' }))
    await waitFor(() => expect(state.assets[0].visibility).toBe('private'))
  })

  it('asks before changing visibility, listing the content that uses the file', async () => {
    pointAtDot()
    const sheet = await openSheet()
    await userEvent.selectOptions(within(sheet).getByLabelText('Visibility'), 'private')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    const dialog = await screen.findByRole('dialog', { name: 'Make this file private?' })
    await within(dialog).findByText('Used by 2 documents, in 1 environment:')
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual([
      'main \u00b7 landing/spring \u00b7 de-DE',
      'main \u00b7 landing/spring \u00b7 en-US',
    ])
    expect(dialog).toHaveTextContent(
      'This applies everywhere the file is used, in every environment.',
    )
    expect(dialog).toHaveTextContent('cached copies')
    // Nothing saved yet: the question is asked before the change, not after it.
    expect(state.assets[0].visibility).toBe('public')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make private' }))
    await waitFor(() => expect(state.assets[0].visibility).toBe('private'))
  })

  it('says what making a file public exposes', async () => {
    state.assets[0].visibility = 'private'
    const sheet = await openSheet()
    await userEvent.selectOptions(within(sheet).getByLabelText('Visibility'), 'public')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    const dialog = await screen.findByRole('dialog', { name: 'Make this file public?' })
    await within(dialog).findByText('Not used by any document.')
    expect(dialog).toHaveTextContent('Anyone with the link will be able to open it')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make public' }))
    await waitFor(() => expect(state.assets[0].visibility).toBe('public'))
  })

  it('does not ask when only the name or description changes', async () => {
    const sheet = await openSheet()
    await userEvent.type(within(sheet).getByLabelText('Description'), 'A dot')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(state.assets[0].alt).toBe('A dot'))
    expect(screen.queryByRole('dialog', { name: /Make this file/ })).toBeNull()
  })

  it('keeps the form as it was when the change is cancelled', async () => {
    const sheet = await openSheet()
    await userEvent.selectOptions(within(sheet).getByLabelText('Visibility'), 'private')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    const dialog = await screen.findByRole('dialog', { name: 'Make this file private?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Make this file private?' })).toBeNull(),
    )
    expect(within(sheet).getByLabelText('Visibility')).toHaveValue('private')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeEnabled()
    expect(state.assets[0].visibility).toBe('public')
  })
})

describe('moving a file', () => {
  // Task 8, spec §8: a select over the flat folder list rather than a tree
  // widget — moving a file is a rare, deliberate act, and a select is
  // reachable by keyboard and by screen reader without a custom widget's
  // worth of ARIA. Scoped with `within(sheet)`: the page now carries several
  // similar controls, and an unscoped query would silently match the wrong
  // one.
  it('moves a file to another folder from the sheet', async () => {
    const sheet = await openSheet()
    const brand = state.folders.find((f) => f.name === 'Brand')!
    await userEvent.selectOptions(within(sheet).getByLabelText('Folder'), brand.id)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(state.assets[0].folderId).toBe(brand.id))
  })

  /**
   * The rule the `''`↔`null` sentinel in `asset-details-form.tsx` exists for,
   * asserted on the wire.
   *
   * A patch's `folderId: null` means "move this file to the root"; a patch
   * with no `folderId` at all means "leave the folder alone". They are
   * different instructions, and the form's own comment says so — but nothing
   * held it: spreading the field away for the root
   * (`...(values.folderId === null ? {} : { folderId: values.folderId })`)
   * left every media test green, because the double ignores an absent key and
   * the file simply stays where it was.
   *
   * So this looks at the body, and at both halves of it: the key is present,
   * and its value is an explicit `null`.
   */
  it('sends an explicit folderId: null when a file is put back in no folder', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    state.assets[0].folderId = brand.id
    const bodies = watchPatchBodies()
    const sheet = await openSheet()
    // `''` is the select's own value for the root — the sentinel the field
    // holds, which the schema's transform turns into the `null` on the wire.
    await userEvent.selectOptions(within(sheet).getByLabelText('Folder'), '')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(Object.keys(bodies[0])).toContain('folderId')
    expect(bodies[0].folderId).toBeNull()
    // And the file really did move, so this cannot be a body nobody acted on.
    await waitFor(() => expect(state.assets[0].folderId).toBeNull())
  })

  // Spec §8: "A project with no folders shows no breadcrumb and no folder row
  // at all — the page looks exactly as it does today until somebody makes a
  // folder." The Media page and the picker both keep that condition; the sheet
  // used to draw a Folder select whose only option was the root, which is a
  // control that cannot change anything.
  it('draws no Folder control at all on a project that has no folders', async () => {
    state.folders = []
    const sheet = await openSheet()
    // The Visibility select is right beside it and arrives on the same render,
    // so this is not passing because the form had not drawn yet.
    expect(within(sheet).getByLabelText('Visibility')).toBeInTheDocument()
    expect(within(sheet).queryByLabelText('Folder')).toBeNull()
  })

  // The other half, so the test above cannot be passing vacuously because the
  // select never renders anywhere.
  it('draws it once the project has one', async () => {
    const sheet = await openSheet()
    expect(await within(sheet).findByLabelText('Folder')).toBeInTheDocument()
  })
})
