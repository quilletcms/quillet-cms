import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import {
  WebhookDelivery,
  type WebhookDeliveryDocument,
} from '../src/webhooks/schemas/webhook-delivery.schema'
import {
  createProject,
  docs,
  registerAndLogin,
  seedWebhook,
  sync,
  type DocumentsClient,
  type TestProject,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * Every producer of §5, proved by the rows it leaves behind. Nothing is
 * delivered here — the loop is off and `runOnce` is never called — so what is
 * asserted is exactly the outbox write and its transaction.
 */
describe('the webhook outbox', () => {
  let harness: TestApp
  let app: INestApplication
  let cookie: string[]
  let project: TestProject
  let prodId: string
  let content: DocumentsClient
  let deliveries: Model<WebhookDeliveryDocument>
  /** Subscribed to everything on `prod`, and to everything on a `staging` nobody publishes to. */
  let onProd: string
  let onStaging: string

  const rowsFor = (subscriptionId: string, event?: string) =>
    deliveries
      .find({ subscriptionId, ...(event ? { event } : {}) })
      .sort({ _id: 1 })
      .lean()
      .exec()

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    deliveries = app.get(getModelToken(WebhookDelivery.name))
    cookie = (await registerAndLogin(app)).cookie
    project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    const environments = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
    prodId = (environments.body as { id: string; key: string }[]).find((e) => e.key === 'prod')!.id
    const staging = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    const every = [
      'content.published',
      'content.unpublished',
      'content.deleted',
      'schema.published',
      'environment.created',
    ]
    onProd = (await seedWebhook(app, { projectId: project.id, events: every, envIds: [prodId] })).id
    onStaging = (
      await seedWebhook(app, { projectId: project.id, events: every, envIds: [staging.body.id] })
    ).id
    content = docs(app, cookie, project.slug, 'prod')
  }, 60_000)

  afterAll(async () => {
    await harness?.close()
  })

  it('writes one content.published row per batch, items in request order, and none for another environment', async () => {
    for (const key of ['landing/a', 'landing/b', 'landing/c']) {
      await content.put(key, 'en-US', { type: 'json', content: { key } }).expect(200)
    }
    const published = await content
      .publish([{ key: 'landing/c' }, { key: 'landing/a' }, { key: 'landing/b' }])
      .expect(200)
    expect(published.body.results).toHaveLength(3)

    const rows = await rowsFor(onProd, 'content.published')
    expect(rows).toHaveLength(1)
    expect(rows[0].payload.data).toEqual({
      items: [
        { key: 'landing/c', locale: 'en-US', version: 1 },
        { key: 'landing/a', locale: 'en-US', version: 1 },
        { key: 'landing/b', locale: 'en-US', version: 1 },
      ],
    })
    expect(rows[0].envId?.toString()).toBe(prodId)
    expect(await rowsFor(onStaging)).toHaveLength(0)
  })

  it('writes nothing for a batch that changed nothing, and nothing for a batch the API refused', async () => {
    const before = (await rowsFor(onProd)).length
    await content.publish([{ key: 'landing/a' }]).expect(200) // unchanged
    await content.publish([{ key: 'landing/a' }, { key: 'landing/no-such-key' }]).expect(422)
    expect((await rowsFor(onProd)).length).toBe(before)
  })

  it('writes one content.unpublished row naming the version that was served', async () => {
    await content.unpublish([{ key: 'landing/a' }, { key: 'landing/b' }]).expect(200)
    const rows = await rowsFor(onProd, 'content.unpublished')
    expect(rows).toHaveLength(1)
    expect(rows[0].payload.data).toEqual({
      items: [
        { key: 'landing/a', locale: 'en-US', version: 1 },
        { key: 'landing/b', locale: 'en-US', version: 1 },
      ],
    })
  })

  it('writes one content.deleted row for a DELETE, saying whether the key was live', async () => {
    await content.del('landing/c', 'en-US').expect(204) // still published
    await content.del('landing/a', 'en-US').expect(204) // unpublished above
    const rows = await rowsFor(onProd, 'content.deleted')
    expect(rows.map((row) => row.payload.data)).toEqual([
      { items: [{ key: 'landing/c', locale: 'en-US', wasPublished: true }] },
      { items: [{ key: 'landing/a', locale: 'en-US', wasPublished: false }] },
    ])
  })

  it('writes one content.deleted row per sync/bulk push, every deletion in it', async () => {
    const syncing = sync(app, cookie, project.slug, 'prod')
    await syncing
      .bulk({
        documents: [
          { key: 'docs/x', locale: 'en-US', type: 'md', content: '# x' },
          { key: 'docs/y', locale: 'en-US', type: 'md', content: '# y' },
        ],
      })
      .expect(200)
    const before = (await rowsFor(onProd, 'content.deleted')).length
    await syncing
      .bulk({
        deletions: [
          { key: 'docs/x', locale: 'en-US' },
          { key: 'docs/y', locale: 'en-US' },
          { key: 'docs/never', locale: 'en-US' },
        ],
      })
      .expect(200)
    const rows = await rowsFor(onProd, 'content.deleted')
    expect(rows).toHaveLength(before + 1)
    // Only what was actually removed: `docs/never` was a `not-found` line.
    expect(rows.at(-1)?.payload.data).toEqual({
      items: [
        { key: 'docs/x', locale: 'en-US', wasPublished: false },
        { key: 'docs/y', locale: 'en-US', wasPublished: false },
      ],
    })
  })

  it('writes a content.published row with one item when a write revives a published document', async () => {
    await content.put('landing/z', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
    await content.publish([{ key: 'landing/z' }]).expect(200)
    await content.del('landing/z', 'en-US').expect(204)
    const before = (await rowsFor(onProd, 'content.published')).length
    // The same body: no version appended, and the key is live again.
    await content.put('landing/z', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
    const rows = await rowsFor(onProd, 'content.published')
    expect(rows).toHaveLength(before + 1)
    expect(rows.at(-1)?.payload.data).toEqual({
      items: [{ key: 'landing/z', locale: 'en-US', version: 1 }],
    })
  })

  it('writes one content.published row for every revive of a sync/bulk push', async () => {
    const syncing = sync(app, cookie, project.slug, 'prod')
    const body = (key: string) => ({ key, locale: 'en-US', type: 'md', content: `# ${key}` })
    await syncing.bulk({ documents: [body('docs/r1'), body('docs/r2')] }).expect(200)
    await content.publish([{ key: 'docs/r1' }, { key: 'docs/r2' }]).expect(200)
    await content.del('docs/r1', 'en-US').expect(204)
    await content.del('docs/r2', 'en-US').expect(204)

    const before = (await rowsFor(onProd, 'content.published')).length
    // The same bodies: nothing is appended, and both keys are live again.
    await syncing.bulk({ documents: [body('docs/r1'), body('docs/r2')] }).expect(200)
    const rows = await rowsFor(onProd, 'content.published')
    // One delivery for the push, not one per key.
    expect(rows).toHaveLength(before + 1)
    expect(rows.at(-1)?.payload.data).toEqual({
      items: [
        { key: 'docs/r1', locale: 'en-US', version: 1 },
        { key: 'docs/r2', locale: 'en-US', version: 1 },
      ],
    })
  })

  it('writes one schema.published row for the schemas of a publish batch', async () => {
    await content
      .put('_schemas/hero', 'en-US', { type: 'json', content: { type: 'object' } })
      .expect(200)
    await content
      .put('_schemas/page', 'en-US', { type: 'json', content: { type: 'object' } })
      .expect(200)
    await content.publish([{ key: '_schemas/hero' }, { key: '_schemas/page' }]).expect(200)
    let rows = await rowsFor(onProd, 'schema.published')
    expect(rows).toHaveLength(1)
    expect(rows[0].payload.data).toEqual({
      items: [
        { name: 'hero', version: 1 },
        { name: 'page', version: 1 },
      ],
    })

    await content.unpublish([{ key: '_schemas/page' }]).expect(200)
    rows = await rowsFor(onProd, 'schema.published')
    expect(rows).toHaveLength(2)
    expect(rows[1].payload.data).toEqual({ items: [{ name: 'page', version: null }] })
  })

  it('writes an environment.created row, for the environment it created', async () => {
    const everywhere = await seedWebhook(app, {
      projectId: project.id,
      events: ['environment.created'],
      envIds: null,
    })
    const created = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'preview', name: 'Preview' })
      .expect(201)
    const rows = await rowsFor(everywhere.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      event: 'environment.created',
      payload: { data: { environment: { key: 'preview', name: 'Preview' } } },
    })
    expect(rows[0].envId?.toString()).toBe(created.body.id)
    // A duplicate key aborts the transaction and its row with it.
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'preview', name: 'Again' })
      .expect(422)
    expect(await rowsFor(everywhere.id)).toHaveLength(1)
  })

  /**
   * The route the spec called reserved. It exists, so the event is raised —
   * inside `EnvironmentDeletionService.remove`'s transaction, like every other
   * producer, and refused along with it when the default is the target.
   */
  it('writes an environment.deleted row, and none for a delete the API refused', async () => {
    const hook = await seedWebhook(app, {
      projectId: project.id,
      events: ['environment.deleted'],
      envIds: null,
    })
    const doomed = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'doomed', name: 'Doomed' })
      .expect(201)
    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${project.slug}/environments/doomed`)
      .set('Cookie', cookie)
      .expect(200)
    const rows = await rowsFor(hook.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      event: 'environment.deleted',
      payload: { data: { environment: { key: 'doomed' } } },
    })
    expect(rows[0].envId?.toString()).toBe(doomed.body.id)
    // The default cannot go, and the refusal leaves no row.
    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${project.slug}/environments/prod`)
      .set('Cookie', cookie)
      .expect(422)
    expect(await rowsFor(hook.id)).toHaveLength(1)
  })

  it('shares one occurredAt across a batch, and it is the transaction’s instant', async () => {
    await content.put('landing/t1', 'en-US', { type: 'json', content: {} }).expect(200)
    await content.put('landing/t2', 'en-US', { type: 'json', content: {} }).expect(200)
    const published = await content
      .publish([{ key: 'landing/t1' }, { key: 'landing/t2' }])
      .expect(200)
    const row = (await rowsFor(onProd, 'content.published')).at(-1)!
    expect(row.payload.occurredAt.toISOString()).toBe(published.body.results[0].publishedAt)
    expect(row.nextAttemptAt).toEqual(row.payload.occurredAt)
  })

  // A lake is a document (design §10): no lake code, the document events.
  // Last in the file: the DELETE test above asserts every content.deleted row there is.
  it('writes content.published and content.deleted rows for a data lake like any document', async () => {
    const naming = (key: string, rows: { payload: { data: unknown } }[]) =>
      rows.filter((row) =>
        (row.payload.data as { items: { key: string }[] }).items.some((i) => i.key === key),
      )
    await content
      .put('_lakes/buttons', 'en-US', { type: 'json', content: { ok: { $ref: 'common/done' } } })
      .expect(200)
    await content.publish([{ key: '_lakes/buttons', locale: 'en-US' }]).expect(200)
    await content.del('_lakes/buttons', 'en-US').expect(204)

    const published = naming('_lakes/buttons', await rowsFor(onProd, 'content.published'))
    expect(published.map((row) => row.payload.data)).toEqual([
      { items: [{ key: '_lakes/buttons', locale: 'en-US', version: 1 }] },
    ])
    const deleted = naming('_lakes/buttons', await rowsFor(onProd, 'content.deleted'))
    expect(deleted.map((row) => row.payload.data)).toEqual([
      { items: [{ key: '_lakes/buttons', locale: 'en-US', wasPublished: true }] },
    ])
  })
})
