import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { assetId, fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { formatBytes } from '@/lib/format-bytes'

const ASSETS = '/api/v1/projects/:project/assets'
const BROKE = 'The file store is unreachable.'

const files = () => screen.getByRole('list', { name: 'Files' })

const png2 = (name = 'two.png') => new File([fx.pngBytes2x2], name, { type: 'image/png' })

/** Enough of a JPEG for the sniff — the double never decodes one. */
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9])

async function openMedia() {
  const utils = await renderRoute('/p/acme/media')
  await screen.findByRole('list', { name: 'Files' })
  return utils
}

/**
 * Open the upload dialog and put files into it.
 *
 * The page has no file input of its own any more: the button opens an empty
 * dialog and the files are chosen inside it, so every upload test goes
 * through here.
 */
async function openUploadDialog(...chosen: File[]) {
  await userEvent.click(screen.getByRole('button', { name: 'Upload files' }))
  const dialog = await screen.findByRole('dialog', { name: 'Upload files' })
  if (chosen.length > 0) {
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement
    await userEvent.upload(input, chosen)
  }
  return dialog
}

describe('the media page', () => {
  it('says what it is and how much is used, in one sentence under the heading', async () => {
    await renderRoute('/p/acme/media')
    const heading = await screen.findByRole('heading', { name: 'Media', level: 1 })
    // What the seed adds up to, spelled by the one formatter the page uses.
    // `waitFor` rather than `findBy`: the element is there from the first
    // frame, holding the line's height, and it is the number that arrives.
    await waitFor(() =>
      expect(screen.getByTestId('media-usage')).toHaveTextContent(
        `${formatBytes(state.assetBytes)} of 5 GB used.`,
      ),
    )
    // The page header's one line (spec §5.4), not a second paragraph.
    expect(heading.nextElementSibling).toHaveTextContent(
      `Files shared by every environment. ${formatBytes(state.assetBytes)} of 5 GB used.`,
    )
  })

  it('keeps its folders in the panel, titled Media, starting at All files', async () => {
    await openMedia()
    const panel = screen.getByRole('complementary', { name: 'Project' })
    expect(panel.firstElementChild).toHaveTextContent(/^Media$/)
    const tree = within(panel).getByRole('tree', { name: 'Folders' })
    expect(within(tree).getAllByRole('treeitem')[0]).toHaveAccessibleName('All files')
    expect(within(tree).getByRole('treeitem', { name: 'All files' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    // New folder under the folders it makes, as the mockup has it.
    const add = within(panel).getByRole('button', { name: 'New folder' })
    expect(tree.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The panel's own title says where this is; no second heading inside it.
    expect(within(panel).queryByRole('heading')).toBeNull()
  })

  it('makes Upload files the one primary action on the page', async () => {
    await openMedia()
    const violet = Array.from(document.querySelectorAll('button.bg-action'))
    expect(violet).toEqual([screen.getByRole('button', { name: 'Upload files' })])
  })

  it('draws each file as a card with a 4:3 preview above its name', async () => {
    await openMedia()
    const tile = within(files()).getAllByRole('button')[0]
    expect(tile).toHaveClass('rounded-xl', 'border', 'bg-card', 'overflow-hidden')
    const preview = tile.firstElementChild!
    expect(preview).toHaveClass('aspect-[4/3]')
    // The name under the preview rather than inside its frame.
    const name = document.getElementById(tile.getAttribute('aria-labelledby')!)!
    expect(preview).not.toContainElement(name)
    expect(preview.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('says "used" alone when the quota is unlimited', async () => {
    state.quotaBytes = null
    await renderRoute('/p/acme/media')
    expect(await screen.findByText(`${formatBytes(state.assetBytes)} used.`)).toBeInTheDocument()
  })

  it('draws twelve skeleton tiles under the real header while the listing is in flight', async () => {
    server.use(http.get(ASSETS, () => delay('infinite') as never))
    await renderRoute('/p/acme/media')
    const busy = await screen.findByRole('status', { name: 'Loading files' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(12)
    expect(screen.getByRole('button', { name: 'Upload files' })).toBeInTheDocument()
  })

  it('holds the header still while the listing is in flight', async () => {
    server.use(http.get(ASSETS, () => delay('infinite') as never))
    await renderRoute('/p/acme/media')
    await screen.findByRole('status', { name: 'Loading files' })
    // The usage line has no number yet, and leaving it out would push the
    // filters and the whole grid up and then down again the moment it arrives.
    expect(screen.getByTestId('media-usage')).toHaveAttribute('data-slot', 'skeleton')
  })

  it('offers nothing to filter with while the project holds nothing at all', async () => {
    state.assets = []
    state.assetBytes = 0
    await renderRoute('/p/acme/media')
    await screen.findByText('No files yet')
    expect(screen.queryByRole('searchbox', { name: 'Search by name' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Type' })).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Layout' })).toBeNull()
  })

  it('offers the first upload when the project has no files, and says they are public', async () => {
    state.assets = []
    state.assetBytes = 0
    await renderRoute('/p/acme/media')
    expect(await screen.findByText('No files yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Upload images, PDFs and other files here, then place them in documents from the editor. Files are public by default — anyone with the link can open one. Make a file private to serve it only through a link that expires.',
      ),
    ).toBeInTheDocument()
    // One "Upload files" in the empty state and none in the header: the empty
    // state is the only place offering it while there is nothing to list.
    expect(screen.getAllByRole('button', { name: 'Upload files' })).toHaveLength(1)
  })

  it('says what went wrong, and offers to try again', async () => {
    server.use(
      http.get(ASSETS, () =>
        HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 }),
      ),
    )
    await renderRoute('/p/acme/media')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(BROKE)
    expect(within(alert).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    // A search box, a Type and a layout over a listing that never arrived are
    // three controls that cannot change what is on screen — the same rule the
    // empty project keeps, which `empty` (false while `isError`) did not reach.
    expect(screen.queryByRole('searchbox', { name: 'Search by name' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Type' })).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Layout' })).toBeNull()
    // And nothing to upload into a listing the page could not read: the usage
    // line is already suppressed here, and the offer belongs with it.
    expect(screen.queryByRole('button', { name: 'Upload files' })).toBeNull()
  })

  it('lists every file as a tile named by the file, described by its size and dimensions', async () => {
    await renderRoute('/p/acme/media')
    const list = await screen.findByRole('list', { name: 'Files' })
    const tiles = within(list).getAllByRole('listitem')
    expect(tiles).toHaveLength(2)
    const png = within(list).getByRole('button', { name: 'dot.png' })
    expect(png).toHaveAccessibleDescription(`${formatBytes(fx.pngBytes.length)} · 1 × 1`)
    // A picture for an image, an icon and the extension for anything else.
    expect(within(png).getByRole('presentation')).toHaveAttribute(
      'src',
      expect.stringContaining('/assets/'),
    )
    const pdf = within(list).getByRole('button', { name: 'note.pdf' })
    expect(within(pdf).getByText('PDF')).toBeInTheDocument()
    expect(within(pdf).queryByRole('img')).toBeNull()
    expect(within(pdf).queryByRole('presentation')).toBeNull()
  })

  it('draws the type glyph, not a broken picture, for an image no browser draws', async () => {
    // A TIFF the API stored (a deployment can allow the type) but made no
    // variants of: Chrome and Firefox have no decoder for the original.
    state.assets.push(
      fx.storedAsset({
        name: 'scan.tiff',
        mime: 'image/tiff',
        width: 3000,
        height: 2000,
        variants: null,
      }),
    )
    await renderRoute('/p/acme/media')
    const list = await screen.findByRole('list', { name: 'Files' })
    const tiff = within(list).getByRole('button', { name: 'scan.tiff' })
    expect(within(tiff).queryByRole('presentation')).toBeNull()
    expect(tiff.querySelector('img')).toBeNull()
    expect(within(tiff).getByText('TIFF')).toBeInTheDocument()
  })

  it('asks for a 320-pixel WebP for a picture that has variants, and the original otherwise', async () => {
    state.assets.push(
      fx.storedAsset({
        name: 'wide.png',
        width: 2400,
        height: 1350,
        variants: { widths: [320, 640, 960], formats: ['webp', 'avif', 'jpeg', 'png'] },
      }),
    )
    await renderRoute('/p/acme/media')
    const list = await screen.findByRole('list', { name: 'Files' })
    const wide = within(within(list).getByRole('button', { name: 'wide.png' })).getByRole(
      'presentation',
    )
    expect(wide).toHaveAttribute('src', expect.stringMatching(/\?w=320&f=webp$/))
    const dot = within(within(list).getByRole('button', { name: 'dot.png' })).getByRole(
      'presentation',
    )
    expect(dot.getAttribute('src')).not.toContain('?')
  })

  it('searches by name and filters by type, and says so when nothing is left', async () => {
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })

    const search = screen.getByRole('searchbox', { name: 'Search by name' })
    await userEvent.type(search, 'note')
    await waitFor(() => expect(within(files()).getAllByRole('listitem')).toHaveLength(1))

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'Images')
    expect(await screen.findByText('No files match')).toBeInTheDocument()
    expect(screen.getByText('Nothing here is called “note” of that type.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    expect(screen.getByRole('combobox', { name: 'Type' })).toHaveValue('all')
    await waitFor(() => expect(within(files()).getAllByRole('listitem')).toHaveLength(2))
  })

  it('keeps the files it has on screen while a narrower listing is in flight', async () => {
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })
    server.use(http.get(ASSETS, () => delay('infinite') as never))

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search by name' }), 'note')

    await waitFor(() => expect(files()).toHaveAttribute('aria-busy', 'true'))
    // The skeleton is for a page with nothing on it yet; a search that narrows
    // what is already drawn must not throw it away and start over.
    expect(screen.queryByRole('status', { name: 'Loading files' })).toBeNull()
    expect(within(files()).getAllByRole('listitem')).toHaveLength(2)
  })

  it("sends the type as the listing's mime family rather than filtering a page", async () => {
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url)
      if (url.pathname.endsWith('/assets')) seen.push(url.search)
    })
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'Documents')
    await waitFor(() => expect(seen.at(-1)).toContain('mime=application%2F*'))
  })

  it('offers Load more while there is another page, and stops when there is not', async () => {
    for (let i = 0; i < 60; i++) state.assets.push(fx.storedAsset({ name: `bulk-${i}.png` }))
    await renderRoute('/p/acme/media')
    const list = await screen.findByRole('list', { name: 'Files' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(50)
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(62))
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('switches to a table and remembers the choice for this project', async () => {
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })
    const layout = screen.getByRole('radiogroup', { name: 'Layout' })
    await userEvent.click(within(layout).getByRole('radio', { name: 'List' }))

    const table = await screen.findByRole('table', { name: 'Files' })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Name', 'Type', 'Size', 'Dimensions', 'Uploaded'])
    expect(within(table).getByRole('button', { name: 'dot.png' })).toBeInTheDocument()
    expect(window.localStorage.getItem('quillet.media.layout.acme')).toBe('list')
  })

  it('draws the table as a card that stacks each file under its name on a phone', async () => {
    await openMedia()
    await userEvent.click(screen.getByRole('radio', { name: 'List' }))
    const table = await screen.findByRole('table', { name: 'Files' })
    expect(table.parentElement).toHaveClass('rounded-xl', 'border', 'bg-card')

    const [row] = within(table).getAllByRole('row').slice(1)
    const [name, ...rest] = within(row).getAllByRole('cell')
    // Hidden cells rather than a re-laid row (spec §3.6): below 640 px the
    // name cell carries the rest on one muted line.
    for (const cell of rest) expect(cell).toHaveClass('hidden', 'sm:table-cell')
    const line = within(name).getByTestId('stacked')
    expect(line).toHaveClass('sm:hidden')
    // Every value the hidden cells hold, but a dash for no dimensions, which
    // a sentence-shaped line leaves out rather than spells.
    for (const cell of rest) {
      if (cell.textContent !== '—') expect(line).toHaveTextContent(cell.textContent!)
    }
  })

  it('moves between the two layouts with the arrow keys, one tab stop for both', async () => {
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })
    const layout = screen.getByRole('radiogroup', { name: 'Layout' })
    const grid = within(layout).getByRole('radio', { name: 'Grid' })
    const list = within(layout).getByRole('radio', { name: 'List' })
    expect(grid).toHaveAttribute('aria-checked', 'true')
    expect(list).toHaveAttribute('tabindex', '-1')

    grid.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(list).toHaveFocus()
    expect(list).toHaveAttribute('aria-checked', 'true')
    expect(await screen.findByRole('table', { name: 'Files' })).toBeInTheDocument()

    await userEvent.keyboard('{ArrowLeft}')
    expect(grid).toHaveFocus()
    expect(await screen.findByRole('list', { name: 'Files' })).toBeInTheDocument()
  })

  it('opens the remembered layout when the page opens again', async () => {
    window.localStorage.setItem('quillet.media.layout.acme', 'list')
    await renderRoute('/p/acme/media')
    expect(await screen.findByRole('table', { name: 'Files' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Files' })).toBeNull()
  })

  it('still opens when localStorage refuses to be read', async () => {
    const getItem = Storage.prototype.getItem
    Storage.prototype.getItem = () => {
      throw new Error('blocked')
    }
    try {
      await renderRoute('/p/acme/media')
      expect(await screen.findByRole('list', { name: 'Files' })).toBeInTheDocument()
    } finally {
      Storage.prototype.getItem = getItem
    }
  })

  it('opens an empty upload dialog from the button, choosing no files on the way', async () => {
    await openMedia()
    await userEvent.click(screen.getByRole('button', { name: 'Upload files' }))

    const dialog = await screen.findByRole('dialog', { name: 'Upload files' })
    // Empty: no rows, the prompt in their place, and nothing to send.
    expect(within(dialog).queryAllByRole('listitem')).toHaveLength(0)
    expect(
      within(dialog).getByText('Drop files here, or choose them with Add files.'),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /^Upload \d+ file/ })).toBeDisabled()
  })

  it('adds files chosen inside the dialog, with their bytes', async () => {
    await openMedia()
    const dialog = await openUploadDialog()
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement

    // The realm patch in `test/setup.ts` is what makes this work at all: a
    // file picked in a test has to arrive with its name *and* its bytes, or
    // every upload test downstream passes while sending nothing.
    let chosen: File[] = []
    input.addEventListener('change', () => {
      chosen = [...(input.files ?? [])]
    })
    await userEvent.upload(input, [
      new File([fx.pngBytes], 'one.png', { type: 'image/png' }),
      new File([fx.pngBytes2x2], 'two.png', { type: 'image/png' }),
    ])
    expect(chosen.map((file) => file.name)).toEqual(['one.png', 'two.png'])
    expect((await chosen[0].arrayBuffer()).byteLength).toBe(fx.pngBytes.length)
    // Cleared by the dialog's own `onChange`, so the same file can be picked
    // twice running.
    expect(input.value).toBe('')
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2)
  })
})

describe('uploading through the dialog', () => {
  // The first test below registers its own `request:start` listener and msw
  // keeps it across tests, so a later test in this file would otherwise be
  // pushing into a counter nobody reads.
  afterEach(() => server.events.removeAllListeners())

  it('opens the dialog for a chosen file and uploads nothing until it is confirmed', async () => {
    await openMedia()
    let posted = 0
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST') posted += 1
    })

    await openUploadDialog(png2('hero.png'))
    expect(posted).toBe(0)
    expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }))
    const row = await screen.findByRole('listitem', { name: 'hero.png' })
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    expect(screen.queryByRole('dialog', { name: 'Upload files' })).toBeNull()
  })

  it('lets the API name a file whose own name says nothing', async () => {
    await openMedia()
    // Whitespace and a control character: a name §3.1 cleans away to nothing,
    // which is what sends the API to its `upload<ext>` fallback — the panel
    // and the dialog both call it `Unnamed file` (`rowName`/`UNNAMED`) until
    // the API's own name comes back.
    await openUploadDialog(new File([JPEG_BYTES], '  ', { type: 'image/jpeg' }))
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }))
    const row = await screen.findByRole('listitem', { name: 'Unnamed file' })
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    // `.jpg`, the one spelling the double's `normaliseName` writes for
    // `image/jpeg` (`test/msw/handlers.ts`'s `EXTENSIONS` map) — never `.jpeg`.
    const list = screen.getByRole('list', { name: 'Files' })
    await waitFor(() =>
      expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('upload.jpg'),
    )
  })

  it('takes no dropped file at all — the page is not a drop target', async () => {
    await openMedia()
    let posted = 0
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST') posted += 1
    })

    // Aimed at the grid, the folder tiles and the breadcrumb in turn: the
    // three places that used to take a file. An upload is a deliberate act
    // now, and the dialog is the only surface that starts one.
    const targets = [
      files(),
      screen.getByRole('treeitem', { name: 'Brand' }),
      screen.getByRole('button', { name: 'All files' }),
    ]
    for (const target of targets) {
      const transfer = { files: [png2('dropped.png')], types: ['Files'] }
      target.dispatchEvent(
        Object.assign(new Event('dragenter', { bubbles: true }), { dataTransfer: transfer }),
      )
      target.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
          dataTransfer: transfer,
        }),
      )
    }

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByRole('dialog', { name: 'Upload files' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull()
    expect(screen.queryByText(/^Drop files/)).toBeNull()
    expect(posted).toBe(0)
  })

  it('offers the upload from the empty state too', async () => {
    state.assets = []
    state.assetBytes = 0
    await renderRoute('/p/acme/media')
    // The empty state first: the header offers the same button while the
    // listing is still in flight, and that one is replaced by this one the
    // moment the page learns there is nothing to list.
    await screen.findByText('No files yet')
    await userEvent.click(screen.getByRole('button', { name: 'Upload files' }))
    expect(await screen.findByRole('dialog', { name: 'Upload files' })).toBeInTheDocument()
  })

  it('starts the dialog pointing at the folder being viewed', async () => {
    await openMedia()
    await userEvent.click(await screen.findByRole('treeitem', { name: 'Brand' }))
    await openUploadDialog(png2('hero.png'))
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveAttribute('aria-selected', 'true')
  })

  it('files an upload where the dialog says, not where the page stands', async () => {
    await openMedia()
    await openUploadDialog(png2('hero.png'))
    await userEvent.click(screen.getByRole('treeitem', { name: 'Brand' }))
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }))
    await waitFor(() => {
      const made = state.assets.find((asset) => asset.name === 'hero.png')
      const brand = state.folders.find((folder) => folder.name === 'Brand')
      expect(made?.folderId).toBe(brand?.id)
    })
  })
})

describe('visibility', () => {
  it('badges a private file and leaves a public one unbadged', async () => {
    state.assets[0].visibility = 'private'
    await renderRoute('/p/acme/media')
    const tile = await screen.findByRole('button', { name: 'dot.png' })
    expect(within(tile).getByText('Private')).toBeInTheDocument()
    // And in the description, or a screen reader hears every file the same.
    expect(tile).toHaveAccessibleDescription(/Private/)
    // The other half of the title: a public file wears no badge at all.
    const publicTile = screen.getByRole('button', { name: 'note.pdf' })
    expect(within(publicTile).queryByText('Private')).not.toBeInTheDocument()
    expect(publicTile).not.toHaveAccessibleDescription(/Private/)
  })

  it('filters the listing by visibility', async () => {
    state.assets[0].visibility = 'private'
    await renderRoute('/p/acme/media')
    await userEvent.selectOptions(await screen.findByLabelText('Show'), 'private')
    await waitFor(() => expect(screen.getByRole('button', { name: 'dot.png' })).toBeInTheDocument())
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'public')
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'dot.png' })).not.toBeInTheDocument(),
    )
  })

  it('no longer claims every file is public', async () => {
    state.assets = []
    state.assetBytes = 0
    await renderRoute('/p/acme/media')
    expect(await screen.findByText(/Files are public by default/)).toBeInTheDocument()
    expect(screen.queryByText(/Every uploaded file is public/)).not.toBeInTheDocument()
  })

  // "Nothing here is that is private." was the bug: the visibility clause
  // read as if it always followed a "called ..." or "of that type" clause.
  // Alone, it has to read as a plain sentence instead.
  it('reads as a plain sentence when Show is the only filter that empties the page', async () => {
    for (const asset of state.assets) asset.visibility = 'private'
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'public')
    expect(await screen.findByText('No files match')).toBeInTheDocument()
    expect(screen.getByText('Nothing here is public.')).toBeInTheDocument()
  })

  it('joins the visibility clause onto a search with "and" rather than repeating "is"', async () => {
    state.assets[0].visibility = 'private'
    await renderRoute('/p/acme/media')
    await screen.findByRole('list', { name: 'Files' })
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search by name' }), 'dot')
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'public')
    expect(await screen.findByText('No files match')).toBeInTheDocument()
    expect(screen.getByText('Nothing here is called “dot” and public.')).toBeInTheDocument()
  })
})

/**
 * The open file is `?asset=` rather than component state, for the reason the
 * open folder on the Content route is `?prefix=`: a file somebody is looking
 * at is a link they can send, and it survives a reload.
 */
describe('the file in the address', () => {
  it('opens the file named in the address', async () => {
    await renderRoute(`/p/acme/media?asset=${assetId(1)}`)
    const sheet = await screen.findByRole('dialog', { name: /dot\.png/ })
    expect(sheet).toBeInTheDocument()
  })

  it('writes the open file into the address, and takes it out again on close', async () => {
    const { router } = await openMedia()
    await userEvent.click(within(files()).getByRole('button', { name: 'dot.png' }))
    await screen.findByRole('dialog', { name: /dot\.png/ })
    await waitFor(() =>
      expect(router.state.location.search).toEqual(expect.objectContaining({ asset: assetId(1) })),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('asset'))
  })

  // A hand-edited address, or a link to a file somebody has since deleted:
  // the page behind is the answer, not an error boundary over the whole
  // screen — the same tolerance `?prefix=` keeps on the Content route.
  it('lists the project as usual when the address names nothing', async () => {
    await renderRoute('/p/acme/media?asset=nope')
    await screen.findByRole('list', { name: 'Files' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('opens the existing file when a duplicate row asks to review its visibility', async () => {
    // The seed's dot.png is public; its own bytes, uploaded as private, are
    // what the API refuses with the 409 the row is waiting on.
    const { router } = await openMedia()
    const dialog = await openUploadDialog(new File([fx.pngBytes], 'dot.png', { type: 'image/png' }))
    await userEvent.selectOptions(within(dialog).getByLabelText('Visibility'), 'private')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload 1 file' }))

    await userEvent.click(
      await screen.findByRole('button', { name: 'Review visibility of dot.png' }),
    )
    await screen.findByRole('dialog', { name: /dot\.png/ })
    await waitFor(() =>
      expect(router.state.location.search).toEqual(expect.objectContaining({ asset: assetId(1) })),
    )
  })
})

describe('previewing a file', () => {
  /** The full-size view, told from the sheet by the header link only it has. */
  const previewOf = async (name: string) => {
    const dialogs = await screen.findAllByRole('dialog', { name })
    const preview = dialogs.find(
      (dialog) => within(dialog).queryByRole('link', { name: 'Open in new tab' }) !== null,
    )
    expect(preview).toBeDefined()
    return preview!
  }

  it("opens from a tile's own Preview button without opening the file's details", async () => {
    const { router } = await openMedia()
    await userEvent.click(within(files()).getByRole('button', { name: 'Preview dot.png' }))
    const preview = await previewOf('dot.png')
    expect(within(preview).getByRole('img', { name: 'Preview of dot.png' })).toHaveAttribute(
      'src',
      state.assets[0].url,
    )
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(router.state.location.search).not.toHaveProperty('asset')

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Back on the button that opened it, rather than at the top of the page.
    expect(within(files()).getByRole('button', { name: 'Preview dot.png' })).toHaveFocus()
  })

  it('gives focus back to the button even where a click never focused it', async () => {
    // Safari, and Firefox on macOS, leave focus where it was when a button is
    // clicked; `fireEvent.click` does the same, where `userEvent` would focus.
    await openMedia()
    const button = within(files()).getByRole('button', { name: 'Preview dot.png' })
    fireEvent.click(button)
    expect(button).not.toHaveFocus()
    await previewOf('dot.png')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(button).toHaveFocus()
  })

  it("keeps the tile's own click opening the details", async () => {
    const { router } = await openMedia()
    await userEvent.click(within(files()).getByRole('button', { name: 'dot.png' }))
    await screen.findByRole('dialog', { name: 'dot.png' })
    await waitFor(() =>
      expect(router.state.location.search).toEqual(expect.objectContaining({ asset: assetId(1) })),
    )
    expect(screen.queryByRole('link', { name: 'Open in new tab' })).toBeNull()
  })

  it('puts the Preview button beside the tile rather than inside it', async () => {
    await openMedia()
    const tile = within(files()).getByRole('button', { name: 'dot.png' })
    const button = within(files()).getByRole('button', { name: 'Preview dot.png' })
    // A button inside a button is not a button anybody can reach.
    expect(tile).not.toContainElement(button)
    expect(tile.closest('li')).toContainElement(button)
  })

  it("opens from a row's Preview button in the list layout", async () => {
    const { router } = await openMedia()
    await userEvent.click(screen.getByRole('radio', { name: 'List' }))
    const table = await screen.findByRole('table', { name: 'Files' })
    await userEvent.click(within(table).getByRole('button', { name: 'Preview note.pdf' }))
    const preview = await previewOf('note.pdf')
    expect(preview.querySelector('object[type="application/pdf"]')).toHaveAttribute(
      'data',
      state.assets[1].url,
    )
    expect(router.state.location.search).not.toHaveProperty('asset')
  })

  it('opens from the preview in the sheet, and closing it leaves the sheet open', async () => {
    const { router } = await openMedia()
    await userEvent.click(within(files()).getByRole('button', { name: 'dot.png' }))
    const sheet = await screen.findByRole('dialog', { name: 'dot.png' })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Open preview of dot.png' }))
    await previewOf('dot.png')
    expect(screen.getAllByRole('dialog', { hidden: true })).toHaveLength(2)

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1))
    expect(screen.getByRole('dialog', { name: 'dot.png' })).toBe(sheet)
    expect(within(sheet).getByRole('button', { name: 'Open preview of dot.png' })).toHaveFocus()
    expect(router.state.location.search).toEqual(expect.objectContaining({ asset: assetId(1) }))
  })

  it("keeps the sheet's PDF viewer usable, with its own Preview button beside it", async () => {
    await openMedia()
    await userEvent.click(within(files()).getByRole('button', { name: 'note.pdf' }))
    const sheet = await screen.findByRole('dialog', { name: 'note.pdf' })
    const viewer = sheet.querySelector<HTMLElement>('object[type="application/pdf"]')!
    const button = within(sheet).getByRole('button', { name: 'Open preview of note.pdf' })
    // Beside the viewer, not laid over it: nothing covers the PDF's own
    // scrolling and zoom.
    expect(button).not.toContainElement(viewer)
    expect(viewer.parentElement!.querySelector('button')).toBeNull()
    await userEvent.click(button)
    await previewOf('note.pdf')
  })

  it('offers no full-size view in the sheet for a type nothing can show', async () => {
    state.assets.push(
      fx.storedAsset({
        name: 'brand.woff2',
        mime: 'font/woff2',
        width: null,
        height: null,
        variants: null,
      }),
    )
    await openMedia()
    await userEvent.click(within(files()).getByRole('button', { name: 'brand.woff2' }))
    const sheet = await screen.findByRole('dialog', { name: 'brand.woff2' })
    expect(within(sheet).getByText('No preview for this type.')).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /^Open preview/ })).toBeNull()
  })

  it('keeps the tile lit while the pointer is on its Preview button, and draws that as a solid chip', async () => {
    await openMedia()
    const tile = within(files()).getByRole('button', { name: 'dot.png' })
    const chip = within(files()).getByRole('button', { name: 'Preview dot.png' })
    // jsdom has no :hover, so the classes are the assertion: the tint is
    // driven from the wrapper both buttons share, not from the tile alone.
    expect(tile.parentElement).toHaveClass('group/file')
    expect(tile).toHaveClass('group-hover/file:bg-muted/50', 'group-hover/file:border-ring/40')
    expect(chip).toHaveClass('bg-background/90', 'border', 'shadow-sm', 'rounded-md')
    // Bottom right of the picture, clear of the private badge's top right.
    expect(chip).toHaveClass('right-2', 'bottom-2')
  })

  it('keeps the players in the sheet usable, with their own Preview button beside them', async () => {
    state.assets.push(
      fx.storedAsset({
        name: 'clip.mp4',
        mime: 'video/mp4',
        width: null,
        height: null,
        variants: null,
      }),
    )
    await openMedia()
    await userEvent.click(within(files()).getByRole('button', { name: 'clip.mp4' }))
    const sheet = await screen.findByRole('dialog', { name: 'clip.mp4' })
    const player = sheet.querySelector('video')!
    const button = within(sheet).getByRole('button', { name: 'Open preview of clip.mp4' })
    expect(button).not.toContainElement(player)
    await userEvent.click(button)
    const preview = await previewOf('clip.mp4')
    expect(preview.querySelector('video')).toHaveAttribute('controls')
  })
})
