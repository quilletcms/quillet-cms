import { describe, expect, it, vi } from 'vitest'
import { uploadFile } from '@/api/upload'

/**
 * Enough of XMLHttpRequest to drive `uploadFile` by hand: the upload progress
 * events, the status, the headers and the body — the four things the
 * transport reads. msw answers the real thing in the queue's tests; this is
 * the one place progress itself is asserted, because the double never emits
 * it.
 */
class FakeXhr {
  static sent: { method: string; url: string; body: unknown; withCredentials: boolean }[] = []
  static script: { status: number; body: string; headers: string; fail?: 'network' } = {
    status: 201,
    body: '{"id":"x"}',
    headers: 'content-type: application/json\r\n',
  }
  upload = new EventTarget()
  status = 0
  responseText = ''
  withCredentials = false
  private method = ''
  private url = ''
  private listeners = new Map<string, () => void>()
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, listener)
  }
  getAllResponseHeaders() {
    return FakeXhr.script.headers
  }
  abort() {
    this.listeners.get('abort')?.()
  }
  send(body: unknown) {
    FakeXhr.sent.push({
      method: this.method,
      url: this.url,
      body,
      withCredentials: this.withCredentials,
    })
    queueMicrotask(() => {
      for (const [loaded, total] of [
        [50, 100],
        [100, 100],
      ]) {
        this.upload.dispatchEvent(
          Object.assign(new Event('progress'), { lengthComputable: true, loaded, total }),
        )
      }
      if (FakeXhr.script.fail === 'network') return this.listeners.get('error')?.()
      this.status = FakeXhr.script.status
      this.responseText = FakeXhr.script.body
      this.listeners.get('load')?.()
    })
  }
}

const xhr = () => new FakeXhr() as unknown as XMLHttpRequest

describe('uploadFile', () => {
  it('posts the form with credentials and reports progress as it goes', async () => {
    const form = new FormData()
    form.append('file', new File(['x'], 'x.png', { type: 'image/png' }))
    const progress = vi.fn()
    const response = await uploadFile('/api/v1/projects/acme/assets', form, {
      onProgress: progress,
      xhr,
    })
    expect(FakeXhr.sent.at(-1)).toMatchObject({ method: 'POST', withCredentials: true, body: form })
    expect(progress.mock.calls).toEqual([
      [50, 100],
      [100, 100],
    ])
    expect(response.status).toBe(201)
    expect(response.headers.get('content-type')).toBe('application/json')
    await expect(response.json()).resolves.toEqual({ id: 'x' })
  })

  it('resolves a refusal as a Response the ApiError reader can parse', async () => {
    FakeXhr.script = {
      status: 413,
      body: '{"error":"payload_too_large","message":"Files may be at most 25 MB."}',
      headers: 'content-type: application/json\r\n',
    }
    const response = await uploadFile('/u', new FormData(), { xhr })
    expect(response.ok).toBe(false)
    expect(response.status).toBe(413)
    await expect(response.json()).resolves.toMatchObject({ error: 'payload_too_large' })
  })

  it('rejects a dropped connection with a TypeError, like fetch does', async () => {
    FakeXhr.script = { status: 0, body: '', headers: '', fail: 'network' }
    await expect(uploadFile('/u', new FormData(), { xhr })).rejects.toBeInstanceOf(TypeError)
  })

  it('aborts through the signal', async () => {
    FakeXhr.script = { status: 201, body: '{}', headers: '' }
    const controller = new AbortController()
    const pending = uploadFile('/u', new FormData(), { xhr, signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('never sends a request for a signal that was already aborted', async () => {
    FakeXhr.script = { status: 201, body: '{}', headers: '' }
    const before = FakeXhr.sent.length
    await expect(
      uploadFile('/u', new FormData(), { xhr, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(FakeXhr.sent).toHaveLength(before)
  })
})
