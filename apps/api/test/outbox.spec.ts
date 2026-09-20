import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { matchingSubscriptions, WebhooksOutbox } from '../src/webhooks/outbox'
import {
  WebhookDelivery,
  type WebhookDeliveryDocument,
} from '../src/webhooks/schemas/webhook-delivery.schema'
import { SecretBox } from '../src/webhooks/secret-box'
import { seedWebhook } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** The subset of a subscription the matcher reads. */
const sub = (events: string[], envIds: string[] | null, active = true) => ({
  _id: new Types.ObjectId(),
  events,
  envIds: envIds === null ? null : envIds.map((id) => new Types.ObjectId(id)),
  active,
})

describe('matchingSubscriptions', () => {
  const main = new Types.ObjectId().toString()
  const staging = new Types.ObjectId().toString()

  it('matches on the event, and on the environment when the subscription filters', () => {
    const all = sub(['content.published'], null)
    const mainOnly = sub(['content.published'], [main])
    const stagingOnly = sub(['content.published'], [staging])
    const other = sub(['content.deleted'], null)
    const off = sub(['content.published'], null, false)
    const matched = matchingSubscriptions(
      [all, mainOnly, stagingOnly, other, off],
      'content.published',
      new Types.ObjectId(main),
    )
    expect(matched.map((s) => s._id)).toEqual([all._id, mainOnly._id])
  })

  it('sends a project-wide event to every subscription that lists it, whatever its filter', () => {
    const mainOnly = sub(['asset.created'], [main])
    const none = sub(['asset.created'], null)
    const other = sub(['content.published'], [main])
    const matched = matchingSubscriptions([mainOnly, none, other], 'asset.created', null)
    expect(matched.map((s) => s._id)).toEqual([mainOnly._id, none._id])
  })
})

describe('WebhooksOutbox', () => {
  let harness: TestApp
  let outbox: WebhooksOutbox
  let deliveries: Model<WebhookDeliveryDocument>

  beforeAll(async () => {
    harness = await withTestApp()
    outbox = harness.app.get(WebhooksOutbox)
    deliveries = harness.app.get(getModelToken(WebhookDelivery.name))
    expect(harness.app.get(SecretBox)).toBeInstanceOf(SecretBox)
  }, 60_000)
  afterAll(async () => {
    await harness?.close()
  })

  it('writes one pending row per matching subscription, inside the caller’s session, and none otherwise', async () => {
    const projectId = new Types.ObjectId()
    const envId = new Types.ObjectId()
    const occurredAt = new Date('2026-09-12T09:14:05.000Z')
    // Twenty subscriptions is the cap, and therefore the whole fan-out.
    for (let i = 0; i < 20; i++) {
      await seedWebhook(harness.app, {
        projectId,
        events: ['content.published'],
        envIds: i % 2 ? [envId] : null,
      })
    }
    await seedWebhook(harness.app, {
      projectId,
      events: ['content.published'],
      envIds: [new Types.ObjectId()],
    })
    await seedWebhook(harness.app, { projectId, events: ['content.deleted'], envIds: null })
    await seedWebhook(harness.app, {
      projectId,
      events: ['content.published'],
      envIds: null,
      active: false,
    })

    const connection = deliveries.db
    const session = await connection.startSession()
    let written = 0
    try {
      await session.withTransaction(async () => {
        written = await outbox.enqueue(session, {
          projectId,
          envId,
          type: 'content.published',
          occurredAt,
          data: { items: [{ key: 'landing/hero', locale: 'en', version: 7 }] },
        })
      })
    } finally {
      await session.endSession()
    }
    expect(written).toBe(20)

    const rows = await deliveries.find({ projectId }).lean().exec()
    expect(rows).toHaveLength(20)
    for (const row of rows) {
      expect(row).toMatchObject({
        event: 'content.published',
        status: 'pending',
        attempts: 0,
        maxAttempts: 6,
        nextAttemptAt: occurredAt,
        createdAt: occurredAt,
        lockedUntil: null,
        redeliveredFrom: null,
        payload: {
          occurredAt,
          data: { items: [{ key: 'landing/hero', locale: 'en', version: 7 }] },
        },
      })
      expect(row._id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    }

    // No match, no write: the same project, an event nobody listed.
    const session2 = await connection.startSession()
    try {
      await session2.withTransaction(async () => {
        written = await outbox.enqueue(session2, {
          projectId,
          envId,
          type: 'schema.published',
          occurredAt,
          data: { items: [] },
        })
      })
    } finally {
      await session2.endSession()
    }
    expect(written).toBe(0)
    expect(await deliveries.countDocuments({ projectId })).toBe(20)
  })

  it('writes nothing when the transaction aborts', async () => {
    const projectId = new Types.ObjectId()
    await seedWebhook(harness.app, { projectId, events: ['content.published'], envIds: null })
    const session = await deliveries.db.startSession()
    await expect(
      session.withTransaction(async () => {
        await outbox.enqueue(session, {
          projectId,
          envId: null,
          type: 'content.published',
          occurredAt: new Date(),
          data: { items: [] },
        })
        throw new Error('the publish was refused')
      }),
    ).rejects.toThrow('the publish was refused')
    await session.endSession()
    expect(await deliveries.countDocuments({ projectId })).toBe(0)
  })
})
