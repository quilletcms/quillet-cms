import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { AssetPicker } from '@/components/media/asset-picker'
import { fx } from '../msw/fixtures'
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

/** A drop of real files on a target, which jsdom has no helper for. */
function drop(zone: HTMLElement, files: File[]): void {
  zone.dispatchEvent(
    Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
      dataTransfer: { files, types: ['Files'] },
    }),
  )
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
    await within(dialog).findByRole('listbox')
    expect(seen.at(-1)).toContain('mime=image%2F*')
    expect(within(dialog).queryByRole('combobox', { name: 'Type' })).toBeNull()
    expect(within(dialog).getByText('Showing image files.')).toBeInTheDocument()
    expect(
      within(dialog)
        .getAllByRole('option')
        .map((o) => o.getAttribute('aria-label')),
    ).toEqual(['dot.png'])
  })

  it("hands accept over as the listing's mime filter, and hides files over maxBytes", async () => {
    state.assets.push(fx.storedAsset({ name: 'big.png', size: 5000 }))
    const seen = watchListings()
    renderPicker({ widget: 'image', accept: ['image/png', 'image/svg+xml'], maxBytes: 1000 })
    const dialog = await screen.findByRole('dialog', { name: 'Choose an image' })
    await within(dialog).findByRole('listbox')
    expect(seen.at(-1)).toContain('mime=image%2Fpng&mime=image%2Fsvg%2Bxml')
    expect(within(dialog).getByText('Showing PNG and SVG files up to 1000 B.')).toBeInTheDocument()
    expect(
      within(dialog)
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

  it('uploads in place, highlights what arrived, and shows a refusal under its row', async () => {
    const { chosen } = renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement
    await userEvent.upload(input, new File([fx.pngBytes2x2], 'fresh.png', { type: 'image/png' }))
    await waitFor(() =>
      expect(within(dialog).getByRole('option', { name: 'fresh.png' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    expect(chosen.map((asset) => asset.name)).toEqual(['fresh.png'])
  })

  it("refuses a file the field would not take before sending it, in the API's words", async () => {
    const seen = watchListings()
    renderPicker({ widget: 'image', accept: ['image/png'], maxBytes: 100 })
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const before = seen.length
    // Dropped rather than chosen: the Upload button's own `accept` already
    // keeps a PDF out of the file chooser, so a drop is the way a refused file
    // actually reaches the queue.
    const zone = within(dialog).getByTestId('picker-drop-target')
    drop(zone, [
      new File([fx.pdfBytes], 'logo.pdf', { type: 'application/pdf' }),
      new File([new Uint8Array(101)], 'hero.png', { type: 'image/png' }),
    ])
    const pdf = await within(dialog).findByRole('listitem', { name: 'logo.pdf' })
    expect(within(pdf).getByRole('alert')).toHaveTextContent('"logo.pdf" is not one of: image/png.')
    const big = await within(dialog).findByRole('listitem', { name: 'hero.png' })
    expect(within(big).getByRole('alert')).toHaveTextContent(
      '"hero.png" is 101 B; this field allows at most 100 B.',
    )
    // Refused before the request, so no upload was sent and no listing was
    // invalidated by one.
    expect(seen).toHaveLength(before)
  })

  it('is a drop target too', async () => {
    renderPicker()
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('listbox')
    const zone = within(dialog).getByTestId('picker-drop-target')
    const files = [new File([fx.pngBytes2x2], 'dropped.png', { type: 'image/png' })]
    zone.dispatchEvent(
      Object.assign(new Event('dragenter', { bubbles: true }), {
        dataTransfer: { files, types: ['Files'] },
      }),
    )
    expect(await within(dialog).findByText('Drop to upload')).toBeInTheDocument()
    drop(zone, files)
    await waitFor(() =>
      expect(within(dialog).getByRole('option', { name: 'dropped.png' })).toBeInTheDocument(),
    )
  })
})
