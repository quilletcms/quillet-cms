import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx, type StoredAsset } from '../msw/fixtures'
import { renderWithProviders } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { FilePreviewDialog } from '@/components/media/file-preview-dialog'
import { formatBytes } from '@/lib/format-bytes'

const BYTES = '/d/v1/:project/assets/:id'

/** A file the delivery double will answer for, so a fetch of its URL is real. */
function stored(overrides: Partial<StoredAsset>): StoredAsset {
  const asset = fx.storedAsset({ width: null, height: null, variants: null, ...overrides })
  state.assets.push(asset)
  return asset
}

/** The text a file of that many bytes holds: one line, then padding. */
function textOf(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size).fill(0x61)
  bytes.set(new TextEncoder().encode('first line\n'))
  return bytes
}

function open(asset: Parameters<typeof FilePreviewDialog>[0]['asset'], onOpenChange = vi.fn()) {
  renderWithProviders(<FilePreviewDialog asset={asset} onOpenChange={onOpenChange} />)
  return screen.getByRole('dialog', { name: asset!.name })
}

describe('the file preview dialog', () => {
  it('names the file, and says its type and size under the name', () => {
    const dialog = open(state.assets[0])
    expect(dialog).toHaveAccessibleDescription(`image/png · ${formatBytes(state.assets[0].size)}`)
  })

  it('draws an image at its own address, named by the alt text or by the file', () => {
    // Variants and all: the dialog is where a file is seen at full size, so it
    // asks for the original rather than the sheet's 960 WebP.
    state.assets[0].variants = { widths: [320, 640, 960], formats: ['webp'] }
    const dialog = open(state.assets[0])
    expect(within(dialog).getByRole('img', { name: 'Preview of dot.png' })).toHaveAttribute(
      'src',
      state.assets[0].url,
    )
  })

  it('reads the alt text when the file has one', () => {
    const dialog = open({ ...state.assets[0], alt: 'A single dark pixel' })
    expect(within(dialog).getByRole('img', { name: 'A single dark pixel' })).toBeInTheDocument()
  })

  it('offers the download for an image no browser draws, rather than a broken picture', () => {
    // The API makes no variants of a TIFF (`image-probe.ts` takes JPEG, PNG,
    // WebP, AVIF and GIF only), so there is nothing drawable to fall back on.
    const tiff = stored({ name: 'scan.tiff', mime: 'image/tiff', variants: null })
    const dialog = open(tiff)
    expect(within(dialog).queryByRole('img')).toBeNull()
    const stage = within(dialog).getByText('No preview for this type.').parentElement!
    expect(within(stage).getByRole('link', { name: 'Download' })).toHaveAttribute('download')
  })

  it('says so when the picture does not load, and names the ways that still work', () => {
    const dialog = open(state.assets[0])
    fireEvent.error(within(dialog).getByRole('img', { name: 'Preview of dot.png' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'This file could not be loaded here.',
    )
    expect(within(dialog).getByText('Try Open in new tab, or Download it.')).toBeInTheDocument()
    expect(within(dialog).queryByRole('img')).toBeNull()
  })

  it('starts on Close rather than on the first link', () => {
    const dialog = open(state.assets[0])
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus()
  })

  it('draws a PDF in its own element, with a way out for a browser that cannot', () => {
    const pdf = state.assets[1]
    const dialog = open(pdf)
    const object = dialog.querySelector('object[type="application/pdf"]')
    expect(object).toHaveAttribute('data', pdf.url)
    expect(object).toHaveAccessibleName('Preview of note.pdf')
  })

  it('plays video and audio in the native players, with their controls', () => {
    const video = stored({ name: 'clip.mp4', mime: 'video/mp4' })
    const dialog = open(video)
    const player = dialog.querySelector('video')
    expect(player).toHaveAttribute('src', video.url)
    expect(player).toHaveAttribute('controls')
  })

  it('plays audio with its controls', () => {
    const audio = stored({ name: 'jingle.mp3', mime: 'audio/mpeg' })
    const dialog = open(audio)
    const player = dialog.querySelector('audio')
    expect(player).toHaveAttribute('src', audio.url)
    expect(player).toHaveAttribute('controls')
  })

  it('fetches a text file and shows what it says', async () => {
    const json = stored({
      name: 'data.json',
      mime: 'application/json',
      bytes: new TextEncoder().encode('{ "hello": "world" }'),
    })
    const dialog = open(json)
    expect(within(dialog).getByRole('status')).toHaveTextContent('Loading the file…')
    const text = await within(dialog).findByText('{ "hello": "world" }')
    expect(text.tagName).toBe('PRE')
    expect(within(dialog).queryByText(/Showing the first/)).toBeNull()
  })

  it.each(['text/markdown', 'text/csv', 'application/ld+json', 'application/x-yaml'])(
    'treats %s as text',
    async (mime) => {
      const file = stored({ name: 'file', mime, bytes: new TextEncoder().encode('plain words') })
      const dialog = open(file)
      expect(await within(dialog).findByText('plain words')).toBeInTheDocument()
    },
  )

  it('reads only the first 200 KB of a larger text file, and says so', async () => {
    const big = stored({ name: 'log.txt', mime: 'text/plain', bytes: textOf(300 * 1024) })
    const dialog = open(big)
    const text = await within(dialog).findByText(/^first line/)
    expect(text.textContent).toHaveLength(200 * 1024)
    expect(within(dialog).getByText('Showing the first 200 KB of 300 KB.')).toBeInTheDocument()
  })

  it('says so when the file cannot be fetched, and points at the way that still works', async () => {
    const txt = stored({ name: 'notes.txt', mime: 'text/plain' })
    server.use(http.get(BYTES, () => HttpResponse.error()))
    const dialog = open(txt)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This file could not be loaded here.',
    )
    // Delivery serves text as an attachment, so a new tab would only download
    // it as well: the sentence names Download.
    expect(
      within(dialog).getByText('Use Download to save it and read it on your computer.'),
    ).toBeInTheDocument()
  })

  it('says so when the address answers with a refusal', async () => {
    const txt = stored({ name: 'notes.txt', mime: 'text/plain' })
    server.use(http.get(BYTES, () => new HttpResponse('Forbidden', { status: 403 })))
    const dialog = open(txt)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This file could not be loaded here.',
    )
    expect(within(dialog).queryByText('Forbidden')).toBeNull()
  })

  it('stops reading once it has 200 KB, rather than downloading the rest and cutting it', async () => {
    // A 10 MB body handed over one 16 KB chunk at a time, on demand, so what
    // the source was asked for is what the dialog read. msw hands the page a
    // copy of the body, so the dialog's cancel is seen on its own reader
    // rather than on this stream.
    const CHUNK = 16 * 1024
    const TOTAL = 10 * 1024 * 1024
    let pulled = 0
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, 'cancel')
    const huge = stored({ name: 'huge.log', mime: 'text/plain', size: TOTAL })
    server.use(
      http.get(BYTES, () => {
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (pulled >= TOTAL) return controller.close()
            pulled += CHUNK
            controller.enqueue(new Uint8Array(CHUNK).fill(0x61))
          },
        })
        return new HttpResponse(body, { headers: { 'content-type': 'text/plain' } })
      }),
    )
    const dialog = open(huge)
    expect(
      await within(dialog).findByText('Showing the first 200 KB of 10 MB.'),
    ).toBeInTheDocument()
    expect(cancel).toHaveBeenCalled()
    // The cap and the chunk that crossed it, give or take what the streams
    // between buffer — and nowhere near the 10 MB a whole download would be.
    expect(pulled).toBeLessThan(512 * 1024)
  })

  it('abandons the read when the dialog closes before it lands', async () => {
    const txt = stored({ name: 'slow.txt', mime: 'text/plain' })
    let signal: AbortSignal | undefined
    server.use(
      http.get(BYTES, async ({ request }) => {
        signal = request.signal
        await delay('infinite')
      }),
    )
    const view = renderWithProviders(<FilePreviewDialog asset={txt} onOpenChange={() => {}} />)
    await waitFor(() => expect(signal).toBeDefined())
    expect(signal!.aborted).toBe(false)
    view.rerender(<FilePreviewDialog asset={null} onOpenChange={() => {}} />)
    await waitFor(() => expect(signal!.aborted).toBe(true))
  })

  it('draws the type for anything else, and offers the download', () => {
    const font = stored({ name: 'brand.woff2', mime: 'font/woff2' })
    const dialog = open(font)
    const stage = within(dialog).getByText('No preview for this type.').parentElement!
    expect(within(stage).getByText('WOFF2')).toBeInTheDocument()
    // Beside the sentence as well as in the header: it is the one thing left
    // to do with the file, so it is where the eye already is.
    const download = within(stage).getByRole('link', { name: 'Download' })
    expect(download).toHaveAttribute('href', font.url)
    expect(download).toHaveAttribute('download', 'brand.woff2')
  })

  it('opens the file in a new tab from its header, and has no primary action', () => {
    const dialog = open(state.assets[0])
    const tab = within(dialog).getByRole('link', { name: 'Open in new tab' })
    expect(tab).toHaveAttribute('href', state.assets[0].url)
    expect(tab).toHaveAttribute('target', '_blank')
    expect(tab).toHaveAttribute('rel', 'noopener')
    expect(within(dialog).getByRole('link', { name: 'Download' })).toHaveAttribute('download')
    // At most one violet button per view, and a dialog with nothing to
    // confirm has none (dashboard redesign, constraints).
    expect(dialog.querySelectorAll('.bg-action')).toHaveLength(0)
  })

  it('closes on Escape and on its close button', async () => {
    const onOpenChange = vi.fn()
    open(state.assets[0], onOpenChange)
    await userEvent.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenLastCalledWith(false)

    onOpenChange.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('draws nothing while no file is being previewed', () => {
    renderWithProviders(<FilePreviewDialog asset={null} onOpenChange={() => {}} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
