import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { get as httpGet } from 'node:http'
import { mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import request from 'supertest'
import sharp from 'sharp'
import { Asset, type AssetDocument } from '../src/assets/schemas/asset.schema'
import { ASSET_STORE, variantKey, type AssetStore } from '../src/assets/store/asset-store'
import { VariantsService } from '../src/assets/variants.service'
import { ConfigService } from '../src/config/config.module'
import { DeliveryCacheService } from '../src/delivery/delivery-cache.service'
import { JsonLogger } from '../src/common/logging/logger'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  FIXTURES,
  registerAndLogin,
  type AssetsClient,
  type DeliveryClient,
  type DeliveryContentQuery,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

type Fixture = { media: AssetsClient; slug: string; cookie: string[] }

/** What an upload answered with — `AssetView`, as far as these suites read it. */
type Uploaded = {
  id: string
  size: number
  sha256: string
  name: string
  mime: string
  width: number | null
}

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

  /**
   * The `@Head` handler has to be the one that answers `HEAD`.
   *
   * Express answers a HEAD with a path's GET route whenever that route has no
   * HEAD handler of its own, and it takes the first matching route — so with
   * `@Get(':id')` registered first, every HEAD ran the GET handler, opened the
   * store, and streamed the whole object only for Node to discard the body at
   * the socket. On S3 that is a full GetObject, in bandwidth and in cost, for a
   * request whose entire point is that it carries no bytes.
   */
  it('answers HEAD without reading a byte from the store', async () => {
    const reads: string[] = []
    const store = app.get<AssetStore>(ASSET_STORE)
    const get = store.get.bind(store)
    const spy = jest.spyOn(store, 'get').mockImplementation(async (key, range) => {
      reads.push(key)
      return get(key, range)
    })
    try {
      await request(app.getHttpServer()).head(`/d/v1/${fx.slug}/assets/${pdf.id}`).expect(200)
      expect(reads).toEqual([])
      // And a GET of the same URL still reads it, so the spy is watching the
      // call this one is meant to have skipped.
      await bytesOf(fx.slug, pdf.id).expect(200)
      expect(reads).toHaveLength(1)
    } finally {
      spy.mockRestore()
    }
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
    // 416 is storable once an explicit `public, max-age` says so, and this
    // route sends no `Vary` — so a 416 wearing the asset's own freshness lets
    // one client's bogus Range make a shared cache answer 416 to everyone for
    // a year, with `immutable` forbidding the revalidation that would undo it.
    // It is a failure, so it retracts what a 200 had promised.
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers.etag).toBeUndefined()
    expect(res.headers['content-type']).toBeUndefined()
    expect(res.headers['content-disposition']).toBeUndefined()
    expect(res.headers['accept-ranges']).toBeUndefined()
    // The one header that stays: it costs nothing and forbids a guess.
    expect(res.headers['x-content-type-options']).toBe('nosniff')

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

  /**
   * §6.1's ruling: the delivered filename is the one the upload arrived under,
   * and it never moves.
   *
   * `name` is mutable (§5.4) while the `ETag` is the sha256 of the bytes and
   * cannot move on a rename — so serving `name` inside a year of `immutable`
   * meant every cache kept the old download filename for up to twelve months,
   * and a client that did revalidate was told 304 by an unchanged tag. Neither
   * half of that may bend: the tag must stay the bytes (§6.5, and it is the
   * dedup key) and the year is what makes a public asset route cheap. So the
   * delivered filename stops being the mutable one.
   */
  it('serves the upload’s own filename, which a rename does not move', async () => {
    const bytes = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#abcdef' },
    })
      .png()
      .toBuffer()
    const asset = (await fx.media.upload([bytes, 'original-name.png']).expect(201)).body as Uploaded
    expect((await bytesOf(fx.slug, asset.id).expect(200)).headers['content-disposition']).toBe(
      `inline; filename="original-name.png"; filename*=UTF-8''original-name.png`,
    )

    const renamed = await fx.media.patch(asset.id, { name: 'Hero shot.png' }).expect(200)
    expect(renamed.body.name).toBe('Hero shot.png')

    const after = await bytesOf(fx.slug, asset.id).expect(200)
    expect(after.headers['content-disposition']).toBe(
      `inline; filename="original-name.png"; filename*=UTF-8''original-name.png`,
    )
    // The tag is the bytes, and the bytes did not change.
    expect(after.headers.etag).toBe(`"${asset.sha256}"`)
    // A variant downloads under the same immutable name, re-extensioned.
    const variant = await bytesOf(fx.slug, asset.id, '?f=webp').expect(200)
    expect(variant.headers['content-disposition']).toBe(
      `inline; filename="original-name.webp"; filename*=UTF-8''original-name.webp`,
    )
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

  /**
   * `?w=` and `?f=` (§7.1).
   *
   * Declared last because the suite above uploads and then deletes
   * `still.gif`, and an upload of bytes the project already holds is a 200 on
   * the row that exists rather than a new one.
   */
  describe('variants', () => {
    let wide: Uploaded
    let photo: Uploaded
    let still: Uploaded
    const store = () => app.get<AssetStore>(ASSET_STORE)
    const projectOf = async (id: string): Promise<string> => {
      const rows = app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      const row = await rows.findById(id).lean().exec()
      return String(row!.projectId)
    }

    beforeAll(async () => {
      wide = (await fx.media.upload('wide.png').expect(201)).body as Uploaded
      photo = (await fx.media.upload('photo.jpg').expect(201)).body as Uploaded
      // Whether this creates the row or finds the one the delete test left
      // behind does not matter; what is served from it does.
      still = (await fx.media.upload('still.gif')).body as Uploaded
    })

    it('scales and re-encodes a raster image, with no EXIF and the right headers', async () => {
      const res = await bytesOf(fx.slug, wide.id, '?w=640&f=webp').expect(200)
      expect(res.headers['content-type']).toBe('image/webp')
      expect(res.headers.etag).toBe(`"${wide.sha256}-w640-webp"`)
      expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
      expect(res.headers['content-disposition']).toBe(
        `inline; filename="wide.webp"; filename*=UTF-8''wide.webp`,
      )
      expect(res.headers['content-length']).toBe(String(res.body.length))
      const meta = await sharp(Buffer.from(res.body)).metadata()
      expect(meta).toMatchObject({ format: 'webp', width: 640, height: 360 })
      expect(meta.exif).toBeUndefined()
      // Cached under the variant key: the second read finds it in the store.
      const key = variantKey(await projectOf(wide.id), wide.id, 640, 'webp')
      expect(await store().head(key)).not.toBeNull()
      const again = await bytesOf(fx.slug, wide.id, '?w=640&f=webp').expect(200)
      expect(again.headers.etag).toBe(res.headers.etag)
      expect(Buffer.from(again.body).equals(Buffer.from(res.body))).toBe(true)
    })

    it('never upscales and caches under the effective width', async () => {
      const res = await bytesOf(fx.slug, wide.id, '?w=2560').expect(200)
      expect(res.headers.etag).toBe(`"${wide.sha256}-w2400-png"`)
      expect((await sharp(Buffer.from(res.body)).metadata()).width).toBe(2400)
      // `?w=2560` and `?w=2400` are one variant, so there is one cache entry.
      expect(
        await store().head(variantKey(await projectOf(wide.id), wide.id, 2560, 'png')),
      ).toBeNull()
      expect(
        await store().head(variantKey(await projectOf(wide.id), wide.id, 2400, 'png')),
      ).not.toBeNull()

      const avif = await bytesOf(fx.slug, wide.id, '?f=avif').expect(200)
      expect(avif.headers['content-type']).toBe('image/avif')
      expect(avif.headers.etag).toBe(`"${wide.sha256}-w2400-avif"`)
      const jpeg = await bytesOf(fx.slug, wide.id, '?w=320&f=jpeg').expect(200)
      expect((await sharp(Buffer.from(jpeg.body)).metadata()).format).toBe('jpeg')
      expect(jpeg.headers['content-disposition']).toBe(
        `inline; filename="wide.jpg"; filename*=UTF-8''wide.jpg`,
      )
    })

    /**
     * §6.5's identity rule, exercised rather than read back off a header: a
     * variant answers only under its *own* strong tag. A cache in front has to
     * be able to tell `?w=640&f=webp` from the original and from `?w=320` —
     * they are different bytes at the same URL path — without asking.
     */
    it('matches If-None-Match against the variant’s own tag and no other', async () => {
      const variant = `"${wide.sha256}-w640-webp"`
      const query = '?w=640&f=webp'
      await bytesOf(fx.slug, wide.id, query).expect(200)

      const same = await bytesOf(fx.slug, wide.id, query).set('If-None-Match', variant).expect(304)
      expect(same.headers.etag).toBe(variant)
      expect(same.headers['cache-control']).toBe('public, max-age=31536000, immutable')
      expect(same.text).toBeFalsy()

      // The original's tag is not this answer's, and neither is another
      // variant's: both are a 200 with the variant's own.
      for (const held of [`"${wide.sha256}"`, `"${wide.sha256}-w320-webp"`]) {
        const res = await bytesOf(fx.slug, wide.id, query).set('If-None-Match', held).expect(200)
        expect(res.headers.etag).toBe(variant)
      }
      // And `*` matches anything this URL would have served.
      await bytesOf(fx.slug, wide.id, query).set('If-None-Match', '*').expect(304)
    })

    /** `HEAD` answers a variant exactly as `GET` does, minus the bytes (§6.1). */
    it('answers HEAD on a variant with the transform’s headers and no body', async () => {
      // A width of its own: the lock cases below need `w320.webp` still cold.
      const query = '?w=960&f=webp'
      const body = await bytesOf(fx.slug, wide.id, query).expect(200)
      const head = await request(app.getHttpServer())
        .head(`/d/v1/${fx.slug}/assets/${wide.id}${query}`)
        .expect(200)
      expect(head.headers['content-type']).toBe('image/webp')
      expect(head.headers.etag).toBe(`"${wide.sha256}-w960-webp"`)
      expect(head.headers['cache-control']).toBe('public, max-age=31536000, immutable')
      // The length the transform produced, and none of its bytes.
      expect(head.headers['content-length']).toBe(body.headers['content-length'])
      expect(head.text).toBeFalsy()
      // A variant never advertises a range it would not honour.
      expect(head.headers['accept-ranges']).toBeUndefined()
    })

    /**
     * The same defect the original path had, one route over.
     *
     * A HEAD of a variant some replica has already made went through
     * `serve()`, which opens the object because it has a body to hand back,
     * and the controller then destroyed the stream. On S3 that is a whole
     * `GetObject` — bandwidth and cost — for a request whose entire point is
     * that it carries no bytes. The length is in the header the store already
     * answers.
     */
    it('answers HEAD on a warm variant without reading a byte from the store', async () => {
      const query = '?w=1280&f=webp'
      // Warmed first: a variant nobody has made yet has no length to report
      // without encoding it, so that one case does have to transform.
      const body = await bytesOf(fx.slug, wide.id, query).expect(200)
      const key = variantKey(await projectOf(wide.id), wide.id, 1280, 'webp')
      const reads: string[] = []
      const backing = store()
      const get = backing.get.bind(backing)
      const spy = jest.spyOn(backing, 'get').mockImplementation(async (asked, range) => {
        reads.push(asked)
        return get(asked, range)
      })
      try {
        const head = await request(app.getHttpServer())
          .head(`/d/v1/${fx.slug}/assets/${wide.id}${query}`)
          .expect(200)
        expect(head.headers['content-length']).toBe(body.headers['content-length'])
        expect(head.headers.etag).toBe(`"${wide.sha256}-w1280-webp"`)
        expect(head.text).toBeFalsy()
        expect(reads).toEqual([])
        // And a GET of the same URL still opens it, so the spy is watching the
        // call the HEAD is meant to have skipped.
        await bytesOf(fx.slug, wide.id, query).expect(200)
        expect(reads).toEqual([key])
      } finally {
        spy.mockRestore()
      }
    })

    it('applies orientation before it scales', async () => {
      const jpg = (await fx.media.upload('rotated.jpg').expect(201)).body as Uploaded
      const res = await bytesOf(fx.slug, jpg.id, '?w=320&f=png').expect(200)
      const meta = await sharp(Buffer.from(res.body)).metadata()
      expect(meta.width).toBeLessThanOrEqual(300)
      expect(meta.height).toBeGreaterThan(meta.width!)
    })

    it('refuses a width or format off the list, on the field, and caches neither', async () => {
      let res = await bytesOf(fx.slug, png.id, '?w=999').expect(422)
      expect(res.body.fields).toEqual({ w: 'Use one of: 320, 640, 960, 1280, 1920, 2560.' })
      // A refusal wears none of what a 200 would have promised — and no
      // validator of its own either. `retract()` strips the asset's strong tag,
      // and Express used to put its own weak one back on the JSON envelope: a
      // promise that this answer can be revalidated, on an answer that cannot.
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.headers.etag).toBeUndefined()
      expect(res.headers['content-disposition']).toBeUndefined()

      res = await bytesOf(fx.slug, png.id, '?f=gif').expect(422)
      expect(res.body.fields).toEqual({ f: 'Use one of: webp, avif, jpeg, png.' })
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.headers.etag).toBeUndefined()

      // The same of the other failure envelopes this route serves.
      const missing = await bytesOf(fx.slug, 'zzzzzzzzzzzzzzzzzzzzzzzzzz', '').expect(404)
      expect(missing.headers.etag).toBeUndefined()
      expect(missing.headers['cache-control']).toBe('no-store')
    })

    /**
     * A repeated parameter on the wire, which Express 5 parses to an array.
     *
     * The one answer it must never get is the original: that used to go out
     * under the *original's* strong ETag with a year of `immutable` caching, so
     * a `srcset` template that appended `&f=webp` to a URL already carrying one
     * shipped the full-size original to a phone and a CDN held it for twelve
     * months.
     */
    it('refuses a repeated w or f rather than answering the original', async () => {
      let res = await bytesOf(fx.slug, wide.id, '?w=320&w=640').expect(422)
      expect(res.body.fields).toEqual({ w: 'Use one of: 320, 640, 960, 1280, 1920, 2560.' })
      expect(res.headers['cache-control']).toBe('no-store')
      // Express's own weak tag over the envelope may stand; the asset's must not.
      expect(res.headers.etag).not.toBe(`"${wide.sha256}"`)
      expect(res.headers['content-disposition']).toBeUndefined()

      // The valid half is not thrown away with the unreadable one.
      res = await bytesOf(fx.slug, wide.id, '?w=320&f=webp&f=avif').expect(422)
      expect(res.body.fields).toEqual({ f: 'Use one of: webp, avif, jpeg, png.' })
      expect(res.headers.etag).not.toBe(`"${wide.sha256}"`)

      // A name this route does not read is still "no variant asked for".
      res = await bytesOf(fx.slug, wide.id, '?w[]=640&W=320').expect(200)
      expect(res.headers.etag).toBe(`"${wide.sha256}"`)
      expect(res.headers['content-type']).toBe('image/png')
    })

    it('ignores w and f on an animated GIF, an SVG and a non-image, and ignores Range on a variant', async () => {
      let res = await bytesOf(fx.slug, gif.id, '?w=320&f=webp').expect(200)
      expect(res.headers['content-type']).toBe('image/gif')
      expect(res.headers.etag).toBe(`"${gif.sha256}"`)
      expect(Buffer.from(res.body).equals(readFileSync(join(FIXTURES, 'animated.gif')))).toBe(true)

      res = await bytesOf(fx.slug, svg.id, '?w=320').expect(200)
      expect(res.headers['content-type']).toBe('image/svg+xml; charset=utf-8')
      expect(res.headers.etag).toBe(`"${svg.sha256}"`)

      res = await bytesOf(fx.slug, pdf.id, '?f=webp').expect(200)
      expect(res.headers['content-type']).toBe('application/pdf')
      expect(res.headers.etag).toBe(`"${pdf.sha256}"`)

      // A still GIF is a variant source, and a variant is small enough that a
      // range over it is answered whole (§6.1).
      res = await bytesOf(fx.slug, still.id, '?w=320').set('Range', 'bytes=0-1').expect(200)
      expect(res.headers['content-type']).toBe('image/png')
      expect(res.headers['content-range']).toBeUndefined()
      expect(res.headers['accept-ranges']).toBeUndefined()
    })

    it('waits for the replica holding the transform lock, and serves what it wrote', async () => {
      const key = variantKey(await projectOf(wide.id), wide.id, 320, 'webp')
      await harness.redis.set(`av:${wide.id}:320.webp`, '1', 'EX', 30, 'NX')
      // "The other replica" finishes 300 ms later with a 1×1 webp of its own.
      const theirs = await sharp({
        create: { width: 1, height: 1, channels: 3, background: '#000' },
      })
        .webp()
        .toBuffer()
      const path = join(tmpdir(), `quillet-test-variant-${Date.now()}`)
      await writeFile(path, theirs)
      setTimeout(
        () => void store().put(key, { path, size: theirs.length, mime: 'image/webp' }),
        300,
      )
      const res = await bytesOf(fx.slug, wide.id, '?w=320&f=webp').expect(200)
      expect(Buffer.from(res.body).equals(theirs)).toBe(true)
      await harness.redis.del(`av:${wide.id}:320.webp`)
      await rm(path, { force: true })
    })

    it('takes over a lock whose holder is gone, rather than transforming beside it', async () => {
      // A replica that died mid-transform leaves its lock to expire. The next
      // reader takes it over and makes the variant, so a stuck lock costs the
      // URL its TTL and never its availability.
      await harness.redis.set(`av:${photo.id}:320.jpeg`, '1', 'EX', 1, 'NX')
      const res = await bytesOf(fx.slug, photo.id, '?w=320&f=jpeg').expect(200)
      expect((await sharp(Buffer.from(res.body)).metadata()).width).toBe(320)
      await harness.redis.del(`av:${photo.id}:320.jpeg`)
    }, 15_000)

    /**
     * §7.2's promise, on the wire: one transform at a time per variant across
     * every replica. A reader that waits out its budget on a lock somebody else
     * still holds is refused deliberately — the answer a stampede would have
     * given is a second decode of the same image, which is what the lock is
     * there to prevent.
     */
    it('refuses rather than transforming beside the replica holding the lock', async () => {
      const service = app.get(VariantsService) as unknown as { waitMs: number }
      const budget = service.waitMs
      service.waitMs = 500
      await harness.redis.set(`av:${photo.id}:640.webp`, '1', 'EX', 30, 'NX')
      try {
        const res = await bytesOf(fx.slug, photo.id, '?w=640&f=webp').expect(503)
        expect(res.body).toEqual({
          error: 'unavailable',
          message: 'Too many images are being processed; try again shortly.',
        })
        expect(res.headers['retry-after']).toBe('2')
        expect(res.headers['cache-control']).toBe('no-store')
        // And nothing was written: the waiter never reached `sharp`.
        expect(
          await store().head(variantKey(await projectOf(photo.id), photo.id, 640, 'webp')),
        ).toBeNull()
      } finally {
        service.waitMs = budget
        await harness.redis.del(`av:${photo.id}:640.webp`)
      }
    }, 15_000)

    /**
     * Two cold readers of one URL in one process: the review reproduced 32
     * simultaneous identical transforms from this shape. One of them makes the
     * variant and both get the same bytes under the same tag.
     */
    it('costs one transform when two cold readers arrive together', async () => {
      const bytes = await sharp({
        create: { width: 300, height: 200, channels: 3, background: '#4488cc' },
      })
        .png()
        .toBuffer()
      const cold = (await fx.media.upload([bytes, 'together.png']).expect(201)).body as Uploaded
      const key = variantKey(await projectOf(cold.id), cold.id, cold.width!, 'avif')
      expect(await store().head(key)).toBeNull()
      const [a, b] = await Promise.all([
        bytesOf(fx.slug, cold.id, '?w=320&f=avif'),
        bytesOf(fx.slug, cold.id, '?w=320&f=avif'),
      ])
      expect(a.status).toBe(200)
      expect(b.status).toBe(200)
      expect(a.headers.etag).toBe(`"${cold.sha256}-w300-avif"`)
      expect(b.headers.etag).toBe(a.headers.etag)
      expect(Buffer.from(b.body).equals(Buffer.from(a.body))).toBe(true)
    }, 30_000)

    it('answers 503 with Retry-After when the transform queue is full', async () => {
      const variants = app.get(VariantsService)
      const slots = variants as unknown as { pending: number }
      const before = slots.pending
      slots.pending = variants.maxPending
      try {
        const res = await bytesOf(fx.slug, png.id, '?f=webp').expect(503)
        expect(res.body).toEqual({
          error: 'unavailable',
          message: 'Too many images are being processed; try again shortly.',
        })
        expect(res.headers['retry-after']).toBe('2')
        // A half-served transform leaves none of the asset's caching behind.
        expect(res.headers['cache-control']).toBe('no-store')
        expect(res.headers.etag).not.toBe(`"${png.sha256}-w1-webp"`)
        expect(res.headers['content-disposition']).toBeUndefined()
      } finally {
        slots.pending = before
      }
    })

    /**
     * Bytes are immutable, so a variant never goes stale under its original —
     * the only way an original stops being what it was is a delete, and a
     * delete takes the whole `{projectId}/{assetId}/` prefix with it (§4.2).
     */
    it('drops every cached variant when the asset is deleted', async () => {
      // Bytes of its own, so the upload is this asset rather than a dedup onto
      // one another test is still reading variants of.
      const bytes = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#123456' },
      })
        .png()
        .toBuffer()
      const one = (await fx.media.upload([bytes, 'doomed.png']).expect(201)).body as Uploaded
      await bytesOf(fx.slug, one.id, '?f=webp').expect(200)
      const key = variantKey(await projectOf(one.id), one.id, one.width!, 'webp')
      expect(await store().head(key)).not.toBeNull()

      await fx.media.del(one.id).expect(204)
      expect(await store().head(key)).toBeNull()
    })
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
   * `HEAD` used to return before the store was opened at all, so a row whose
   * bytes are gone answered 200 with a full header set and a year of
   * `immutable` caching where `GET` answered 404 and `no-store`. One `head` —
   * which opens no body and holds no pooled connection — is what lets the two
   * agree.
   */
  it('answers HEAD on a row whose bytes are missing exactly as GET does', async () => {
    const bytes = await sharp({
      create: { width: 6, height: 6, channels: 3, background: '#884422' },
    })
      .png()
      .toBuffer()
    const asset = (await fx.media.upload([bytes, 'vanished.png']).expect(201)).body as Uploaded
    await rm(await keyOf(root, asset.id))

    const res = await request(app.getHttpServer())
      .head(`/d/v1/${fx.slug}/assets/${asset.id}`)
      .expect(404)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers.etag).not.toBe(`"${asset.sha256}"`)
    expect(res.headers['content-disposition']).toBeUndefined()
  })

  /**
   * §12's restore-from-two-moments case in its other shape: the row is there
   * and so are bytes, but they are not the same length. `Content-Length` taken
   * from the row promised N and delivered M — a hung or truncated transfer
   * rather than an honest answer — while the store knew the real size all
   * along.
   */
  it('measures the answer by the bytes it has, not by what the row claims', async () => {
    const bytes = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#335577' },
    })
      .png()
      .toBuffer()
    const asset = (await fx.media.upload([bytes, 'drifted.png']).expect(201)).body as Uploaded
    const key = await keyOf(root, asset.id)
    const shorter = Buffer.from('short')
    await writeFile(key, shorter)

    const res = await bytesOf(asset.id).expect(200)
    expect(res.headers['content-length']).toBe(String(shorter.length))
    expect(Number(res.headers['content-length'])).not.toBe(asset.size)
    expect(Buffer.from(res.body).equals(shorter)).toBe(true)

    // A range the row says is satisfiable and the bytes no longer are is a 416
    // against the real size, never a 206 promising bytes that are not there.
    // (A range past the *row's* size is still refused up front, from the row —
    // that decision is deliberately made before the store is asked anything.)
    const ranged = await bytesOf(asset.id).set('Range', 'bytes=50-60').expect(416)
    expect(ranged.headers['content-range']).toBe(`bytes */${shorter.length}`)
    expect(ranged.headers['cache-control']).toBe('no-store')

    // One that still names something is clamped to what is there.
    const part = await bytesOf(asset.id).set('Range', 'bytes=2-99').expect(206)
    expect(part.headers['content-range']).toBe(`bytes 2-${shorter.length - 1}/${shorter.length}`)
    expect(part.headers['content-length']).toBe(String(shorter.length - 2))

    const head = await request(app.getHttpServer())
      .head(`/d/v1/${fx.slug}/assets/${asset.id}`)
      .expect(200)
    expect(head.headers['content-length']).toBe(String(shorter.length))
  })

  /**
   * A store that is down is a 503 the caller may retry, and §7.2 pairs that
   * word with a number: the transform queue's 503 says `Retry-After: 2`, and
   * "try again shortly" in prose alone left this one's caller to guess.
   */
  it('says how long to wait when the store is the thing that is down', async () => {
    const bytes = await sharp({
      create: { width: 5, height: 5, channels: 3, background: '#112233' },
    })
      .png()
      .toBuffer()
    const asset = (await fx.media.upload([bytes, 'unreachable.png']).expect(201)).body as Uploaded
    const store = app.get<AssetStore>(ASSET_STORE)
    const spy = jest.spyOn(store, 'get').mockRejectedValue(new Error('the bucket went away'))
    try {
      const res = await bytesOf(asset.id).expect(503)
      expect(res.body).toEqual({
        error: 'unavailable',
        message: 'Storage is unavailable; try again shortly.',
      })
      expect(res.headers['retry-after']).toBe('2')
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.headers.etag).not.toBe(`"${asset.sha256}"`)
    } finally {
      spy.mockRestore()
    }
  })

  /**
   * The same row, asked for as a variant, has to answer the same thing.
   *
   * A missing original is not a transient outage: telling a public caller to
   * retry a file that is never coming back is wrong, and §12's restore-from-two-
   * moments case is exactly when it would be told that for ever.
   */
  it('404s a missing original on the variant path too, not 503', async () => {
    // Bytes of its own, so this upload is a new row rather than a dedup onto
    // one of the fixtures another case in this suite is about to unlink.
    const bytes = await sharp({
      create: { width: 480, height: 320, channels: 3, background: '#227744' },
    })
      .png()
      .toBuffer()
    const asset = (await fx.media.upload([bytes, 'restored.png']).expect(201)).body as Uploaded
    await rm(await keyOf(root, asset.id))

    const plain = await bytesOf(asset.id).expect(404)
    const variant = await bytesOf(asset.id, '?w=320&f=webp').expect(404)
    expect(variant.body).toEqual(plain.body)
    expect(variant.headers['cache-control']).toBe('no-store')
    expect(variant.headers.etag).not.toBe(`"${asset.sha256}-w320-webp"`)
    expect(variant.headers['content-disposition']).toBeUndefined()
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

/**
 * The other way into a private file: a `delivery` key of the project, where an
 * `<img>` would have carried a token.
 *
 * A site that proxies these bytes to its own readers holds a key and nothing
 * else, so this is the credential it has — and the whole of what is asserted
 * here is that it opens exactly what a token opens and not one thing more.
 *
 * Its own harness and its own project, because every case turns on which key
 * was presented and the suites above mint none — and because each refusal is
 * compared with the byte-identical 404 an unknown id gets, which a project
 * already holding other suites' fixtures would make harder to read.
 */
describe('a delivery key on the bytes route', () => {
  let harness: TestApp
  let app: INestApplication
  let slug: string
  /** A private file, with the signed url the management API answered with. */
  let closed: Uploaded & { url: string }
  /** A public one, to prove a key changes nothing about it. */
  let open: Uploaded
  /** The `Authorization` that opens `closed`. */
  let opens: string
  /** Every `Authorization` that must not, each already encoded. */
  let refused: Record<string, string | null>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie)
    slug = project.slug
    const media = assets(app, cookie, slug)
    closed = (await media.upload('wide.png', { visibility: 'private' }).expect(201))
      .body as Uploaded & { url: string }
    open = (await media.upload('pixel.png').expect(201)).body as Uploaded

    const scoped = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read', 'assets:private'],
      env: 'prod',
    })
    opens = basicAuth(scoped.keyId, scoped.secret)

    const unscoped = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    // Every scope there is, on the other kind of key: `assets:private` is held
    // and is still not enough, because the management credential is not a
    // delivery one.
    const cli = await createKey(app, cookie, slug, {
      kind: 'cli',
      scopes: ['content:read', 'content:write', 'content:publish', 'assets:private'],
    })
    const other = await createProject(app, cookie)
    const elsewhere = await createKey(app, cookie, other.slug, {
      kind: 'delivery',
      scopes: ['content:read', 'assets:private'],
      env: 'prod',
    })
    const gone = await createKey(app, cookie, slug, {
      kind: 'delivery',
      scopes: ['content:read', 'assets:private'],
      env: 'prod',
    })
    await request(app.getHttpServer())
      .delete(`/api/v1/projects/${slug}/keys/${gone.keyId}`)
      .set('Cookie', cookie)
      .expect(204)

    refused = {
      'no Authorization at all': null,
      'a header that carries no credentials': 'Basic ????????',
      'the right key id with a wrong secret': basicAuth(scoped.keyId, `${scoped.secret}x`),
      'a cli key holding every scope': basicAuth(cli.keyId, cli.secret),
      'another project’s delivery key': basicAuth(elsewhere.keyId, elsewhere.secret),
      'this project’s delivery key without the scope': basicAuth(unscoped.keyId, unscoped.secret),
      'the key after it was revoked': basicAuth(gone.keyId, gone.secret),
    }
  })
  afterAll(() => harness?.close())

  const bytes = (id: string, query = '') =>
    request(app.getHttpServer()).get(`/d/v1/${slug}/assets/${id}${query}`)

  it('opens a private file with no token at all, privately cached for the window', async () => {
    const res = await bytes(closed.id).set('Authorization', opens).expect(200)
    // Five minutes, and `private`: a proxy's own cache and a browser may hold
    // the bytes that long, which is also how long a revoked key keeps working
    // for whoever already has them.
    expect(res.headers['cache-control']).toBe('private, max-age=300')
    expect(res.headers.etag).toBe(`"${closed.sha256}"`)
    expect(res.headers['accept-ranges']).toBe('bytes')
    expect(res.headers['content-type']).toBe('image/png')
    expect(Buffer.from(res.body).equals(readFileSync(join(FIXTURES, 'wide.png')))).toBe(true)
  })

  it('answers HEAD, a Range and an If-None-Match for a key as it does for a token', async () => {
    const head = await request(app.getHttpServer())
      .head(`/d/v1/${slug}/assets/${closed.id}`)
      .set('Authorization', opens)
      .expect(200)
    expect(head.headers['cache-control']).toBe('private, max-age=300')
    expect(head.headers['content-length']).toBe(String(closed.size))
    expect(head.headers.etag).toBe(`"${closed.sha256}"`)
    expect(head.text ?? '').toBe('')

    const ranged = await bytes(closed.id)
      .set('Authorization', opens)
      .set('Range', 'bytes=0-9')
      .expect(206)
    expect(ranged.headers['content-range']).toBe(`bytes 0-9/${closed.size}`)
    expect(ranged.headers['content-length']).toBe('10')

    const fresh = await bytes(closed.id)
      .set('Authorization', opens)
      .set('If-None-Match', `"${closed.sha256}"`)
      .expect(304)
    expect(fresh.headers['cache-control']).toBe('private, max-age=300')
  })

  it('leaves a public file exactly as it was, key or no key', async () => {
    const res = await bytes(open.id).set('Authorization', opens).expect(200)
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(res.headers.etag).toBe(`"${open.sha256}"`)
  })

  it('refuses every other credential with the uncached 404 an unknown id gets', async () => {
    const unknown = await bytes('z'.repeat(26)).expect(404)
    expect(unknown.headers['cache-control']).toBe('no-store')

    for (const [name, header] of Object.entries(refused)) {
      let asked = bytes(closed.id)
      if (header !== null) asked = asked.set('Authorization', header)
      const res = await asked
      // The case is carried into the assertion so a failure names which
      // credential was wrongly let through, or wrongly told something else.
      expect({
        name,
        status: res.status,
        cacheControl: res.headers['cache-control'],
        etag: res.headers.etag ?? null,
        disposition: res.headers['content-disposition'] ?? null,
        body: res.body,
      }).toEqual({
        name,
        status: 404,
        cacheControl: 'no-store',
        etag: null,
        disposition: null,
        body: unknown.body,
      })
    }
  })

  it('checks the token first and falls back to the key', async () => {
    const url = new URL(closed.url)

    // A valid token beside a key that is nonsense: the token answers, and the
    // key is never reached.
    await request(app.getHttpServer())
      .get(url.pathname + url.search)
      .set('Authorization', 'Basic ????????')
      .expect(200)

    // And a token that does not verify falls through to a key that does,
    // which is what carries the key's own five minutes rather than the
    // token's hours.
    const sig = url.searchParams.get('sig')
    const fallback = await request(app.getHttpServer())
      .get(`${url.pathname}?exp=${url.searchParams.get('exp')}&sig=${sig}x`)
      .set('Authorization', opens)
      .expect(200)
    expect(fallback.headers['cache-control']).toBe('private, max-age=300')
  })
})

/**
 * The other half of an asset pointer: what a public reader is handed where an
 * author wrote `{ "$asset": … }`.
 *
 * Its own project and its own delivery key, because everything here is about a
 * *published* body read through the public API — and its own harness, because
 * the suites above spend theirs on bytes and this one has to publish, cache and
 * invalidate around the same rows.
 */
describe('assets in content', () => {
  let harness: TestApp
  let app: INestApplication
  /** The owner's management client for `prod`, which seeds every fixture. */
  let api: DocumentsClient
  /** The owner's asset client for the project the documents live in. */
  let media: AssetsClient
  let d: DeliveryClient
  /** The owner's session and the project's slug, for the one test that also manages folders. */
  let ownerCookie: string[]
  let slug: string

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    const key = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    ownerCookie = cookie
    slug = project.slug
    api = docs(app, cookie, project.slug, 'prod')
    media = assets(app, cookie, project.slug)
    d = delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret))
  })
  afterAll(() => harness?.close())

  /** Creates an asset folder through the real endpoint, returning its id. */
  async function createFolder(name: string): Promise<{ id: string }> {
    const made = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/folders`)
      .set('Cookie', ownerCookie)
      .send({ name })
      .expect(201)
    return made.body as { id: string }
  }

  /** Saves and publishes one document, so a fixture is one line per locale. */
  async function live(key: string, locale: string, content: unknown): Promise<void> {
    await api.put(key, locale, { type: 'json', content }).expect(200)
    await api.publish([{ key, locale }]).expect(200)
  }

  /** Long enough that two publishes land in different milliseconds. */
  const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

  const read = (key: string, params?: DeliveryContentQuery) => d.content(key, params)

  it('inlines an asset at every depth, under refs=0 too, and lists it in _meta.assets', async () => {
    const png = (await media.upload('wide.png', { alt: 'A wide blue field' }).expect(201)).body
    await live('components/card', 'en-US', { image: { $asset: png.id } })
    await live('pages/home', 'en-US', {
      hero: { image: { $asset: png.id } },
      card: { $ref: 'components/card' },
      gallery: [{ $asset: png.id }],
    })

    const res = await read('pages/home').expect(200)
    const inlined = {
      id: png.id,
      url: png.url,
      name: 'wide.png',
      mime: 'image/png',
      size: png.size,
      width: 2400,
      height: 1350,
      alt: 'A wide blue field',
      caption: null,
      decorative: false,
      visibility: 'public',
      variants: png.variants,
    }
    expect(res.body.content).toEqual({
      hero: { image: inlined },
      card: { image: inlined },
      gallery: [inlined],
    })
    expect(res.body._meta.assets).toEqual([
      { path: 'hero.image', id: png.id },
      { path: 'card.image', id: png.id },
      { path: 'gallery.0', id: png.id },
    ])
    expect(res.body._meta.refs).toEqual([
      { path: 'card', key: 'components/card', resolvedLocale: 'en-US', version: 1 },
    ])

    // An asset is a leaf: there is no depth to bound, and a reader who asked
    // for references to be left alone still cannot draw an image from an id.
    const shallow = await read('pages/home', { refs: 0 }).expect(200)
    expect(shallow.body.content.card).toEqual({ $ref: 'components/card' })
    expect(shallow.body.content.hero.image).toEqual(inlined)
    expect(shallow.body._meta.assets).toEqual([
      { path: 'hero.image', id: png.id },
      { path: 'gallery.0', id: png.id },
    ])
  })

  /**
   * A body key may hold a dot — an author's JSON is their own — and the path a
   * walk builds joins its segments with one. Writing the resolved asset back at
   * the *dotted string* made the two indistinguishable: `a.b` as a key was
   * written as `a` then `b`, so an unrelated field was destroyed, the real
   * pointer was left exactly as the author wrote it, and `_meta.assets`
   * reported it resolved. `contentHash` was then taken over the corrupted body,
   * so the wrong answer had a stable ETag and was cacheable.
   */
  it('writes a resolved pointer at the key it was found under, dot and all', async () => {
    const png = (await media.upload('noise.jpg', { alt: 'Dotted' }).expect(201)).body
    await live('pages/dotted', 'en-US', {
      a: { b: 'THE REAL VALUE' },
      'a.b': { $asset: png.id },
    })

    const res = await read('pages/dotted').expect(200)
    expect(res.body.content.a).toEqual({ b: 'THE REAL VALUE' })
    expect(res.body.content['a.b']).toMatchObject({ id: png.id, name: 'noise.jpg' })
    expect(res.body._meta.assets).toEqual([{ path: 'a.b', id: png.id }])
  })

  it('inlines a reference at a key that holds a dot, leaving its namesake alone', async () => {
    await live('components/dotted', 'en-US', { label: 'Inlined' })
    await live('pages/dotted-ref', 'en-US', {
      x: { y: 'THE REAL VALUE' },
      'x.y': { $ref: 'components/dotted' },
    })

    const res = await read('pages/dotted-ref').expect(200)
    expect(res.body.content.x).toEqual({ y: 'THE REAL VALUE' })
    expect(res.body.content['x.y']).toEqual({ label: 'Inlined' })
  })

  it('answers null with missing: true for an id the project does not hold', async () => {
    await live('pages/missing', 'en-US', { image: { $asset: 'zzzzzzzzzzzzzzzzzzzzzzzzzz' } })
    const res = await read('pages/missing').expect(200)
    expect(res.body.content).toEqual({ image: null })
    expect(res.body._meta.assets).toEqual([
      { path: 'image', id: 'zzzzzzzzzzzzzzzzzzzzzzzzzz', missing: true },
    ])
  })

  /**
   * An asset is project-scoped (§2), and that is a *bound* as well as a reach:
   * another project's file is not this project's, whatever its id says.
   */
  it('does not resolve an asset belonging to another project', async () => {
    const { cookie } = await registerAndLogin(app)
    const elsewhere = await createProject(app, cookie)
    const theirs = (await assets(app, cookie, elsewhere.slug).upload('photo.jpg').expect(201)).body

    await live('pages/borrowed', 'en-US', { image: { $asset: theirs.id } })
    const res = await read('pages/borrowed').expect(200)

    expect(res.body.content).toEqual({ image: null })
    expect(res.body._meta.assets).toEqual([{ path: 'image', id: theirs.id, missing: true }])
    // Nothing of the other project's file leaks into the answer it refused.
    expect(JSON.stringify(res.body)).not.toContain(elsewhere.slug)
  })

  it('moves the ETag and the alt when the asset is patched, without a publish', async () => {
    const png = (await media.upload('pixel.png', { alt: 'Before' }).expect(201)).body
    await live('components/logo', 'en-US', { image: { $asset: png.id } })
    await live('pages/about', 'en-US', { logo: { $ref: 'components/logo' } })
    const before = await read('pages/about').expect(200)
    expect(before.body.content.logo.image.alt).toBe('Before')

    await media.patch(png.id, { alt: 'After' }).expect(200)
    const after = await read('pages/about').expect(200)
    expect(after.headers.etag).not.toBe(before.headers.etag)
    expect(after.body.content.logo.image.alt).toBe('After')
    // The component itself, and a de-DE reader falling back, both see it.
    expect((await read('components/logo').expect(200)).body.content.image.alt).toBe('After')
    expect(
      (await read('pages/about', { locale: 'de-DE' }).expect(200)).body.content.logo.image.alt,
    ).toBe('After')
  })

  /**
   * §7's claim, and §9's named test for it: content points at an asset by id,
   * never by path, so moving one between folders cannot break a reference,
   * invalidate a delivery cache entry, or change a byte a reader receives.
   * Folders are an authoring concept (§5) and never reach the delivered
   * payload at all.
   */
  it('a file moved between folders resolves unchanged for a reader', async () => {
    const jpg = (await media.upload('rotated.jpg').expect(201)).body
    await live('pages/mover', 'en-US', { hero: { $asset: jpg.id } })
    const before = await read('pages/mover').expect(200)
    const inlined = before.body.content.hero

    const folder = await createFolder('Brand')

    await media.patch(jpg.id, { folderId: folder.id }).expect(200)

    const after = await read('pages/mover').expect(200)
    expect(after.body.content.hero.id).toBe(inlined.id)
    expect(after.body.content.hero.url).toBe(inlined.url)
    expect(after.body.content.hero).not.toHaveProperty('folderId')
  })

  it('reports a deleted asset as missing on the next read, cached or pinned', async () => {
    const gif = (await media.upload('still.gif').expect(201)).body
    await live('pages/gone', 'en-US', { image: { $asset: gif.id } })
    await read('pages/gone').expect(200)
    const at = new Date().toISOString()
    await tick()
    // The guard reads the current version: drop the pointer from the draft, and
    // the delete goes through while the version live at `at` still holds it.
    await api.put('pages/gone', 'en-US', { type: 'json', content: {} }).expect(200)

    const purged = jest.spyOn(app.get(DeliveryCacheService), 'invalidateAssetReferrers')
    try {
      await media.del(gif.id).expect(204)
      // A delete raises the same `ASSET_CHANGED` a rename does, and the
      // listener answers it the same way — awaited, so it has already run.
      expect(purged).toHaveBeenCalledWith(expect.any(String), gif.id)
    } finally {
      purged.mockRestore()
    }

    const pinned = await read('pages/gone', { at }).expect(200)
    expect(pinned.body.content).toEqual({ image: null })
    expect(pinned.body._meta.assets).toEqual([{ path: 'image', id: gif.id, missing: true }])
  })

  it('stops at 500 distinct assets and says so', async () => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
    const ids = Array.from(
      { length: 501 },
      (_, n) => 'a'.repeat(24) + alphabet[Math.floor(n / 32)] + alphabet[n % 32],
    )
    await live('pages/many', 'en-US', { items: ids.map((id) => ({ $asset: id })) })
    const res = await read('pages/many').expect(200)
    expect(res.body._meta.assets).toHaveLength(500)
    expect(res.body._meta.assetsTruncated).toBe(true)
    // Past the cap the pointer is left exactly as the author wrote it.
    expect(res.body.content.items[500]).toEqual({ $asset: ids[500] })
    expect(res.body.content.items[0]).toBeNull()
  })

  describe('what a use says about the file', () => {
    /**
     * A file nothing else in this suite has uploaded, described as `alt`.
     *
     * Its own bytes every time: dedup is project-wide, so uploading a shared
     * fixture here would answer with a file another test has already described
     * — and the whole question below is which description wins.
     */
    let made = 0
    async function ownFile(alt: string): Promise<{ id: string }> {
      made += 1
      const bytes = await sharp({
        create: { width: 4, height: made, channels: 3, background: '#123456' },
      })
        .png()
        .toBuffer()
      return (await media.upload([bytes, `use-${made}.png`], { alt }).expect(201)).body as {
        id: string
      }
    }

    it('serves the use’s own description over the file’s default, and the caption', async () => {
      const png = await ownFile('Default')
      await live('pages/uses', 'en-US', {
        hero: { $asset: png.id, alt: 'A tree', caption: 'Spring' },
      })
      const res = await read('pages/uses').expect(200)
      expect(res.body.content.hero).toMatchObject({
        id: png.id,
        alt: 'A tree',
        caption: 'Spring',
        decorative: false,
      })
    })

    it('inherits the file’s default when the use says nothing', async () => {
      const png = await ownFile('A wide blue field')
      await live('pages/inherits', 'en-US', { hero: { $asset: png.id } })
      const res = await read('pages/inherits').expect(200)
      expect(res.body.content.hero).toMatchObject({
        alt: 'A wide blue field',
        caption: null,
        decorative: false,
      })
    })

    it('keeps an explicit empty description empty', async () => {
      const png = await ownFile('Default')
      await live('pages/empty-alt', 'en-US', { hero: { $asset: png.id, alt: '' } })
      const res = await read('pages/empty-alt').expect(200)
      expect(res.body.content.hero.alt).toBe('')
    })

    it('serves no description for a decorative use, whatever else it holds', async () => {
      const png = await ownFile('Default')
      await live('pages/decorative', 'en-US', {
        hero: { $asset: png.id, alt: 'A tree', decorative: true },
      })
      const res = await read('pages/decorative').expect(200)
      expect(res.body.content.hero).toMatchObject({ alt: '', decorative: true })
    })

    it('lets a translation inherit the default locale’s caption and override its description', async () => {
      const png = await ownFile('Default')
      await live('pages/translated', 'en-US', {
        hero: { $asset: png.id, alt: 'A tree', caption: 'Spring' },
      })
      await live('pages/translated', 'de-DE', { hero: { $asset: png.id, alt: 'Ein Baum' } })
      const res = await read('pages/translated', { locale: 'de-DE' }).expect(200)
      // The pointer is body data, merged before anything is inlined: the
      // translation's own description wins and the caption it left out comes
      // from the default locale.
      expect(res.body.content.hero).toMatchObject({ alt: 'Ein Baum', caption: 'Spring' })
      expect(res.body._meta.fallbacks).toEqual(['hero.caption'])
    })

    it('moves the ETag when a use’s description changes', async () => {
      const png = await ownFile('Default')
      await live('pages/etag', 'en-US', { hero: { $asset: png.id, alt: 'Before' } })
      const before = await read('pages/etag').expect(200)
      await tick()
      await live('pages/etag', 'en-US', { hero: { $asset: png.id, alt: 'After' } })
      const after = await read('pages/etag').expect(200)
      expect(after.body.content.hero.alt).toBe('After')
      expect(after.headers.etag).not.toBe(before.headers.etag)
    })
  })
})
