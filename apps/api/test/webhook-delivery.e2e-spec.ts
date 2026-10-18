import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import request from 'supertest'
import {
  Environment,
  type EnvironmentDocument,
} from '../src/environments/schemas/environment.schema'
import { apiVersion } from '../src/openapi/workspace'
import { RETRY_DELAYS_MS } from '../src/webhooks/backoff'
import { Clock } from '../src/webhooks/clock'
import {
  CANCELLED_ENVIRONMENT,
  CANCELLED_SECRET,
  CLAIM_LOCK_MS,
  DeliveryRunner,
} from '../src/webhooks/runner'
import {
  WebhookDelivery,
  type WebhookDeliveryDocument,
} from '../src/webhooks/schemas/webhook-delivery.schema'
import {
  WebhookSubscription,
  type WebhookSubscriptionDocument,
} from '../src/webhooks/schemas/webhook-subscription.schema'
import { SecretBox } from '../src/webhooks/secret-box'
import { signBody } from '../src/webhooks/signing'
import { CONCURRENCY, WebhookWorker } from '../src/webhooks/worker'
import {
  createProject,
  docs,
  registerAndLogin,
  seedDelivery,
  seedWebhook,
  type TestProject,
} from './helpers/factory'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

/**
 * A recorded request, verified against one secret at the byte level. The
 * snippet's own five-minute window is against the wall clock, and the clock
 * under test has been walked a day ahead of it — `signature.spec` is where
 * the snippet itself is proved.
 */
function verifies(
  req: { headers: Record<string, unknown>; body: string },
  secret: string,
): boolean {
  const header = String(req.headers['quillet-signature'])
  const t = Number(header.split(',')[0].slice(2))
  const expected = signBody(secret, t, req.body)
  return header
    .split(',')
    .slice(1)
    .some((part) => part === `v1=${expected}`)
}

describe('webhook delivery', () => {
  let harness: TestApp
  let app: INestApplication
  let worker: WebhookWorker
  let receiver: Receiver
  let deliveries: Model<WebhookDeliveryDocument>
  let subscriptions: Model<WebhookSubscriptionDocument>
  let project: TestProject
  let prodId: string
  let cookie: string[]
  /** The faked clock: every "now" the worker reads. */
  let now: Date
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms)
  }

  const row = (id: string) => deliveries.findById(id).lean().exec()

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    worker = app.get(WebhookWorker)
    deliveries = app.get(getModelToken(WebhookDelivery.name))
    subscriptions = app.get(getModelToken(WebhookSubscription.name))
    receiver = await startReceiver()
    now = new Date()
    jest.spyOn(app.get(Clock), 'now').mockImplementation(() => now)
    cookie = (await registerAndLogin(app)).cookie
    project = await createProject(app, cookie)
    const environments = app.get<Model<EnvironmentDocument>>(getModelToken(Environment.name))
    // The one environment `createProject` makes, whose key is `prod`.
    prodId = String(
      (
        await environments
          .findOne({ projectId: new Types.ObjectId(project.id) })
          .lean()
          .exec()
      )?._id,
    )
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

  it('delivers a published batch with the four headers, a verifying signature and attempt 1', async () => {
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
      envIds: [prodId],
    })
    const content = docs(app, cookie, project.slug, 'prod')
    await content.put('landing/hero', 'en-US', { type: 'json', content: { h: 1 } }).expect(200)
    await content.publish([{ key: 'landing/hero' }]).expect(200)
    // The publish stamped its row from the wall clock, which has moved on since
    // the faked one was set: the claim only sees a row as due once the clock it
    // reads has caught up.
    now = new Date()

    expect(await worker.runOnce()).toBe(1)
    expect(receiver.requests).toHaveLength(1)
    const [req] = receiver.requests
    const stored = await deliveries.findOne({ subscriptionId: hook.id }).lean().exec()
    expect(req.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(req.headers['user-agent']).toBe(`quillet/${apiVersion()}`)
    expect(req.headers['quillet-event']).toBe('content.published')
    expect(req.headers['quillet-delivery']).toBe(stored?._id)
    expect(req.headers['quillet-signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)
    expect(verifies(req, hook.secret)).toBe(true)
    expect(JSON.parse(req.body)).toEqual({
      id: stored?._id,
      type: 'content.published',
      project: project.slug,
      env: 'prod',
      occurredAt: stored?.payload.occurredAt.toISOString(),
      attempt: 1,
      data: { items: [{ key: 'landing/hero', locale: 'en-US', version: 1 }] },
    })
    // The key order is the documented one, byte for byte.
    expect(req.body.startsWith('{"id":"')).toBe(true)
    expect(stored).toMatchObject({
      status: 'delivered',
      attempts: 1,
      lastCode: 204,
      lastError: null,
      response: null,
      nextAttemptAt: null,
      lockedUntil: null,
    })
    expect(stored?.completedAt).toEqual(now)
    expect(stored?.log).toEqual([
      { at: now, code: 204, error: null, durationMs: expect.any(Number) },
    ])
    expect(await subscriptions.findById(hook.id).lean().exec()).toMatchObject({
      lastDeliveryAt: now,
      lastStatus: 'delivered',
      lastCode: 204,
      consecutiveFailures: 0,
    })
  })

  it('schedules a failed attempt one minute later, then five, thirty, two hours, twelve — then gives up', async () => {
    receiver.answer({ status: 503, body: 'busy' })
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    const id = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      envId: prodId,
      nextAttemptAt: now,
    })

    expect(await worker.runOnce()).toBe(1)
    expect(await row(id)).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastCode: 503,
      lastError: 'The endpoint answered 503.',
      response: 'busy',
      nextAttemptAt: new Date(now.getTime() + 60_000),
      lockedUntil: null,
      completedAt: null,
    })
    // Not due yet: nothing is claimed.
    expect(await worker.runOnce()).toBe(0)
    expect(receiver.requests).toHaveLength(1)

    for (const [index, delay] of RETRY_DELAYS_MS.entries()) {
      advance(delay)
      expect(await worker.runOnce()).toBe(1)
      const attempt = index + 2
      const after = await row(id)
      expect(after?.attempts).toBe(attempt)
      expect(JSON.parse(receiver.requests.at(-1)!.body).attempt).toBe(attempt)
      if (attempt < 6)
        expect(after?.nextAttemptAt).toEqual(new Date(now.getTime() + RETRY_DELAYS_MS[index + 1]))
    }
    const done = await row(id)
    expect(done).toMatchObject({
      status: 'failed',
      attempts: 6,
      nextAttemptAt: null,
      lastError: 'The endpoint answered 503.',
    })
    expect(done?.completedAt).toEqual(now)
    expect(done?.log).toHaveLength(6)
    expect(receiver.requests).toHaveLength(6)
    expect(await subscriptions.findById(hook.id).lean().exec()).toMatchObject({
      consecutiveFailures: 6,
      lastStatus: 'failed',
      lastCode: 503,
    })
  })

  it('fails a 3xx with the target in the sentence, and never follows it', async () => {
    receiver.answer({ status: 301, headers: { location: 'https://www.example.com/moved' } })
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    const id = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      nextAttemptAt: now,
    })
    await worker.runOnce()
    expect(await row(id)).toMatchObject({
      status: 'pending',
      lastCode: 301,
      lastError: 'Redirects are not followed (301 to https://www.example.com/moved).',
    })
    expect(receiver.requests).toHaveLength(1)
  })

  it('stores four kilobytes of a two-megabyte answer', async () => {
    receiver.answer({ status: 200, body: Buffer.alloc(2 * 1024 * 1024, 'y') })
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    const id = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      nextAttemptAt: now,
    })
    await worker.runOnce()
    const stored = await row(id)
    expect(stored?.status).toBe('delivered')
    expect(stored?.response).toBe('y'.repeat(4096))
  })

  it('signs with the previous secret for twenty-four hours after a rotate, then drops it', async () => {
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    const box = app.get(SecretBox)
    const previous = 'whsec_previous'
    await subscriptions.updateOne(
      { _id: hook.id },
      {
        $set: {
          previousSecretEnc: box.seal(previous, hook.id),
          previousSecretExpiresAt: new Date(now.getTime() + 24 * 3_600_000),
        },
      },
    )
    const first = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      nextAttemptAt: now,
    })
    await worker.runOnce()
    let req = receiver.requests.find((r) => r.headers['quillet-delivery'] === first)!
    expect(String(req.headers['quillet-signature']).split(',')).toHaveLength(3)
    expect(verifies(req, hook.secret)).toBe(true)
    expect(verifies(req, previous)).toBe(true)

    advance(24 * 3_600_000 + 1)
    const second = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      nextAttemptAt: now,
    })
    await worker.runOnce()
    req = receiver.requests.find((r) => r.headers['quillet-delivery'] === second)!
    expect(String(req.headers['quillet-signature']).split(',')).toHaveLength(2)
    expect(verifies(req, previous)).toBe(false)
    expect(await subscriptions.findById(hook.id).lean().exec()).toMatchObject({
      previousSecretEnc: null,
      previousSecretExpiresAt: null,
    })
  })

  it('cancels a row whose subscription was turned off or deleted', async () => {
    const off = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    const gone = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    const offRow = await seedDelivery(app, {
      subscriptionId: off.id,
      projectId: project.id,
      nextAttemptAt: now,
    })
    const goneRow = await seedDelivery(app, {
      subscriptionId: gone.id,
      projectId: project.id,
      nextAttemptAt: now,
    })
    await subscriptions.updateOne({ _id: off.id }, { $set: { active: false } })
    await subscriptions.deleteOne({ _id: gone.id })
    expect(await worker.runOnce()).toBe(2)
    expect(await row(offRow)).toMatchObject({
      status: 'failed',
      lastError: 'Cancelled: the subscription was turned off.',
      nextAttemptAt: null,
    })
    expect(await row(goneRow)).toMatchObject({
      status: 'failed',
      lastError: 'Cancelled: the subscription was deleted.',
      nextAttemptAt: null,
    })
    expect(receiver.requests).toHaveLength(0)
  })

  it('claims each row once, however many workers race for it', async () => {
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    const id = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      nextAttemptAt: now,
    })
    const [a, b] = await Promise.all([worker.runOnce(), worker.runOnce()])
    expect(a + b).toBe(1)
    expect(receiver.requests).toHaveLength(1)
    expect(await row(id)).toMatchObject({ status: 'delivered', attempts: 1 })
  })

  it('re-claims a row a crashed worker left locked, once its lock expires, and that attempt was spent', async () => {
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    const id = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      nextAttemptAt: now,
    })
    await deliveries.updateOne(
      { _id: id },
      {
        $set: {
          status: 'delivering',
          lockedUntil: new Date(now.getTime() + CLAIM_LOCK_MS),
          lastAttemptAt: now,
        },
        $inc: { attempts: 1 },
      },
    )
    expect(await worker.runOnce()).toBe(0)
    advance(CLAIM_LOCK_MS + 1)
    expect(await worker.runOnce()).toBe(1)
    expect(await row(id)).toMatchObject({ status: 'delivered', attempts: 2 })
    expect(JSON.parse(receiver.requests[0].body).attempt).toBe(2)
  })

  it('cancels a row whose secret will not open, and sends nothing', async () => {
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    // Sealed under a key this deployment does not have: a `WEBHOOK_SECRET_KEY`
    // that was lost or swapped, which is the only way this happens in anger.
    const stranger = new SecretBox(randomBytes(32))
    await subscriptions.updateOne(
      { _id: hook.id },
      { $set: { secretEnc: stranger.seal('whsec_sealed_elsewhere', hook.id) } },
    )
    const id = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      nextAttemptAt: now,
    })

    expect(await worker.runOnce()).toBe(1)
    const stored = await row(id)
    expect(stored).toMatchObject({
      status: 'failed',
      attempts: 1,
      lastError: CANCELLED_SECRET,
      lastCode: null,
      response: null,
      nextAttemptAt: null,
      lockedUntil: null,
    })
    expect(stored?.completedAt).toEqual(now)
    // The one entry the sheet shows, with no code and no duration: nothing was sent.
    expect(stored?.log).toEqual([{ at: now, code: null, error: CANCELLED_SECRET, durationMs: 0 }])
    expect(receiver.requests).toHaveLength(0)
  })

  it('cancels what was waiting on an environment when the environment is deleted', async () => {
    const hook = await seedWebhook(app, {
      projectId: project.id,
      // Not subscribed to `environment.deleted`: the delete writes no row of
      // its own here, so what is left is only what it cancelled.
      events: ['content.published'],
      url: receiver.url,
    })
    const doomed = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'doomed', name: 'Doomed' })
      .expect(201)
    const id = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      envId: doomed.body.id as string,
      nextAttemptAt: now,
    })

    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${project.slug}/environments/doomed`)
      .set('Cookie', cookie)
      .expect(200)

    // Cancelled in the delete's own transaction, not hours later when the row
    // next came due.
    expect(await row(id)).toMatchObject({
      status: 'failed',
      attempts: 0,
      log: [],
      lastError: CANCELLED_ENVIRONMENT,
      nextAttemptAt: null,
      lockedUntil: null,
    })
    expect((await row(id))?.completedAt).not.toBeNull()
    await worker.runOnce()
    expect(receiver.requests.some((r) => r.headers['quillet-delivery'] === id)).toBe(false)
    expect(await row(id)).toMatchObject({ status: 'failed', attempts: 0 })
  })

  it('retires a row a crashed worker left on its last attempt, rather than sending a seventh', async () => {
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['content.published'],
      url: receiver.url,
    })
    const id = await seedDelivery(app, {
      subscriptionId: hook.id,
      projectId: project.id,
      nextAttemptAt: now,
    })
    await deliveries.updateOne(
      { _id: id },
      {
        $set: {
          status: 'delivering',
          attempts: 6,
          lockedUntil: new Date(now.getTime() - 1),
          lastAttemptAt: now,
        },
      },
    )
    expect(await worker.runOnce()).toBe(1)
    expect(await row(id)).toMatchObject({
      status: 'failed',
      attempts: 6,
      nextAttemptAt: null,
      lockedUntil: null,
    })
    expect((await row(id))?.completedAt).toEqual(now)
    expect(receiver.requests).toHaveLength(0)
  })
})

describe('the per-subscription cap', () => {
  it('defers, rather than sends, past it — and a deferral is not an attempt', async () => {
    const capped = await withTestApp({ env: { WEBHOOK_RATE_LIMIT: '2' } })
    const local = await startReceiver()
    try {
      const cappedNow = new Date()
      jest.spyOn(capped.app.get(Clock), 'now').mockImplementation(() => cappedNow)
      const owner = await registerAndLogin(capped.app)
      const projectId = (await createProject(capped.app, owner.cookie)).id
      const hook = await seedWebhook(capped.app, {
        projectId,
        events: ['content.published'],
        url: local.url,
      })
      const ids = await Promise.all(
        [1, 2, 3].map(() =>
          seedDelivery(capped.app, {
            subscriptionId: hook.id,
            projectId,
            nextAttemptAt: cappedNow,
          }),
        ),
      )
      expect(await capped.app.get(WebhookWorker).runOnce()).toBe(2)
      expect(local.requests).toHaveLength(2)
      const model = capped.app.get<Model<WebhookDeliveryDocument>>(
        getModelToken(WebhookDelivery.name),
      )
      const rows = await Promise.all(ids.map((id) => model.findById(id).lean().exec()))
      const deferred = rows.filter((r) => r?.status === 'pending')
      expect(deferred).toHaveLength(1)
      // Nothing counted, nothing logged, due at the end of the window.
      expect(deferred[0]).toMatchObject({ attempts: 0, log: [], lastError: null })
      expect(deferred[0]?.nextAttemptAt?.getTime()).toBeGreaterThan(cappedNow.getTime())
      expect(deferred[0]?.nextAttemptAt?.getTime()).toBeLessThanOrEqual(
        cappedNow.getTime() + 60_000,
      )
    } finally {
      jest.restoreAllMocks()
      await local.close()
      await capped.close()
    }
  })
})

/**
 * Shutdown, which is not "finish the backlog": a pass that `stop()` interrupts
 * claims nothing further and the rows it never touched are the next leader's.
 * Its own app because `stop()` is one-way — a worker that has been stopped
 * claims nothing again until it is started.
 */
describe('stopping the worker mid-pass', () => {
  it('leaves the rows it had not claimed pending, and finishes the one in flight', async () => {
    const stopping = await withTestApp()
    const local = await startReceiver()
    try {
      const at = new Date()
      jest.spyOn(stopping.app.get(Clock), 'now').mockImplementation(() => at)
      const owner = await registerAndLogin(stopping.app)
      const projectId = (await createProject(stopping.app, owner.cookie)).id
      const hook = await seedWebhook(stopping.app, {
        projectId,
        events: ['content.published'],
        url: local.url,
      })
      // Held, so the attempt that was claimed is demonstrably still in flight
      // when the pass decides whether to claim another.
      local.answer({ status: 204, stallMs: 20 })
      const ids = await Promise.all(
        [1, 2, 3].map(() =>
          seedDelivery(stopping.app, { subscriptionId: hook.id, projectId, nextAttemptAt: at }),
        ),
      )
      const worker = stopping.app.get(WebhookWorker)
      const runner = stopping.app.get(DeliveryRunner)
      const attempt = runner.run.bind(runner)
      // The shutdown lands between the first claim and the second — where the
      // flag has to bite — rather than at whatever moment a timer would pick.
      jest.spyOn(runner, 'run').mockImplementation((row) => {
        void worker.stop()
        return attempt(row)
      })

      expect(await worker.runOnce()).toBe(1)
      const model = stopping.app.get<Model<WebhookDeliveryDocument>>(
        getModelToken(WebhookDelivery.name),
      )
      const rows = await Promise.all(ids.map((id) => model.findById(id).lean().exec()))
      expect(local.requests.length).toBeLessThanOrEqual(CONCURRENCY)
      expect(local.requests).toHaveLength(1)
      // The one it claimed ran to completion; the rest were never touched.
      expect(rows.filter((r) => r?.status === 'delivered')).toHaveLength(1)
      const untouched = rows.filter((r) => r?.status === 'pending')
      expect(untouched).toHaveLength(2)
      expect(untouched.map((r) => r?.attempts)).toEqual([0, 0])
      expect(untouched.map((r) => r?.log.length)).toEqual([0, 0])
      expect(untouched.map((r) => r?.nextAttemptAt)).toEqual([at, at])
    } finally {
      jest.restoreAllMocks()
      await local.close()
      await stopping.close()
    }
  })
})
