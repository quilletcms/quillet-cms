import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { LookupAddress } from 'node:dns'
import type { Model } from 'mongoose'
import { DnsResolver } from '../src/webhooks/dns-resolver'
import {
  WebhookDelivery,
  type WebhookDeliveryDocument,
} from '../src/webhooks/schemas/webhook-delivery.schema'
import { WebhookWorker } from '../src/webhooks/worker'
import {
  createProject,
  registerAndLogin,
  seedDelivery,
  seedWebhook,
  webhooks,
  type TestProject,
  type WebhooksClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** §9.2 at the form. */
const PRIVATE = 'This host resolves to a private address, which webhooks cannot reach.'
/** §6.4 on the row — the same rule, one attempt later. */
const PRIVATE_AT_DELIVERY = 'The host resolves to a private address, which webhooks cannot reach.'

/** A resolver that answers from a table, so no name in this suite touches DNS. */
function answering(table: Record<string, LookupAddress[]>) {
  return (
    hostname: string,
    _options: unknown,
    callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
  ) => {
    const found = table[hostname]
    if (found) callback(null, found)
    else
      callback(
        Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }),
        [],
      )
  }
}

/**
 * The third, small suite of §11: `WEBHOOK_ALLOW_PRIVATE_NETWORKS` unset, so
 * the address rule is in force. No receiver — nothing here is meant to
 * connect, and every delivery attempted is refused before a socket opens.
 *
 * The matrix is here rather than spread over the suites that happen to touch
 * it, because this is the only harness the constraints allow to boot without
 * the switch: `webhooks.e2e-spec.ts` covers the form's *other* sentences, and
 * `webhook-delivery.e2e-spec.ts` the deliveries that are meant to arrive.
 */
describe('webhook egress, private networks refused', () => {
  let harness: TestApp
  let app: INestApplication
  let api: WebhooksClient
  let project: TestProject
  let resolver: DnsResolver
  let deliveries: Model<WebhookDeliveryDocument>

  beforeAll(async () => {
    harness = await withTestApp({ env: { WEBHOOK_ALLOW_PRIVATE_NETWORKS: '0' } })
    app = harness.app
    resolver = app.get(DnsResolver)
    deliveries = app.get(getModelToken(WebhookDelivery.name))
    const owner = await registerAndLogin(app)
    project = await createProject(app, owner.cookie)
    api = webhooks(app, owner.cookie, project.slug)
  }, 60_000)
  afterAll(async () => {
    jest.restoreAllMocks()
    await harness?.close()
  })
  afterEach(() => jest.restoreAllMocks())

  const body = (url: string) => ({ name: 'Probe', url, events: ['content.published'] })

  it('refuses every private, loopback, link-local and localhost literal at the form, without a lookup', async () => {
    const lookup = jest.spyOn(resolver, 'lookup')
    for (const url of [
      'http://10.0.0.1/hook',
      'http://127.0.0.1:4000/hook',
      'http://169.254.169.254/latest/meta-data',
      'http://172.16.5.5/hook',
      'http://192.168.1.10/hook',
      'http://100.64.1.1/hook',
      'http://[::1]/hook',
      'http://[::ffff:127.0.0.1]/hook',
      'http://[64:ff9b::10.0.0.1]/hook',
      'http://[fe80::1]/hook',
      'http://localhost:4000/hook',
      'http://api.localhost/hook',
    ]) {
      const res = await api.create(body(url)).expect(422)
      expect(`${url}: ${res.body.fields.url}`).toBe(`${url}: ${PRIVATE}`)
    }
    expect(lookup).not.toHaveBeenCalled()
  })

  it('refuses a name that resolves to a private address, or to a mix, and accepts a public one', async () => {
    jest.spyOn(resolver, 'lookup').mockImplementation(
      answering({
        'private.example.test': [{ address: '10.0.0.1', family: 4 }],
        'mixed.example.test': [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.1', family: 4 },
        ],
        'v6private.example.test': [{ address: 'fd00::1', family: 6 }],
        'public.example.test': [{ address: '93.184.216.34', family: 4 }],
      }),
    )
    for (const host of ['private.example.test', 'mixed.example.test', 'v6private.example.test']) {
      const res = await api.create(body(`https://${host}/hook`)).expect(422)
      expect(`${host}: ${res.body.fields.url}`).toBe(`${host}: ${PRIVATE}`)
    }
    const unresolved = await api.create(body('https://nowhere.example.test/hook')).expect(422)
    expect(unresolved.body.fields).toEqual({ url: 'This host could not be resolved.' })
    await api.create(body('https://public.example.test/hook')).expect(201)
  })

  it('refuses at the socket a name that moved to a private address since it was saved', async () => {
    // At the form: public. At delivery: private. The lookup inside undici's
    // connect is the one that decides, and it refuses before any socket opens.
    const lookup = jest
      .spyOn(resolver, 'lookup')
      .mockImplementation(
        answering({ 'moving.example.test': [{ address: '93.184.216.34', family: 4 }] }),
      )
    const created = await api.create(body('https://moving.example.test/hook')).expect(201)
    lookup.mockImplementation(
      answering({ 'moving.example.test': [{ address: '10.0.0.1', family: 4 }] }),
    )

    const id = await seedDelivery(app, { subscriptionId: created.body.id, projectId: project.id })
    expect(await app.get(WebhookWorker).runOnce()).toBe(1)
    const row = await deliveries.findById(id).lean().exec()
    expect(row).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastCode: null,
      lastError: PRIVATE_AT_DELIVERY,
    })
    // The delivery route's own lookup: `all: true, order: 'verbatim'`, so every address is seen.
    expect(lookup).toHaveBeenLastCalledWith(
      'moving.example.test',
      expect.objectContaining({ all: true, order: 'verbatim' }),
      expect.any(Function),
    )
  })

  it('refuses a name under .localhost at the socket without asking the resolver', async () => {
    // Saved past the form check by hand, as a row from before a rule change would be.
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: 'https://evil.localhost/hook',
    })
    const lookup = jest.spyOn(resolver, 'lookup')
    const id = await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id })
    await app.get(WebhookWorker).runOnce()
    const row = await deliveries.findById(id).lean().exec()
    expect(row?.lastError).toBe(PRIVATE_AT_DELIVERY)
    expect(lookup).not.toHaveBeenCalled()
  })

  it('refuses a literal private address at the socket — v4, loopback, v6, IPv4-mapped and NAT64', async () => {
    // The half `connect.lookup` cannot see: Node resolves nothing for a host
    // that is already an address, it dials it, so a row pointing straight at
    // `10.0.0.1` would reach no guarded lookup at all. `WebhookHttpClient.send`
    // classifies the literal itself and throws what the lookup throws.
    const lookup = jest.spyOn(resolver, 'lookup')
    for (const url of [
      'https://10.0.0.1/hook',
      'https://127.0.0.1:4000/hook',
      'https://[::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
      'https://[64:ff9b::10.0.0.1]/hook',
    ]) {
      const hook = await seedWebhook(app, {
        projectId: project.id,
        events: ['content.published'],
        url,
      })
      const id = await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id })
      await app.get(WebhookWorker).runOnce()
      const row = await deliveries.findById(id).lean().exec()
      expect(`${url}: ${row?.lastError}`).toBe(`${url}: ${PRIVATE_AT_DELIVERY}`)
      expect(`${url}: ${row?.lastCode}`).toBe(`${url}: null`)
    }
    expect(lookup).not.toHaveBeenCalled()
  })
})
