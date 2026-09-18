import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { BAD_ALT } from '../src/assets/asset-references'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import {
  assets,
  createProject,
  docs,
  registerAndLogin,
  sync,
  type AssetsClient,
  type DocumentsClient,
  type SyncClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * A schema that marks four slots and leaves the rest open.
 *
 * `additionalProperties` is left out rather than set to `true`: the schema gate
 * refuses an explicitly open object (`OPEN_PROPERTIES`), and leaving the
 * keyword off is what a body carrying an unmarked pointer needs — the
 * permissive half of §8.3 is exactly what two of the cases below prove.
 */
const PAGE = {
  type: 'object',
  properties: {
    hero: { type: 'object', 'x-quillet': { widget: 'image' } },
    icon: {
      type: 'object',
      'x-quillet': { widget: 'image', accept: ['image/png', 'image/svg+xml'] },
    },
    brochure: { type: 'object', 'x-quillet': { widget: 'file', maxBytes: 16 } },
    clip: { type: 'object', 'x-quillet': { widget: 'video' } },
    gallery: { type: 'array', items: { type: 'object', 'x-quillet': { widget: 'image' } } },
  },
}

type Fixture = {
  media: AssetsClient
  prod: DocumentsClient
  staging: DocumentsClient
  cli: SyncClient
  cookie: string[]
  slug: string
  projectId: string
}

describe('assets in documents', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(() => harness?.close())

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { locales: ['en-US', 'de-DE'] })
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    const prod = docs(app, cookie, project.slug, 'prod')
    await prod.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
    return {
      media: assets(app, cookie, project.slug),
      prod,
      staging: docs(app, cookie, project.slug, 'staging'),
      cli: sync(app, cookie, project.slug, 'prod'),
      cookie,
      slug: project.slug,
      projectId: project.id,
    }
  }

  it('extracts assets[] on save and lists every place, with the environment', async () => {
    const it = await fixture()
    const png = (await it.media.upload('pixel.png').expect(201)).body
    await it.prod
      .put('landing/spring', 'en-US', {
        type: 'json',
        content: { hero: { $asset: png.id }, gallery: [{ $asset: png.id }] },
        schema: 'page',
      })
      .expect(200)
    await it.staging
      .put('landing/spring', 'de-DE', { type: 'json', content: { hero: { $asset: png.id } } })
      .expect(200)

    const rows = app.get<Model<DocumentDocument>>(getModelToken(Document.name))
    const row = await rows
      .findOne({ projectId: it.projectId, key: 'landing/spring', locale: 'en-US' })
      .lean()
      .exec()
    expect(row!.assets).toEqual([png.id])

    const res = await it.media.references(png.id).expect(200)
    expect(res.body).toEqual({
      usedBy: [
        { env: 'prod', key: 'landing/spring', locale: 'en-US', path: 'gallery.0' },
        { env: 'prod', key: 'landing/spring', locale: 'en-US', path: 'hero' },
        { env: 'staging', key: 'landing/spring', locale: 'de-DE', path: 'hero' },
      ],
    })

    await it.prod
      .put('landing/spring', 'en-US', { type: 'json', content: {}, schema: 'page' })
      .expect(200)
    expect((await it.media.references(png.id).expect(200)).body.usedBy).toHaveLength(1)
  })

  it('refuses a delete while any environment uses the asset, naming them', async () => {
    const it = await fixture()
    const png = (await it.media.upload('pixel.png').expect(201)).body
    await it.staging
      .put('about/team', 'en-US', { type: 'json', content: { photo: { $asset: png.id } } })
      .expect(200)
    await it.prod
      .put('landing/home', 'en-US', {
        type: 'json',
        content: { hero: { $asset: png.id } },
        schema: 'page',
      })
      .expect(200)

    const res = await it.media.del(png.id).expect(409)
    expect(res.body).toEqual({
      error: 'in_use',
      message: 'This file is used by documents; remove it from them first.',
      usedBy: [
        { env: 'prod', key: 'landing/home', locale: 'en-US' },
        { env: 'staging', key: 'about/team', locale: 'en-US' },
      ],
    })

    await it.prod
      .put('landing/home', 'en-US', { type: 'json', content: {}, schema: 'page' })
      .expect(200)
    await it.media.del(png.id).expect(409)
    await it.staging.del('about/team', 'en-US').expect(204)
    await it.media.del(png.id).expect(204)
  })

  it('checks a marked property’s target on save, one sentence per way it is wrong', async () => {
    const it = await fixture()
    const png = (await it.media.upload('pixel.png').expect(201)).body
    const pdf = (await it.media.upload('sample.pdf').expect(201)).body
    const jpg = (await it.media.upload('photo.jpg').expect(201)).body
    const missing = 'zzzzzzzzzzzzzzzzzzzzzzzzzz'

    const res = await it.prod
      .put('landing/bad', 'en-US', {
        type: 'json',
        schema: 'page',
        content: {
          hero: { $asset: missing },
          icon: { $asset: jpg.id },
          brochure: { $asset: png.id },
          clip: { $asset: pdf.id },
          gallery: [{ $asset: pdf.id }],
        },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.hero': `No asset "${missing}".`,
      'content.icon': '"photo.jpg" is not one of: image/png, image/svg+xml.',
      'content.brochure': expect.stringMatching(
        /^"pixel\.png" is \d+ B; this field allows at most 16 B\.$/,
      ),
      'content.clip': '"sample.pdf" is not a video.',
      'content.gallery.0': '"sample.pdf" is not an image.',
    })
    // An accepted body: the right types in the right slots.
    await it.prod
      .put('landing/good', 'en-US', {
        type: 'json',
        schema: 'page',
        content: {
          hero: { $asset: jpg.id },
          icon: { $asset: png.id },
          gallery: [{ $asset: png.id }],
        },
      })
      .expect(200)
  })

  it('refuses an id the grammar rejects wherever it is, and an asset inside a schema', async () => {
    const it = await fixture()
    let res = await it.prod
      .put('free/a', 'en-US', { type: 'json', content: { pic: { $asset: 'not-an-id' } } })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.pic': 'Not an asset id.' })
    const png = (await it.media.upload('pixel.png').expect(201)).body
    res = await it.prod
      .put('_schemas/holder', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { a: { type: 'string' } },
          default: { $asset: png.id },
        },
      })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.default': 'A schema cannot hold an asset.' })
  })

  it('extracts and guards an asset the schema never marked, without checking it', async () => {
    const it = await fixture()
    const pdf = (await it.media.upload('sample.pdf').expect(201)).body
    await it.prod
      .put('landing/loose', 'en-US', {
        type: 'json',
        schema: 'page',
        content: {
          extra: { $asset: pdf.id },
          other: { $asset: 'zzzzzzzzzzzzzzzzzzzzzzzzzz' },
        },
      })
      .expect(200)
    await it.media.del(pdf.id).expect(409)
  })

  it('applies the same checks to a sync/bulk push, keyed by entry', async () => {
    const it = await fixture()
    const pdf = (await it.media.upload('sample.pdf').expect(201)).body
    const res = await it.cli
      .bulk({
        documents: [
          { key: 'landing/ok', locale: 'en-US', type: 'json', content: {} },
          {
            key: 'landing/bad',
            locale: 'en-US',
            type: 'json',
            schema: 'page',
            content: { hero: { $asset: pdf.id } },
          },
        ],
      })
      .expect(422)
    expect(res.body.fields).toEqual({ 'documents.1.content.hero': '"sample.pdf" is not an image.' })
    await it.prod.get('landing/ok', 'en-US').expect(404)
  })

  it('checks against a schema the same push is writing', async () => {
    const it = await fixture()
    const pdf = (await it.media.upload('sample.pdf').expect(201)).body
    // The binding and the body arrive together, which is the ordinary shape of
    // a `quillet push`. The schema read has to happen in the write's own
    // session or the properties come back empty and the slot goes unchecked.
    const res = await it.cli
      .bulk({
        documents: [
          {
            key: '_schemas/poster',
            locale: 'en-US',
            type: 'json',
            content: {
              type: 'object',
              properties: { art: { type: 'object', 'x-quillet': { widget: 'image' } } },
            },
          },
          {
            key: 'landing/poster',
            locale: 'en-US',
            type: 'json',
            schema: 'poster',
            content: { art: { $asset: pdf.id } },
          },
        ],
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'documents.1.content.art': '"sample.pdf" is not an image.',
    })
  })

  describe('a use with its own description', () => {
    it('saves a use with its own description and reports the file as used', async () => {
      const it = await fixture()
      const uploaded = await it.media.upload('pixel.png', { alt: 'Default' }).expect(201)
      await it.prod
        .put('pages/home', 'en-US', {
          type: 'json',
          content: {
            hero: {
              $asset: uploaded.body.id,
              alt: 'A tree in spring',
              caption: 'Spring',
              decorative: false,
            },
          },
          schema: 'page',
        })
        .expect(200)
      const refs = await it.media.references(uploaded.body.id).expect(200)
      expect(refs.body.usedBy).toEqual([
        { env: 'prod', key: 'pages/home', locale: 'en-US', path: 'hero' },
      ])
    })

    it('refuses a description that is not text, at the use', async () => {
      const it = await fixture()
      const uploaded = await it.media.upload('pixel.png').expect(201)
      const res = await it.prod
        .put('pages/home', 'en-US', {
          type: 'json',
          content: { hero: { $asset: uploaded.body.id, alt: 3 } },
          schema: 'page',
        })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.hero.alt': BAD_ALT })
    })

    it('accepts an explicit empty description and a decorative marker', async () => {
      const it = await fixture()
      const uploaded = await it.media.upload('pixel.png', { alt: 'Default' }).expect(201)
      await it.prod
        .put('pages/home', 'en-US', {
          type: 'json',
          content: { hero: { $asset: uploaded.body.id, alt: '', decorative: true } },
          schema: 'page',
        })
        .expect(200)
      const saved = await it.prod.get('pages/home', 'en-US').expect(200)
      expect(saved.body.content.hero).toEqual({
        $asset: uploaded.body.id,
        alt: '',
        decorative: true,
      })
    })

    it('treats a pointer carrying any other key as ordinary content, as before', async () => {
      // Not a reference at all: `hero` is an open object in `PAGE`, so the
      // schema takes the body as it stands and the asset checks never see it.
      // The file is stored nowhere as used, which is what makes the "nothing
      // else" rule safe to widen — the body is kept, and nothing pretends it
      // points at a file.
      const it = await fixture()
      const uploaded = await it.media.upload('pixel.png').expect(201)
      await it.prod
        .put('pages/home', 'en-US', {
          type: 'json',
          content: { hero: { $asset: uploaded.body.id, width: 3 } },
          schema: 'page',
        })
        .expect(200)
      expect((await it.media.references(uploaded.body.id).expect(200)).body.usedBy).toEqual([])
    })
  })
})
