import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { assetId, fx } from '../msw/fixtures'
import { renderHookWithProviders, renderWithProviders } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { UploadPanel } from '@/components/media/upload-panel'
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

// The alt-on-the-wire test below registers its own listener and msw keeps it
// across tests, so a later test in this file would otherwise be pushing into
// an array nobody reads.
afterEach(() => server.events.removeAllListeners())

describe('the upload queue', () => {
  it('reports a file the project already holds as a duplicate', async () => {
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png('copy-of-dot.png') }]))
    await waitFor(() => expect(result.current.rows[0].status).toBe('duplicate'))
  })

  it("puts a 422's field message on the row, a 422 with no field message under _form, and a 413 or a quota 409's envelope message the same way", async () => {
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))

    act(() => result.current.add([{ file: exe() }]))
    await waitFor(() => expect(result.current.rows[0].status).toBe('failed'))
    expect(result.current.rows[0].message).toBe(
      'Files of type "application/x-msdownload" are not allowed.',
    )
    expect(result.current.rows[0].retryable).toBe(false)

    // A 422 with no `fields.file` — the server read the request as something
    // it could not split into one file, so the envelope's complaint is about
    // the request as a whole rather than the bytes.
    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not upload the file.',
            fields: { _form: 'Upload one file per request.' },
          },
          { status: 422 },
        ),
      ),
    )
    act(() => result.current.add([{ file: png2('double.png') }]))
    await waitFor(() => expect(result.current.rows[1].status).toBe('failed'))
    expect(result.current.rows[1].message).toBe('Upload one file per request.')
    expect(result.current.rows[1].retryable).toBe(false)

    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json(
          { error: 'payload_too_large', message: 'Files may be at most 25 MB.' },
          { status: 413 },
        ),
      ),
    )
    act(() => result.current.add([{ file: png2('huge.png') }]))
    await waitFor(() => expect(result.current.rows[2].status).toBe('failed'))
    expect(result.current.rows[2].message).toBe('Files may be at most 25 MB.')
    expect(result.current.rows[2].retryable).toBe(false)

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
    act(() => result.current.add([{ file: png2('last.png') }]))
    await waitFor(() => expect(result.current.rows[3].status).toBe('failed'))
    expect(result.current.rows[3].message).toBe(
      'This project has used 4.9 GB of its 5 GB; delete something first.',
    )
    expect(result.current.rows[3].retryable).toBe(false)
  })

  it('offers Retry on a 429, and the retry goes through', async () => {
    state.uploadsUntilRateLimited = 0
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png2() }]))
    await waitFor(() =>
      expect(result.current.rows[0].message).toBe(
        'Too many uploads at once; try again in a minute.',
      ),
    )
    expect(result.current.rows[0].retryable).toBe(true)
    state.uploadsUntilRateLimited = null
    act(() => result.current.retry(result.current.rows[0].id))
    await waitFor(() => expect(result.current.rows[0].status).toBe('done'))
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
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png2('slow.png') }]))
    await waitFor(() =>
      expect(result.current.rows[0].message).toBe(
        'Too many uploads at once; try again in 2 minutes.',
      ),
    )
    expect(result.current.rows[0].retryable).toBe(true)
  })

  it("falls back to the spec's sentence when the answer carried no delay", async () => {
    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json({ error: 'rate_limited', message: 'No.' }, { status: 429 }),
      ),
    )
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png2('bare.png') }]))
    await waitFor(() =>
      expect(result.current.rows[0].message).toBe(
        'Too many uploads at once; try again in a minute.',
      ),
    )
  })

  it('offers Retry when the connection dropped, and when the server is having trouble', async () => {
    server.use(http.post(ASSETS, () => HttpResponse.error()))
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png2('gone.png') }]))
    await waitFor(() =>
      expect(result.current.rows[0].message).toBe('Something went wrong. Try again in a moment.'),
    )
    expect(result.current.rows[0].retryable).toBe(true)

    server.use(
      http.post(ASSETS, () =>
        HttpResponse.json(
          { error: 'rate_limit_unavailable', message: 'Please try again shortly.' },
          { status: 503 },
        ),
      ),
    )
    act(() => result.current.add([{ file: png2('busy.png') }]))
    await waitFor(() => expect(result.current.rows[1].message).toBe('Please try again shortly.'))
    expect(result.current.rows[1].retryable).toBe(true)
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
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() =>
      result.current.add(
        ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'].map((name) => ({ file: png2(name) })),
      ),
    )
    await waitFor(() => expect(release).toHaveLength(2))
    expect(peak).toBe(2)
    expect(result.current.summary).toBe('0 of 5 uploaded')
    release.shift()!()
    await waitFor(() => expect(result.current.summary).toBe('1 of 5 uploaded'))
    // The freed slot took the third: one still running, one just started.
    await waitFor(() => expect(release).toHaveLength(2))
    for (const go of release.splice(0)) go()
    await waitFor(() => expect(release).toHaveLength(2))
    for (const go of release.splice(0)) go()
    await waitFor(() => expect(result.current.summary).toBe('5 of 5 uploaded'))
    expect(peak).toBe(2)
  })

  it('counts the refusals it is waiting on for ever, rather than only the successes', async () => {
    // The live region is the one thing a screen-reader user hears. "1 of 5
    // uploaded" is where a drop with four refusals sits for ever, and it never
    // says the four are refusals — so it reads as four files still going up.
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() =>
      result.current.add([
        { file: uniquePng('good.png', 1) },
        { file: exe('bad-1.png') },
        { file: exe('bad-2.png') },
      ]),
    )
    await waitFor(() => expect(result.current.summary).toBe('1 of 3 uploaded, 2 failed'))
  })

  it('leaves the files that went up alone when two of their siblings are refused', async () => {
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    const good = Array.from({ length: 8 }, (_, i) => uniquePng(`good-${i}.png`, i))
    act(() =>
      result.current.add(
        [...good.slice(0, 4), exe('bad-1.png'), ...good.slice(4), exe('bad-2.png')].map((file) => ({
          file,
        })),
      ),
    )

    await waitFor(() => expect(result.current.summary).toBe('8 of 10 uploaded, 2 failed'), {
      timeout: 5000,
    })
    const byName = (name: string) => result.current.rows.find((row) => row.name === name)!
    for (const file of good) {
      expect(byName(file.name).status).toBe('done')
      expect(byName(file.name).message).toBeNull()
    }
    for (const name of ['bad-1.png', 'bad-2.png']) {
      expect(byName(name).status).toBe('failed')
      expect(byName(name).message).toBe('Files of type "application/x-msdownload" are not allowed.')
    }
    // And all eight are in the project, not just the ones before the refusal.
    const stored = state.assets.map((asset) => asset.name)
    for (const file of good) expect(stored).toContain(file.name)
  })

  it('removes a row with Dismiss', async () => {
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png2() }]))
    await waitFor(() => expect(result.current.rows[0].status).toBe('done'))
    // The bar's last word: a finished row reads 100, not wherever the last
    // progress event happened to land it.
    expect(result.current.rows[0].progress).toBe(100)
    act(() => result.current.dismiss(result.current.rows[0].id))
    expect(result.current.rows).toHaveLength(0)
  })

  it('stops the request when a row is dismissed while it is still going up', async () => {
    server.use(http.post(ASSETS, () => delay('infinite') as never))
    const abort = vi.spyOn(XMLHttpRequest.prototype, 'abort')
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png2('slow.png') }]))
    await waitFor(() => expect(result.current.rows[0].status).toBe('uploading'))
    act(() => result.current.dismiss(result.current.rows[0].id))
    expect(abort).toHaveBeenCalled()
    expect(result.current.rows).toHaveLength(0)
    abort.mockRestore()
  })

  it('stops everything still in flight when the caller goes away', async () => {
    server.use(http.post(ASSETS, () => delay('infinite') as never))
    const abort = vi.spyOn(XMLHttpRequest.prototype, 'abort')
    const { result, unmount } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => result.current.add([{ file: png2('one.png') }, { file: uniquePng('other.png', 9) }]))
    await waitFor(() =>
      expect(result.current.rows.every((row) => row.status === 'uploading')).toBe(true),
    )
    expect(abort).not.toHaveBeenCalled()
    unmount()
    expect(abort).toHaveBeenCalledTimes(2)
    abort.mockRestore()
  })

  it('sends the alt text it was handed, and again on a retry', async () => {
    let attempt = 0
    server.use(
      http.post(ASSETS, async () => {
        attempt += 1
        if (attempt === 1) return new HttpResponse(null, { status: 503 })
        return undefined
      }),
    )
    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => {
      if (request.method !== 'POST') return
      void request
        .clone()
        .formData()
        .then((form) => seen.push(String(form.get('alt') ?? '')))
    })

    act(() => result.current.add([{ file: png2('hero.png'), alt: 'The lobby' }]))
    await waitFor(() => expect(result.current.rows[0].status).toBe('failed'))
    act(() => result.current.retry(result.current.rows[0].id))
    await waitFor(() => expect(result.current.rows[0].status).toBe('done'))

    expect(seen).toEqual(['The lobby', 'The lobby'])
  })

  it('sends the chosen visibility with every file in the batch', async () => {
    const seen: string[] = []
    server.use(
      http.post(ASSETS, async ({ request }) => {
        const form = await request.formData()
        seen.push(String(form.get('visibility')))
        return HttpResponse.json(fx.assetView({ visibility: 'private' }), { status: 201 })
      }),
    )

    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => {
      result.current.add([
        { file: new File([fx.pngBytes], 'one.png', { type: 'image/png' }), visibility: 'private' },
        {
          file: new File([fx.pngBytes2x2], 'two.png', { type: 'image/png' }),
          visibility: 'private',
        },
      ])
    })
    await waitFor(() => expect(seen).toEqual(['private', 'private']))
  })

  it('sends nothing when a row was queued with no visibility, so the API default stands', async () => {
    const seen: unknown[] = []
    server.use(
      http.post(ASSETS, async ({ request }) => {
        const form = await request.formData()
        seen.push(form.get('visibility'))
        return HttpResponse.json(fx.assetView(), { status: 201 })
      }),
    )

    const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
    act(() => {
      result.current.add([{ file: new File([fx.pngBytes], 'two.png', { type: 'image/png' }) }])
    })
    await waitFor(() => expect(seen).toEqual([null]))
  })
  /**
   * The same bytes with the other visibility: a 409 that is not a failure.
   * The project already has the file, so the only open question is whether
   * this person wants it as it is.
   */
  describe('the same bytes with the other visibility', () => {
    const existing = fx.assetView({ id: assetId(7), name: 'dot.png', visibility: 'public' })
    const mismatch = () =>
      server.use(
        http.post(ASSETS, () =>
          HttpResponse.json(
            {
              error: 'visibility_mismatch',
              message: 'This file already exists as Public. You requested Private.',
              requestedVisibility: 'private',
              asset: existing,
            },
            { status: 409 },
          ),
        ),
      )

    it('stops the row and asks, rather than failing or retrying', async () => {
      mismatch()
      const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
      act(() => result.current.add([{ file: png('dot.png'), visibility: 'private' }]))
      await waitFor(() => expect(result.current.rows[0].status).toBe('mismatch'))
      expect(result.current.rows[0].message).toBe(
        'This file already exists as Public. You requested Private.',
      )
      expect(result.current.rows[0].retryable).toBe(false)
      expect(result.current.rows[0].existing).toEqual(existing)
      expect(result.current.summary).toBe('0 of 1 uploaded, 1 needs a decision')

      // And the row cannot be sent again behind the panel's back: the same
      // bytes with the same visibility would only earn the same refusal.
      act(() => result.current.retry(result.current.rows[0].id))
      expect(result.current.rows[0].status).toBe('mismatch')
    })

    it('uses the existing file when told to, and tells the listener it existed', async () => {
      mismatch()
      const onUploaded = vi.fn()
      const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme', onUploaded }))
      act(() => result.current.add([{ file: png('dot.png'), visibility: 'private' }]))
      await waitFor(() => expect(result.current.rows[0].status).toBe('mismatch'))
      act(() => result.current.useExisting(result.current.rows[0].id))
      expect(result.current.rows[0].status).toBe('duplicate')
      expect(result.current.rows[0].progress).toBe(100)
      expect(onUploaded).toHaveBeenCalledWith(existing, true)
      expect(result.current.summary).toBe('1 of 1 uploaded')
    })

    // Through the double rather than an override: the three cases above pin
    // what the queue does with the envelope, and this one pins that the
    // envelope is what the project's own dedup answers with — and that an
    // upload naming nothing still gets its 200.
    it('is what the double answers a named visibility with, and only a named one', async () => {
      const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
      act(() => result.current.add([{ file: png('copy.png'), visibility: 'private' }]))
      await waitFor(() => expect(result.current.rows[0].status).toBe('mismatch'))
      expect(result.current.rows[0].message).toBe(
        'This file already exists as Public. You requested Private.',
      )
      expect(result.current.rows[0].existing?.visibility).toBe('public')

      act(() => result.current.add([{ file: png('again.png') }]))
      await waitFor(() => expect(result.current.rows[1].status).toBe('duplicate'))
    })

    it('can be dismissed like any other row', async () => {
      mismatch()
      const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
      act(() => result.current.add([{ file: png('dot.png'), visibility: 'private' }]))
      await waitFor(() => expect(result.current.rows[0].status).toBe('mismatch'))
      act(() => result.current.dismiss(result.current.rows[0].id))
      expect(result.current.rows).toHaveLength(0)
    })
  })
})

describe('the upload panel', () => {
  const existing = fx.assetView({ id: assetId(7), name: 'dot.png', visibility: 'public' })
  const waiting = () => [
    {
      id: 'r1',
      file: png('dot.png'),
      name: 'dot.png',
      status: 'mismatch' as const,
      progress: 0,
      message: 'This file already exists as Public. You requested Private.',
      retryable: false,
      existing,
    },
  ]

  it('offers the existing file, a review, and a cancel on a row that needs a decision', async () => {
    const onUseExisting = vi.fn()
    const onReview = vi.fn()
    const onDismiss = vi.fn()
    renderWithProviders(
      <UploadPanel
        rows={waiting()}
        summary="0 of 1 uploaded, 1 needs a decision"
        onDismiss={onDismiss}
        onRetry={vi.fn()}
        onUseExisting={onUseExisting}
        onReview={onReview}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('This file already exists as Public.')
    // Named by their file, like Retry and Dismiss: five waiting rows would
    // otherwise be five pairs of identically named buttons.
    await userEvent.click(
      screen.getByRole('button', { name: 'Use existing public file for dot.png' }),
    )
    expect(onUseExisting).toHaveBeenCalledWith('r1')
    await userEvent.click(screen.getByRole('button', { name: 'Review visibility of dot.png' }))
    expect(onReview).toHaveBeenCalledWith(existing)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel dot.png' }))
    expect(onDismiss).toHaveBeenCalledWith('r1')
  })

  it('leaves the review out when nobody handles it', () => {
    // The picker inside an editor cannot open the media sheet; it passes no
    // onReview, and an offer that goes nowhere is worse than no offer.
    renderWithProviders(
      <UploadPanel
        rows={waiting()}
        summary="0 of 1 uploaded, 1 needs a decision"
        onDismiss={vi.fn()}
        onRetry={vi.fn()}
        onUseExisting={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Review visibility of dot.png' })).toBeNull()
  })
})
