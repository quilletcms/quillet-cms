/**
 * An upload with progress, which `fetch` cannot do.
 *
 * `fetch` streams a response and says nothing about the request on its way
 * up; `XMLHttpRequest.upload` is the one browser API that reports bytes sent,
 * and a forty-file queue with no bars is a queue somebody cancels (spec §9.2).
 * So this is the one place the dashboard uses XHR — and it answers with a
 * `Response`, so the caller hands a refusal to the same `toApiError` every
 * other request goes through and never learns which transport carried it.
 *
 * Same-origin and cookie-authenticated like `client.ts`: `withCredentials`
 * so the session rides along, no `Content-Type` header because the browser
 * writes the multipart boundary itself, and a URL built on the page's origin.
 */
export interface UploadOptions {
  onProgress?: (loaded: number, total: number) => void
  signal?: AbortSignal
  /** How to get a request object; tests hand in a fake that scripts events. */
  xhr?: () => XMLHttpRequest
}

export function uploadFile(
  url: string,
  form: FormData,
  { onProgress, signal, xhr = () => new XMLHttpRequest() }: UploadOptions = {},
): Promise<Response> {
  return new Promise((resolve, reject) => {
    // Before anything is opened: `abort()` on a request that has not been sent
    // fires no `abort` event, so waiting for one here would hang forever.
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const request = xhr()
    request.open('POST', url)
    request.withCredentials = true

    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total)
    })
    request.addEventListener('load', () => {
      // A `Response` refuses a status outside 200–599; XHR reports 0 for a
      // connection that never answered, which the `error` handler covers. An
      // empty body is passed as `null` rather than `''`, because a status that
      // may carry no body at all refuses even an empty string.
      resolve(
        new Response(request.responseText === '' ? null : request.responseText, {
          status: request.status,
          headers: parseHeaders(request.getAllResponseHeaders()),
        }),
      )
    })
    request.addEventListener('error', () => reject(new TypeError('Network request failed')))
    request.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))

    signal?.addEventListener('abort', () => request.abort(), { once: true })
    request.send(form)
  })
}

/** `getAllResponseHeaders()` is one CRLF-separated string; `Headers` wants pairs. */
function parseHeaders(raw: string): Headers {
  const headers = new Headers()
  for (const line of raw.trim().split(/[\r\n]+/)) {
    const colon = line.indexOf(':')
    if (colon > 0) headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
  }
  return headers
}
