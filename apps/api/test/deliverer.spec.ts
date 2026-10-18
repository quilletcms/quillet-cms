import { apiVersion } from '../src/openapi/workspace'
import { WebhookDeliverer } from '../src/webhooks/deliverer'
import { DnsResolver } from '../src/webhooks/dns-resolver'
import { WebhookHttpClient } from '../src/webhooks/http-client'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'user-agent': `quillet/${apiVersion()}`,
  'quillet-event': 'ping',
}

describe('one delivery attempt', () => {
  let harness: TestApp
  let deliverer: WebhookDeliverer
  let receiver: Receiver

  beforeAll(async () => {
    harness = await withTestApp()
    deliverer = harness.app.get(WebhookDeliverer)
    receiver = await startReceiver()
  })
  afterAll(async () => {
    await receiver.close()
    await harness?.close()
  })
  afterEach(() => {
    jest.restoreAllMocks()
    receiver.requests.length = 0
    receiver.answer({ status: 204 })
  })

  it('delivers on a 2xx, and keeps no excerpt of an empty body', async () => {
    const result = await deliverer.send({ url: receiver.url, headers: HEADERS, body: '{"a":1}' })
    expect(result).toMatchObject({
      outcome: 'delivered',
      code: 204,
      error: null,
      response: null,
      failure: null,
    })
    expect(result.durationMs).toBeGreaterThanOrEqual(0)
    expect(receiver.requests).toHaveLength(1)
    expect(receiver.requests[0]).toMatchObject({ method: 'POST', url: '/hook', body: '{"a":1}' })
    expect(receiver.requests[0].headers['content-type']).toBe('application/json; charset=utf-8')
    // undici supplies a user agent of its own only when the caller sent none,
    // so §4.3's `quillet/<version>` is what an endpoint sees.
    expect(receiver.requests[0].headers['user-agent']).toBe(`quillet/${apiVersion()}`)
  })

  it('fails on a 5xx with the sentence and the body as the excerpt', async () => {
    receiver.answer({ status: 503, body: 'busy' })
    const result = await deliverer.send({ url: receiver.url, headers: HEADERS, body: '{}' })
    expect(result).toMatchObject({
      outcome: 'failed',
      code: 503,
      error: 'The endpoint answered 503.',
      response: 'busy',
      failure: 'Http503',
    })
  })

  it('never follows a redirect, and names where it pointed', async () => {
    receiver.answer({
      status: 302,
      headers: { location: `https://elsewhere.example/${'x'.repeat(300)}` },
    })
    const result = await deliverer.send({ url: receiver.url, headers: HEADERS, body: '{}' })
    expect(result.outcome).toBe('failed')
    expect(result.code).toBe(302)
    expect(result.error).toBe(
      `Redirects are not followed (302 to https://elsewhere.example/${'x'.repeat(200 - 'https://elsewhere.example/'.length)}).`,
    )
    expect(receiver.requests).toHaveLength(1)
  })

  it('reads at most a megabyte and stores four kilobytes', async () => {
    receiver.answer({ status: 200, body: Buffer.alloc(2 * 1024 * 1024, 'x') })
    const result = await deliverer.send({ url: receiver.url, headers: HEADERS, body: '{}' })
    expect(result.outcome).toBe('delivered')
    expect(result.response).toBe('x'.repeat(4096))
  })

  it('says the connection was refused when nothing is listening', async () => {
    const closed = await startReceiver()
    await closed.close()
    const result = await deliverer.send({ url: closed.url, headers: HEADERS, body: '{}' })
    expect(result).toMatchObject({
      outcome: 'failed',
      code: null,
      error: 'The connection was refused.',
      failure: 'ECONNREFUSED',
    })
  })

  /** Rejections undici raises before a response exists, built by hand — no network. */
  const rejectWith = (err: unknown) => {
    jest.spyOn(harness.app.get(WebhookHttpClient), 'send').mockRejectedValue(err)
    return deliverer.send({ url: receiver.url, headers: HEADERS, body: '{}' })
  }

  it('calls a connect that ran out of time a timeout, not a bare connection failure', async () => {
    const cause = Object.assign(new Error('Connect Timeout Error'), {
      name: 'ConnectTimeoutError',
      code: 'UND_ERR_CONNECT_TIMEOUT',
    })
    expect(await rejectWith(new TypeError('fetch failed', { cause }))).toMatchObject({
      outcome: 'failed',
      code: null,
      error: 'The endpoint did not answer within 10 seconds.',
      failure: 'UND_ERR_CONNECT_TIMEOUT',
    })
  })

  it('calls a kernel ETIMEDOUT a timeout too', async () => {
    const cause = Object.assign(new Error('connect ETIMEDOUT 93.184.216.34:443'), {
      code: 'ETIMEDOUT',
    })
    expect(await rejectWith(new TypeError('fetch failed', { cause }))).toMatchObject({
      outcome: 'failed',
      code: null,
      error: 'The endpoint did not answer within 10 seconds.',
      failure: 'ETIMEDOUT',
    })
  })

  it('looks inside an AggregateError rather than naming it as the failure', async () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 93.184.216.34:443'), {
      code: 'ECONNREFUSED',
    })
    // What Happy Eyeballs raises when every address failed differently: no
    // `code` of its own, the real reasons in `errors`.
    const cause = new AggregateError([refused], 'All connection attempts failed')
    expect(await rejectWith(new TypeError('fetch failed', { cause }))).toMatchObject({
      outcome: 'failed',
      code: null,
      error: 'The connection was refused.',
      failure: 'ECONNREFUSED',
    })
  })

  it('says the host could not be resolved when DNS says so', async () => {
    jest
      .spyOn(harness.app.get(DnsResolver), 'lookup')
      .mockImplementation((_hostname, _options, callback) => {
        callback(
          Object.assign(new Error('getaddrinfo ENOTFOUND nowhere.example'), { code: 'ENOTFOUND' }),
          [],
        )
      })
    const result = await deliverer.send({
      url: 'http://nowhere.example/hook',
      headers: HEADERS,
      body: '{}',
    })
    expect(result).toMatchObject({
      outcome: 'failed',
      code: null,
      error: 'The host could not be resolved.',
      failure: 'ENOTFOUND',
    })
  })
})

describe('one delivery attempt against a stalled endpoint', () => {
  let harness: TestApp
  let receiver: Receiver

  beforeAll(async () => {
    harness = await withTestApp({ env: { WEBHOOK_TIMEOUT_MS: '1000' } })
    receiver = await startReceiver()
  })
  afterAll(async () => {
    await receiver.close()
    await harness?.close()
  })

  it('gives up at the timeout with the sentence', async () => {
    receiver.answer({ status: 204, stallMs: 20_000 })
    const started = Date.now()
    const result = await harness.app
      .get(WebhookDeliverer)
      .send({ url: receiver.url, headers: HEADERS, body: '{}' })
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(result).toMatchObject({
      outcome: 'failed',
      code: null,
      error: 'The endpoint did not answer within 1 second.',
      failure: 'Timeout',
    })
  })
})

/**
 * The guard is on the socket, not on the form: this deliverer is handed a URL
 * nothing validated, and the name it carries only turns private when the
 * agent's own `connect.lookup` resolves it.
 */
describe('one delivery attempt where private networks are refused', () => {
  let harness: TestApp
  let receiver: Receiver

  beforeAll(async () => {
    harness = await withTestApp({ env: { WEBHOOK_ALLOW_PRIVATE_NETWORKS: '0' } })
    receiver = await startReceiver()
  })
  afterAll(async () => {
    await receiver.close()
    await harness?.close()
  })
  afterEach(() => {
    jest.restoreAllMocks()
    receiver.requests.length = 0
  })

  it('refuses at the socket a name that has moved to a private address', async () => {
    jest
      .spyOn(harness.app.get(DnsResolver), 'lookup')
      .mockImplementation((_hostname, _options, callback) => {
        callback(null, [{ address: '127.0.0.1', family: 4 }])
      })
    const { port } = new URL(receiver.url)
    const result = await harness.app
      .get(WebhookDeliverer)
      .send({ url: `http://moved.example:${port}/hook`, headers: HEADERS, body: '{}' })
    expect(result).toMatchObject({
      outcome: 'failed',
      code: null,
      error: 'The host resolves to a private address, which webhooks cannot reach.',
      failure: 'BlockedAddress',
    })
    expect(receiver.requests).toHaveLength(0)
  })

  it('refuses a URL that is a private address already, which Node never looks up', async () => {
    const lookup = jest.spyOn(harness.app.get(DnsResolver), 'lookup')
    const result = await harness.app
      .get(WebhookDeliverer)
      .send({ url: receiver.url, headers: HEADERS, body: '{}' })
    expect(result).toMatchObject({
      outcome: 'failed',
      code: null,
      error: 'The host resolves to a private address, which webhooks cannot reach.',
      failure: 'BlockedAddress',
    })
    expect(lookup).not.toHaveBeenCalled()
    expect(receiver.requests).toHaveLength(0)
  })

  it('refuses localhost without a lookup at all', async () => {
    const lookup = jest.spyOn(harness.app.get(DnsResolver), 'lookup')
    const { port } = new URL(receiver.url)
    const result = await harness.app
      .get(WebhookDeliverer)
      .send({ url: `http://localhost:${port}/hook`, headers: HEADERS, body: '{}' })
    expect(result).toMatchObject({
      outcome: 'failed',
      code: null,
      error: 'The host resolves to a private address, which webhooks cannot reach.',
      failure: 'BlockedAddress',
    })
    expect(lookup).not.toHaveBeenCalled()
    expect(receiver.requests).toHaveLength(0)
  })
})
