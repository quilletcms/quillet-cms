import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { LAKE_ONLY_PUBLISHED } from '../src/delivery/inputs'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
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
import { withTestApp, type TestApp } from './setup'

/** The design's own lake (§6.2). */
const CHECKOUT_ERRORS = {
  done: { $ref: 'common/done' },
  cardDeclined: { $ref: 'errors/card-declined' },
  expired: { $ref: 'errors/expired' },
}

/** Two fields filled from one json copy. */
const LANDING = { hero: { $ref: 'copy/hero' }, again: { $ref: 'copy/hero' } }

describe('GET /d/v1/:project/:env/lake/:name', () => {
  let harness: TestApp
  let app: INestApplication
  let cookie: string[]
  let slug: string
  let projectId: string
  let envId: string
  let api: DocumentsClient
  let d: DeliveryClient

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    cookie = (await registerAndLogin(app)).cookie
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'uk-UA', 'de-DE'],
    })
    slug = project.slug
    projectId = project.id
    envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
    api = docs(app, cookie, slug, 'prod')

    await api.put('common/done', 'en-US', { type: 'text', content: 'Done' }).expect(200)
    await api.put('common/done', 'uk-UA', { type: 'text', content: 'Готово' }).expect(200)
    await api
      .put('errors/card-declined', 'en-US', { type: 'text', content: 'Card declined' })
      .expect(200)
    await api
      .put('copy/hero', 'en-US', { type: 'json', content: { title: 'Hello', sub: 'Small' } })
      .expect(200)
    await api.put('copy/hero', 'uk-UA', { type: 'json', content: { title: 'Привіт' } }).expect(200)
    await api
      .put('_lakes/checkout-errors', 'en-US', { type: 'json', content: CHECKOUT_ERRORS })
      .expect(200)
    await api.put('_lakes/landing', 'en-US', { type: 'json', content: LANDING }).expect(200)
    await api
      .publish([
        { key: 'common/done', locale: 'en-US' },
        { key: 'common/done', locale: 'uk-UA' },
        { key: 'errors/card-declined', locale: 'en-US' },
        { key: 'copy/hero', locale: 'en-US' },
        { key: 'copy/hero', locale: 'uk-UA' },
        { key: '_lakes/checkout-errors', locale: 'en-US' },
        { key: '_lakes/landing', locale: 'en-US' },
      ])
      .expect(200)

    const key = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    d = delivery(app, slug, 'prod', basicAuth(key.keyId, key.secret))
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
    expect(first.headers['cache-control']).toBeDefined()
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

  it('does not treat a reordering of fields as a change', async () => {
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

  it('serves a stored lake that breaks the rules with the bad entries left out, not a 500', async () => {
    const { documentId, versionId } = await seedDocument(app, {
      projectId,
      envId,
      key: '_lakes/broken',
      content: {
        ok: { $ref: 'common/done' },
        'Bad-Name': { $ref: 'common/done' },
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
    const asset = await assets(app, cookie, slug)
      .upload('wide.png', { visibility: 'private' })
      .expect(201)
    const id = asset.body.id as string
    await api
      .put('copy/media', 'en-US', { type: 'json', content: { image: { $asset: id } } })
      .expect(200)
    await api
      .put('_lakes/media', 'en-US', { type: 'json', content: { media: { $ref: 'copy/media' } } })
      .expect(200)
    await api
      .publish([
        { key: 'copy/media', locale: 'en-US' },
        { key: '_lakes/media', locale: 'en-US' },
      ])
      .expect(200)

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
})
