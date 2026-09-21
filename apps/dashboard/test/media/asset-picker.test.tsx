import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { AssetPicker } from '@/components/media/asset-picker'
import { assetId, fx } from '../msw/fixtures'
import { renderWithProviders } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import type { AssetView } from '@/api/hooks/assets'

const ASSETS = '/api/v1/projects/:project/assets'

/** Every listing the double was asked for, as its query string. */
function watchListings(): string[] {
  const seen: string[] = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname.endsWith('/assets')) seen.push(url.search)
  })
  return seen
}

function renderPicker(props: Partial<Parameters<typeof AssetPicker>[0]> = {}) {
  const chosen: AssetView[] = []
  function Harness() {
    const [open, setOpen] = useState(true)
    return (
      <AssetPicker
        slug="acme"
        open={open}
        onOpenChange={setOpen}
        widget="file"
        onChoose={(asset) => chosen.push(asset)}
        {...props}
      />
    )
  }
  return { chosen, ...renderWithProviders(<Harness />) }
}

/**
 * Open the picker's nested upload dialog and put files into it.
 *
 * The picker has no file input of its own any more — its Upload button opens
 * an empty dialog and the files are chosen inside that.
 */
async function openUploadDialog(...chosen: File[]) {
  await userEvent.click(screen.getByRole('button', { name: 'Upload' }))
  const upload = await screen.findByRole('dialog', { name: 'Upload files' })
  if (chosen.length > 0) {
    await userEvent.upload(upload.querySelector('input[type="file"]') as HTMLInputElement, chosen)
  }
  return upload
}

/**
 * A drop of real files on a target, which jsdom has no helper for.
 *
 * `fireEvent` rather than a hand-built `dispatchEvent`: the upload dialog is
 * a nested Radix dialog in its own portal, and a raw event's `dataTransfer`
 * does not reach React's handler there.
 */
function drop(zone: HTMLElement, files: File[]): void {
  fireEvent.drop(zone, { dataTransfer: { files, types: ['Files'] } })
}

// The listeners above are per-test and msw keeps them across one, so a later
// test would otherwise be pushing into an array nobody reads.
afterEach(() => server.events.removeAllListeners())

describe('the asset picker', () => {
  it("is a dialog with a listbox of the project's files, chosen with the keyboard", async () => {
    const { chosen } = renderPicker()
    const dialog = await screen.findByRole('dialog', { name: 'Choose a file' })
    expect(within(dialog).getByText('Showing every file in this project.')).toBeInTheDocument()
    const list = await within(dialog).findByRole('listbox', { name: 'Files' })
    const options = within(list).getAllByRole('option')
    expect(options.map((option) => option.getAttribute('aria-label'))).toEqual([
      'dot.png',
      'note.pdf',
    ])

    list.focus()
    expect(list).not.toHaveAttribute('aria-activedescendant')
    await userEvent.keyboard('{ArrowDown}')
    expect(list.getAttribute('aria-activedescendant')).toBe(options[0].id)
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowRight}')
    expect(list.getAttribute('aria-activedescendant')).toBe(options[1].id)
    await userEvent.keyboard('{Home}')
    expect(list.getAttribute('aria-activedescendant')).toBe(options[0].id)
    await userEvent.keyboard('{End}{Enter}')
    expect(chosen.map((asset) => asset.name)).toEqual(['note.pdf'])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it("confirms a pointer's highlight with Choose, and closes on Escape", async () => {
    const { chosen } = renderPicker()
    const dialog = await screen.findByRole('dialog', { name: 'Choose a file' })
    const choose = within(dialog).getByRole('button', { name: 'Choose' })
    expect(choose).toBeDisabled()
    await userEvent.click(await within(dialog).findByRole('option', { name: 'dot.png' }))
    expect(choose).toBeEnabled()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(chosen).toHaveLength(0)
  })

  it('gives focus back to whatever opened it, and asks for nothing until it is open', async () => {
    const seen = watchListings()
    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Choose an image
          </button>
          <AssetPicker
            slug="acme"
            open={open}
            onOpenChange={setOpen}
            widget="image"
            onChoose={() => {}}
          />
        </>
      )
    }
    renderWithProviders(<Harness />)
    const opener = screen.getByRole('button', { name: 'Choose an image' })
    // A form may hold a dozen of these. A closed one that listed the project's
    // files would cost a round trip per field on every render (dashboard
    // rulings R18, for the tree's references query).
    expect(seen).toEqual([])

    await userEvent.click(opener)
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    expect(seen).toHaveLength(1)

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(opener).toHaveFocus()
  })

  it('titles itself for an image, sends image/* and hides the Type select', async () => {
    const seen = watchListings()
    renderPicker({ widget: 'image' })
    const dialog = await screen.findByRole('dialog', { name: 'Choose an image' })
    const list = await within(dialog).findByRole('listbox')
    expect(seen.at(-1)).toContain('mime=image%2F*')
    expect(within(dialog).queryByRole('combobox', { name: 'Type' })).toBeNull()
    expect(within(dialog).getByText('Showing image files.')).toBeInTheDocument()
    // Scoped to the listbox, not the whole dialog: the Visibility control
    // inside the nested upload dialog is a `<select>` too, and its own
    // `<option>`s are not files.
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.getAttribute('aria-label')),
    ).toEqual(['dot.png'])
  })

  it("hands accept over as the listing's mime filter, and hides files over maxBytes", async () => {
    state.assets.push(fx.storedAsset({ name: 'big.png', size: 5000 }))
    const seen = watchListings()
    renderPicker({ widget: 'image', accept: ['image/png', 'image/svg+xml'], maxBytes: 1000 })
    const dialog = await screen.findByRole('dialog', { name: 'Choose an image' })
    const list = await within(dialog).findByRole('listbox')
    expect(seen.at(-1)).toContain('mime=image%2Fpng&mime=image%2Fsvg%2Bxml')
    expect(within(dialog).getByText('Showing PNG and SVG files up to 1000 B.')).toBeInTheDocument()
    // Scoped to the listbox, not the whole dialog: see the test above.
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.getAttribute('aria-label')),
    ).toEqual(['dot.png'])
  })

  it('keeps the highlight on the file itself while a search narrows the list', async () => {
    // The listing keeps the previous page while the next one is in flight, so
    // the option at a given place is not the option that was there a keystroke
    // ago — a highlight held by position would quietly move to another file
    // and Choose would write the wrong id.
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const list = within(dialog).getByRole('listbox', { name: 'Files' })
    await userEvent.click(within(list).getByRole('option', { name: 'note.pdf' }))
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search by name' }), 'note')
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(1))
    const option = within(list).getByRole('option', { name: 'note.pdf' })
    expect(option).toHaveAttribute('aria-selected', 'true')
    expect(list.getAttribute('aria-activedescendant')).toBe(option.id)
  })

  it('drops a highlight the filter took away rather than moving it to a neighbour', async () => {
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const list = within(dialog).getByRole('listbox', { name: 'Files' })
    await userEvent.click(within(list).getByRole('option', { name: 'dot.png' }))
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search by name' }), 'note')
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(1))
    expect(within(list).getByRole('option', { name: 'note.pdf' })).toHaveAttribute(
      'aria-selected',
      'false',
    )
    expect(within(dialog).getByRole('button', { name: 'Choose' })).toBeDisabled()
  })

  it('has the four states', async () => {
    server.use(http.get(ASSETS, () => delay('infinite') as never))
    const first = renderPicker()
    expect(await screen.findByRole('status', { name: 'Loading files' })).toHaveAttribute(
      'aria-busy',
      'true',
    )
    first.unmount()

    server.resetHandlers()
    server.use(
      http.get(ASSETS, () =>
        HttpResponse.json({ error: 'internal', message: 'No.' }, { status: 500 }),
      ),
    )
    const second = renderPicker()
    expect(await screen.findByRole('alert')).toHaveTextContent('No.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    second.unmount()

    server.resetHandlers()
    state.assets = []
    state.assetBytes = 0
    const third = renderPicker()
    expect(
      await screen.findByText('No files in this project yet — upload one.'),
    ).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload' })).toHaveFocus())
    // A search box and a type over nothing at all cannot change what is on
    // screen, so they are not drawn — the Media page's rule, kept here.
    expect(screen.queryByRole('searchbox', { name: 'Search by name' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Type' })).toBeNull()
    third.unmount()

    state.assets = [fx.storedAsset({ name: 'only.png' })]
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search by name' }), 'zzz')
    expect(await within(dialog).findByText('No files match')).toBeInTheDocument()
  })

  it('uploads through the dialog, highlights what arrives, and lets Choose take it', async () => {
    const { chosen } = renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    await openUploadDialog(new File([fx.pngBytes2x2], 'fresh.png', { type: 'image/png' }))
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }))
    await waitFor(() =>
      expect(within(dialog).getByRole('option', { name: 'fresh.png' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    expect(chosen.map((asset) => asset.name)).toEqual(['fresh.png'])
  })

  it('uploads through the same dialog, on top of the picker, and leaves the picker open', async () => {
    renderPicker()
    await screen.findByRole('dialog', { name: 'Choose a file' })
    await openUploadDialog(new File([fx.pngBytes2x2], 'hero.png', { type: 'image/png' }))
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Upload files' })).toBeNull())
    // The picker is still there, now listing the file that just landed.
    expect(await screen.findByRole('dialog', { name: /Choose/ })).toBeInTheDocument()
  })

  it('offers the same Public/Private choice as the Media page, and uploads at it', async () => {
    const seen: string[] = []
    server.use(
      http.post(ASSETS, async ({ request }) => {
        const form = await request.formData()
        seen.push(String(form.get('visibility')))
        return HttpResponse.json(fx.assetView({ visibility: 'private' }), { status: 201 })
      }),
    )

    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const upload = await openUploadDialog(
      new File([fx.pngBytes2x2], 'secret.png', { type: 'image/png' }),
    )
    await userEvent.selectOptions(within(upload).getByLabelText('Visibility'), 'private')
    await userEvent.click(within(upload).getByRole('button', { name: 'Upload 1 file' }))
    await waitFor(() => expect(seen).toEqual(['private']))
  })

  it("refuses a file the field would not take before sending it, in the API's words", async () => {
    const seen = watchListings()
    renderPicker({ widget: 'image', accept: ['image/png'], maxBytes: 100 })
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const before = seen.length
    // Dropped into the upload dialog rather than chosen through its Add
    // files button, whose own `accept` would keep a PDF out of the chooser —
    // a drop is how a refused file actually reaches the rows.
    const upload = await openUploadDialog()
    drop(within(upload).getByTestId('upload-dialog-drop-target'), [
      new File([fx.pdfBytes], 'logo.pdf', { type: 'application/pdf' }),
      new File([new Uint8Array(101)], 'hero.png', { type: 'image/png' }),
    ])
    // The field's own `accept` and `maxBytes` travel with the dialog (spec
    // §9.4) — this is the picker's one wire onto them. The refusal sentences
    // themselves are `upload-dialog.test.tsx`'s to cover.
    const [pdf, big] = within(upload).getAllByRole('listitem')
    expect(within(pdf).getByRole('alert')).toHaveTextContent('"logo.pdf" is not one of: image/png.')
    expect(within(big).getByRole('alert')).toHaveTextContent(
      '"hero.png" is 101 B; this field allows at most 100 B.',
    )
    // Refused before the request, so no upload was sent and no listing was
    // invalidated by one.
    expect(seen).toHaveLength(before)
  })

  it('titles itself for a video, sends video/* and hides the Type select', async () => {
    const seen = watchListings()
    renderPicker({ widget: 'video' })
    const dialog = await screen.findByRole('dialog', { name: 'Choose a video' })
    expect(within(dialog).getByText('Showing video files.')).toBeInTheDocument()
    await waitFor(() => expect(seen.at(-1)).toContain('mime=video%2F*'))
    // The widget pins the family, so a second control that cannot widen it is
    // not drawn — the rule the image widget already keeps.
    expect(within(dialog).queryByRole('combobox', { name: 'Type' })).toBeNull()

    // And the pre-flight refuses the wrong family in the API's own sentence
    // (§8.3), which words `video` exactly as it words `image` — inside the
    // upload dialog this drop opens, since `widget` travels there too.
    const upload = await openUploadDialog()
    drop(within(upload).getByTestId('upload-dialog-drop-target'), [
      new File([fx.pngBytes2x2], 'dot.png', { type: 'image/png' }),
    ])
    const row = within(upload).getByRole('listitem')
    expect(within(row).getByRole('alert')).toHaveTextContent('"dot.png" is not a video.')
  })

  it("says the field's own limits emptied it, not the project (§9.4)", async () => {
    // A project holding two files, opened through a field that takes neither:
    // the dialog used to say "No files in this project yet — upload one." and
    // take the search box away with it, which is two lies at once.
    const byType = renderPicker({ widget: 'file', accept: ['video/mp4'] })
    const first = await screen.findByRole('dialog')
    expect(within(first).getByText('Showing MP4 files.')).toBeInTheDocument()
    expect(await within(first).findByText('No files match')).toBeInTheDocument()
    expect(within(first).queryByText('No files in this project yet — upload one.')).toBeNull()
    expect(
      within(first).getByText(
        'Nothing in this project matches the type this field takes, shown above.',
      ),
    ).toBeInTheDocument()
    // The way out of a filter is the filter, so the search box stays — and the
    // Upload button does not steal focus, because this is not an empty project.
    expect(within(first).getByRole('searchbox', { name: 'Search by name' })).toBeInTheDocument()
    expect(within(first).getByRole('button', { name: 'Upload' })).not.toHaveFocus()
    byType.unmount()

    // The same for the filter the API never sees: `maxBytes` is applied to
    // each page here, so it empties the dialog without emptying the listing.
    const bySize = renderPicker({ widget: 'file', maxBytes: 1 })
    const second = await screen.findByRole('dialog')
    expect(await within(second).findByText('No files match')).toBeInTheDocument()
    expect(
      within(second).getByText(
        'Nothing in this project matches the size this field takes, shown above.',
      ),
    ).toBeInTheDocument()
    expect(within(second).getByRole('searchbox', { name: 'Search by name' })).toBeInTheDocument()
    bySize.unmount()

    // Both at once, and a search on top of them: the person's sentence first,
    // because the box they can clear is the one in front of them.
    renderPicker({ widget: 'image', accept: ['image/png'], maxBytes: 1 })
    const third = await screen.findByRole('dialog')
    await userEvent.type(within(third).getByRole('searchbox', { name: 'Search by name' }), 'dot')
    expect(await within(third).findByText('No files match')).toBeInTheDocument()
    expect(
      within(third).getByText(
        'Nothing here is called \u201cdot\u201d. Nothing in this project matches the type and size this field takes, shown above.',
      ),
    ).toBeInTheDocument()
  })

  it('still says "no files yet" for an empty project, whatever the field pins', async () => {
    state.assets = []
    state.assetBytes = 0
    // A picker with no `accept`, no `maxBytes` and the widget that pins no
    // family: the listing it asked for is the whole project, so an empty
    // answer *is* an empty project and the upload is the only thing to offer.
    const plain = renderPicker({ widget: 'file' })
    const first = await screen.findByRole('dialog')
    expect(
      await within(first).findByText('No files in this project yet — upload one.'),
    ).toBeInTheDocument()
    await waitFor(() => expect(within(first).getByRole('button', { name: 'Upload' })).toHaveFocus())
    expect(within(first).queryByRole('searchbox', { name: 'Search by name' })).toBeNull()
    plain.unmount()

    // And through a field that pins everything it can: the listing is not the
    // whole project, but `usage.bytes` on the page it just read is, so the
    // dialog knows this really is an empty project rather than guessing.
    renderPicker({ widget: 'image', accept: ['image/png'], maxBytes: 10 })
    const second = await screen.findByRole('dialog')
    expect(
      await within(second).findByText('No files in this project yet — upload one.'),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(within(second).getByRole('button', { name: 'Upload' })).toHaveFocus(),
    )
  })

  it('offers the next page from the empty state rather than under it', async () => {
    // Fifty-one files, none of which this field takes: the API answers a full
    // page with a cursor and `maxBytes` empties it here, so the dialog is
    // empty *and* has another page behind it.
    state.assets = Array.from({ length: 51 }, (_, i) =>
      fx.storedAsset({
        name: `file-${i}.png`,
        createdAt: `2026-09-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      }),
    )
    state.assetBytes = state.assets.reduce((sum, asset) => sum + asset.size, 0)
    renderPicker({ widget: 'file', maxBytes: 1 })
    const dialog = await screen.findByRole('dialog')
    const heading = await within(dialog).findByText('No files match')
    const state_ = heading.closest('div') as HTMLElement
    // Inside the empty state, as its one action — not a stray control drawn
    // under a panel that says there is nothing.
    expect(within(state_).getByRole('button', { name: 'Load more' })).toBeInTheDocument()
  })

  it('takes no dropped file itself — its upload dialog is the drop target', async () => {
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const files = [new File([fx.pngBytes2x2], 'dropped.png', { type: 'image/png' })]

    // At the listing: nothing happens, and no overlay offers anything.
    drop(within(dialog).getByRole('listbox'), files)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByRole('dialog', { name: 'Upload files' })).toBeNull()
    expect(within(dialog).queryByText(/^Drop files/)).toBeNull()

    // Into the dialog the Upload button opens, it does.
    const upload = await openUploadDialog()
    const zone = within(upload).getByTestId('upload-dialog-drop-target')
    fireEvent.dragEnter(zone, { dataTransfer: { files, types: ['Files'] } })
    expect(await within(upload).findByText('Drop files here')).toBeInTheDocument()
    drop(zone, files)
    await userEvent.click(within(upload).getByRole('button', { name: 'Upload 1 file' }))
    await waitFor(() =>
      expect(within(dialog).getByRole('option', { name: 'dropped.png' })).toBeInTheDocument(),
    )
  })

  /**
   * Spec §9: the picker's navigation is one of the required dashboard tests,
   * and it had none — this file did not contain the word "folder". The review
   * gutted the picker's whole folder wiring (the `FolderBreadcrumb`, the
   * `folder:` parameter on `useAssets`, `folderId` on `useUploadQueue`) and
   * 332 of 332 tests still passed.
   *
   * This is the first of those three: going in and coming back out, with the
   * listing following. The files are asserted as well as the tiles, because
   * the breadcrumb and the filter are separate wires and a dialog that draws
   * the crumb while listing the whole project is the more confusing of the
   * two failures.
   */
  it('browses into a folder and back out through the breadcrumb, with the files following', async () => {
    const brand = state.folders.find((folder) => folder.name === 'Brand')!
    state.assets[0].folderId = brand.id
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    const list = await within(dialog).findByRole('listbox', { name: 'Files' })

    // At the top: the crumb says where you are, and the folder is a tile.
    const names = () =>
      within(list)
        .getAllByRole('option')
        .map((option) => option.getAttribute('aria-label'))
    expect(
      within(within(dialog).getByRole('navigation', { name: 'Folder path' })).getByText(
        'All files',
      ),
    ).toHaveAttribute('aria-current', 'page')
    expect(names()).toEqual(['dot.png', 'note.pdf'])

    // Into Brand: its own child is offered, the crumb moves, and the listing
    // narrows to what is directly inside.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Brand' }))
    expect(await within(dialog).findByRole('button', { name: 'Logos' })).toBeInTheDocument()
    expect(
      within(within(dialog).getByRole('navigation', { name: 'Folder path' })).getByText('Brand'),
    ).toHaveAttribute('aria-current', 'page')
    await waitFor(() => expect(names()).toEqual(['dot.png']))

    // And back out, which is the half a crumb exists for.
    await userEvent.click(
      within(within(dialog).getByRole('navigation', { name: 'Folder path' })).getByRole('button', {
        name: 'All files',
      }),
    )
    await waitFor(() => expect(names()).toEqual(['dot.png', 'note.pdf']))
    expect(within(dialog).getByRole('button', { name: 'Brand' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Logos' })).toBeNull()
  })

  /**
   * The third wire, and the one the A2 sweep turned up: the picker has its own
   * "Nothing in this folder", added by this branch, and no test read it.
   *
   * It matters because the fallback beside it is "No files match", which is a
   * sentence about a search — and nobody ran one. `Logos` is seeded empty, so
   * this is the picker standing inside a folder with nothing in it and no
   * query, filter or field constraint in play, which is exactly the branch's
   * condition.
   */
  it('says the folder is empty rather than that nothing matched, inside the picker', async () => {
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Brand' }))
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Logos' }))

    expect(await within(dialog).findByText('Nothing in this folder')).toBeInTheDocument()
    expect(within(dialog).queryByText('No files match')).toBeNull()
  })

  // The second wire: an upload from this dialog lands where the person is
  // looking, matching the Media page. `folderId` was removed from the
  // `useUploadQueue` call in the review and nothing noticed.
  it("uploads into the folder it is browsing, not always at the project's root", async () => {
    const sent: (string | null)[] = []
    server.use(
      http.post(ASSETS, async ({ request }) => {
        const form = await request.formData()
        sent.push(form.get('folder') as string | null)
        return HttpResponse.json(fx.assetView(), { status: 201 })
      }),
    )
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Brand' }))
    await openUploadDialog(new File([fx.pngBytes2x2], 'in-folder.png', { type: 'image/png' }))
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }))
    const brand = state.folders.find((folder) => folder.name === 'Brand')!
    await waitFor(() => expect(sent).toEqual([brand.id]))
  })

  /**
   * The third: "All files" is this dialog's own promise of every file of the
   * project, and the API's `folder=root` means only the files in no folder at
   * all. They are not the same view, and `folder: folderId ?? 'root'` — the
   * conflation this branch has now warned about three times — passed the whole
   * suite when the review introduced it.
   *
   * Asserted on the wire *and* on the screen: the parameter has to be absent
   * rather than `root`, because a listing that sends `root` would also be
   * consistent with a dialog that simply had nothing filed anywhere.
   */
  it('asks for no folder at all under "All files", which is not the root folder', async () => {
    const brand = state.folders.find((folder) => folder.name === 'Brand')!
    state.assets[0].folderId = brand.id
    const seen = watchListings()
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    const list = await within(dialog).findByRole('listbox', { name: 'Files' })

    expect(seen.length).toBeGreaterThan(0)
    for (const search of seen) {
      expect(new URLSearchParams(search).has('folder')).toBe(false)
    }
    // The promise that distinction keeps: a file does not vanish from the view
    // whose name says it holds everything the moment it is filed.
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.getAttribute('aria-label')),
    ).toEqual(['dot.png', 'note.pdf'])
  })

  /**
   * Task 8 review: `FolderTile` carries its own delete affordance and the
   * picker reuses the component as it stands, so a dialog whose entire
   * contract is "choose a file" was offering an irreversible verb for a
   * sibling object nobody opened it to manage. Only *empty* folders can
   * actually be destroyed, and the confirmation is sound — it is the offer
   * itself that does not belong here, and the exposure is asymmetric: the
   * author reaching for an image from the editor is the person most likely to
   * meet it and least likely to own the folder.
   *
   * The Media page keeps the affordance; `folders.test.tsx` holds that half,
   * so this is not a control that has simply been deleted.
   */
  it('offers no way to delete a folder from a dialog opened to choose a file', async () => {
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    // The tile itself is there — this is a picker that browses folders, not
    // one that has stopped drawing them.
    expect(await within(dialog).findByRole('button', { name: 'Brand' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Delete Brand' })).toBeNull()
    // And nothing else in the dialog offers it either, under any name.
    expect(within(dialog).queryByRole('button', { name: /^Delete/ })).toBeNull()
  })

  it('manages no folders: a dialog for choosing a file offers no menu on one', async () => {
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('button', { name: 'Brand' })
    expect(within(dialog).queryByRole('button', { name: /^Actions for / })).toBeNull()
  })

  it('badges a private file in the picker too, and says so to a screen reader', async () => {
    state.assets[0].visibility = 'private'
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    const option = await within(dialog).findByRole('option', { name: /dot\.png/ })
    expect(within(option).getByText('Private')).toBeInTheDocument()
    // The option is named by `aria-label` alone, which excludes the hidden
    // meta span the badge's word would otherwise reach AT through — so a
    // private option's own label has to carry the word instead.
    expect(option).toHaveAccessibleName('dot.png, Private')
    const publicOption = within(dialog).getByRole('option', { name: 'note.pdf' })
    expect(publicOption).toHaveAccessibleName('note.pdf')
  })

  it('lists a file the caller will not take, says why, and refuses to take it', async () => {
    // The general shape of `refusal`, asserted where the picker is tested:
    // the tile is *there*, it is announced as unavailable, it carries the
    // caller's sentence, and neither Choose nor Enter will take it. The
    // Markdown image picker is today's only caller, and its own sentence is
    // pinned in `editor/markdown-images.test.tsx`.
    const { chosen } = renderPicker({
      refusal: (asset: AssetView) => (asset.name === 'dot.png' ? 'Not that one.' : null),
    })
    const dialog = await screen.findByRole('dialog')
    const refused = await within(dialog).findByRole('option', { name: 'dot.png' })
    expect(refused).toHaveAttribute('aria-disabled', 'true')
    expect(refused).toHaveAccessibleDescription('Not that one.')
    // Its neighbour is untouched: the prop refuses a file, not the listing.
    expect(within(dialog).getByRole('option', { name: 'note.pdf' })).not.toHaveAttribute(
      'aria-disabled',
    )

    await userEvent.click(refused)
    expect(within(dialog).getByRole('button', { name: 'Choose' })).toBeDisabled()
    // Reachable by keyboard, so it can explain itself — and still not taken.
    await userEvent.keyboard('{Enter}')
    expect(chosen).toEqual([])
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('option', { name: 'note.pdf' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    expect(chosen.map((asset) => asset.name)).toEqual(['note.pdf'])
  })

  /**
   * `manageable={false}` turns off delete, an internal move, and being
   * dragged — but an OS file dropped on a folder tile is an upload, which
   * this picker offers everywhere else, so its folder tiles keep taking one
   * (`folder-tile.test.tsx` pins the boundary at the component's own level).
   * This is the wiring end to end: a file dropped directly on the `Brand`
   * tile has to open the upload dialog pointed at `Brand`, not at whatever
   * folder the picker happens to be browsing — which is what silently broke
   * when Task 10's fix gated `onFiles` on `manageable` too, and nothing in
   * this suite caught it because nothing dropped on a tile rather than on the
   * dialog's own drop zone.
   */
  it('takes no file dropped on one of its folder tiles', async () => {
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    const brandTile = (await within(dialog).findByRole('button', { name: 'Brand' })).closest(
      '[data-testid="folder-tile"]',
    ) as HTMLElement
    drop(brandTile, [new File([fx.pngBytes2x2], 'dropped.png', { type: 'image/png' })])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByRole('dialog', { name: 'Upload files' })).toBeNull()
  })
})

/**
 * The same bytes as a file the project already has, uploaded with the other
 * visibility: the API refuses and the row waits for a decision. The picker is
 * a dialog inside an editor, so the decision it offers is not a second dialog.
 */
describe('a duplicate with the other visibility, inside the picker', () => {
  /** Upload the seeded dot.png's own bytes as private, and wait for the row. */
  async function provoke() {
    const upload = await openUploadDialog(new File([fx.pngBytes], 'dot.png', { type: 'image/png' }))
    await userEvent.selectOptions(within(upload).getByLabelText('Visibility'), 'private')
    await userEvent.click(within(upload).getByRole('button', { name: 'Upload 1 file' }))
    return screen.findByRole('alert')
  }

  it('offers the review as a link to the Media page in a new tab', async () => {
    renderPicker()
    const dialog = await screen.findByRole('dialog', { name: 'Choose a file' })
    await within(dialog).findByRole('listbox')
    expect(await provoke()).toHaveTextContent('This file already exists as Public.')

    // A link rather than a button: a sheet on top of this dialog would stack
    // two dialogs and lose the draft underneath, so the details open
    // elsewhere — and the address is the media page's own `?asset=`.
    const review = screen.getByRole('link', { name: 'Review visibility of dot.png' })
    expect(review).toHaveTextContent('Review file visibility')
    expect(review).toHaveAttribute('href', `/p/acme/media?asset=${assetId(1)}`)
    expect(review).toHaveAttribute('target', '_blank')
    expect(review).toHaveAttribute('rel', 'noopener')
    // And no button by that name at all: the picker has nowhere to open one.
    expect(screen.queryByRole('button', { name: 'Review visibility of dot.png' })).toBeNull()
  })

  it("takes the existing file when told to, and makes it the picker's choice", async () => {
    const { chosen } = renderPicker()
    const dialog = await screen.findByRole('dialog', { name: 'Choose a file' })
    await within(dialog).findByRole('listbox')
    await provoke()

    await userEvent.click(
      screen.getByRole('button', { name: 'Use existing public file for dot.png' }),
    )
    await waitFor(() =>
      expect(within(dialog).getByRole('option', { name: 'dot.png' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    expect(chosen.map((asset) => asset.name)).toEqual(['dot.png'])
  })
})
