import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { CANCELLED_PAUSED, PAUSE_AFTER, pausedReason } from '../src/webhooks/runner'
import {
  WebhookDelivery,
  type WebhookDeliveryDocument,
} from '../src/webhooks/schemas/webhook-delivery.schema'
import {
  WebhookSubscription,
  type WebhookSubscriptionDocument,
} from '../src/webhooks/schemas/webhook-subscription.schema'
import { WebhookWorker } from '../src/webhooks/worker'
import { createProject, registerAndLogin, seedDelivery, seedWebhook } from './helpers/factory'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

describe('the pause', () => {
  let harness: TestApp
  let worker: WebhookWorker
  let receiver: Receiver
  let subscriptions: Model<WebhookSubscriptionDocument>
  let deliveries: Model<WebhookDeliveryDocument>
  /** A real project: the envelope carries its slug, so a fabricated id would cancel every row. */
  let projectId: string
  let hook: string

  const subscription = () => subscriptions.findById(hook).lean().exec()
  const seed = (count: number, extra: { nextAttemptAt?: Date; event?: string } = {}) =>
    Promise.all(
      Array.from({ length: count }, () =>
        seedDelivery(harness.app, { subscriptionId: hook, projectId, ...extra }),
      ),
    )

  beforeAll(async () => {
    harness = await withTestApp()
    worker = harness.app.get(WebhookWorker)
    subscriptions = harness.app.get(getModelToken(WebhookSubscription.name))
    deliveries = harness.app.get(getModelToken(WebhookDelivery.name))
    receiver = await startReceiver()
    const owner = await registerAndLogin(harness.app)
    projectId = (await createProject(harness.app, owner.cookie)).id
    hook = (
      await seedWebhook(harness.app, {
        projectId,
        events: ['content.published'],
        url: receiver.url,
      })
    ).id
  }, 60_000)
  afterAll(async () => {
    await receiver.close()
    await harness?.close()
  })

  it('counts failed attempts across deliveries, and a success resets the count', async () => {
    receiver.answer({ status: 503 })
    await seed(PAUSE_AFTER - 1)
    expect(await worker.runOnce()).toBe(PAUSE_AFTER - 1)
    expect(await subscription()).toMatchObject({
      active: true,
      consecutiveFailures: PAUSE_AFTER - 1,
      lastStatus: 'failed',
      lastCode: 503,
    })

    receiver.answer({ status: 204 })
    await seed(1)
    expect(await worker.runOnce()).toBe(1)
    expect(await subscription()).toMatchObject({
      active: true,
      consecutiveFailures: 0,
      lastStatus: 'delivered',
      lastCode: 204,
      pausedAt: null,
    })
  })

  it('pauses at twenty, with the reason, and cancels every waiting row', async () => {
    receiver.answer({ status: 503 })
    // Three rows that are not due: the pause has to cancel them without ever attempting them.
    const later = await seed(3, { nextAttemptAt: new Date(Date.now() + 3_600_000) })
    await seed(PAUSE_AFTER)
    await worker.runOnce()

    const paused = await subscription()
    expect(paused).toMatchObject({
      active: false,
      pausedReason: pausedReason('The endpoint answered 503.'),
    })
    expect(paused?.pausedReason).toBe(
      'Paused after 20 consecutive failed deliveries; the last was: The endpoint answered 503.',
    )
    expect(paused?.pausedAt).toBeInstanceOf(Date)
    expect(paused?.consecutiveFailures).toBeGreaterThanOrEqual(PAUSE_AFTER)

    const rows = await deliveries.find({ subscriptionId: hook }).lean().exec()
    expect(
      rows.filter((row) => row.status === 'pending' || row.status === 'delivering'),
    ).toHaveLength(0)
    for (const id of later) {
      expect(await deliveries.findById(id).lean().exec()).toMatchObject({
        status: 'failed',
        lastError: CANCELLED_PAUSED,
        attempts: 0,
        nextAttemptAt: null,
      })
    }
    // And nothing more is attempted for a paused subscription.
    const before = receiver.requests.length
    await seed(1)
    await worker.runOnce()
    expect(receiver.requests.length).toBe(before)
    expect(
      await deliveries
        .findOne({ subscriptionId: hook, attempts: 1, lastError: CANCELLED_PAUSED })
        .lean()
        .exec(),
    ).not.toBeNull()
  })

  it('pauses a counter that was already past twenty rather than only on it', async () => {
    // An owner who resumed without clearing the count, or a row written before
    // the `>=`: the twenty-first failure has to pause it like the twentieth.
    await subscriptions.updateOne(
      { _id: hook },
      { $set: { active: true, pausedAt: null, pausedReason: null, consecutiveFailures: 25 } },
    )
    receiver.answer({ status: 503 })
    await seed(1)
    await worker.runOnce()
    const paused = await subscription()
    expect(paused).toMatchObject({
      active: false,
      consecutiveFailures: 26,
      pausedReason: pausedReason('The endpoint answered 503.'),
    })
    expect(paused?.pausedAt).toBeInstanceOf(Date)
  })

  it('never counts a ping', async () => {
    await subscriptions.updateOne(
      { _id: hook },
      { $set: { active: true, pausedAt: null, pausedReason: null, consecutiveFailures: 0 } },
    )
    receiver.answer({ status: 503 })
    await seed(1, { event: 'ping' })
    await worker.runOnce()
    expect(await subscription()).toMatchObject({
      active: true,
      consecutiveFailures: 0,
      lastStatus: 'failed',
      lastCode: 503,
    })
  })
})
