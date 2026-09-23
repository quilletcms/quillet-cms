import type { INestApplication } from '@nestjs/common'
import { getConnectionToken, getModelToken } from '@nestjs/mongoose'
import { Types, type Connection, type Model } from 'mongoose'
import request from 'supertest'
import {
  WebhookDelivery,
  type WebhookDeliveryDocument,
} from '../src/webhooks/schemas/webhook-delivery.schema'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  promotion,
  putDocument,
  registerAndLogin,
  seedWebhook,
  type DeliveryClient,
  type DocumentsClient,
  type PromotionClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** `prod` and `staging`, with `staging` holding two keys `prod` has never had. */
type Seeded = {
  cookie: string[]
  slug: string
  projectId: string
  /** The owner's promotion client, addressed at `prod`. */
  client: PromotionClient
  /** The owner's content client for `prod`. */
  target: DocumentsClient
  /** `prod`'s public API, as a delivery key. */
  d: DeliveryClient
}

describe('promote with publish', () => {
  let harness: TestApp
  let app: INestApplication
  let connection: Connection

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    connection = app.get<Connection>(getConnectionToken())
  }, 60_000)
  afterAll(async () => {
    await harness?.close()
  })

  /**
   * A fresh owner per call, as `promote`'s own suite does it: the promotion
   * budget is per actor (§10), so a suite of promotions does not have to count
   * them.
   */
  async function seed(): Promise<Seeded> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    const slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    await putDocument(app, cookie, slug, 'staging', 'landing/hero', undefined, {
      type: 'json',
      content: { headline: 'Next' },
    }).expect(200)
    await putDocument(app, cookie, slug, 'staging', 'landing/spring', undefined, {
      type: 'json',
      content: { headline: 'Spring' },
    }).expect(200)

    const key = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })

    return {
      cookie,
      slug,
      projectId: project.id,
      client: promotion(app, cookie, slug, 'prod'),
      target: docs(app, cookie, slug, 'prod'),
      d: delivery(app, slug, 'prod', basicAuth(key.keyId, key.secret)),
    }
  }

  it('makes every promoted head live at one instant', async () => {
    const fx = await seed()
    const applied = await fx.client
      .promote({
        from: 'staging',
        publish: true,
        entries: [{ key: 'landing/hero' }, { key: 'landing/spring' }],
      })
      .expect(200)

    expect(
      applied.body.results.map((result: { publishStatus: string }) => result.publishStatus),
    ).toEqual(['published', 'published'])

    const versions = await fx.target.versions('landing/hero').expect(200)
    const other = await fx.target.versions('landing/spring').expect(200)
    // A release is one instant on the target's timeline (§2), so the two
    // publishedAt values are equal to the millisecond.
    expect(versions.body.items[0].publishedAt).toBe(other.body.items[0].publishedAt)
    expect(versions.body.items[0].publishedAt).not.toBeNull()

    // And delivery serves it — the cache was invalidated by PUBLISH_CHANGED.
    const served = await fx.d.content('landing/hero').expect(200)
    expect(served.body.content).toEqual({ headline: 'Next' })
  })

  it('answers unchanged for a head that was already live', async () => {
    const fx = await seed()
    await fx.client
      .promote({ from: 'staging', publish: true, entries: [{ key: 'landing/hero' }] })
      .expect(200)

    const again = await fx.client
      .promote({ from: 'staging', publish: true, entries: [{ key: 'landing/hero' }] })
      .expect(200)
    // Somebody promoted yesterday, forgot to publish, and is now told the
    // truth rather than an error.
    expect(again.body.results[0]).toMatchObject({ status: 'unchanged', publishStatus: 'unchanged' })
  })

  it('publishes an entry the write left unchanged but never made live', async () => {
    const fx = await seed()
    // The promotion somebody ran yesterday and forgot to publish.
    await fx.client.promote({ from: 'staging', entries: [{ key: 'landing/hero' }] }).expect(200)

    const applied = await fx.client
      .promote({ from: 'staging', publish: true, entries: [{ key: 'landing/hero' }] })
      .expect(200)
    expect(applied.body.results[0]).toMatchObject({
      status: 'unchanged',
      publishStatus: 'published',
    })
    expect((await fx.d.content('landing/hero').expect(200)).body.content).toEqual({
      headline: 'Next',
    })
  })

  it('refuses the whole call when a document does not fit the target’s published schema', async () => {
    const fx = await seed()
    // A schema published in prod that the staging body does not satisfy…
    await fx.target
      .put('_schemas/hero', undefined, {
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string' }, subtitle: { type: 'string' } },
          required: ['headline', 'subtitle'],
        },
      })
      .expect(200)
    await fx.target.publish([{ key: '_schemas/hero' }]).expect(200)
    // …and a *draft* of it that the body does satisfy, so the only check that
    // can refuse this promotion is the publish's own, against what is live.
    await fx.target
      .put('_schemas/hero', undefined, {
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string' }, subtitle: { type: 'string' } },
          required: ['headline'],
        },
      })
      .expect(200)
    await fx.target
      .put('landing/_index', undefined, { type: 'json', content: { defaultSchema: 'hero' } })
      .expect(200)

    const refused = await fx.client
      .promote({ from: 'staging', publish: true, entries: [{ key: 'landing/hero' }] })
      .expect(422)
    expect(refused.body.message).toBe('Could not promote.')
    expect(Object.keys(refused.body.fields)[0]).toMatch(/^entries\.0\./)

    // Nothing was applied — not even the draft.
    await fx.target.get('landing/hero').expect(404)

    // The same promotion without `publish` writes the draft the target's own
    // draft schema accepts: the publish is the only thing that was refused.
    await fx.client.promote({ from: 'staging', entries: [{ key: 'landing/hero' }] }).expect(200)
    await fx.target.get('landing/hero').expect(200)
  })

  it('refuses a key that holds content:write but not content:publish', async () => {
    const fx = await seed()
    const writer = await createKey(app, fx.cookie, fx.slug, { scopes: ['content:write'] })
    const auth = basicAuth(writer.keyId, writer.secret)
    const refused = await promotion(app, auth, fx.slug, 'prod')
      .promote({ from: 'staging', publish: true, entries: [{ key: 'landing/hero' }] })
      .expect(403)
    expect(refused.body).toMatchObject({
      error: 'forbidden',
      message: 'This needs the content:publish scope.',
    })
    // Refused before anything was read, so not even the draft was written.
    await fx.target.get('landing/hero').expect(404)

    // …and the same key may promote drafts.
    await promotion(app, auth, fx.slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)
  })

  it('counts what it published in the record', async () => {
    const fx = await seed()
    const applied = await fx.client
      .promote({
        from: 'staging',
        publish: true,
        entries: [{ key: 'landing/hero' }, { key: 'landing/spring' }],
      })
      .expect(200)

    // Through the collection rather than `GET …/promotions`, which is Task 6's
    // route: the record is written here, so it is proved here.
    const record = await connection
      .collection('promotions')
      .findOne({ _id: new Types.ObjectId(applied.body.promotion) })
    expect(record?.publish).toBe(true)
    expect(record?.counts).toMatchObject({ created: 2, published: 2 })
    expect((record?.entries as { published: boolean }[]).every((entry) => entry.published)).toBe(
      true,
    )
  })

  it('merges the revived and the published into one content.published row (R1)', async () => {
    const fx = await seed()
    const environments = await request(app.getHttpServer())
      .get(`/api/v1/projects/${fx.slug}/environments`)
      .set('Cookie', fx.cookie)
      .expect(200)
    const prodId = (environments.body as { id: string; key: string }[]).find(
      (env) => env.key === 'prod',
    )!.id
    const hook = await seedWebhook(app, {
      projectId: fx.projectId,
      events: ['content.published', 'schema.published'],
      envIds: [prodId],
    })
    const deliveries = app.get<Model<WebhookDeliveryDocument>>(getModelToken(WebhookDelivery.name))

    // A key the target published and then deleted: promoting it back revives it.
    await fx.target
      .put('landing/revive', undefined, { type: 'json', content: { headline: 'Back' } })
      .expect(200)
    await fx.target.publish([{ key: 'landing/revive' }]).expect(200)
    await fx.target.del('landing/revive').expect(204)
    await putDocument(app, fx.cookie, fx.slug, 'staging', 'landing/revive', undefined, {
      type: 'json',
      content: { headline: 'Back again' },
    }).expect(200)
    // A schema, so the promotion also owes a `schema.published` row.
    await putDocument(app, fx.cookie, fx.slug, 'staging', '_schemas/note', undefined, {
      type: 'json',
      content: { type: 'object', properties: { body: { type: 'string' } } },
    }).expect(200)

    const before = await deliveries.countDocuments({ subscriptionId: hook.id })
    await fx.client
      .promote({
        from: 'staging',
        publish: true,
        entries: [{ key: 'landing/revive' }, { key: '_schemas/note' }],
      })
      .expect(200)

    const rows = await deliveries.find({ subscriptionId: hook.id }).sort({ _id: 1 }).lean().exec()
    expect(rows.length).toBe(before + 2)
    const published = rows.filter((row) => row.event === 'content.published').at(-1)
    const schema = rows.filter((row) => row.event === 'schema.published').at(-1)
    // One row, in request order, and `landing/revive` once: the version the
    // revive put back was live for no part of this transaction.
    expect(published?.payload.data).toEqual({
      items: [
        { key: 'landing/revive', locale: 'en-US', version: 2 },
        { key: '_schemas/note', locale: 'en-US', version: 1 },
      ],
    })
    expect(schema?.payload.data).toEqual({ items: [{ name: 'note', version: 1 }] })
  })
})
