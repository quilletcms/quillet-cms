import type { INestApplication } from '@nestjs/common'
import { get as httpGet } from 'node:http'
import { mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import { ConfigService } from '../src/config/config.module'
import { JsonLogger } from '../src/common/logging/logger'
import {
  assets,
  createProject,
  FIXTURES,
  registerAndLogin,
  type AssetsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

type Fixture = { media: AssetsClient; slug: string; cookie: string[] }

/** What an upload answered with — `AssetView`, as far as these suites read it. */
type Uploaded = { id: string; size: number; sha256: string; name: string; mime: string }

/** A WOFF2 header: the sniffer calls it `font/woff2`, which is on the allow-list. */
const WOFF2 = Buffer.concat([
  Buffer.from('wOF2'),
  Buffer.from([0x00, 0x01, 0x00, 0x00]),
  Buffer.alloc(40, 0),
])

describe('delivering asset bytes', () => {
  let harness: TestApp
  let app: INestApplication
  let fx: Fixture
  let pdf: Uploaded
  let png: Uploaded
  let svg: Uploaded
  let gif: Uploaded
  let font: Uploaded

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    fx = { media: assets(app, cookie, project.slug), slug: project.slug, cookie }
    // Once each, in one place: the same bytes uploaded twice are the same
    // asset, so a second `upload()` of a fixture answers 200 with the first
    // one's id rather than creating anything.
    pdf = (await fx.media.upload('sample.pdf').expect(201)).body as Uploaded
    png = (await fx.media.upload('pixel.png').expect(201)).body as Uploaded
    svg = (await fx.media.upload('clean.svg').expect(201)).body as Uploaded
    gif = (await fx.media.upload('animated.gif').expect(201)).body as Uploaded
    font = (await fx.media.upload([WOFF2, 'brand.woff2']).expect(201)).body as Uploaded
  })
  afterAll(() => harness?.close())

  const bytesOf = (slug: string, id: string, query = '') =>
    request(app.getHttpServer()).get(`/d/v1/${slug}/assets/${id}${query}`)

  it('serves the original with every header of §6.1, and no key', async () => {
    const res = await bytesOf(fx.slug, pdf.id).expect(200)
    expect(res.headers['content-type']).toBe('application/pdf')
    expect(res.headers['content-length']).toBe(String(pdf.size))
    expect(res.headers['content-disposition']).toBe(
      `inline; filename="sample.pdf"; filename*=UTF-8''sample.pdf`,
    )
    expect(res.headers.etag).toBe(`"${pdf.sha256}"`)
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(res.headers['accept-ranges']).toBe('bytes')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['content-security-policy']).toBeUndefined()
    // Nothing about the answer depends on a request header, which is exactly
    // why this route has no `Vary` where a content response has one (§6.1).
    expect(res.headers.vary).toBeUndefined()
    expect(res.headers['x-request-id']).toBeDefined()
    expect(res.headers['access-control-allow-origin']).toBe('*')
    expect(Buffer.from(res.body).equals(readFileSync(join(FIXTURES, 'sample.pdf')))).toBe(true)
  })

  it('answers HEAD with the headers and no body', async () => {
    const res = await request(app.getHttpServer())
      .head(`/d/v1/${fx.slug}/assets/${pdf.id}`)
      .expect(200)
    expect(res.headers['content-length']).toBe(String(pdf.size))
    expect(res.headers.etag).toBe(`"${pdf.sha256}"`)
    expect(res.headers['content-type']).toBe('application/pdf')
    expect(res.headers['accept-ranges']).toBe('bytes')
    expect(res.text ?? '').toBe('')
  })

  it('answers 304 to a matching If-None-Match, keeping ETag and Cache-Control', async () => {
    const res = await bytesOf(fx.slug, png.id).set('If-None-Match', `"${png.sha256}"`).expect(304)
    expect(res.headers.etag).toBe(`"${png.sha256}"`)
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    await bytesOf(fx.slug, png.id).set('If-None-Match', '"other"').expect(200)
    await bytesOf(fx.slug, png.id).set('If-None-Match', '*').expect(304)
  })

  it('honours one Range with 206 and Content-Range, and refuses an unsatisfiable one with 416', async () => {
    const all = readFileSync(join(FIXTURES, 'sample.pdf'))
    let res = await bytesOf(fx.slug, pdf.id).set('Range', 'bytes=2-9').expect(206)
    expect(res.headers['content-range']).toBe(`bytes 2-9/${pdf.size}`)
    expect(res.headers['content-length']).toBe('8')
    expect(Buffer.from(res.body).equals(all.subarray(2, 10))).toBe(true)

    // A suffix range: the last eight bytes, which is how a player reads a trailer.
    res = await bytesOf(fx.slug, pdf.id).set('Range', 'bytes=-8').expect(206)
    expect(res.headers['content-range']).toBe(`bytes ${pdf.size - 8}-${pdf.size - 1}/${pdf.size}`)
    expect(Buffer.from(res.body).equals(all.subarray(pdf.size - 8))).toBe(true)

    res = await bytesOf(fx.slug, pdf.id).set('Range', `bytes=${pdf.size}-`).expect(416)
    expect(res.headers['content-range']).toBe(`bytes */${pdf.size}`)

    // Two ranges are ignored: the whole body, 200.
    res = await bytesOf(fx.slug, pdf.id).set('Range', 'bytes=0-1,4-5').expect(200)
    expect(res.headers['content-range']).toBeUndefined()
    expect(res.headers['content-length']).toBe(String(pdf.size))
    // So is a unit this route does not serve.
    await bytesOf(fx.slug, pdf.id).set('Range', 'items=0-1').expect(200)
  })

  it('serves an SVG under its content type and a sandboxing CSP', async () => {
    const res = await bytesOf(fx.slug, svg.id).expect(200)
    expect(res.headers['content-type']).toBe('image/svg+xml; charset=utf-8')
    expect(res.headers['content-security-policy']).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    )
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(Buffer.from(res.body).toString('utf8')).toBe(
      readFileSync(join(FIXTURES, 'clean.svg'), 'utf8'),
    )
  })

  /**
   * The two passthroughs §7 names, pinned here rather than in Task 6: an
   * animated GIF and an SVG are served as they were uploaded whatever the
   * query asks for, because neither can be re-encoded without losing what it
   * is. Until the variant machinery exists, *every* query answers the original
   * — these two are the ones that must still answer it afterwards.
   */
  it('ignores the variant query on an animated GIF and on an SVG', async () => {
    const original = readFileSync(join(FIXTURES, 'animated.gif'))
    const res = await bytesOf(fx.slug, gif.id, '?w=320&f=webp').expect(200)
    expect(res.headers['content-type']).toBe('image/gif')
    expect(res.headers.etag).toBe(`"${gif.sha256}"`)
    expect(Buffer.from(res.body).equals(original)).toBe(true)

    const vector = await bytesOf(fx.slug, svg.id, '?w=320&f=png').expect(200)
    expect(vector.headers['content-type']).toBe('image/svg+xml; charset=utf-8')
    expect(vector.headers.etag).toBe(`"${svg.sha256}"`)
  })

  it('downloads what it does not render inline', async () => {
    const res = await bytesOf(fx.slug, font.id).expect(200)
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="brand\.woff2"/)
    expect(res.headers['content-type']).toBe('font/woff2')
  })

  it('404s an unparseable id, an unknown id, another project’s id and an unknown project, uncached', async () => {
    const other = await createProject(app, (await registerAndLogin(app)).cookie)
    for (const path of [
      `/d/v1/${fx.slug}/assets/not-an-id`,
      `/d/v1/${fx.slug}/assets/zzzzzzzzzzzzzzzzzzzzzzzzzz`,
      `/d/v1/${other.slug}/assets/${png.id}`,
      `/d/v1/no-such-project/assets/${png.id}`,
      `/d/v1/${fx.slug}/assets/list`,
    ]) {
      const res = await request(app.getHttpServer()).get(path).expect(404)
      expect(res.body).toEqual({ error: 'not_found', message: 'Not found.' })
      expect(res.headers['cache-control']).toBe('no-store')
    }
  })

  it('404s after the asset is deleted', async () => {
    const still = (await fx.media.upload('still.gif').expect(201)).body as Uploaded
    await bytesOf(fx.slug, still.id).expect(200)
    await fx.media.del(still.id).expect(204)
    await bytesOf(fx.slug, still.id).expect(404)
  })

  it('is not rate limited and needs no Authorization', async () => {
    for (let n = 0; n < 5; n++) await bytesOf(fx.slug, png.id).expect(200)
  })
})

/**
 * The failure paths, watched.
 *
 * This route is public and unauthenticated, so every one of them has to be
 * deliberate: no stack trace, no storage detail, no bucket name, and no log
 * line for a reader who simply closed a tab. A harness of its own, because
 * proving that means reading what the application wrote.
 */
describe('when an asset’s bytes cannot be served', () => {
  let harness: TestApp
  let app: INestApplication
  let fx: Fixture
  let root: string
  const lines: string[] = []
  const records = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>)

  beforeAll(async () => {
    harness = await withTestApp({
      logger: new JsonLogger({
        level: 'debug',
        stream: {
          write(chunk: string) {
            lines.push(chunk)
            return true
          },
        },
      }),
    })
    app = harness.app
    root = app.get(ConfigService).get().assets.diskRoot
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    fx = { media: assets(app, cookie, project.slug), slug: project.slug, cookie }
  })
  afterAll(() => harness?.close())

  beforeEach(() => {
    lines.length = 0
  })

  const bytesOf = (id: string, query = '') =>
    request(app.getHttpServer()).get(`/d/v1/${fx.slug}/assets/${id}${query}`)

  /** Every line the exception filter wrote, whatever the level. */
  const failures = () =>
    records().filter((record) => String(record.message ?? '').includes('Unhandled exception'))

  /**
   * A row whose bytes are gone — a restore from two different moments (§12) —
   * is the one 404 this route answers *after* it has decided what to serve, so
   * it is also the only one that has to unwind the headers it already set.
   */
  it('404s a row whose bytes are missing, with no ETag and no immutable caching', async () => {
    const asset = (await fx.media.upload('wide.png').expect(201)).body as Uploaded
    await rm(await keyOf(root, asset.id))

    const res = await bytesOf(asset.id).expect(404)
    expect(res.body).toEqual({ error: 'not_found', message: 'Not found.' })
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers['content-type']).toMatch(/application\/json/)
    // Express adds a weak tag of its own over the envelope; what must not
    // survive is the asset's, which promised bytes this answer does not carry.
    expect(res.headers.etag).not.toBe(`"${asset.sha256}"`)
    expect(res.headers['content-disposition']).toBeUndefined()
    expect(res.headers['accept-ranges']).toBeUndefined()
  })

  /**
   * The disk adapter refuses a key that is a symlink out of its root rather
   * than answering `null`, deliberately: a 404 would hide a planted link on a
   * route that serves bytes to anyone who has the URL. That refusal is not an
   * outage and must not read as one — it is a logged 500 whose body says
   * nothing about storage, not the 503 that means "retry shortly".
   */
  it('answers a planted symlink with a logged 500 that names nothing', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'quillet-outside-'))
    try {
      await writeFile(join(outside, 'secret.txt'), 'secret')
      const asset = (await fx.media.upload('photo.jpg').expect(201)).body as Uploaded
      const key = await keyOf(root, asset.id)
      await rm(key)
      await symlink(join(outside, 'secret.txt'), key)

      const res = await bytesOf(asset.id).expect(500)
      expect(res.body).toEqual({ error: 'internal', message: 'Something went wrong.' })
      // Not a 503: the store is fine, and "retry shortly" would be a lie that
      // files tampering as an outage. Nor cached, nor still wearing the
      // asset's identity.
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.headers.etag).not.toBe(`"${asset.sha256}"`)
      expect(res.headers['content-disposition']).toBeUndefined()
      const answer = JSON.stringify(res.body) + JSON.stringify(res.headers)
      expect(answer).not.toContain(root)
      expect(answer).not.toContain('secret')
      expect(answer).not.toContain('asset root')
      // Logged, though, and with the key: a link under the asset root is
      // somebody's doing, and the operator is the one who can act on it.
      expect(records().some((record) => String(record.message ?? '').includes('asset root'))).toBe(
        true,
      )
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  /**
   * A reader closing a tab is the common case, not an incident. The store's
   * stream is destroyed on the way out — on S3 it is a pooled socket the SDK
   * cannot reuse until it is drained or destroyed — and nothing is reported:
   * the response is already committed, so there is no status left to change
   * and no envelope left to send.
   */
  it('drops a client that disconnects mid-stream without reporting a failure', async () => {
    const big = (await fx.media.upload('noise.jpg').expect(201)).body as Uploaded
    const { port } = app.getHttpServer().address() as AddressInfo

    await new Promise<void>((resolve) => {
      const req = httpGet(
        { host: '127.0.0.1', port, path: `/d/v1/${fx.slug}/assets/${big.id}` },
        (res) => {
          // At the headers, before the body is read: four hundred kilobytes do
          // not fit in a socket buffer, so the server is still writing.
          res.destroy()
          req.destroy()
          // A tick for the server to notice the socket go.
          setTimeout(resolve, 200)
        },
      )
      req.on('error', () => resolve())
    })

    expect(failures()).toEqual([])
    // And the next reader is served as if nothing had happened.
    const res = await bytesOf(big.id).expect(200)
    expect(res.headers['content-length']).toBe(String(big.size))
  })
})

/** Where `{projectId}/{assetId}/original` landed under the disk root (§4.2). */
async function keyOf(root: string, assetId: string): Promise<string> {
  for (const project of await readdir(root)) {
    const candidate = join(root, project, assetId, 'original')
    try {
      await stat(candidate)
      return candidate
    } catch {
      continue
    }
  }
  throw new Error(`no stored bytes for asset ${assetId} under ${root}`)
}
