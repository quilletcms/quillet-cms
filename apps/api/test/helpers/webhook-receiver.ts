import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type ReceivedRequest = {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: string
}

export type ReceiverAnswer = {
  status: number
  headers?: Record<string, string>
  body?: string | Buffer
  /** Hold the response for this long first — against a short `WEBHOOK_TIMEOUT_MS`. */
  stallMs?: number
}

export type Receiver = {
  /** `http://127.0.0.1:<port>/hook` — what a subscription points at. */
  url: string
  origin: string
  /** Every request received, in order, headers and raw body. */
  requests: ReceivedRequest[]
  /** What requests are answered with from now on; a function decides per request. */
  answer(next: ReceiverAnswer | ((req: ReceivedRequest) => ReceiverAnswer)): void
  close(): Promise<void>
}

/**
 * The endpoint every delivery suite talks to: `node:http` on the loopback
 * and an ephemeral port, recording what arrives and answering what the test
 * queued. Nothing leaves the machine — which is what
 * `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1` in the harness exists for.
 */
export async function startReceiver(): Promise<Receiver> {
  const requests: ReceivedRequest[] = []
  let current: ReceiverAnswer | ((req: ReceivedRequest) => ReceiverAnswer) = { status: 204 }
  const stalled = new Set<ServerResponse>()

  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const received: ReceivedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }
      requests.push(received)
      const answer = typeof current === 'function' ? current(received) : current
      const reply = () => {
        stalled.delete(res)
        res.writeHead(answer.status, answer.headers ?? {})
        res.end(answer.body)
      }
      if (!answer.stallMs) {
        reply()
        return
      }
      const timer = setTimeout(reply, answer.stallMs)
      timer.unref()
      stalled.add(res)
      res.on('close', () => {
        clearTimeout(timer)
        stalled.delete(res)
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`

  return {
    url: `${origin}/hook`,
    origin,
    requests,
    answer(next) {
      current = next
    },
    close() {
      for (const res of stalled) res.destroy()
      server.closeAllConnections()
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
