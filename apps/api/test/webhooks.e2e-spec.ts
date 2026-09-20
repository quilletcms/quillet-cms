import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { Clock } from '../src/webhooks/clock'
import { SUBSCRIBABLE_EVENTS } from '../src/webhooks/events'
import { signBody } from '../src/webhooks/signing'
import { VERIFY_SNIPPET } from '../src/webhooks/verify-snippet'
import { WebhookWorker } from '../src/webhooks/worker'
import {
  createProject,
  docs,
  registerAndLogin,
  webhooks,
  type TestProject,
  type WebhooksClient,
} from './helpers/factory'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

const VIEW_KEYS = [
  'active',
  'consecutiveFailures',
  'createdAt',
  'createdBy',
  'envs',
  'events',
  'id',
  'lastDelivery',
  'name',
  'paused',
  'updatedAt',
  'url',
  'verifySnippet',
]

describe('the webhooks API', () => {
  let harness: TestApp
  let app: INestApplication
  let receiver: Receiver
  let owner: string[]
  let editor: string[]
  let editorEmail: string
  let project: TestProject
  let api: WebhooksClient
  let now: Date
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms)
  }
  const valid = () => ({
    name: 'Marketing site',
    url: receiver.url,
    events: ['content.published', 'content.deleted'],
    envs: ['prod'],
  })

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    receiver = await startReceiver()
    now = new Date()
    jest.spyOn(app.get(Clock), 'now').mockImplementation(() => now)
    owner = (await registerAndLogin(app)).cookie
    project = await createProject(app, owner)
    const member = await registerAndLogin(app)
    editor = member.cookie
    editorEmail = member.user.email
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/members`)
      .set('Cookie', owner)
      .send({ email: member.user.email, role: 'editor' })
      .expect(201)
    api = webhooks(app, owner, project.slug)
  }, 60_000)

  afterAll(async () => {
    jest.restoreAllMocks()
    await receiver.close()
    await harness?.close()
  })
  afterEach(() => {
    receiver.requests.length = 0
    receiver.answer({ status: 204 })
  })

  describe('create, list, get', () => {
    let id: string
    let secret: string

    it('creates with the secret shown once, and the snippet on every view', async () => {
      const created = await api.create(valid()).expect(201)
      expect(created.body.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/)
      expect(Object.keys(created.body).sort()).toEqual([...VIEW_KEYS, 'secret'].sort())
      expect(created.body).toMatchObject({
        name: 'Marketing site',
        url: receiver.url,
        events: ['content.published', 'content.deleted'],
        envs: ['prod'],
        active: true,
        paused: null,
        lastDelivery: null,
        consecutiveFailures: 0,
        verifySnippet: VERIFY_SNIPPET,
      })
      expect(created.body.createdBy).toMatch(/^user:[0-9a-f]{24}$/)
      id = created.body.id
      secret = created.body.secret

      const list = await api.list().expect(200)
      expect(list.body).toHaveLength(1)
      expect(Object.keys(list.body[0]).sort()).toEqual([...VIEW_KEYS].sort())
      expect(JSON.stringify(list.body)).not.toContain(secret)
      expect(JSON.stringify(list.body)).not.toContain('secretEnc')

      const one = await api.get(id).expect(200)
      expect(one.body.id).toBe(id)
      expect(one.body.secret).toBeUndefined()
    })

    it('answers 404 for an id that is not a webhook, or not this project’s', async () => {
      await api.get('not-an-id').expect(404)
      const res = await api.get('000000000000000000000000').expect(404)
      expect(res.body).toEqual({ error: 'not_found', message: 'No such webhook.' })
      const other = await createProject(app, owner)
      await webhooks(app, owner, other.slug).get(id).expect(404)
    })

    it('lists oldest first, envs as keys, and null for every environment', async () => {
      const everywhere = await api
        .create({ ...valid(), name: 'Everywhere', envs: null })
        .expect(201)
      expect(everywhere.body.envs).toBeNull()
      const omitted = await api
        .create({ name: 'Omitted', url: receiver.url, events: ['asset.created'] })
        .expect(201)
      expect(omitted.body.envs).toBeNull()
      const list = await api.list().expect(200)
      expect(list.body.map((w: { name: string }) => w.name)).toEqual([
        'Marketing site',
        'Everywhere',
        'Omitted',
      ])
    })

    it('refuses input field by field, with the spec’s sentences', async () => {
      const cases: [Record<string, unknown>, string, string][] = [
        [{ ...valid(), name: '' }, 'name', 'Enter a name.'],
        [{ ...valid(), name: 'x'.repeat(65) }, 'name', 'Use at most 64 characters.'],
        [{ ...valid(), url: '' }, 'url', 'Enter a URL.'],
        [{ ...valid(), url: 'ftp://example.com/hook' }, 'url', 'Use an http:// or https:// URL.'],
        [
          { ...valid(), url: 'https://user:pw@example.com/hook' },
          'url',
          'Do not put a username or password in the URL.',
        ],
        [
          { ...valid(), url: `https://example.com/${'a'.repeat(2048)}` },
          'url',
          'Use at most 2048 characters.',
        ],
        [{ ...valid(), events: [] }, 'events', 'Choose at least one event.'],
        [
          { ...valid(), events: ['content.published', 'nope'] },
          'events.1',
          `Choose from: ${SUBSCRIBABLE_EVENTS.join(', ')}.`,
        ],
        [
          { ...valid(), events: ['ping'] },
          'events.0',
          `Choose from: ${SUBSCRIBABLE_EVENTS.join(', ')}.`,
        ],
        [
          { ...valid(), events: ['content.published', 'content.published'] },
          'events',
          'List each event only once.',
        ],
        [
          { ...valid(), envs: [] },
          'envs',
          'Choose at least one environment, or leave the list out for all of them.',
        ],
        [
          { ...valid(), envs: ['prod', 'nope'] },
          'envs.1',
          'This project has no environment with that key.',
        ],
        [{ ...valid(), envs: ['prod', 'prod'] }, 'envs', 'List each environment only once.'],
        [{ ...valid(), active: 'yes' }, 'active', 'Use true or false.'],
      ]
      for (const [body, field, sentence] of cases) {
        const res = await api.create(body).expect(422)
        expect(`${field}: ${res.body.fields[field]}`).toBe(`${field}: ${sentence}`)
        expect(res.body.message).toBe('Could not save the webhook.')
      }
    })

    it('refuses a host that does not resolve, at the form', async () => {
      // `.invalid` is reserved never to resolve; the resolver is asked and says so.
      const { DnsResolver } = await import('../src/webhooks/dns-resolver')
      const spy = jest
        .spyOn(app.get(DnsResolver), 'lookup')
        .mockImplementation((_h, _o, callback) => {
          callback(
            Object.assign(new Error('getaddrinfo ENOTFOUND nowhere.invalid'), {
              code: 'ENOTFOUND',
            }),
            [],
          )
        })
      const res = await api.create({ ...valid(), url: 'https://nowhere.invalid/hook' }).expect(422)
      expect(res.body.fields).toEqual({ url: 'This host could not be resolved.' })
      // The same check, on the edit: a PATCH of `url` runs what a create runs.
      const patched = await api.patch(id, { url: 'https://nowhere.invalid/hook' }).expect(422)
      expect(patched.body.fields).toEqual({ url: 'This host could not be resolved.' })
      expect(patched.body.message).toBe('Could not save the webhook.')
      spy.mockRestore()
    })

    it('caps a project at twenty', async () => {
      const list = await api.list().expect(200)
      for (let i = list.body.length; i < 20; i++) {
        await api.create({ ...valid(), name: `Hook ${i}` }).expect(201)
      }
      const res = await api.create({ ...valid(), name: 'One too many' }).expect(422)
      expect(res.body.fields).toEqual({ _form: 'A project may have at most 20 webhooks.' })
    })
  })

  describe('edit and delete', () => {
    let id: string
    beforeAll(async () => {
      // A project of its own, under the cap.
      project = await createProject(app, owner)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${project.slug}/environments`)
        .set('Cookie', owner)
        .send({ key: 'staging', name: 'Staging' })
        .expect(201)
      api = webhooks(app, owner, project.slug)
      id = (await api.create(valid()).expect(201)).body.id
    })

    it('patches any subset, refuses an unknown field, and keeps the secret', async () => {
      const patched = await api
        .patch(id, { name: 'Renamed', envs: ['staging', 'prod'] })
        .expect(200)
      expect(patched.body).toMatchObject({
        name: 'Renamed',
        envs: ['staging', 'prod'],
        url: receiver.url,
      })
      const unknown = await api.patch(id, { colour: 'blue' }).expect(422)
      expect(unknown.body.fields.colour).toBeDefined()
      const badUrl = await api.patch(id, { url: 'https://user@example.com/x' }).expect(422)
      expect(badUrl.body.fields).toEqual({ url: 'Do not put a username or password in the URL.' })
      // The URL moved and the secret did not: the same secret still verifies a test event.
      const before = (await api.rotate(id).expect(200)).body.secret
      await api.patch(id, { url: `${receiver.origin}/moved` }).expect(200)
      await api.test(id).expect(200)
      const req = receiver.requests.at(-1)!
      const t = Number(String(req.headers['quillet-signature']).split(',')[0].slice(2))
      expect(String(req.headers['quillet-signature'])).toContain(
        `v1=${signBody(before, t, req.body)}`,
      )
      expect(req.url).toBe('/moved')
    })

    it('turning off cancels what is waiting; turning on clears a pause', async () => {
      const content = docs(app, owner, project.slug, 'prod')
      await content.put('landing/a', 'en-US', { type: 'json', content: {} }).expect(200)
      await content.publish([{ key: 'landing/a' }]).expect(200)
      let page = await api.deliveries(id).expect(200)
      expect(page.body.items[0]).toMatchObject({
        event: 'content.published',
        status: 'pending',
        env: 'prod',
        attempts: 0,
        maxAttempts: 6,
      })

      await api.patch(id, { active: false }).expect(200)
      page = await api.deliveries(id).expect(200)
      expect(page.body.items[0]).toMatchObject({
        status: 'failed',
        lastError: 'Cancelled: the subscription was turned off.',
      })
      const off = await api.get(id).expect(200)
      expect(off.body).toMatchObject({ active: false, paused: null })

      // A pause, as the worker leaves it; Resume is the same PATCH.
      const { getModelToken } = await import('@nestjs/mongoose')
      const { WebhookSubscription } =
        await import('../src/webhooks/schemas/webhook-subscription.schema')
      await app.get(getModelToken(WebhookSubscription.name)).updateOne(
        { _id: id },
        {
          $set: {
            pausedAt: now,
            pausedReason:
              'Paused after 20 consecutive failed deliveries; the last was: The endpoint answered 503.',
            consecutiveFailures: 20,
          },
        },
      )
      const paused = await api.get(id).expect(200)
      expect(paused.body.paused).toEqual({
        at: now.toISOString(),
        reason:
          'Paused after 20 consecutive failed deliveries; the last was: The endpoint answered 503.',
      })
      const resumed = await api.patch(id, { active: true }).expect(200)
      expect(resumed.body).toMatchObject({ active: true, paused: null, consecutiveFailures: 0 })
    })

    it('deletes hard, cascading to the deliveries, and a second delete is 404', async () => {
      const doomed = (await api.create({ ...valid(), name: 'Doomed' }).expect(201)).body.id
      await api.test(doomed).expect(200)
      expect((await api.deliveries(doomed).expect(200)).body.items).toHaveLength(1)
      await api.del(doomed).expect(204)
      await api.del(doomed).expect(404)
      await api.get(doomed).expect(404)
      await api.deliveries(doomed).expect(404)
    })
  })

  describe('rotate and test', () => {
    let id: string
    let first: string
    beforeAll(async () => {
      const created = await api.create({ ...valid(), name: 'Rotating' }).expect(201)
      id = created.body.id
      first = created.body.secret
    })

    it('rotates: the new secret once, both signing for a day, then only the new', async () => {
      const rotated = await api.rotate(id).expect(200)
      const second = rotated.body.secret
      expect(second).toMatch(/^whsec_/)
      expect(second).not.toBe(first)
      expect(Object.keys(rotated.body).sort()).toEqual([...VIEW_KEYS, 'secret'].sort())

      await api.test(id).expect(200)
      let req = receiver.requests.at(-1)!
      let header = String(req.headers['quillet-signature'])
      let t = Number(header.split(',')[0].slice(2))
      expect(header.split(',')).toHaveLength(3)
      expect(header).toBe(
        `t=${t},v1=${signBody(second, t, req.body)},v1=${signBody(first, t, req.body)}`,
      )

      advance(24 * 3_600_000 + 1)
      await api.test(id).expect(200)
      req = receiver.requests.at(-1)!
      header = String(req.headers['quillet-signature'])
      t = Number(header.split(',')[0].slice(2))
      expect(header).toBe(`t=${t},v1=${signBody(second, t, req.body)}`)
    })

    it('sends a test event synchronously and answers the finished row', async () => {
      const ok = await api.test(id).expect(200)
      expect(ok.body).toMatchObject({
        event: 'ping',
        env: null,
        status: 'delivered',
        attempts: 1,
        maxAttempts: 1,
        lastCode: 204,
        lastError: null,
        redeliveredFrom: null,
      })
      expect(ok.body.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
      const req = receiver.requests.at(-1)!
      expect(req.headers['quillet-event']).toBe('ping')
      expect(JSON.parse(req.body)).toMatchObject({
        type: 'ping',
        env: null,
        attempt: 1,
        data: { subscription: { id, name: 'Rotating' }, message: 'Hello from Quillet.' },
      })
      const after = await api.get(id).expect(200)
      expect(after.body.lastDelivery).toMatchObject({ status: 'delivered', code: 204 })

      receiver.answer({ status: 503, body: 'down' })
      const failed = await api.test(id).expect(200)
      expect(failed.body).toMatchObject({
        status: 'failed',
        lastCode: 503,
        lastError: 'The endpoint answered 503.',
        attempts: 1,
      })
      const detail = await api.delivery(id, failed.body.id).expect(200)
      expect(detail.body.response).toBe('down')
      // A ping touches lastDelivery and never the pause counter.
      expect((await api.get(id).expect(200)).body).toMatchObject({
        lastDelivery: { status: 'failed', code: 503 },
        consecutiveFailures: 0,
        active: true,
      })
    })

    it('refuses a test while the webhook is off, and past ten a minute', async () => {
      await api.patch(id, { active: false }).expect(200)
      const off = await api.test(id).expect(422)
      expect(off.body).toEqual({
        error: 'validation_failed',
        message: 'Could not send the test event.',
        fields: { _form: 'Turn the webhook on to send a test event.' },
      })
      await api.patch(id, { active: true }).expect(200)
      const fresh = (await api.create({ ...valid(), name: 'Hammered' }).expect(201)).body.id
      for (let i = 0; i < 10; i++) await api.test(fresh).expect(200)
      const limited = await api.test(fresh).expect(429)
      expect(limited.body.error).toBe('rate_limited')
    })
  })

  describe('deliveries and redeliver', () => {
    let id: string
    beforeAll(async () => {
      id = (
        await api.create({ ...valid(), name: 'Logged', events: ['content.published'] }).expect(201)
      ).body.id
      const content = docs(app, owner, project.slug, 'prod')
      for (const key of ['d/1', 'd/2', 'd/3']) {
        await content.put(key, 'en-US', { type: 'json', content: {} }).expect(200)
        await content.publish([{ key }]).expect(200)
      }
      await app.get(WebhookWorker).runOnce()
      await api.test(id).expect(200)
    })

    it('pages newest first by cursor, and filters by status', async () => {
      const page1 = await api.deliveries(id, { limit: 2 }).expect(200)
      expect(page1.body.items).toHaveLength(2)
      expect(page1.body.items[0].event).toBe('ping')
      expect(page1.body.nextCursor).toBe(page1.body.items[1].id)
      const page2 = await api
        .deliveries(id, { limit: 2, cursor: page1.body.nextCursor })
        .expect(200)
      expect(page2.body.items).toHaveLength(2)
      expect(page2.body.nextCursor).toBeNull()
      const ids = [...page1.body.items, ...page2.body.items].map((d: { id: string }) => d.id)
      expect([...ids].sort().reverse()).toEqual(ids)

      const delivered = await api.deliveries(id, { status: 'delivered' }).expect(200)
      expect(delivered.body.items).toHaveLength(4)
      const pending = await api.deliveries(id, { status: 'pending' }).expect(200)
      expect(pending.body.items).toHaveLength(0)
      expect(Object.keys(delivered.body.items[0]).sort()).toEqual([
        'attempts',
        'completedAt',
        'createdAt',
        'env',
        'event',
        'id',
        'lastAttemptAt',
        'lastCode',
        'lastError',
        'maxAttempts',
        'nextAttemptAt',
        'redeliveredFrom',
        'status',
      ])
    })

    it('refuses a bad status, limit or cursor', async () => {
      const status = await api.deliveries(id, { status: 'lost' }).expect(422)
      expect(status.body.fields).toEqual({
        status: 'Use one of: pending, delivering, delivered, failed.',
      })
      expect(status.body.message).toBe('Could not list the deliveries.')
      const cursor = await api.deliveries(id, { cursor: 'not-a-ulid' }).expect(422)
      expect(cursor.body.fields).toEqual({ cursor: 'This cursor is not one the API issued.' })
      const limit = await api.deliveries(id, { limit: 101 }).expect(422)
      expect(limit.body.fields).toEqual({ limit: 'Ask for between 1 and 100 deliveries.' })
    })

    it('shows the detail with payload, log and response', async () => {
      const [ping] = (await api.deliveries(id, { limit: 1 }).expect(200)).body.items
      const detail = await api.delivery(id, ping.id).expect(200)
      expect(detail.body).toMatchObject({
        id: ping.id,
        event: 'ping',
        payload: { data: { message: 'Hello from Quillet.' } },
        response: null,
      })
      expect(detail.body.log).toEqual([
        { at: now.toISOString(), code: 204, error: null, durationMs: expect.any(Number) },
      ])
      const missing = await api.delivery(id, '01J7QZ3M8T5V9X2K4N6P8R0S2T').expect(404)
      expect(missing.body).toEqual({ error: 'not_found', message: 'No such delivery.' })
      await api.delivery(id, 'nope').expect(404)
    })

    it('redelivers as a new row with redeliveredFrom, and refuses while off', async () => {
      const [original] = (await api.deliveries(id, { status: 'delivered', limit: 1 }).expect(200))
        .body.items
      const again = await api.redeliver(id, original.id).expect(201)
      expect(again.body).toMatchObject({
        event: original.event,
        env: original.env,
        status: 'pending',
        attempts: 0,
        maxAttempts: original.event === 'ping' ? 1 : 6,
        redeliveredFrom: original.id,
      })
      expect(again.body.id).not.toBe(original.id)
      expect(again.body.nextAttemptAt).toBe(now.toISOString())
      expect(await app.get(WebhookWorker).runOnce()).toBe(1)
      expect(JSON.parse(receiver.requests.at(-1)!.body)).toMatchObject({
        id: again.body.id,
        attempt: 1,
      })
      const detail = await api.delivery(id, again.body.id).expect(200)
      expect(detail.body.payload).toEqual(
        (await api.delivery(id, original.id).expect(200)).body.payload,
      )

      await api.patch(id, { active: false }).expect(200)
      const off = await api.redeliver(id, original.id).expect(422)
      expect(off.body).toEqual({
        error: 'validation_failed',
        message: 'Could not redeliver.',
        fields: { _form: 'Turn the webhook on to redeliver.' },
      })
    })
  })

  describe('authorisation', () => {
    beforeAll(async () => {
      // The editor has to be a member of *this* project — the describes above
      // moved `project` on — or `ProjectRoleGuard` answers 404 rather than 403,
      // which is the refusal for a stranger, not for a member of the wrong role.
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${project.slug}/members`)
        .set('Cookie', owner)
        .send({ email: editorEmail, role: 'editor' })
        .expect(201)
    })

    it('is owners only, session only: an editor gets 403 on every route and a key 403 too', async () => {
      const id = (await api.create({ ...valid(), name: 'Guarded' }).expect(201)).body.id
      const asEditor = webhooks(app, editor, project.slug)
      await asEditor.list().expect(403)
      await asEditor.create(valid()).expect(403)
      await asEditor.get(id).expect(403)
      await asEditor.patch(id, { name: 'x' }).expect(403)
      await asEditor.del(id).expect(403)
      await asEditor.rotate(id).expect(403)
      await asEditor.test(id).expect(403)
      await asEditor.deliveries(id).expect(403)
      await asEditor.delivery(id, '01J7QZ3M8T5V9X2K4N6P8R0S2T').expect(403)
      await asEditor.redeliver(id, '01J7QZ3M8T5V9X2K4N6P8R0S2T').expect(403)
      const { createKey, basicAuth } = await import('./helpers/factory')
      const key = await createKey(app, owner, project.slug, {
        scopes: ['content:read', 'content:write', 'content:publish'],
      })
      const asKey = webhooks(app, basicAuth(key.keyId, key.secret), project.slug)
      const refused = await asKey.list().expect(403)
      expect(refused.body.message).toMatch(/owner/i)
      await webhooks(app, [], project.slug).list().expect(401)
    })
  })
})

/**
 * The other half of `resolveForSave`: a *name* that resolves somewhere
 * private. It needs a deployment that does not allow private networks — the
 * main harness does, so the loopback receiver can be reached — and a resolver
 * that answers a private address, since nothing on this machine does.
 */
describe('the address check at the form, where private networks are refused', () => {
  let harness: TestApp
  let api: WebhooksClient

  beforeAll(async () => {
    harness = await withTestApp({ env: { WEBHOOK_ALLOW_PRIVATE_NETWORKS: '0' } })
    const cookie = (await registerAndLogin(harness.app)).cookie
    const project = await createProject(harness.app, cookie)
    api = webhooks(harness.app, cookie, project.slug)
  }, 60_000)

  afterAll(async () => {
    jest.restoreAllMocks()
    await harness?.close()
  })

  it('refuses a host that resolves to a private address, at the form', async () => {
    const { DnsResolver } = await import('../src/webhooks/dns-resolver')
    const spy = jest
      .spyOn(harness.app.get(DnsResolver), 'lookup')
      .mockImplementation((_h, _o, callback) => {
        callback(null, [{ address: '10.0.0.1', family: 4 }])
      })
    const res = await api
      .create({
        name: 'Internal',
        url: 'https://internal.example.test/hook',
        events: ['content.published'],
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      url: 'This host resolves to a private address, which webhooks cannot reach.',
    })
    spy.mockRestore()
  })
})
