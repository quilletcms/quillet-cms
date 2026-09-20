import type { INestApplication } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import request from 'supertest'
import { ASSET_ID_PATTERN } from '../src/assets/asset-id'
import { ASSET_CHANGED } from '../src/assets/assets.events'
import { Asset, type AssetDocument } from '../src/assets/schemas/asset.schema'
import { ASSET_STORE, type AssetStore } from '../src/assets/store/asset-store'
import { UNSAFE_SVG } from '../src/assets/svg-scanner'
import { Project, type ProjectDocument } from '../src/projects/schemas/project.schema'
import {
  WebhookDelivery,
  type WebhookDeliveryDocument,
} from '../src/webhooks/schemas/webhook-delivery.schema'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  FIXTURES,
  registerAndLogin,
  seedWebhook,
  type AssetsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

type Fixture = { api: AssetsClient; cookie: string[]; slug: string; projectId: string }

type RawAnswer = { status: number; body: unknown }

/**
 * One request, with exactly these bytes as its body.
 *
 * supertest builds its multipart with `form-data`, which always closes the
 * envelope and always declares a matching `Content-Length` — so a body that
 * ends early, and a body that keeps arriving after the cap, can only be posted
 * by writing the socket by hand. `chunks` are written with a gap between them
 * so the server has a chance to answer mid-body, and a write that fails
 * because it already did is not a failure of the test. `end: false` never
 * finishes the body, so an answer can only have come from the headers.
 *
 * The socket is destroyed on the way out whatever happened: a request left
 * open outlives the test and `app.close()` waits for it.
 *
 * Writing **stops** the moment the request errors or the answer's headers
 * arrive. Tolerating the first `EPIPE` was not enough on its own: the pending
 * turn kept writing into a socket the server had finished with, and the second
 * failure came back as `ERR_STREAM_DESTROYED` or `ERR_STREAM_WRITE_AFTER_END`,
 * which is not a code this handler forgives — so the test reddened
 * intermittently on a race it was not testing. The response stream gets an
 * error handler for the same reason: a connection reset while the body is being
 * read is an unhandled `error` event on an `EventEmitter`, which takes the
 * whole worker down rather than failing one test.
 */
function postRaw(
  app: INestApplication,
  path: string,
  headers: Record<string, string>,
  body: Buffer | Buffer[],
  end = true,
): Promise<RawAnswer> {
  const { port } = app.getHttpServer().address() as AddressInfo
  const chunks = Array.isArray(body) ? body : [body]
  return new Promise<RawAnswer>((resolve, reject) => {
    /** Whether anything more may be written: the answer or an error ends it. */
    let stopped = false
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'POST', headers }, (res) => {
      // The server has answered; there is nothing left for this request to say.
      stopped = true
      const received: Buffer[] = []
      // A reset while the body is arriving is the case under test on one side
      // of the socket, and an unhandled `error` event on the other.
      res.on('error', () => settle(() => resolve({ status: res.statusCode ?? 0, body: null })))
      res.on('data', (chunk: Buffer) => received.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(received).toString('utf8')
        settle(() =>
          resolve({ status: res.statusCode ?? 0, body: text === '' ? null : JSON.parse(text) }),
        )
      })
    })
    const deadline = setTimeout(
      () => settle(() => reject(new Error('postRaw: no answer in 5s'))),
      5000,
    )
    let over = false
    const settle = (finish: () => void): void => {
      if (over) return
      over = true
      clearTimeout(deadline)
      req.destroy()
      finish()
    }
    req.on('error', (err) => {
      // The server may well have written its refusal and stopped reading; a
      // write that fails because it already did is the point of these tests,
      // not an error in them — and the refusal is usually still on its way in,
      // so this cannot wait for the answer to have landed first. The 5 s
      // deadline is what catches a server that never answers at all.
      // Nothing more may be written down a request that has already failed:
      // the next `write` would raise `ERR_STREAM_DESTROYED` instead, which is
      // not a code this forgives, and the test would redden on the tail of a
      // race rather than on its subject.
      stopped = true
      const { code } = err as NodeJS.ErrnoException
      if (code === 'EPIPE' || code === 'ECONNRESET') return
      if (!over) settle(() => reject(err))
    })
    const write = (index: number): void => {
      if (over || stopped) return
      if (index === chunks.length) {
        if (end) req.end()
        return
      }
      req.write(chunks[index], (err) => {
        if (err) {
          stopped = true
          return
        }
        setTimeout(() => write(index + 1), 1)
      })
    }
    write(0)
  })
}

describe('the asset management api', () => {
  let harness: TestApp
  let app: INestApplication

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
  })
  afterAll(async () => {
    await harness?.close()
  })

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    return {
      api: assets(app, cookie, project.slug),
      cookie,
      slug: project.slug,
      projectId: project.id,
    }
  }

  const drain = async (stream: NodeJS.ReadableStream) => {
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(Buffer.from(chunk))
    return Buffer.concat(chunks)
  }

  describe('upload', () => {
    it('stores a PNG with its dimensions and answers the view', async () => {
      const { api, slug } = await fixture()
      const res = await api.upload('wide.png', { alt: 'A wide blue field' }).expect(201)
      expect(res.body).toMatchObject({
        name: 'wide.png',
        mime: 'image/png',
        width: 2400,
        height: 1350,
        animated: false,
        alt: 'A wide blue field',
        variants: { widths: [320, 640, 960, 1280, 1920], formats: ['webp', 'avif', 'jpeg', 'png'] },
        createdBy: expect.stringMatching(/^user:/),
      })
      expect(res.body.id).toMatch(ASSET_ID_PATTERN)
      expect(res.body.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(res.body.size).toBeGreaterThan(0)
      expect(res.body.url).toBe(`http://localhost:3000/d/v1/${slug}/assets/${res.body.id}`)
      expect(res.headers['x-request-id']).toBeDefined()
    })

    it('answers the same bytes with 200 and the existing record, and stores one row', async () => {
      const { api, projectId } = await fixture()
      const first = await api.upload('pixel.png', { alt: 'first' }).expect(201)
      const second = await api.upload('pixel.png', { alt: 'ignored' }).expect(200)
      expect(second.body).toEqual(first.body)
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      expect(await rows.countDocuments({ projectId: new Types.ObjectId(projectId) })).toBe(1)
    })

    /**
     * `projectId` has to be a declared `ObjectId` *path*, not the BSON class as
     * a prop type — which Mongoose stores loosely and then never casts.
     *
     * Every id this API hands out and takes back is a string, so a filter built
     * from one silently matched nothing: the query ran, found no row, and
     * reported that as an empty result rather than as the mistake it was. The
     * component-builder branch found the same defect across twelve fields.
     */
    it('casts a string project id, so a filter built from the wire matches', async () => {
      const { api, projectId } = await fixture()
      const uploaded = await api.upload('pixel.png').expect(201)
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      expect(await rows.countDocuments({ projectId })).toBe(1)
      expect(await rows.findOne({ _id: uploaded.body.id, projectId }).exec()).not.toBeNull()
      // And the two spellings are one and the same query.
      expect(await rows.countDocuments({ projectId: new Types.ObjectId(projectId) })).toBe(
        await rows.countDocuments({ projectId }),
      )
    })

    it('writes asset.created, asset.updated and asset.deleted rows, and nothing for a dedup hit', async () => {
      const { api, projectId } = await fixture()
      const deliveries = app.get<Model<WebhookDeliveryDocument>>(
        getModelToken(WebhookDelivery.name),
      )
      const hook = await seedWebhook(app, {
        projectId,
        events: ['asset.created', 'asset.updated', 'asset.deleted'],
        envIds: [new Types.ObjectId()],
      })
      const uploaded = await api.upload('pixel.png', { alt: 'A pixel' }).expect(201)
      await api.upload('pixel.png').expect(200) // the same bytes: no row
      await api.patch(uploaded.body.id, { alt: 'One pixel' }).expect(200)
      await api.patch(uploaded.body.id, { alt: 'One pixel' }).expect(200) // nothing moved: no row
      await api.patch(uploaded.body.id, { visibility: 'private' }).expect(200)
      await api.del(uploaded.body.id).expect(204)
      const rows = await deliveries.find({ subscriptionId: hook.id }).sort({ _id: 1 }).lean().exec()
      // The filter names an environment nothing uses; asset events are
      // project-wide and reach it anyway.
      expect(rows.map((row) => [row.event, row.envId, row.payload.data])).toEqual([
        [
          'asset.created',
          null,
          { asset: { id: uploaded.body.id, mime: 'image/png', size: uploaded.body.size } },
        ],
        ['asset.updated', null, { asset: { id: uploaded.body.id }, changed: ['alt'] }],
        ['asset.updated', null, { asset: { id: uploaded.body.id }, changed: ['visibility'] }],
        ['asset.deleted', null, { asset: { id: uploaded.body.id } }],
      ])
    })

    it('records the orientation a viewer sees and strips EXIF from the stored bytes', async () => {
      const { api } = await fixture()
      const res = await api.upload('rotated.jpg').expect(201)
      expect(res.body).toMatchObject({ mime: 'image/jpeg', width: 300, height: 400 })
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      const row = await rows.findById(res.body.id).lean().exec()
      const stored = await app.get<AssetStore>(ASSET_STORE).get(row!.storageKey)
      const meta = await sharp(await drain(stored!.stream)).metadata()
      expect(meta.width).toBe(300)
      expect(meta.orientation).toBeUndefined()
      expect(meta.exif).toBeUndefined()
      // And the record describes *those* bytes.
      expect(res.body.size).toBe(stored!.size)
    })

    it('strips a photo’s EXIF and dedups on the stripped bytes', async () => {
      const { api } = await fixture()
      const res = await api.upload('photo.jpg').expect(201)
      const bytes = readFileSync(join(FIXTURES, 'photo.jpg'))
      expect(res.body.size).not.toBe(bytes.length)
      await api.upload('photo.jpg').expect(200)
    })

    it('sniffs the type and ignores the name: a renamed executable is refused', async () => {
      const { api } = await fixture()
      const res = await api.upload('renamed.png').expect(422)
      expect(res.body.fields).toEqual({
        file: 'Files of type "application/x-msdownload" are not allowed.',
      })
      const unknown = await api.upload('unknown.bin').expect(422)
      expect(unknown.body.fields).toEqual({ file: 'This file type is not recognised.' })
      const text = await api.upload([Buffer.from('just text'), 'notes.txt']).expect(422)
      expect(text.body.fields).toEqual({ file: 'This file type is not recognised.' })
    })

    it('accepts a clean SVG as-is and refuses a scripted one', async () => {
      const { api } = await fixture()
      const ok = await api.upload('clean.svg').expect(201)
      expect(ok.body).toMatchObject({
        mime: 'image/svg+xml',
        width: null,
        height: null,
        variants: null,
      })
      expect(ok.body.size).toBe(readFileSync(join(FIXTURES, 'clean.svg')).length)
      const bad = await api.upload('scripted.svg').expect(422)
      expect(bad.body.fields).toEqual({ file: UNSAFE_SVG })
    })

    it('marks an animated GIF and stores both GIFs byte for byte', async () => {
      const { api } = await fixture()
      const animated = await api.upload('animated.gif').expect(201)
      expect(animated.body).toMatchObject({
        mime: 'image/gif',
        animated: true,
        variants: null,
        width: 1,
        height: 1,
      })
      expect(animated.body.size).toBe(readFileSync(join(FIXTURES, 'animated.gif')).length)
      const still = await api.upload('still.gif').expect(201)
      expect(still.body).toMatchObject({
        mime: 'image/gif',
        animated: false,
        variants: { widths: [], formats: ['webp', 'avif', 'jpeg', 'png'] },
      })
      expect(still.body.size).toBe(readFileSync(join(FIXTURES, 'still.gif')).length)
    })

    it('strips an animated WebP without flattening it', async () => {
      const { api } = await fixture()
      const source = readFileSync(join(FIXTURES, 'animated.webp'))
      // The fixture is only worth anything if it arrives carrying something.
      expect((await sharp(source).metadata()).exif).toBeDefined()

      const res = await api.upload('animated.webp').expect(201)
      expect(res.body).toMatchObject({ mime: 'image/webp', animated: true, variants: null })
      expect(res.body.size).not.toBe(source.length)

      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      const row = await rows.findById(res.body.id).lean().exec()
      const stored = await app.get<AssetStore>(ASSET_STORE).get(row!.storageKey)
      const meta = await sharp(await drain(stored!.stream), { animated: true }).metadata()
      expect(meta.pages).toBe(2)
      expect(meta.exif).toBeUndefined()
      expect(meta.xmp).toBeUndefined()
    })

    it('keeps an animated WebP the pass cannot rotate, rather than refusing it', async () => {
      const { api } = await fixture()
      const source = readFileSync(join(FIXTURES, 'animated-rotated.webp'))
      // Worth nothing unless the fixture carries the tag the pass chokes on.
      expect((await sharp(source).metadata()).orientation).toBe(6)

      const res = await api.upload('animated-rotated.webp').expect(201)
      expect(res.body).toMatchObject({ mime: 'image/webp', animated: true, variants: null })
      // `sharp` cannot rotate a multi-page image, so the original stands: the
      // stored bytes are the uploaded bytes, tag and all.
      expect(res.body.size).toBe(source.length)

      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      const row = await rows.findById(res.body.id).lean().exec()
      const stored = await app.get<AssetStore>(ASSET_STORE).get(row!.storageKey)
      expect(await drain(stored!.stream)).toEqual(source)
    })

    it('takes a PDF with no dimensions', async () => {
      const { api } = await fixture()
      const res = await api.upload('sample.pdf').expect(201)
      expect(res.body).toMatchObject({
        mime: 'application/pdf',
        width: null,
        height: null,
        animated: false,
        variants: null,
      })
    })

    it('refuses a raster it cannot decode, header and all', async () => {
      const { api } = await fixture()
      const res = await api.upload('truncated.jpg').expect(422)
      expect(res.body.fields).toEqual({ file: 'This image could not be read.' })
    })

    it('refuses an image over fifty megapixels by the sentence that names them', async () => {
      const { api } = await fixture()
      const res = await api.upload('huge.png').expect(422)
      expect(res.body.fields).toEqual({ file: 'Images may be at most 50 megapixels.' })
    })

    it('refuses no file, two files, a long alt and a non-multipart body', async () => {
      const { api, cookie, slug } = await fixture()
      let res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/assets`)
        .set('Cookie', cookie)
        .field('alt', 'x')
        .expect(422)
      expect(res.body.fields).toEqual({ file: 'Choose a file.' })
      res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/assets`)
        .set('Cookie', cookie)
        .attach('file', join(FIXTURES, 'pixel.png'))
        .attach('file', join(FIXTURES, 'sample.pdf'))
        .expect(422)
      expect(res.body.fields).toEqual({ _form: 'Upload one file per request.' })
      res = await api.upload('pixel.png', { alt: 'x'.repeat(501) }).expect(422)
      expect(res.body.fields).toEqual({ alt: 'Use at most 500 characters.' })
      res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/assets`)
        .set('Cookie', cookie)
        .send({ file: 'x' })
        .expect(422)
      expect(res.body.fields).toEqual({ file: 'Choose a file.' })
    })

    it('refuses a multipart body it cannot parse, on the form', async () => {
      const { cookie, slug } = await fixture()
      const res = await request(app.getHttpServer())
        .post(`/api/v1/projects/${slug}/assets`)
        .set('Cookie', cookie)
        .set('Content-Type', 'multipart/form-data; boundary=quillet')
        .send('--quillet\r\nthis is not a part header\r\n\r\nbody\r\n--quillet--\r\n')
        .expect(422)
      expect(res.body.fields).toEqual({ _form: 'This upload could not be read; send it again.' })
    })

    it('normalises the filename and falls back to upload<ext>', async () => {
      const { api } = await fixture()
      const bytes = readFileSync(join(FIXTURES, 'pixel.png'))
      let res = await api.upload([bytes, '../../etc/  My  Logo.png']).expect(201)
      expect(res.body.name).toBe('My Logo.png')
      // Different bytes, so no dedup; a name that normalises to nothing falls
      // back to the type's extension. Whitespace rather than a control
      // character: busboy refuses the part header outright for one of those,
      // which the case below is about.
      res = await api.upload([readFileSync(join(FIXTURES, 'still.gif')), '   ']).expect(201)
      expect(res.body.name).toBe('upload.gif')
    })

    it('is for editors and content:write keys, environment-bound ones included', async () => {
      const it = await fixture()
      const viewer = await registerAndLogin(app)
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${it.slug}/members`)
        .set('Cookie', it.cookie)
        .send({ email: viewer.user.email, role: 'viewer' })
        .expect(201)
      await assets(app, viewer.cookie, it.slug).upload('pixel.png').expect(403)
      await assets(app, viewer.cookie, it.slug).list().expect(200)
      const bound = await createKey(app, it.cookie, it.slug, {
        kind: 'cli',
        scopes: ['content:read', 'content:write'],
        env: 'prod',
      })
      await assets(app, basicAuth(bound.keyId, bound.secret), it.slug)
        .upload('pixel.png')
        .expect(201)
      const reader = await createKey(app, it.cookie, it.slug, {
        kind: 'cli',
        scopes: ['content:read'],
      })
      await assets(app, basicAuth(reader.keyId, reader.secret), it.slug)
        .upload('sample.pdf')
        .expect(403)
      const deliveryKey = await createKey(app, it.cookie, it.slug, {
        kind: 'delivery',
        env: 'prod',
      })
      await assets(app, basicAuth(deliveryKey.keyId, deliveryKey.secret), it.slug)
        .list()
        .expect(403)
    })
  })

  describe('list', () => {
    it('pages newest first, searches names and filters by type or family', async () => {
      const { api } = await fixture()
      const png = await api.upload('pixel.png').expect(201)
      const pdf = await api.upload('sample.pdf').expect(201)
      const svg = await api.upload('clean.svg').expect(201)

      let res = await api.list({ limit: 2 }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([svg.body.id, pdf.body.id])
      expect(res.body.usage).toEqual({
        bytes: png.body.size + pdf.body.size + svg.body.size,
        quotaBytes: 5 * 1024 * 1024 * 1024,
      })
      res = await api.list({ limit: 2, cursor: res.body.nextCursor }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([png.body.id])
      expect(res.body.nextCursor).toBeNull()

      res = await api.list({ q: 'SAMPLE' }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([pdf.body.id])
      res = await api.list({ mime: 'image/*' }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([svg.body.id, png.body.id])
      res = await api.list({ mime: ['image/png', 'application/pdf'] }).expect(200)
      expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([pdf.body.id, png.body.id])
      res = await api.list({ q: 'a(b' }).expect(200)
      expect(res.body.items).toEqual([])
    })

    it('refuses what it cannot answer, on the field', async () => {
      const { api } = await fixture()
      let res = await api.list({ mime: 'png' }).expect(422)
      expect(res.body.fields).toEqual({
        mime: 'Use a type like image/png, or a family like image/*.',
      })
      res = await api.list({ limit: 0 }).expect(422)
      expect(res.body.fields).toEqual({ limit: 'Ask for between 1 and 100 assets.' })
      res = await api.list({ cursor: 'nope' }).expect(422)
      expect(res.body.fields).toEqual({
        cursor: 'Use the cursor from the previous page, or leave it out to start again.',
      })
      res = await api.list({ q: 'x'.repeat(101) }).expect(422)
      expect(res.body.fields).toEqual({ q: 'Use at most 100 characters.' })
      res = await api.list({ mime: Array.from({ length: 21 }, () => 'image/png') }).expect(422)
      expect(res.body.fields).toEqual({ mime: 'Filter by at most 20 types.' })
    })
  })

  describe('get, patch, delete', () => {
    it('reads one asset, and 404s an unparseable id or another project’s', async () => {
      const a = await fixture()
      const b = await fixture()
      const created = await a.api.upload('pixel.png').expect(201)
      const res = await a.api.get(created.body.id).expect(200)
      expect(res.body).toEqual(created.body)
      for (const id of ['not-an-id', '66f1c0b8a1b2c3d4e5f60718', created.body.id.toUpperCase()]) {
        const missing = await a.api.get(id).expect(404)
        expect(missing.body).toEqual({ error: 'not_found', message: 'No such asset.' })
      }
      await b.api.get(created.body.id).expect(404)
      await b.api.patch(created.body.id, { alt: 'x' }).expect(404)
      await b.api.del(created.body.id).expect(404)
    })

    it('renames, sets and clears alt, and refuses what it cannot take', async () => {
      const { api } = await fixture()
      const created = await api.upload('pixel.png').expect(201)
      let res = await api
        .patch(created.body.id, { name: ' logo v2.png ', alt: 'The logo' })
        .expect(200)
      expect(res.body).toMatchObject({ name: 'logo v2.png', alt: 'The logo' })
      res = await api.patch(created.body.id, { alt: null }).expect(200)
      expect(res.body.alt).toBeNull()
      res = await api.patch(created.body.id, { name: '  ' }).expect(422)
      expect(res.body.fields).toEqual({ name: 'Enter a name.' })
      res = await api.patch(created.body.id, { name: 'x'.repeat(201) }).expect(422)
      expect(res.body.fields).toEqual({ name: 'Use at most 200 characters.' })
      res = await api.patch(created.body.id, { alt: 'x'.repeat(501) }).expect(422)
      expect(res.body.fields).toEqual({ alt: 'Use at most 500 characters.' })
      res = await api.patch(created.body.id, { mime: 'image/png' }).expect(422)
      expect(res.body.fields).toEqual({ mime: 'Unknown field.' })
    })

    /**
     * The guard tested the raw input and then stored the *normalised* one, so a
     * name that survives the first test and not the second was accepted and
     * silently became `upload.png`. That fallback is for a filename the client
     * never sent, not for a form somebody filled in: a rename that quietly
     * renames the file to something else is worse than a refusal.
     */
    it('refuses a name that normalises away, not only one that arrives empty', async () => {
      const { api } = await fixture()
      const created = await api.upload('pixel.png').expect(201)
      for (const name of ['a/', '///', 'dir\\', '.././']) {
        const res = await api.patch(created.body.id, { name }).expect(422)
        expect(res.body.fields).toEqual({ name: 'Enter a name.' })
      }
      // And the row is untouched by any of them.
      expect((await api.get(created.body.id).expect(200)).body.name).toBe('pixel.png')
    })

    it('deletes the row and the bytes, and lowers the counter', async () => {
      const { api, projectId } = await fixture()
      const created = await api.upload('wide.png').expect(201)
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      const key = (await rows.findById(created.body.id).lean().exec())!.storageKey
      const store = app.get<AssetStore>(ASSET_STORE)
      expect(await store.head(key)).not.toBeNull()

      await api.del(created.body.id).expect(204)
      await api.get(created.body.id).expect(404)
      expect(await store.head(key)).toBeNull()
      const projects = app.get<Model<ProjectDocument>>(getModelToken(Project.name))
      expect((await projects.findById(projectId).lean().exec())!.assetBytes).toBe(0)
      // The bytes are free to come back as a new asset.
      const again = await api.upload('wide.png').expect(201)
      expect(again.body.id).not.toBe(created.body.id)
    })

    it('answers an empty references list for an unused asset', async () => {
      const { api } = await fixture()
      const created = await api.upload('pixel.png').expect(201)
      const res = await api.references(created.body.id).expect(200)
      expect(res.body).toEqual({ usedBy: [] })
    })
  })

  it('tells the dashboard the cap on the project view', async () => {
    const { cookie, slug } = await fixture()
    const res = await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}`)
      .set('Cookie', cookie)
      .expect(200)
    expect(res.body.limits).toEqual({ assetMaxBytes: 25 * 1024 * 1024 })
  })
})

describe('an upload over the cap', () => {
  let harness: TestApp
  let api: AssetsClient
  let cookie: string[]
  let slug: string
  beforeAll(async () => {
    harness = await withTestApp({ env: { ASSET_MAX_BYTES: '64kb' } })
    const session = await registerAndLogin(harness.app)
    cookie = session.cookie
    const project = await createProject(harness.app, cookie)
    slug = project.slug
    api = assets(harness.app, cookie, project.slug)
  })
  afterAll(() => harness?.close())

  /**
   * Posted by hand rather than through supertest, and that is the point.
   *
   * The cap bounds the *whole request*, so the server answers 413 and stops
   * reading rather than draining the rest — draining is what would make an
   * over-cap upload unbounded. supertest is still writing the multipart body
   * when that happens, and superagent surfaces its own client-side `write
   * EPIPE` in place of the 413 the server had already sent: the test reddened
   * on a race it was not testing, intermittently, and passed whenever the
   * refusal happened to land after the last write. `postRaw` tolerates a write
   * that fails because the answer has already come, which is the behaviour
   * under test rather than an accident of it.
   */
  it('is a 413 with the configured cap in its sentence, and leaves nothing behind', async () => {
    const BOUNDARY = 'quillet-over-cap'
    // The real fixture's bytes, 388 KB of them against a 64 KB cap.
    const chunks = [
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="noise.jpg"\r\n` +
          'Content-Type: image/jpeg\r\n\r\n',
      ),
      readFileSync(join(FIXTURES, 'noise.jpg')),
      Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
    ]
    const res = await postRaw(
      harness.app,
      `/api/v1/projects/${slug}/assets`,
      {
        cookie: cookie.join('; '),
        'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
        // Chunked, so the refusal comes from the bytes read rather than from a
        // declared length — that case is the one below.
        'transfer-encoding': 'chunked',
      },
      chunks,
    )
    expect(res.status).toBe(413)
    expect(res.body).toEqual({
      error: 'payload_too_large',
      message: 'Files may be at most 64 KB.',
    })
    const list = await api.list().expect(200)
    expect(list.body.items).toEqual([])
    expect(list.body.usage.bytes).toBe(0)
  })

  it('still takes a file under it', async () => {
    await api.upload('pixel.png').expect(201)
  })

  it('bounds the whole request, not one part: many parts each under the cap', async () => {
    const BOUNDARY = 'quillet-many-parts'
    const part = (index: number) =>
      Buffer.concat([
        Buffer.from(
          `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="p${index}.bin"\r\n` +
            'Content-Type: application/octet-stream\r\n\r\n',
        ),
        Buffer.alloc(32 * 1024, 0x7a),
        Buffer.from('\r\n'),
      ])
    // Ten parts of 32 KB: every one of them under the 64 KB cap, 320 KB together.
    const chunks = [
      ...Array.from({ length: 10 }, (_, index) => part(index)),
      Buffer.from(`--${BOUNDARY}--\r\n`),
    ]
    const res = await postRaw(
      harness.app,
      `/api/v1/projects/${slug}/assets`,
      {
        cookie: cookie.join('; '),
        'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
        'transfer-encoding': 'chunked',
      },
      chunks,
    )
    expect(res.status).toBe(413)
    expect(res.body).toEqual({
      error: 'payload_too_large',
      message: 'Files may be at most 64 KB.',
    })
    const list = await api.list().expect(200)
    expect(list.body.items).toHaveLength(1)
  })

  it('refuses a declared length over the cap before a byte of the body is read', async () => {
    const BOUNDARY = 'quillet-declared'
    const opening = Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="big.bin"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
    )
    // The body is never finished: an answer can only have come from the header.
    const res = await postRaw(
      harness.app,
      `/api/v1/projects/${slug}/assets`,
      {
        cookie: cookie.join('; '),
        'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
        'content-length': String(64 * 1024 * 1024),
      },
      [opening],
      false,
    )
    expect(res.status).toBe(413)
    expect(res.body).toEqual({
      error: 'payload_too_large',
      message: 'Files may be at most 64 KB.',
    })
  })
})

describe('a project at its quota', () => {
  let harness: TestApp
  let api: AssetsClient
  beforeAll(async () => {
    harness = await withTestApp({ env: { ASSET_PROJECT_QUOTA_BYTES: '64kb' } })
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    api = assets(harness.app, cookie, project.slug)
  })
  afterAll(() => harness?.close())

  it('refuses with 409 quota_exceeded, names the numbers, and reverses the reservation', async () => {
    const small = await api.upload('pixel.png').expect(201)
    const res = await api.upload('noise.jpg').expect(409)
    expect(res.body).toEqual({
      error: 'quota_exceeded',
      message: expect.stringMatching(
        /^This project has used .* of its 64 KB; delete something first\.$/,
      ),
      usedBytes: small.body.size,
      quotaBytes: 64 * 1024,
    })
    const list = await api.list().expect(200)
    expect(list.body.usage).toEqual({ bytes: small.body.size, quotaBytes: 65536 })
    await api.del(small.body.id).expect(204)
    await api.upload('still.gif').expect(201)
  })
})

describe('a project whose row predates the asset counter', () => {
  let harness: TestApp
  let api: AssetsClient
  let projectId: string
  beforeAll(async () => {
    harness = await withTestApp({ env: { ASSET_PROJECT_QUOTA_BYTES: '64kb' } })
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    projectId = project.id
    api = assets(harness.app, cookie, project.slug)
  })
  afterAll(() => harness?.close())

  /** A row as it stood before `assetBytes` existed: the field is simply absent. */
  const forget = async () => {
    const projects = harness.app.get<Model<ProjectDocument>>(getModelToken(Project.name))
    await projects.updateOne({ _id: projectId }, { $unset: { assetBytes: '' } }).exec()
  }

  it('is held to the quota by its first upload rather than exempted from it', async () => {
    await forget()
    const res = await api.upload('noise.jpg').expect(409)
    expect(res.body).toMatchObject({
      error: 'quota_exceeded',
      usedBytes: 0,
      quotaBytes: 64 * 1024,
    })
    const list = await api.list().expect(200)
    expect(list.body.items).toEqual([])
  })

  it('still takes a file that fits inside it', async () => {
    await forget()
    await api.upload('pixel.png').expect(201)
  })
})

describe('the upload rate limit', () => {
  let harness: TestApp
  let api: AssetsClient
  beforeAll(async () => {
    harness = await withTestApp({
      env: { ASSET_UPLOAD_RATE_LIMIT: '2', ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS: '60000' },
    })
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    api = assets(harness.app, cookie, project.slug)
  })
  afterAll(() => harness?.close())

  it('counts per actor and answers 429 with Retry-After before reading the body', async () => {
    await api.upload('pixel.png').expect(201)
    await api.upload('pixel.png').expect(200)
    const res = await api.upload('sample.pdf').expect(429)
    expect(res.body).toEqual({ error: 'rate_limited', message: expect.any(String) })
    expect(res.headers['retry-after']).toBe('60')
    const list = await api.list().expect(200)
    expect(list.body.items).toHaveLength(1)
  })
})

describe('a multipart body that ends early', () => {
  let harness: TestApp
  let app: INestApplication
  let cookie: string[]
  let slug: string

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    const session = await registerAndLogin(app)
    cookie = session.cookie
    const project = await createProject(app, cookie)
    slug = project.slug
  })
  afterAll(() => harness?.close())

  const BOUNDARY = 'quillet-cut-short'
  const opening = Buffer.from(
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="pixel.png"\r\n` +
      'Content-Type: image/png\r\n\r\n',
  )
  const png = () => readFileSync(join(FIXTURES, 'pixel.png'))

  it.each([
    [
      'the closing boundary never arrives',
      () => Buffer.concat([opening, png(), Buffer.from('\r\n')]),
    ],
    ['the body is cut mid-part', () => Buffer.concat([opening, png().subarray(0, 20)])],
  ])('answers 422 on _form when %s', async (_, make) => {
    const res = await postRaw(
      app,
      `/api/v1/projects/${slug}/assets`,
      {
        cookie: cookie.join('; '),
        'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
        'content-length': String(make().length),
      },
      make(),
    )
    expect(res.status).toBe(422)
    expect(res.body).toMatchObject({
      error: 'validation_failed',
      fields: { _form: 'This upload could not be read; send it again.' },
    })
  })
})

describe('folders', () => {
  let harness: TestApp
  let app: INestApplication
  let cookie: string[]
  let folderSlug: string
  let brandId: string

  /** Well formed, and no folder has it. */
  const UNKNOWN_FOLDER = '65f0000000000000000000aa'
  /** Not an ObjectId at all: this one is refused by `assertExists`'s validity check. */
  const MALFORMED_FOLDER = 'not-an-id'

  const idsOf = (res: { body: { items: { id: string }[] } }): string[] =>
    res.body.items.map((item) => item.id)

  /** The upload spools currently sitting in `os.tmpdir()`. */
  async function spooled(): Promise<Set<string>> {
    const names = await readdir(tmpdir())
    return new Set(names.filter((name) => name.startsWith('quillet-upload-')))
  }

  /**
   * A tiny PNG of exactly this colour, as an upload part. Dedup is on the
   * bytes, so a test that needs an asset of its own asks for a colour no other
   * test in this block uses rather than racing the fixtures for a free one.
   */
  async function swatch(colour: string): Promise<[Buffer, string]> {
    const bytes = await sharp({
      create: { width: 4, height: 4, channels: 3, background: colour },
    })
      .png()
      .toBuffer()
    return [bytes, `swatch${colour.slice(1)}.png`]
  }

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    const session = await registerAndLogin(app)
    cookie = session.cookie
    folderSlug = (await createProject(app, cookie)).slug
    const made = await request(app.getHttpServer())
      .post(`/api/v1/projects/${folderSlug}/folders`)
      .set('Cookie', cookie)
      .send({ name: 'Brand' })
      .expect(201)
    brandId = made.body.id as string
  })
  afterAll(() => harness?.close())

  it('uploads into a folder, and to the root by default', async () => {
    const client = assets(app, cookie, folderSlug)
    const inFolder = await client.upload('pixel.png', { folder: brandId }).expect(201)
    expect(inFolder.body.folderId).toBe(brandId)

    const atRoot = await client.upload('wide.png').expect(201)
    expect(atRoot.body.folderId).toBeNull()
  })

  it('refuses an upload naming a folder that is not there', async () => {
    const refused = await assets(app, cookie, folderSlug)
      .upload('noise.jpg', { folder: UNKNOWN_FOLDER })
      .expect(422)
    expect(refused.body.fields.folder).toBe('No such folder.')
    expect(refused.body.message).toBe('Could not upload the file.')
  })

  it('refuses a listing naming a folder that is not there', async () => {
    const refused = await assets(app, cookie, folderSlug).list({ folder: UNKNOWN_FOLDER })
    expect(refused.status).toBe(422)
    expect(refused.body.fields.folder).toBe('No such folder.')
    expect(refused.body.message).toBe('Could not list the files.')
  })

  it('refuses a move into a folder that is not there', async () => {
    const client = assets(app, cookie, folderSlug)
    const made = await client.upload('animated.gif').expect(201)
    const refused = await client.patch(made.body.id, { folderId: UNKNOWN_FOLDER }).expect(422)
    expect(refused.body.fields.folderId).toBe('No such folder.')
    expect(refused.body.message).toBe('Could not save the file.')
  })

  /**
   * A well-formed id that misses and an id that is not an ObjectId at all take
   * different routes through `assertExists` — a lookup that finds nothing, and
   * the validity check before it. Both owe the caller the same 422; the second
   * is the one that would otherwise be a 500 from a cast.
   */
  it('refuses a folder id that is not an id at all, on every path', async () => {
    const client = assets(app, cookie, folderSlug)
    const made = await client.upload('animated.webp').expect(201)

    const uploaded = await client.upload('huge.png', { folder: MALFORMED_FOLDER }).expect(422)
    expect(uploaded.body.fields.folder).toBe('No such folder.')
    expect(uploaded.body.message).toBe('Could not upload the file.')

    const listed = await client.list({ folder: MALFORMED_FOLDER })
    expect(listed.status).toBe(422)
    expect(listed.body.fields.folder).toBe('No such folder.')
    expect(listed.body.message).toBe('Could not list the files.')

    const moved = await client.patch(made.body.id, { folderId: MALFORMED_FOLDER }).expect(422)
    expect(moved.body.fields.folderId).toBe('No such folder.')
    expect(moved.body.message).toBe('Could not save the file.')
  })

  /**
   * The Task 4 Critical, one layer up: Mongoose casts an ObjectId hex string
   * case-insensitively, so `assertExists` happily resolves an id the caller
   * shouted — and anything downstream that keeps the caller's raw string then
   * compares or stores a value that matches nothing. Every path has to carry
   * the canonical id off the resolved document.
   */
  it('resolves a folder id spelled in a different case, on every path', async () => {
    const client = assets(app, cookie, folderSlug)
    const shouted = brandId.toUpperCase()
    // That the stored spelling is canonical lower-case hex, which is what
    // makes shouting it a spelling the API itself would never write — for the
    // ids that have a letter to shout, which is all but one in ~18,000. NOT
    // `expect(shouted).not.toBe(brandId)`: a 24-character hex id whose
    // characters happen to include no `a`-`f` is a perfectly legal ObjectId,
    // and roughly one run in a hundred thousand would have failed on a
    // difference that was never there to find.
    expect(brandId).toMatch(/^[0-9a-f]{24}$/)

    const uploaded = await client.upload('rotated.jpg', { folder: shouted }).expect(201)
    expect(uploaded.body.folderId).toBe(brandId)

    const listed = await client.list({ folder: shouted }).expect(200)
    expect(idsOf(listed)).toContain(uploaded.body.id)

    const atRoot = await client.upload('animated-rotated.webp').expect(201)
    const moved = await client.patch(atRoot.body.id, { folderId: shouted }).expect(200)
    expect(moved.body.folderId).toBe(brandId)
  })

  it('filters the listing by folder, and composes with the other filters', async () => {
    const client = assets(app, cookie, folderSlug)
    const inFolder = await client.upload('photo.jpg', { folder: brandId }).expect(201)
    const pngInFolder = await client
      .upload(await swatch('#cc3366'), { folder: brandId })
      .expect(201)
    const atRoot = await client.upload('clean.svg').expect(201)

    const listed = await client.list({ folder: brandId }).expect(200)
    expect(idsOf(listed)).toContain(inFolder.body.id)
    expect(idsOf(listed)).not.toContain(atRoot.body.id)

    // Both halves, deliberately: an exclusion on its own also passes on an
    // empty page, so a root clause that matched *nothing* would look right.
    const root = await client.list({ folder: 'root' }).expect(200)
    expect(idsOf(root)).toContain(atRoot.body.id)
    expect(idsOf(root)).not.toContain(inFolder.body.id)

    // photo.jpg is a JPEG, so a PNG filter inside the same folder excludes it
    // — while the swatch, which is inside the folder and is a PNG, survives
    // both clauses. Same reason as above: an exclusion alone cannot tell a
    // composed filter from one that returns nothing at all.
    const narrowed = await client.list({ folder: brandId, mime: 'image/png' }).expect(200)
    expect(idsOf(narrowed)).toContain(pngInFolder.body.id)
    expect(idsOf(narrowed)).not.toContain(inFolder.body.id)
  })

  /**
   * The dashboard builds this query string from form state, where "no folder
   * chosen" is the empty string — which has to mean the same as sending
   * nothing at all, exactly as an empty `q` does.
   */
  it('treats an empty folder parameter as no filter', async () => {
    const client = assets(app, cookie, folderSlug)
    const inFolder = await client.upload(await swatch('#1188ee'), { folder: brandId }).expect(201)
    const atRoot = await client.upload(await swatch('#ee8811')).expect(201)

    // Absent and empty answer the same page: everything, wherever it lives.
    const listed = await client.list({ folder: '' }).expect(200)
    expect(idsOf(listed)).toEqual(expect.arrayContaining([inFolder.body.id, atRoot.body.id]))
  })

  it('moves a file with PATCH, and back to the root', async () => {
    const client = assets(app, cookie, folderSlug)
    const made = await client.upload('still.gif').expect(201)

    const moved = await client.patch(made.body.id, { folderId: brandId }).expect(200)
    expect(moved.body.folderId).toBe(brandId)

    const home = await client.patch(made.body.id, { folderId: null }).expect(200)
    expect(home.body.folderId).toBeNull()
  })

  it('keeps dedup’s promise: the same bytes return the existing asset, unmoved', async () => {
    const client = assets(app, cookie, folderSlug)
    const first = await client.upload('sample.pdf').expect(201)
    const again = await client.upload('sample.pdf', { folder: brandId }).expect(200)
    expect(again.body.id).toBe(first.body.id)
    expect(again.body.folderId).toBeNull()
  })

  /**
   * §7: a folder is an authoring concept and `toInlinedAsset` never emits it,
   * so a move that changes nothing else re-resolves to a byte-identical
   * payload. Announcing it would purge every referring document's delivery
   * cache entry for a change no reader can see.
   */
  it('announces a patch only when a delivery-visible field changed', async () => {
    const client = assets(app, cookie, folderSlug)
    const asset = await client.upload(await swatch('#22aa66'), { folder: brandId }).expect(201)
    const emitAsync = jest.spyOn(app.get(EventEmitter2), 'emitAsync')
    try {
      await client.patch(asset.body.id, { folderId: null }).expect(200)
      expect(emitAsync.mock.calls.filter(([name]) => name === ASSET_CHANGED)).toEqual([])

      // A patch that also carries a delivery-visible field still announces.
      await client.patch(asset.body.id, { folderId: brandId, alt: 'Moved' }).expect(200)
      expect(emitAsync.mock.calls.filter(([name]) => name === ASSET_CHANGED)).toHaveLength(1)
    } finally {
      emitAsync.mockRestore()
    }
  })

  /**
   * Every refusal `upload()` can raise before it has stored anything still owes
   * the caller the same thing: the spooled body removed. The folder check is
   * the one that made this matter — it is the first to need a database round
   * trip, and a dashboard holding a folder id another author has deleted fires
   * it in ordinary use.
   *
   * Asserted as "nothing NEW survives" rather than a count, because the temp
   * directory is shared with the other three Jest workers: a concurrent
   * upload's spool appears and is removed within milliseconds, while the leak
   * this guards against is permanent. The poll is what tells the two apart.
   *
   * The budget is ten seconds and not the two it started at. Two is plenty for
   * this request's own spool — it is gone before the 422 is written — but the
   * files being waited on may belong to another worker, and "within
   * milliseconds" is the common case rather than the bound: a worker spooling
   * a large upload behind a loaded box holds one for longer than that. This
   * assertion cannot false-PASS, so a longer wait costs nothing but the time a
   * genuine leak takes to report, and it buys a gate that is read rather than
   * re-run. The `it` carries a timeout of its own to sit above the budget,
   * which is what `jest.config.js` means by "the one genuinely long test asks
   * for a timeout of its own".
   */
  it.each<[string, { alt?: string; visibility?: string; folder?: string }]>([
    ['the alt is too long', { alt: 'a'.repeat(501) }],
    ['the visibility is not one of ours', { visibility: 'sideways' }],
    ['the folder is not there', { folder: UNKNOWN_FOLDER }],
  ])(
    'removes the spooled upload when %s',
    async (_, parts) => {
      const client = assets(app, cookie, folderSlug)
      const before = await spooled()

      await client.upload('wide.png', parts).expect(422)

      let leaked: string[] = []
      for (let attempt = 0; attempt < 200; attempt++) {
        leaked = [...(await spooled())].filter((name) => !before.has(name))
        if (leaked.length === 0) break
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(leaked).toEqual([])
    },
    20_000,
  )
})
