import { describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { fx } from '../msw/fixtures'
import { renderHookWithProviders, renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { useUploadQueue } from '@/components/media/use-upload-queue'

const ASSETS = '/api/v1/projects/:project/assets'

const png = (name = 'dot.png') => new File([fx.pngBytes], name, { type: 'image/png' })
const png2 = (name = 'two.png') => new File([fx.pngBytes2x2], name, { type: 'image/png' })

/**
 * A PNG nothing else in the run holds, so ten of them are ten uploads rather
 * than nine dedups. The trailing byte is past `IEND`, which leaves a real
 * header for the sniff and the dimensions and changes the hash.
 */
const uniquePng = (name: string, seed: number) =>
  new File([new Uint8Array([...fx.pngBytes2x2, seed])], name, { type: 'image/png' })

/** A renamed executable: the bytes the API refuses whatever the extension says. */
const exe = (name = 'setup.png') =>
  new File([new Uint8Array([0x4d, 0x5a, 0, 0])], name, { type: 'image/png' })

/** Enough of a JPEG for the sniff — the double never decodes one. */
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9])

/** The page with the hidden input Playwright's file chooser and this both feed. */
async function openMedia() {
  const utils = await renderRoute('/p/acme/media')
  await screen.findByRole('list', { name: 'Files' })
  const input = screen
    .getByTestId('media-drop-target')
    .querySelector('input[type="file"]') as HTMLInputElement
  return { ...utils, input }
}

describe('the upload queue', () => {
  it('uploads a chosen file, shows a bar with its progress, and says Uploaded', async () => {
    const { input } = await openMedia()
    await userEvent.upload(input, png2())

    const panel = await screen.findByRole('region', { name: 'Uploads' })
    const row = within(panel).getByRole('listitem', { name: 'two.png' })
    const bar = within(row).getByRole('progressbar', { name: 'Uploading two.png' })
    expect(bar).toHaveAttribute('aria-valuemin', '0')
    expect(bar).toHaveAttribute('aria-valuemax', '100')
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    expect(bar).toHaveAttribute('aria-valuenow', '100')
    // The grid refreshes with the new file on top.
    const list = screen.getByRole('list', { name: 'Files' })
    await waitFor(() =>
      expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('two.png'),
    )
  })

  it('says a file the project already holds is already here', async () => {
    const { input } = await openMedia()
    await userEvent.upload(input, png('copy-of-dot.png'))
    const row = await screen.findByRole('listitem', { name: 'copy-of-dot.png' })
    await waitFor(() =>
      expect(within(row).getByText('Already in this project')).toBeInTheDocument(),
    )
  })

  it("refuses a file over the cap before sending it, in the API's words", async () => {
    // Returning nothing counts the request and hands it on to the double.
    let posts = 0
    server.use(
      http.post(ASSETS, () => {
        posts += 1
      }),
    )
    state.assetMaxBytes = 100
    const { input } = await openMedia()
    const big = new File([new Uint8Array(101)], 'big.png', { type: 'image/png' })
    await userEvent.upload(input, big)

    const row = await screen.findByRole('listitem', { name: 'big.png' })
    expect(within(row).getByRole('alert')).toHaveTextContent('Files may be at most 100 B.')
    expect(posts).toBe(0)
    expect(within(row).queryByRole('button', { name: /^Retry/ })).toBeNull()
  })

  it('places a 422 under the file it is about, and a 413 and a quota 409 the same way', async () => {
    const { input } = await openMedia()
    await userEvent.upload(input, exe())
    const refused = await screen.findByRole('listitem', { name: 'setup.png' })
    await waitFor(() =>
      expect(within(refused).getByRole('alert')).toHaveTextContent(
        'Files of type "application/x-msdownload" are not allowed.',
      ),
    )

    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json(
          { error: 'payload_too_large', message: 'Files may be at most 25 MB.' },
          { status: 413 },
        ),
      ),
    )
    await userEvent.upload(input, png2('huge.png'))
    const huge = await screen.findByRole('listitem', { name: 'huge.png' })
    await waitFor(() =>
      expect(within(huge).getByRole('alert')).toHaveTextContent('Files may be at most 25 MB.'),
    )

    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json(
          {
            error: 'quota_exceeded',
            message: 'This project has used 4.9 GB of its 5 GB; delete something first.',
            usedBytes: 1,
            quotaBytes: 2,
          },
          { status: 409 },
        ),
      ),
    )
    await userEvent.upload(input, png2('last.png'))
    const last = await screen.findByRole('listitem', { name: 'last.png' })
    await waitFor(() =>
      expect(within(last).getByRole('alert')).toHaveTextContent(
        'This project has used 4.9 GB of its 5 GB; delete something first.',
      ),
    )
    // No banner: every one of these is about its file, and is under it.
    expect(screen.queryByTestId('form-banner')).toBeNull()
  })

  /**
   * Every remaining refusal §5.2 can give, each under the file it is about.
   * The ones the double can reach are driven through it with real bytes; the
   * three it deliberately does not model — the megapixel bound, an image
   * `sharp` cannot open, a multipart body the parser cannot read — are the
   * API's envelopes, word for word.
   */
  const REFUSALS: { what: string; file: () => File; envelope?: object; says: string }[] = [
    {
      what: 'bytes with no signature at all',
      file: () => new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'mystery.png'),
      says: 'This file type is not recognised.',
    },
    {
      what: 'an SVG carrying a script',
      file: () =>
        new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'], 'bad.svg'),
      says: 'This SVG contains scripts, event handlers or external references; remove them first.',
    },
    {
      what: 'an image over the megapixel bound',
      file: () => png2('enormous.png'),
      envelope: {
        error: 'validation_failed',
        fields: { file: 'Images may be at most 50 megapixels.' },
      },
      says: 'Images may be at most 50 megapixels.',
    },
    {
      what: 'an image the server cannot decode',
      file: () => png2('broken.png'),
      envelope: { error: 'validation_failed', fields: { file: 'This image could not be read.' } },
      says: 'This image could not be read.',
    },
    {
      what: 'a request the server read as two files',
      file: () => png2('double.png'),
      envelope: { error: 'validation_failed', fields: { _form: 'Upload one file per request.' } },
      says: 'Upload one file per request.',
    },
    {
      what: 'a multipart body the server could not read',
      file: () => png2('garbled.png'),
      envelope: {
        error: 'validation_failed',
        fields: { _form: 'This upload could not be read; send it again.' },
      },
      says: 'This upload could not be read; send it again.',
    },
  ]

  it.each(REFUSALS)(
    'puts the refusal of $what under that file',
    async ({ file, envelope, says }) => {
      if (envelope) {
        server.use(
          http.post(ASSETS, () =>
            HttpResponse.json(
              { message: 'Could not upload the file.', ...envelope },
              { status: 422 },
            ),
          ),
        )
      }
      const { input } = await openMedia()
      const chosen = file()
      await userEvent.upload(input, chosen)
      const row = await screen.findByRole('listitem', { name: chosen.name })
      await waitFor(() => expect(within(row).getByRole('alert')).toHaveTextContent(says))
      expect(screen.queryByTestId('form-banner')).toBeNull()
      // Nothing about these bytes changes by sending them again.
      expect(within(row).queryByRole('button', { name: /^Retry/ })).toBeNull()
    },
  )

  it('offers Retry on a 429, and the retry goes through', async () => {
    state.uploadsUntilRateLimited = 0
    const { input } = await openMedia()
    await userEvent.upload(input, png2())
    const row = await screen.findByRole('listitem', { name: 'two.png' })
    await waitFor(() =>
      expect(within(row).getByRole('alert')).toHaveTextContent(
        'Too many uploads at once; try again in a minute.',
      ),
    )
    state.uploadsUntilRateLimited = null
    await userEvent.click(within(row).getByRole('button', { name: 'Retry two.png' }))
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
  })

  it('tells somebody the delay the API actually sent, not the default one', async () => {
    // "in a minute" is right at the default window and wrong at every other
    // one. The API sends `Retry-After` with the window it is really using, and
    // until now nothing read it.
    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json(
          { error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' },
          { status: 429, headers: { 'retry-after': '120' } },
        ),
      ),
    )
    const { input } = await openMedia()
    await userEvent.upload(input, png2('slow.png'))
    const row = await screen.findByRole('listitem', { name: 'slow.png' })
    await waitFor(() =>
      expect(within(row).getByRole('alert')).toHaveTextContent(
        'Too many uploads at once; try again in 2 minutes.',
      ),
    )
    expect(within(row).getByRole('button', { name: 'Retry slow.png' })).toBeInTheDocument()
  })

  it("falls back to the spec's sentence when the answer carried no delay", async () => {
    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json({ error: 'rate_limited', message: 'No.' }, { status: 429 }),
      ),
    )
    const { input } = await openMedia()
    await userEvent.upload(input, png2('bare.png'))
    const row = await screen.findByRole('listitem', { name: 'bare.png' })
    await waitFor(() =>
      expect(within(row).getByRole('alert')).toHaveTextContent(
        'Too many uploads at once; try again in a minute.',
      ),
    )
  })

  it('offers Retry when the connection dropped, and when the server is having trouble', async () => {
    server.use(http.post(ASSETS, () => HttpResponse.error()))
    const { input } = await openMedia()
    await userEvent.upload(input, png2('gone.png'))
    const dropped = await screen.findByRole('listitem', { name: 'gone.png' })
    await waitFor(() =>
      expect(within(dropped).getByRole('alert')).toHaveTextContent(
        'Something went wrong. Try again in a moment.',
      ),
    )
    expect(within(dropped).getByRole('button', { name: 'Retry gone.png' })).toBeInTheDocument()

    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json(
          { error: 'rate_limit_unavailable', message: 'Please try again shortly.' },
          { status: 503 },
        ),
      ),
    )
    await userEvent.upload(input, png2('busy.png'))
    const busy = await screen.findByRole('listitem', { name: 'busy.png' })
    await waitFor(() =>
      expect(within(busy).getByRole('alert')).toHaveTextContent('Please try again shortly.'),
    )
    expect(within(busy).getByRole('button', { name: 'Retry busy.png' })).toBeInTheDocument()
  })

  it('runs two at a time, and announces how many have finished', async () => {
    let inFlight = 0
    let peak = 0
    const release: (() => void)[] = []
    server.use(
      http.post(ASSETS, async () => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise<void>((resolve) => release.push(resolve))
        inFlight -= 1
        return HttpResponse.json(fx.assetView({ name: 'x.png' }), { status: 201 })
      }),
    )
    const { input } = await openMedia()
    await userEvent.upload(input, [
      png2('a.png'),
      png2('b.png'),
      png2('c.png'),
      png2('d.png'),
      png2('e.png'),
    ])
    await waitFor(() => expect(release).toHaveLength(2))
    expect(peak).toBe(2)
    const status = screen.getByRole('status', { name: 'Upload progress' })
    expect(status).toHaveTextContent('0 of 5 uploaded')
    release.shift()!()
    await waitFor(() => expect(status).toHaveTextContent('1 of 5 uploaded'))
    // The freed slot took the third: one still running, one just started.
    await waitFor(() => expect(release).toHaveLength(2))
    for (const go of release.splice(0)) go()
    await waitFor(() => expect(release).toHaveLength(2))
    for (const go of release.splice(0)) go()
    await waitFor(() => expect(status).toHaveTextContent('5 of 5 uploaded'))
    expect(peak).toBe(2)
  })

  it('counts the refusals it is waiting on for ever, rather than only the successes', async () => {
    // The live region is the one thing a screen-reader user hears. "1 of 5
    // uploaded" is where a drop with four refusals sits for ever, and it never
    // says the four are refusals — so it reads as four files still going up.
    const { input } = await openMedia()
    await userEvent.upload(input, [uniquePng('good.png', 1), exe('bad-1.png'), exe('bad-2.png')])
    const status = await screen.findByRole('status', { name: 'Upload progress' })
    await waitFor(() => expect(status).toHaveTextContent('1 of 3 uploaded, 2 failed'))
  })

  it('leaves the files that went up alone when two of their siblings are refused', async () => {
    const { input } = await openMedia()
    const good = Array.from({ length: 8 }, (_, i) => uniquePng(`good-${i}.png`, i))
    await userEvent.upload(input, [
      ...good.slice(0, 4),
      exe('bad-1.png'),
      ...good.slice(4),
      exe('bad-2.png'),
    ])

    const status = await screen.findByRole('status', { name: 'Upload progress' })
    await waitFor(() => expect(status).toHaveTextContent('8 of 10 uploaded'), { timeout: 5000 })
    for (const file of good) {
      const row = screen.getByRole('listitem', { name: file.name })
      expect(within(row).getByText('Uploaded')).toBeInTheDocument()
      expect(within(row).queryByRole('alert')).toBeNull()
    }
    for (const name of ['bad-1.png', 'bad-2.png']) {
      const row = screen.getByRole('listitem', { name })
      expect(within(row).getByRole('alert')).toHaveTextContent(
        'Files of type "application/x-msdownload" are not allowed.',
      )
    }
    // And all eight are in the project, not just the ones before the refusal.
    const stored = state.assets.map((asset) => asset.name)
    for (const file of good) expect(stored).toContain(file.name)
  })

  it('removes a row with Dismiss', async () => {
    const { input } = await openMedia()
    await userEvent.upload(input, png2())
    const row = await screen.findByRole('listitem', { name: 'two.png' })
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    await userEvent.click(within(row).getByRole('button', { name: 'Dismiss two.png' }))
    expect(screen.queryByRole('listitem', { name: 'two.png' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull()
  })

  it('stops the request when a row is dismissed while it is still going up', async () => {
    server.use(http.post(ASSETS, () => delay('infinite') as never))
    const abort = vi.spyOn(XMLHttpRequest.prototype, 'abort')
    const { input } = await openMedia()
    await userEvent.upload(input, png2('slow.png'))
    const row = await screen.findByRole('listitem', { name: 'slow.png' })
    await waitFor(() => expect(within(row).getByText('Uploading')).toBeInTheDocument())
    await userEvent.click(within(row).getByRole('button', { name: 'Dismiss slow.png' }))
    expect(abort).toHaveBeenCalled()
    expect(screen.queryByRole('listitem', { name: 'slow.png' })).toBeNull()
    abort.mockRestore()
  })

  it('stops everything still in flight when the page goes away', async () => {
    server.use(http.post(ASSETS, () => delay('infinite') as never))
    const abort = vi.spyOn(XMLHttpRequest.prototype, 'abort')
    const { input, unmount } = await openMedia()
    await userEvent.upload(input, [png2('one.png'), uniquePng('other.png', 9)])
    await screen.findByRole('listitem', { name: 'one.png' })
    await waitFor(() => expect(abort).not.toHaveBeenCalled())
    unmount()
    expect(abort).toHaveBeenCalledTimes(2)
    abort.mockRestore()
  })

  it('lets the API name a file whose own name says nothing', async () => {
    const { input } = await openMedia()
    // Whitespace and a control character: a name §3.1 cleans away to nothing,
    // which is what sends the API to its `upload<ext>` fallback.
    await userEvent.upload(input, new File([JPEG_BYTES], '  ', { type: 'image/jpeg' }))
    const row = await screen.findByRole('listitem', { name: 'Unnamed file' })
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    // `.jpg`, the one spelling `asset-name.ts` writes — never `.jpeg`.
    const list = screen.getByRole('list', { name: 'Files' })
    await waitFor(() =>
      expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('upload.jpg'),
    )
  })

  it('takes a drop over the page as an upload, and says so while dragging', async () => {
    await openMedia()
    const target = screen.getByTestId('media-drop-target')
    const transfer = { files: [png2('dropped.png')], types: ['Files'] }
    target.dispatchEvent(
      Object.assign(new Event('dragenter', { bubbles: true }), { dataTransfer: transfer }),
    )
    expect(await screen.findByText('Drop to upload')).toBeInTheDocument()
    target.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
        dataTransfer: transfer,
      }),
    )
    const row = await screen.findByRole('listitem', { name: 'dropped.png' })
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    expect(screen.queryByText('Drop to upload')).toBeNull()
  })

  it('ignores a drag that carries no files, and a drop of none', async () => {
    await openMedia()
    const target = screen.getByTestId('media-drop-target')
    const text = { files: [], types: ['text/plain'] }
    target.dispatchEvent(
      Object.assign(new Event('dragenter', { bubbles: true }), { dataTransfer: text }),
    )
    expect(screen.queryByText('Drop to upload')).toBeNull()
    target.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: text }),
    )
    expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull()
  })

  it('keeps the overlay up while the pointer crosses the tiles under it', async () => {
    await openMedia()
    const target = screen.getByTestId('media-drop-target')
    const transfer = { files: [png2('dropped.png')], types: ['Files'] }
    const drag = (type: string) =>
      target.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), { dataTransfer: transfer }),
      )
    drag('dragenter')
    expect(await screen.findByText('Drop to upload')).toBeInTheDocument()
    // Onto a tile: one `dragenter` before the `dragleave` of what was left.
    drag('dragenter')
    drag('dragleave')
    expect(screen.getByText('Drop to upload')).toBeInTheDocument()
    drag('dragleave')
    await waitFor(() => expect(screen.queryByText('Drop to upload')).toBeNull())
  })

  it('offers the upload from the empty state too', async () => {
    state.assets = []
    state.assetBytes = 0
    await renderRoute('/p/acme/media')
    // The empty state first: the header offers the same button while the
    // listing is still in flight, and that one is replaced by this one the
    // moment the page learns there is nothing to list.
    await screen.findByText('No files yet')
    const button = screen.getByRole('button', { name: 'Upload files' })
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    await userEvent.click(button)
    expect(click).toHaveBeenCalled()
    click.mockRestore()
  })

  it('lets the same file be chosen again after it was refused', async () => {
    state.uploadsUntilRateLimited = 0
    const { input } = await openMedia()
    await userEvent.upload(input, png2())
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1))
    state.uploadsUntilRateLimited = null
    // A `change` only fires when the value changed, so the input has to be
    // cleared or picking the same file a second time does nothing at all.
    await userEvent.upload(input, png2())
    await waitFor(() =>
      expect(screen.getAllByRole('listitem', { name: 'two.png' })).toHaveLength(2),
    )
    await waitFor(() => expect(screen.getByText('Uploaded')).toBeInTheDocument())
  })

  it('sends the chosen visibility with every file in the batch', async () => {
    const seen: string[] = []
    server.use(
      http.post('/api/v1/projects/:project/assets', async ({ request }) => {
        const form = await request.formData()
        seen.push(String(form.get('visibility')))
        return HttpResponse.json(fx.assetView({ visibility: 'private' }), { status: 201 })
      }),
    )

    const { result } = renderHookWithProviders(() =>
      useUploadQueue({ slug: 'acme', visibility: 'private' }),
    )
    act(() => {
      result.current.add([
        new File([fx.pngBytes], 'one.png', { type: 'image/png' }),
        new File([fx.pngBytes2x2], 'two.png', { type: 'image/png' }),
      ])
    })
    await waitFor(() => expect(seen).toEqual(['private', 'private']))
  })

  it('sends nothing when the caller names no visibility, so the API default stands', async () => {
    const seen: unknown[] = []
    server.use(
      http.post('/api/v1/projects/:project/assets', async ({ request }) => {
        const form = await request.formData()
        seen.push(form.get('visibility'))
        return HttpResponse.json(fx.assetView(), { status: 201 })
      }),
    )

    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => {
      result.current.add([new File([fx.pngBytes], 'two.png', { type: 'image/png' })])
    })
    await waitFor(() => expect(seen).toEqual([null]))
  })

  it('fixes each file to the visibility chosen when it was queued, not whatever is chosen later', async () => {
    const seen: string[] = []
    const release: (() => void)[] = []
    server.use(
      http.post(ASSETS, async ({ request }) => {
        const form = await request.formData()
        seen.push(String(form.get('visibility')))
        await new Promise<void>((resolve) => release.push(resolve))
        return HttpResponse.json(fx.assetView({ visibility: 'private' }), { status: 201 })
      }),
    )

    let visibility: 'public' | 'private' = 'private'
    const { result, rerender } = renderHookWithProviders(() =>
      useUploadQueue({ slug: 'acme', visibility }),
    )
    act(() => {
      result.current.add([
        uniquePng('a.png', 10),
        uniquePng('b.png', 11),
        uniquePng('c.png', 12),
        uniquePng('d.png', 13),
      ])
    })
    // Two slots, so two requests are already under way — both under 'private'.
    await waitFor(() => expect(release).toHaveLength(2))
    // The batch's choice changes while the other two are still waiting for a slot.
    visibility = 'public'
    rerender()
    for (const go of release.splice(0)) go()
    await waitFor(() => expect(release).toHaveLength(2))
    for (const go of release.splice(0)) go()
    await waitFor(() => expect(seen).toHaveLength(4))
    // Every file goes up under the choice made when the batch was queued.
    expect(seen).toEqual(['private', 'private', 'private', 'private'])
  })
})
