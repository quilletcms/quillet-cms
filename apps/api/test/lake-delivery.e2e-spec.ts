import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { DeliveryCacheService } from '../src/delivery/delivery-cache.service'
import { LAKE_ONLY_PUBLISHED } from '../src/delivery/inputs'
import { contentHash } from '../src/documents/content-hash'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  seedDocument,
  type DeliveryClient,
  type DocumentsClient,
} from './helpers/factory'
import { seedAccessProject, type AccessFixture } from './helpers/access'
import {
  CHECKOUT_ERRORS,
  seedLakeProject,
  seedPublishedTextCopies,
  type LakeFixture,
} from './helpers/lakes'
import { countQueries } from './helpers/queries'
import { withTestApp, type TestApp } from './setup'

/**
 * The `media` lake: one field filled from a json copy holding a private asset.
 * Returns the asset's id.
 */
async function seedMedia(
  app: INestApplication,
  cookie: string[],
  fx: LakeFixture,
): Promise<string> {
  const asset = await assets(app, cookie, fx.slug)
    .upload('wide.png', { visibility: 'private' })
    .expect(201)
  const id = asset.body.id as string
  await fx.api
    .put('copy/media', 'en-US', { type: 'json', content: { image: { $asset: id } } })
    .expect(200)
  await fx.api
    .put('_lakes/media', 'en-US', { type: 'json', content: { media: { $ref: 'copy/media' } } })
    .expect(200)
  await fx.api
    .publish([
      { key: 'copy/media', locale: 'en-US' },
      { key: '_lakes/media', locale: 'en-US' },
    ])
    .expect(200)
  return id
}

describe('GET /d/v1/:project/:env/lake/:name', () => {
  let harness: TestApp
  let app: INestApplication
  let cookie: string[]
  let slug: string
  let projectId: string
  let envId: string
  let api: DocumentsClient
  let d: DeliveryClient
  let fixture: LakeFixture

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    cookie = (await registerAndLogin(app)).cookie
    fixture = await seedLakeProject(app, cookie)
    slug = fixture.slug
    projectId = fixture.projectId
    envId = fixture.envId
    api = fixture.api
    d = fixture.d
  }, 60_000)

  afterAll(async () => {
    await harness?.close()
  })

  it('answers the design’s example in uk-UA', async () => {
    const res = await d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
    expect(res.body).toMatchObject({
      name: 'checkout-errors',
      locale: 'uk-UA',
      fields: { done: 'Готово', cardDeclined: 'Card declined', expired: null },
    })
    expect(Object.keys(res.body.fields)).toEqual(['done', 'cardDeclined', 'expired'])
    // A lake of one-segment paths is answered byte for byte as before nesting.
    expect(JSON.stringify(res.body.fields)).toBe(
      '{"done":"Готово","cardDeclined":"Card declined","expired":null}',
    )
    expect(res.body._meta.contentHash).toBe(
      contentHash({
        name: 'checkout-errors',
        locale: 'uk-UA',
        fields: { done: 'Готово', cardDeclined: 'Card declined', expired: null },
      }),
    )
    expect(res.body._meta.fields).toEqual({
      done: { key: 'common/done', locale: 'uk-UA', version: 1, fallbacks: [] },
      cardDeclined: {
        key: 'errors/card-declined',
        locale: 'en-US',
        version: 1,
        fallbacks: ['*'],
      },
      expired: { key: 'errors/expired', missing: true },
    })
    expect(res.body._meta).toMatchObject({ version: 1, assets: [] })
    expect(res.body._meta.contentHash).toMatch(/^[0-9a-f]{64}$/)
    expect(new Date(res.body._meta.publishedAt).toISOString()).toBe(res.body._meta.publishedAt)
  })

  it('defaults to the project’s default locale', async () => {
    const res = await d.lake('checkout-errors').expect(200)
    expect(res.body.locale).toBe('en-US')
    expect(res.body.fields.done).toBe('Done')
    expect(res.body._meta.fields.done).toEqual({
      key: 'common/done',
      locale: 'en-US',
      version: 1,
      fallbacks: [],
    })
  })

  it('answers null, missing, for a copy only drafted and one published in another locale only', async () => {
    await api.put('drafts/only', 'en-US', { type: 'text', content: 'Not yet' }).expect(200)
    await api.put('german/only', 'de-DE', { type: 'text', content: 'Nur hier' }).expect(200)
    await api.publish([{ key: 'german/only', locale: 'de-DE' }]).expect(200)
    await api
      .put('_lakes/sparse', 'en-US', {
        type: 'json',
        content: { draft: { $ref: 'drafts/only' }, german: { $ref: 'german/only' } },
      })
      .expect(200)
    await api.publish([{ key: '_lakes/sparse', locale: 'en-US' }]).expect(200)

    const res = await d.lake('sparse', { locale: 'uk-UA' }).expect(200)
    expect(res.body.fields).toEqual({ draft: null, german: null })
    expect(res.body._meta.fields).toEqual({
      draft: { key: 'drafts/only', missing: true },
      german: { key: 'german/only', missing: true },
    })
  })

  it('merges a json copy field by field, and fills two fields from one copy', async () => {
    const res = await d.lake('landing', { locale: 'uk-UA' }).expect(200)
    expect(res.body.fields.hero).toEqual({ title: 'Привіт', sub: 'Small' })
    expect(res.body.fields.again).toEqual(res.body.fields.hero)
    expect(res.body._meta.fields.hero).toEqual({
      key: 'copy/hero',
      locale: 'uk-UA',
      version: 1,
      fallbacks: ['sub'],
    })
    expect(res.body._meta.fields.again.key).toBe('copy/hero')
  })

  it('equals content/<key>?refs=0 for every field', async () => {
    for (const name of ['checkout-errors', 'landing']) {
      const lake = await d.lake(name, { locale: 'uk-UA' }).expect(200)
      for (const [field, meta] of Object.entries(
        lake.body._meta.fields as Record<string, { key: string; missing?: true }>,
      )) {
        const single = await d.content(meta.key, { locale: 'uk-UA', refs: 0 })
        if (meta.missing) {
          expect(single.status).toBe(404)
          expect(lake.body.fields[field]).toBeNull()
        } else {
          expect(single.status).toBe(200)
          expect(lake.body.fields[field]).toEqual(single.body.content)
        }
      }
    }
  })

  it('serves the published lake and published copies only, never a draft', async () => {
    await api.put('common/done', 'uk-UA', { type: 'text', content: 'Чернетка' }).expect(200)
    await api
      .put('_lakes/checkout-errors', 'en-US', {
        type: 'json',
        content: { done: { $ref: 'common/done' } },
      })
      .expect(200)
    const res = await d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
    expect(res.body.fields).toMatchObject({ done: 'Готово', cardDeclined: 'Card declined' })
  })

  it('answers 404 for an unknown, an unpublished and a malformed name', async () => {
    await d.lake('nope').expect(404)
    await api.put('_lakes/draft-only', 'en-US', { type: 'json', content: {} }).expect(200)
    await d.lake('draft-only').expect(404)
    for (const bad of ['Bad_Name', '_index', '.hidden']) await d.lake(bad).expect(404)
  })

  // The lake exists only in `staging`: a key for `prod` reads nothing of it,
  // neither at `prod`'s own address nor at `staging`'s.
  it('serves no lake of another environment to a key for this one', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    const staging = docs(app, cookie, slug, 'staging')
    await staging.put('elsewhere/done', 'en-US', { type: 'text', content: 'Staged' }).expect(200)
    await staging
      .put('_lakes/staged-only', 'en-US', {
        type: 'json',
        content: { done: { $ref: 'elsewhere/done' } },
      })
      .expect(200)
    await staging
      .publish([
        { key: 'elsewhere/done', locale: 'en-US' },
        { key: '_lakes/staged-only', locale: 'en-US' },
      ])
      .expect(200)
    // Served where it lives, so the refusals below are about the environment.
    const stagingKey = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'staging',
    })
    const served = await delivery(
      app,
      slug,
      'staging',
      basicAuth(stagingKey.keyId, stagingKey.secret),
    )
      .lake('staged-only')
      .expect(200)
    expect(served.body.fields.done).toBe('Staged')

    const own = await d.lake('staged-only').expect(404)
    expect(own.body).not.toHaveProperty('fields')
    const key = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    const theirs = await delivery(app, slug, 'staging', basicAuth(key.keyId, key.secret)).lake(
      'staged-only',
    )
    expect(theirs.status).toBe(403)
    expect(theirs.body).not.toHaveProperty('fields')
  })

  // The lake's cache entry is the one `content/_lakes/<name>?refs=0` would
  // have: filling it must not make that route serve it.
  it('is still not content once the lake route has filled the shared cache key', async () => {
    await d.lake('checkout-errors', { locale: 'en-US' }).expect(200)
    const key = app
      .get(DeliveryCacheService)
      .lakeKey(projectId, envId, 'checkout-errors', 'en-US', false)
    expect(await harness.redis.exists(key)).toBe(1)
    await d.content('_lakes/checkout-errors', { locale: 'en-US', refs: 0 }).expect(404)
  })

  it('refuses preview and at with a 422, and a locale the project lacks', async () => {
    const preview = await d.lake('checkout-errors', { preview: 'x' }).expect(422)
    expect(preview.body.fields).toEqual({ preview: LAKE_ONLY_PUBLISHED })
    const at = await d.lake('checkout-errors', { at: '2026-01-01T00:00:00Z' }).expect(422)
    expect(at.body.fields).toEqual({ at: LAKE_ONLY_PUBLISHED })
    await d.lake('checkout-errors', { locale: 'fr-FR' }).expect(422)
  })

  it('tags the answer and answers 304 to a match', async () => {
    const first = await d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
    const etag = first.headers.etag as string
    expect(etag).toBe(`W/"${first.body._meta.contentHash}"`)
    // Cached like any published read: the same policy a copy's own answer carries.
    const single = await d.content('common/done', { locale: 'uk-UA' }).expect(200)
    expect(first.headers['cache-control']).toBe(single.headers['cache-control'])
    expect(first.headers.vary).toBe('Authorization')

    const again = await d
      .lake('checkout-errors', { locale: 'uk-UA' })
      .set('If-None-Match', etag)
      .expect(304)
    expect(again.text).toBe('')
    expect(again.headers.etag).toBe(etag)
    expect(again.headers['cache-control']).toBe(first.headers['cache-control'])
    expect(again.headers.vary).toBe('Authorization')
  })

  it('cannot save a reordering of fields alone: it is the same content', async () => {
    await api
      .put('_lakes/order', 'en-US', {
        type: 'json',
        content: { a: { $ref: 'common/done' }, b: { $ref: 'errors/card-declined' } },
      })
      .expect(200)
    await api.publish([{ key: '_lakes/order', locale: 'en-US' }]).expect(200)
    const before = await d.lake('order', { locale: 'uk-UA' }).expect(200)

    const saved = await api
      .put('_lakes/order', 'en-US', {
        type: 'json',
        content: { b: { $ref: 'errors/card-declined' }, a: { $ref: 'common/done' } },
      })
      .expect(200)
    // As any hash-equal save: the content hash sorts keys, so no new version.
    expect(saved.body.version).toBe(1)
    const republished = await api.publish([{ key: '_lakes/order', locale: 'en-US' }]).expect(200)
    expect(republished.body.results[0].status).toBe('unchanged')

    const after = await d.lake('order', { locale: 'uk-UA' }).expect(200)
    expect(after.headers.etag).toBe(before.headers.etag)
    expect(after.body._meta.version).toBe(1)
  })

  // The save above never stores the reorder, so the tag's indifference to order
  // is proved here instead: a second version holding the same fields the other
  // way round, written past the write path, published, and read fresh.
  it('tags a stored reordering of fields as the same answer', async () => {
    await api
      .put('_lakes/reordered', 'en-US', {
        type: 'json',
        content: { a: { $ref: 'common/done' }, b: { $ref: 'errors/card-declined' } },
      })
      .expect(200)
    await api.publish([{ key: '_lakes/reordered', locale: 'en-US' }]).expect(200)
    const before = await d.lake('reordered', { locale: 'uk-UA' }).expect(200)
    expect(Object.keys(before.body.fields)).toEqual(['a', 'b'])

    const documents = app.get<Model<DocumentDocument>>(getModelToken(Document.name))
    const versions = app.get<Model<DocumentVersionDocument>>(getModelToken(DocumentVersion.name))
    const row = await documents
      .findOne({ envId: new Types.ObjectId(envId), key: '_lakes/reordered', deletedAt: null })
      .orFail()
    const body = { b: { $ref: 'errors/card-declined' }, a: { $ref: 'common/done' } }
    const second = await versions.create({
      documentId: row._id,
      projectId: row.projectId,
      envId: row.envId,
      number: 2,
      content: body,
      contentHash: contentHash(body),
      createdBy: row.createdBy,
      publishedAt: new Date(),
    })
    await documents.updateOne(
      { _id: row._id },
      { currentVersionId: second._id, publishedVersionId: second._id },
    )
    // Written past the publish path, so nothing retired the cached answer.
    await harness.redis.del(
      app.get(DeliveryCacheService).lakeKey(projectId, envId, 'reordered', 'uk-UA', false),
    )

    const after = await d.lake('reordered', { locale: 'uk-UA' }).expect(200)
    expect(after.body._meta.version).toBe(2)
    expect(Object.keys(after.body.fields)).toEqual(['b', 'a'])
    expect(after.headers.etag).toBe(before.headers.etag)
  })

  it('serves a stored lake that breaks the rules with the bad entries left out, not a 500', async () => {
    const { documentId, versionId } = await seedDocument(app, {
      projectId,
      envId,
      key: '_lakes/broken',
      content: {
        ok: { $ref: 'common/done' },
        'Bad Name': { $ref: 'common/done' },
        text: 'Done',
        reserved: { $ref: '_schemas/hero' },
      },
    })
    await app
      .get<Model<DocumentDocument>>(getModelToken(Document.name))
      .updateOne(
        { _id: new Types.ObjectId(documentId) },
        { publishedVersionId: new Types.ObjectId(versionId) },
      )

    const res = await d.lake('broken').expect(200)
    expect(res.body.fields).toEqual({ ok: 'Done', reserved: null })
    expect(res.body._meta.fields.reserved).toEqual({ key: '_schemas/hero', missing: true })
  })

  it('signs a private asset only for a key holding assets:private, cached apart', async () => {
    const id = await seedMedia(app, cookie, fixture)

    const scoped = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read', 'assets:private'],
      env: 'prod',
    })
    const asScoped = delivery(app, slug, 'prod', basicAuth(scoped.keyId, scoped.secret))

    // The unscoped key first, then the scoped one, each twice: the second read
    // of each is the cached entry, and neither may be the other's.
    for (let round = 0; round < 2; round++) {
      const plain = await d.lake('media').expect(200)
      expect(plain.body.fields.media.image.id).toBe(id)
      expect(plain.body.fields.media.image.url).toBeNull()
      expect(plain.body._meta.assets).toEqual([{ path: 'media.image', id }])

      const signed = await asScoped.lake('media').expect(200)
      expect(signed.body.fields.media.image.url).toMatch(/[?&]sig=/)
      expect(signed.body._meta.assets).toEqual([{ path: 'media.image', id }])
    }
  })

  describe('caching', () => {
    // A project of its own: the tests above leave drafts on the shared one,
    // and these pin the versions and the copy each read should see.
    let fx: LakeFixture
    let mediaId: string
    let cache: DeliveryCacheService

    beforeAll(async () => {
      fx = await seedLakeProject(app, cookie)
      mediaId = await seedMedia(app, cookie, fx)
      cache = app.get(DeliveryCacheService)
    }, 60_000)

    /** Saves and publishes one text copy. */
    async function live(key: string, locale: string, content: string): Promise<void> {
      await fx.api.put(key, locale, { type: 'text', content }).expect(200)
      await fx.api.publish([{ key, locale }]).expect(200)
    }

    /**
     * Reads the lake and proves the answer is now in Redis, so the read after a
     * change is the cache's to get wrong rather than a fresh resolution.
     */
    async function warm(name: string, locale = 'en-US') {
      const res = await fx.d.lake(name, { locale }).expect(200)
      const key = cache.lakeKey(fx.projectId, fx.envId, name, locale, false)
      expect(await harness.redis.exists(key)).toBe(1)
      return res
    }

    it('changes when a copy in it is published, with no action on the lake', async () => {
      expect((await warm('checkout-errors', 'uk-UA')).body.fields.done).toBe('Готово')
      await live('common/done', 'uk-UA', 'Гаразд')
      const res = await fx.d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
      expect(res.body.fields.done).toBe('Гаразд')
      expect(res.body._meta.version).toBe(1)

      // And back, which is a second publish of the same copy and the value the
      // tests below expect it to hold.
      await live('common/done', 'uk-UA', 'Готово')
      expect((await fx.d.lake('checkout-errors', { locale: 'uk-UA' })).body.fields.done).toBe(
        'Готово',
      )
    })

    it('changes when a copy in it is unpublished', async () => {
      expect((await warm('checkout-errors', 'uk-UA')).body.fields.cardDeclined).toBe(
        'Card declined',
      )
      await fx.api.unpublish([{ key: 'errors/card-declined' }]).expect(200)
      const res = await fx.d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
      expect(res.body.fields.cardDeclined).toBeNull()
      expect(res.body._meta.fields.cardDeclined).toEqual({
        key: 'errors/card-declined',
        missing: true,
      })
    })

    it('changes when the lake itself is published again', async () => {
      const before = await warm('checkout-errors', 'uk-UA')
      expect(before.body.fields).not.toHaveProperty('extra')
      expect(before.body._meta.version).toBe(1)
      await fx.api
        .put('_lakes/checkout-errors', 'en-US', {
          type: 'json',
          content: { ...CHECKOUT_ERRORS, extra: { $ref: 'common/done' } },
        })
        .expect(200)
      await fx.api.publish([{ key: '_lakes/checkout-errors', locale: 'en-US' }]).expect(200)

      const after = await fx.d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
      expect(after.body.fields.extra).toBe('Готово')
      expect(after.body._meta.version).toBe(2)
      expect(after.headers.etag).not.toBe(before.headers.etag)
    })

    it('changes when a copy that did not exist is created and published', async () => {
      expect((await warm('checkout-errors', 'uk-UA')).body.fields.expired).toBeNull()
      await live('errors/expired', 'en-US', 'Expired')
      const res = await fx.d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
      expect(res.body.fields.expired).toBe('Expired')
      expect(res.body._meta.fields.expired).toMatchObject({
        key: 'errors/expired',
        locale: 'en-US',
        version: 1,
      })
    })

    it('changes when an asset inside a json copy is described differently, signed or not', async () => {
      const scoped = await createKey(app, cookie, fx.slug, {
        kind: 'delivery',
        scopes: ['content:read', 'assets:private'],
        env: 'prod',
      })
      const signing = delivery(app, fx.slug, 'prod', basicAuth(scoped.keyId, scoped.secret))

      const before = await warm('media')
      expect(before.body.fields.media.image.id).toBe(mediaId)
      expect(before.body.fields.media.image.alt).not.toBe('A wide blue field')
      const signed = await signing.lake('media').expect(200)
      expect(signed.body.fields.media.image.url).toMatch(/[?&]sig=/)
      const signedKey = cache.lakeKey(fx.projectId, fx.envId, 'media', 'en-US', true)
      expect(await harness.redis.exists(signedKey)).toBe(1)

      await assets(app, cookie, fx.slug).patch(mediaId, { alt: 'A wide blue field' }).expect(200)
      expect((await fx.d.lake('media')).body.fields.media.image.alt).toBe('A wide blue field')
      expect((await signing.lake('media')).body.fields.media.image.alt).toBe('A wide blue field')
    })

    /** A lake of its own over `common/done`, published, so retiring it touches no other test. */
    async function ownLake(name: string): Promise<void> {
      await fx.api
        .put(`_lakes/${name}`, 'en-US', {
          type: 'json',
          content: { done: { $ref: 'common/done' } },
        })
        .expect(200)
      await fx.api.publish([{ key: `_lakes/${name}`, locale: 'en-US' }]).expect(200)
    }

    it('retires the answer when the lake itself is unpublished', async () => {
      await ownLake('retired')
      expect((await warm('retired')).body.fields.done).toBe('Done')

      await fx.api.unpublish([{ key: '_lakes/retired' }]).expect(200)

      const res = await fx.d.lake('retired').expect(404)
      expect(res.body).not.toHaveProperty('fields')
    })

    it('retires the answer when the lake itself is deleted', async () => {
      await ownLake('deleted')
      expect((await warm('deleted')).body.fields.done).toBe('Done')

      await fx.api.del('_lakes/deleted', 'en-US').expect(204)

      const res = await fx.d.lake('deleted').expect(404)
      expect(res.body).not.toHaveProperty('fields')
    })

    it('answers a 10000-field lake from as many queries as a 2-field one, and refuses a 10001st', async () => {
      // Its own project, so nothing else in this file waits on ten thousand
      // copies or reads past them.
      const project = await createProject(app, cookie, {
        defaultLocale: 'en-US',
        locales: ['en-US', 'uk-UA'],
      })
      const api = docs(app, cookie, project.slug, 'prod')
      const envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
      // Written straight into Mongo, cloned from one the API saved and
      // published: pushing and publishing ten thousand would take far longer
      // than the test, and what this proves is about reading them, not
      // writing them.
      await seedPublishedTextCopies(
        app,
        { projectId: project.id, envId, api },
        Array.from({ length: 10000 }, (_, i) => [`bulk/k${i}`, `Copy ${i}`] as const),
      )
      const lakeOf = (count: number) =>
        Object.fromEntries(
          Array.from({ length: count }, (_, i) => [`f${i}`, { $ref: `bulk/k${i}` }]),
        )
      await api.put('_lakes/big', 'en-US', { type: 'json', content: lakeOf(10000) }).expect(200)
      await api.put('_lakes/small', 'en-US', { type: 'json', content: lakeOf(2) }).expect(200)
      await api.put('_lakes/warm', 'en-US', { type: 'json', content: lakeOf(2) }).expect(200)
      await api
        .publish([
          { key: '_lakes/big', locale: 'en-US' },
          { key: '_lakes/small', locale: 'en-US' },
          { key: '_lakes/warm', locale: 'en-US' },
        ])
        .expect(200)
      const key = await createKey(app, cookie, project.slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      const big = delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret))

      // Warms the key guard and the project's lookups through a third lake, so
      // the counted reads start from the same state and none finds its own
      // answer cached. Each locale is counted: the default one reads one
      // locale of every copy, any other reads two.
      await big.lake('warm', { locale: 'uk-UA' }).expect(200)
      for (const locale of ['uk-UA', 'en-US']) {
        const smallCount = await countQueries(app, () => big.lake('small', { locale }).expect(200))
        const bigCount = await countQueries(app, () => big.lake('big', { locale }).expect(200))
        expect(bigCount).toBe(smallCount)
        expect(smallCount).toBeGreaterThan(0)
      }

      const res = await big.lake('big', { locale: 'uk-UA' }).expect(200)
      expect(Object.keys(res.body.fields)).toHaveLength(10000)
      expect(res.body.fields.f0).toBe('Copy 0')
      expect(res.body.fields.f1).toBe('Copy 1')
      expect(res.body.fields.f5000).toBe('Copy 5000')
      expect(res.body.fields.f9999).toBe('Copy 9999')
      expect(res.body._meta.fields.f9999).toMatchObject({ key: 'bulk/k9999', fallbacks: ['*'] })

      // The dashboard's view of the same lake: every copy in every locale,
      // from the queries two take.
      await api.lakeFields('small').expect(200)
      const smallFields = await countQueries(app, () => api.lakeFields('small').expect(200))
      const bigFields = await countQueries(app, () => api.lakeFields('big').expect(200))
      expect(bigFields).toBe(smallFields)
      const fields = await api.lakeFields('big').expect(200)
      expect(fields.body.fields).toHaveLength(10000)

      const refused = await api
        .put('_lakes/big', 'en-US', { type: 'json', content: lakeOf(10001) })
        .expect(422)
      expect(refused.body.fields).toEqual({ content: 'A data lake holds at most 10000 fields.' })
    }, 180_000)
  })

  describe('a plural field', () => {
    const CART = {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string' },
        items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
      },
    }
    const ENGLISH = { one: '{{ count }} item', other: '{{ count }} items' }
    const UKRAINIAN = {
      one: '{{ count }} товар',
      few: '{{ count }} товари',
      many: '{{ count }} товарів',
      other: '{{ count }} товару',
    }

    /**
     * A project of its own whose `cart` lake is filled from one bound json
     * copy, written in the default locale and then in the other one.
     */
    async function shop(
      [first, second]: [string, string],
      contents: [unknown, unknown],
    ): Promise<DeliveryClient> {
      const project = await createProject(app, cookie, {
        defaultLocale: first,
        locales: [first, second],
      })
      const own = docs(app, cookie, project.slug, 'prod')
      await own.put('_schemas/cart', first, { type: 'json', content: CART }).expect(200)
      await own
        .put('shop/cart', first, { type: 'json', schema: 'cart', content: contents[0] })
        .expect(200)
      await own.put('shop/cart', second, { type: 'json', content: contents[1] }).expect(200)
      await own
        .put('_lakes/cart', first, { type: 'json', content: { cart: { $ref: 'shop/cart' } } })
        .expect(200)
      await own
        .publish([
          { key: '_schemas/cart', locale: first },
          { key: 'shop/cart', locale: first },
          { key: 'shop/cart', locale: second },
          { key: '_lakes/cart', locale: first },
        ])
        .expect(200)
      const key = await createKey(app, cookie, project.slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      return delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret))
    }

    it('fills a translation that leaves it out with the default locale’s plural, named once', async () => {
      const lake = await shop(['en-US', 'uk-UA'], [{ title: 'Cart', items: ENGLISH }, {}])

      const res = await lake.lake('cart', { locale: 'uk-UA' }).expect(200)
      expect(res.body.fields.cart.items).toEqual(ENGLISH)
      expect(res.body._meta.fields.cart.fallbacks).toContain('items')
      expect(res.body._meta.fields.cart.fallbacks).not.toContain('items.one')
    })

    it('fills a translation that holds it with its own forms and none of the default’s', async () => {
      const lake = await shop(
        ['uk-UA', 'en-US'],
        [{ title: 'Кошик', items: UKRAINIAN }, { items: ENGLISH }],
      )

      const res = await lake.lake('cart', { locale: 'en-US' }).expect(200)
      expect(res.body.fields.cart).toEqual({ title: 'Кошик', items: ENGLISH })
      expect(res.body._meta.fields.cart.fallbacks).toEqual(['title'])
    })
  })

  describe('nested paths', () => {
    // A project of its own, so the copy published in uk-UA below moves no
    // answer the tests above read.
    let fx: LakeFixture
    let imageId: string

    const SITE = {
      'errors.card-declined': { $ref: 'errors/card-declined' },
      'errors.expired': { $ref: 'errors/expired' },
      done: { $ref: 'common/done' },
      'page.home.hero': { $ref: 'page/home/hero' },
    }

    beforeAll(async () => {
      fx = await seedLakeProject(app, cookie)
      const asset = await assets(app, cookie, fx.slug).upload('wide.png').expect(201)
      imageId = asset.body.id as string
      await fx.api
        .put('page/home/hero', 'en-US', { type: 'json', content: { image: { $asset: imageId } } })
        .expect(200)
      await fx.api.put('_lakes/site', 'en-US', { type: 'json', content: SITE }).expect(200)
      await fx.api
        .put('_lakes/odd', 'en-US', {
          type: 'json',
          content: {
            constructor: { $ref: 'common/done' },
            'labels.toString': { $ref: 'common/done' },
          },
        })
        .expect(200)
      await fx.api
        .put('_lakes/status', 'en-US', {
          type: 'json',
          // Sent in this order; a JavaScript object, which is what a body is
          // held as, puts the plain whole number `1` first before it is sent.
          content: {
            'status.ok': { $ref: 'common/done' },
            'status.500': { $ref: 'common/done' },
            'status.404': { $ref: 'errors/card-declined' },
            'status.007': { $ref: 'common/done' },
            '200.title': { $ref: 'common/done' },
            title: { $ref: 'common/done' },
            '1': { $ref: 'common/done' },
          },
        })
        .expect(200)
      await fx.api
        .publish([
          { key: 'page/home/hero', locale: 'en-US' },
          { key: '_lakes/site', locale: 'en-US' },
          { key: '_lakes/odd', locale: 'en-US' },
          { key: '_lakes/status', locale: 'en-US' },
        ])
        .expect(200)
    }, 60_000)

    it('answers fields as the tree, groups in stored order', async () => {
      const res = await fx.d.lake('site', { locale: 'uk-UA' }).expect(200)
      expect(res.body.fields).toEqual({
        errors: { 'card-declined': 'Card declined', expired: null },
        done: 'Готово',
        page: { home: { hero: { image: expect.objectContaining({ id: imageId }) } } },
      })
      expect(Object.keys(res.body.fields)).toEqual(['errors', 'done', 'page'])
      expect(Object.keys(res.body.fields.errors)).toEqual(['card-declined', 'expired'])
    })

    it('keeps _meta.fields flat, keyed by the full path', async () => {
      const res = await fx.d.lake('site', { locale: 'uk-UA' }).expect(200)
      expect(res.body._meta.fields).toEqual({
        'errors.card-declined': {
          key: 'errors/card-declined',
          locale: 'en-US',
          version: 1,
          fallbacks: ['*'],
        },
        'errors.expired': { key: 'errors/expired', missing: true },
        done: { key: 'common/done', locale: 'uk-UA', version: 1, fallbacks: [] },
        'page.home.hero': {
          key: 'page/home/hero',
          locale: 'en-US',
          version: 1,
          fallbacks: ['*'],
        },
      })
    })

    it('reports an asset by its path through the groups', async () => {
      const res = await fx.d.lake('site').expect(200)
      expect(res.body._meta.assets).toEqual([{ path: 'page.home.hero.image', id: imageId }])
    })

    it('takes the hash over the nested answer', async () => {
      const res = await fx.d.lake('site', { locale: 'uk-UA' }).expect(200)
      expect(res.body._meta.contentHash).toBe(
        contentHash({ name: 'site', locale: 'uk-UA', fields: res.body.fields }),
      )
    })

    it('serves a constructor segment as an ordinary name', async () => {
      const res = await fx.d.lake('odd').expect(200)
      expect(res.text).toContain('"fields":{"constructor":"Done","labels":{"toString":"Done"}}')
    })

    it('serves a whole-number segment first at its level, ascending, as every JSON object puts it', async () => {
      const res = await fx.d.lake('status').expect(200)
      expect(res.body.fields).toEqual({
        '1': 'Done',
        '200': { title: 'Done' },
        status: { ok: 'Done', '500': 'Done', '404': 'Card declined', '007': 'Done' },
        title: 'Done',
      })
      // A group named by a whole number moves as a copy does, at the top level too.
      expect(Object.keys(res.body.fields)).toEqual(['1', '200', 'status', 'title'])
      // Stored 500 before 404, served ascending; `007` is not a plain whole
      // number and keeps its stored place.
      expect(Object.keys(res.body.fields.status)).toEqual(['404', '500', 'ok', '007'])
      // `_meta.fields` is keyed by the full path: only the one-segment `1` moves.
      expect(Object.keys(res.body._meta.fields)).toEqual([
        '1',
        'status.ok',
        'status.500',
        'status.404',
        'status.007',
        '200.title',
        'title',
      ])
    })

    it('lists the fields route in the same order as _meta.fields', async () => {
      const res = await fx.api.lakeFields('status').expect(200)
      expect(res.body.fields.map((field: { name: string }) => field.name)).toEqual([
        '1',
        'status.ok',
        'status.500',
        'status.404',
        'status.007',
        '200.title',
        'title',
      ])
    })

    it('moves the ETag when a nested copy is published', async () => {
      const before = await fx.d.lake('site', { locale: 'uk-UA' }).expect(200)
      await fx.api
        .put('errors/card-declined', 'uk-UA', { type: 'text', content: 'Картку відхилено' })
        .expect(200)
      await fx.api.publish([{ key: 'errors/card-declined', locale: 'uk-UA' }]).expect(200)
      const after = await fx.d.lake('site', { locale: 'uk-UA' }).expect(200)
      expect(after.body.fields.errors['card-declined']).toBe('Картку відхилено')
      expect(after.headers.etag).not.toBe(before.headers.etag)
    })

    it('serves a stored copy inside a copy with the deeper path left out', async () => {
      // No write accepts this body, so it goes straight into Mongo, as
      // `serves a stored lake that breaks the rules…` does.
      const { documentId, versionId } = await seedDocument(app, {
        projectId: fx.projectId,
        envId: fx.envId,
        key: '_lakes/clash',
        content: {
          errors: { $ref: 'common/done' },
          'errors.card-declined': { $ref: 'errors/card-declined' },
        },
      })
      await app
        .get<Model<DocumentDocument>>(getModelToken(Document.name))
        .updateOne(
          { _id: new Types.ObjectId(documentId) },
          { publishedVersionId: new Types.ObjectId(versionId) },
        )

      const res = await fx.d.lake('clash').expect(200)
      expect(res.body.fields).toEqual({ errors: 'Done' })
      expect(Object.keys(res.body._meta.fields)).toEqual(['errors'])
    })
  })
})

describe('GET /d/v1/:project/:env/lake/:name under access limits', () => {
  let harness: TestApp
  let fx: AccessFixture

  beforeAll(async () => {
    harness = await withTestApp()
    const { cookie } = await registerAndLogin(harness.app)
    fx = await seedAccessProject(harness.app, cookie)
  }, 60_000)

  afterAll(async () => {
    await harness?.close()
  })

  it('serves a limited lake to its group’s key only, refused as a missing one is', async () => {
    // The key inside first, so a shared cache entry would be there to serve.
    await fx.d.M.lake('mail').expect(200)
    const outside = await fx.d.W.lake('mail').expect(404)
    expect(outside.body).toEqual((await fx.d.M.lake('nothing').expect(404)).body)
    await fx.d.N.lake('mail').expect(404)
  })

  it('refuses a key outside a limit before a conditional request is answered', async () => {
    const inside = await fx.d.M.lake('mail').expect(200)
    const outside = await fx.d.W.lake('mail').set('If-None-Match', inside.headers.etag as string)
    expect(outside.status).toBe(404)
  })

  it('serves a public lake whole, copies from a limited folder included', async () => {
    const res = await fx.d.W.lake('all').expect(200)
    expect(res.body.fields).toEqual({
      welcome: 'A unicorn writes to you.',
      home: 'A unicorn lives here.',
    })
  })

  it('refuses a lake whose limit loses its group, although its answer was cached', async () => {
    await fx.d.M.lake('mail').expect(200)
    const cached = harness.app
      .get(DeliveryCacheService)
      .lakeKey(fx.projectId, fx.envId, 'mail', 'en-US', false)
    expect(await harness.redis.get(cached)).not.toBeNull()
    await fx.setLimit('lake', 'mail', 'limited', [])
    await fx.d.M.lake('mail').expect(404)
  })
})
