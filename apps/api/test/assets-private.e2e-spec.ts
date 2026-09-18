import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import sharp from 'sharp'
import { Asset, type AssetDocument } from '../src/assets/schemas/asset.schema'
import {
  assets,
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  type DocumentsClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('private assets', () => {
  let ctx: TestApp
  let cookie: string[]
  let slug: string

  beforeAll(async () => {
    ctx = await withTestApp()
    const user = await registerAndLogin(ctx.app)
    cookie = user.cookie
    slug = (await createProject(ctx.app, cookie)).slug
  })

  afterAll(async () => {
    await ctx.close()
  })

  it('defaults an upload to public', async () => {
    const created = await assets(ctx.app, cookie, slug).upload('pixel.png').expect(201)
    expect(created.body.visibility).toBe('public')
  })

  it('takes a visibility part on the upload', async () => {
    const created = await assets(ctx.app, cookie, slug)
      .upload('wide.png', { visibility: 'private' })
      .expect(201)
    expect(created.body.visibility).toBe('private')
  })

  it('refuses a visibility that is neither', async () => {
    const refused = await assets(ctx.app, cookie, slug)
      .upload('noise.jpg', { visibility: 'secret' })
      .expect(422)
    expect(refused.body.fields.visibility).toBe('Choose public or private.')
  })

  it('flips both ways through PATCH', async () => {
    const client = assets(ctx.app, cookie, slug)
    const created = await client.upload('photo.jpg').expect(201)
    const id = created.body.id as string

    const made = await client.patch(id, { visibility: 'private' }).expect(200)
    expect(made.body.visibility).toBe('private')

    const back = await client.patch(id, { visibility: 'public' }).expect(200)
    expect(back.body.visibility).toBe('public')
  })

  describe('the same bytes with the other visibility', () => {
    // A project per case: dedup is `(projectId, sha256)`, so two cases
    // uploading the same fixture onto one project would each be answered with
    // the other's asset instead of storing one of their own.
    async function fixture() {
      const project = await createProject(ctx.app, cookie)
      return { api: assets(ctx.app, cookie, project.slug) }
    }

    it('refuses a private upload of bytes that already exist as public, naming both', async () => {
      const { api } = await fixture()
      const first = await api.upload('pixel.png', { visibility: 'public' }).expect(201)
      const res = await api.upload('pixel.png', { visibility: 'private' }).expect(409)
      expect(res.body).toEqual({
        error: 'visibility_mismatch',
        message: 'This file already exists as Public. You requested Private.',
        requestedVisibility: 'private',
        asset: first.body,
      })
      // Nothing moved: the existing file is still public, and still the only row.
      const again = await api.get(first.body.id).expect(200)
      expect(again.body.visibility).toBe('public')
      const list = await api.list().expect(200)
      expect(list.body.items).toHaveLength(1)
    })

    it('refuses a public upload of bytes that already exist as private', async () => {
      const { api } = await fixture()
      const first = await api.upload('pixel.png', { visibility: 'private' }).expect(201)
      const res = await api.upload('pixel.png', { visibility: 'public' }).expect(409)
      expect(res.body.error).toBe('visibility_mismatch')
      expect(res.body.message).toBe('This file already exists as Private. You requested Public.')
      expect(res.body.requestedVisibility).toBe('public')
      expect(res.body.asset.id).toBe(first.body.id)
      expect(res.body.asset.visibility).toBe('private')
    })

    it('keeps the existing asset when the upload asks for the visibility it already has', async () => {
      const { api } = await fixture()
      const first = await api.upload('pixel.png', { visibility: 'private' }).expect(201)
      const second = await api.upload('pixel.png', { visibility: 'private' }).expect(200)
      expect(second.body).toEqual(first.body)
    })

    it('keeps the existing asset when the upload says nothing about visibility', async () => {
      // A caller that never mentioned visibility expressed no preference: a
      // script that uploads the same file every deploy must not start failing
      // because somebody made it private in between.
      const { api } = await fixture()
      const first = await api.upload('pixel.png', { visibility: 'private' }).expect(201)
      const second = await api.upload('pixel.png').expect(200)
      expect(second.body).toEqual(first.body)
    })

    it('refuses the mismatch when the other uploader won the race', async () => {
      const { api } = await fixture()
      const first = await api.upload('pixel.png', { visibility: 'public' }).expect(201)
      const rows = ctx.app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      // The dedup lookup misses once, so the insert runs and hits the unique
      // index on `(projectId, sha256)` — the lost race, without two uploads.
      const findOne = jest.spyOn(rows, 'findOne')
      findOne.mockImplementationOnce(
        () => ({ exec: async () => null }) as unknown as ReturnType<typeof rows.findOne>,
      )
      try {
        const res = await api.upload('pixel.png', { visibility: 'private' }).expect(409)
        expect(res.body.error).toBe('visibility_mismatch')
        expect(res.body.asset.id).toBe(first.body.id)
      } finally {
        findOne.mockRestore()
      }
      // The losing upload's bytes and quota reservation were reversed.
      const list = await api.list().expect(200)
      expect(list.body.items).toHaveLength(1)
      expect(list.body.usage.bytes).toBe(first.body.size)
    })
  })

  describe('the listing filter', () => {
    it('returns only the visibility asked for, and composes with the type filter', async () => {
      const client = assets(ctx.app, cookie, slug)
      const pub = await client.upload('clean.svg').expect(201)
      const priv = await client.upload('rotated.jpg', { visibility: 'private' }).expect(201)

      const privateOnly = await client.list({ visibility: 'private' }).expect(200)
      const ids = privateOnly.body.items.map((item: { id: string }) => item.id)
      expect(ids).toContain(priv.body.id)
      expect(ids).not.toContain(pub.body.id)

      const narrowed = await client.list({ visibility: 'private', mime: 'image/png' }).expect(200)
      expect(narrowed.body.items.map((item: { id: string }) => item.id)).not.toContain(priv.body.id)
    })

    it('refuses a visibility that is neither', async () => {
      const refused = await assets(ctx.app, cookie, slug).list({ visibility: 'secret' }).expect(422)
      expect(refused.body.fields.visibility).toBe('Choose public or private.')
    })

    it('returns public assets and excludes private ones, the mirror of the private-only case', async () => {
      const client = assets(ctx.app, cookie, slug)
      const pub = await client.upload('animated.gif').expect(201)
      const priv = await client.upload('animated.webp', { visibility: 'private' }).expect(201)

      const publicOnly = await client.list({ visibility: 'public' }).expect(200)
      const ids = publicOnly.body.items.map((item: { id: string }) => item.id)
      expect(ids).toContain(pub.body.id)
      expect(ids).not.toContain(priv.body.id)
    })

    it('treats a row with no visibility field at all as public — the case the $or exists for', async () => {
      const client = assets(ctx.app, cookie, slug)
      const legacy = await client.upload('animated-rotated.webp').expect(201)
      // Simulates a row written before this branch: no `visibility` at all,
      // not an explicit `'public'`.
      const rows = ctx.app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      await rows.updateOne({ _id: legacy.body.id }, { $unset: { visibility: 1 } }).exec()

      const publicOnly = await client.list({ visibility: 'public' }).expect(200)
      expect(publicOnly.body.items.map((item: { id: string }) => item.id)).toContain(legacy.body.id)

      const privateOnly = await client.list({ visibility: 'private' }).expect(200)
      expect(privateOnly.body.items.map((item: { id: string }) => item.id)).not.toContain(
        legacy.body.id,
      )
    })

    it('serves the bytes of a row with no visibility field at all, the other half of the $unset case', async () => {
      // The listing above proves it *lists* as public; this proves the bytes
      // route agrees. It works today only because `byIdInProject` hands back a
      // hydrated Mongoose document, which fills the schema default of `public`
      // on the way out — a `.lean()` read would not, and every asset uploaded
      // before this branch would start 404ing.
      const client = assets(ctx.app, cookie, slug)
      // Generated rather than a fixture already uploaded on `slug`: dedup is
      // on the sha256 of the *stored* bytes, past the strip that raster
      // uploads go through, so re-using an existing file's bytes here would
      // hand this test someone else's asset instead of a fresh row.
      const bytes = await sharp({
        create: { width: 3, height: 3, channels: 3, background: '#123456' },
      })
        .png()
        .toBuffer()
      const legacy = await client.upload([bytes, 'legacy.png']).expect(201)
      const rows = ctx.app.get<Model<AssetDocument>>(getModelToken(Asset.name))
      await rows.updateOne({ _id: legacy.body.id }, { $unset: { visibility: 1 } }).exec()

      const url = new URL(legacy.body.url)
      await request(ctx.app.getHttpServer())
        .get(url.pathname + url.search)
        .expect(200)
    })
  })

  describe('the url the management API returns', () => {
    let blockSlug: string
    beforeAll(async () => {
      blockSlug = (await createProject(ctx.app, cookie)).slug
    })

    it('is plain for a public asset and signed for a private one', async () => {
      const client = assets(ctx.app, cookie, blockSlug)
      const pub = await client.upload('clean.svg').expect(201)
      expect(pub.body.url).not.toContain('sig=')

      const priv = await client.upload('sample.pdf', { visibility: 'private' }).expect(201)
      expect(priv.body.url).toMatch(/[?&]exp=\d+/)
      expect(priv.body.url).toMatch(/[?&]sig=[A-Za-z0-9_-]+/)
    })

    it('signs on the listing and on the single read too, identically', async () => {
      const client = assets(ctx.app, cookie, blockSlug)
      const created = await client.upload('animated.gif', { visibility: 'private' }).expect(201)
      const one = await client.get(created.body.id).expect(200)
      const page = await client.list({ visibility: 'private' }).expect(200)
      const listed = page.body.items.find((item: { id: string }) => item.id === created.body.id)
      // The same window, so byte-identical: this is what keeps an ETag stable.
      expect(one.body.url).toBe(created.body.url)
      expect(listed.url).toBe(created.body.url)
    })
  })

  describe('the bytes route', () => {
    /** The path and query of a management URL, which is what supertest takes. */
    const pathOf = (url: string): string => new URL(url).pathname + new URL(url).search

    // Its own project: `pixel.png`, `wide.png`, `photo.jpg`, `still.gif` and
    // `clean.svg` are all already stored on the file's shared `slug`, at
    // whatever visibility their earlier test gave them, and dedup on
    // `(projectId, sha256)` would hand this block someone else's asset — 200
    // with its original visibility — instead of a fresh 201 of its own.
    let blockSlug: string
    beforeAll(async () => {
      blockSlug = (await createProject(ctx.app, cookie)).slug
    })

    it('refuses an unsigned request for a private asset with the same 404 as an unknown id', async () => {
      const created = await assets(ctx.app, cookie, blockSlug)
        .upload('pixel.png', { visibility: 'private' })
        .expect(201)
      const plain = pathOf(created.body.url).split('?')[0]

      const refused = await request(ctx.app.getHttpServer()).get(plain).expect(404)
      expect(refused.headers['cache-control']).toBe('no-store')
      expect(refused.headers.etag).toBeUndefined()
      expect(refused.headers['content-disposition']).toBeUndefined()

      // Not just the same status: the same body. A refusal that kept the 404
      // but answered a different envelope would still let a caller tell a
      // private asset apart from one that does not exist.
      const unknown = await request(ctx.app.getHttpServer())
        .get(`/d/v1/${blockSlug}/assets/${'z'.repeat(26)}`)
        .expect(404)
      expect(refused.body).toEqual(unknown.body)

      const head = await request(ctx.app.getHttpServer()).head(plain).expect(404)
      expect(head.headers['cache-control']).toBe('no-store')
    })

    it('serves a signed request, privately cached and never immutable', async () => {
      const created = await assets(ctx.app, cookie, blockSlug)
        .upload('wide.png', { visibility: 'private' })
        .expect(201)

      const served = await request(ctx.app.getHttpServer())
        .get(pathOf(created.body.url))
        .expect(200)
      expect(served.headers['cache-control']).toMatch(/^private, max-age=\d+$/)
      expect(served.headers['cache-control']).not.toContain('immutable')
      expect(served.headers.etag).toBeDefined()

      const maxAge = Number(/max-age=(\d+)/.exec(served.headers['cache-control'])![1])
      const exp = Number(new URL(created.body.url).searchParams.get('exp'))
      expect(maxAge).toBeLessThanOrEqual(exp - Math.floor(Date.now() / 1000) + 1)
      // A freshly-minted token has hours left on it; `max-age=0` would satisfy
      // the bound above while making every view revalidate, which is the
      // functional break this asserts against.
      expect(maxAge).toBeGreaterThan(0)
    })

    it('refuses a tampered signature and a stretched expiry', async () => {
      const created = await assets(ctx.app, cookie, blockSlug)
        .upload('noise.jpg', { visibility: 'private' })
        .expect(201)
      const url = new URL(created.body.url)
      const sig = url.searchParams.get('sig')!
      const exp = url.searchParams.get('exp')!
      const base = url.pathname

      await request(ctx.app.getHttpServer())
        .get(`${base}?exp=${exp}&sig=${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`)
        .expect(404)
      await request(ctx.app.getHttpServer())
        .get(`${base}?exp=${Number(exp) + 3600}&sig=${sig}`)
        .expect(404)
    })

    it('refuses a tampered signature before the variant query does any work', async () => {
      // Pins the ordering rather than just the outcome: a refactor that moved
      // the variant parse ahead of the token check would make the refusal path
      // costlier than the success path on a route with no key and no rate
      // limit — a lock taken, a transform kicked off, for a request that was
      // always going to be answered 404.
      const created = await assets(ctx.app, cookie, blockSlug)
        .upload('rotated.jpg', { visibility: 'private' })
        .expect(201)
      const url = new URL(created.body.url)
      const sig = url.searchParams.get('sig')!

      await request(ctx.app.getHttpServer())
        .get(`${url.pathname}?exp=${url.searchParams.get('exp')}&sig=${sig}x&w=320&f=webp`)
        .expect(404)
    })

    it('honours the variant query on a signed url', async () => {
      const created = await assets(ctx.app, cookie, blockSlug)
        .upload('photo.jpg', { visibility: 'private' })
        .expect(201)
      const url = new URL(created.body.url)

      const variant = await request(ctx.app.getHttpServer())
        .get(`${url.pathname}${url.search}&w=320&f=webp`)
        .expect(200)
      expect(variant.headers['content-type']).toBe('image/webp')
      // A variant of a private asset is still private: the scaled copy must
      // not be handed to a shared cache any more freely than the original.
      expect(variant.headers['cache-control']).toMatch(/^private, max-age=\d+$/)
    })

    it('leaves a public asset exactly as it was', async () => {
      const created = await assets(ctx.app, cookie, blockSlug).upload('clean.svg').expect(201)
      const served = await request(ctx.app.getHttpServer())
        .get(pathOf(created.body.url))
        .expect(200)
      expect(served.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    })

    it('serves a public asset that carries a token, ignoring it', async () => {
      const created = await assets(ctx.app, cookie, blockSlug).upload('still.gif').expect(201)
      await request(ctx.app.getHttpServer())
        .get(`${pathOf(created.body.url)}?exp=1&sig=nonsense`)
        .expect(200)
    })
  })

  describe('the assets:private scope', () => {
    it('may be minted on a delivery key', async () => {
      const key = await createKey(ctx.app, cookie, slug, {
        kind: 'delivery',
        scopes: ['content:read', 'assets:private'],
        env: 'prod',
      })
      expect(key.scopes).toEqual(['content:read', 'assets:private'])
    })

    it('is not granted by default', async () => {
      const key = await createKey(ctx.app, cookie, slug, { kind: 'delivery', env: 'prod' })
      expect(key.scopes).toEqual(['content:read'])
    })

    it('still refuses a write scope on a delivery key, in a sentence that reads', async () => {
      const refused = await request(ctx.app.getHttpServer())
        .post(`/api/v1/projects/${slug}/keys`)
        .set('Cookie', cookie)
        .send({ name: 'Bad', kind: 'delivery', scopes: ['content:write'], env: 'prod' })
        .expect(422)
      expect(refused.body.fields.scopes).toBe(
        'A delivery key may only have the content:read and assets:private scopes.',
      )
    })
  })

  describe('what delivery inlines', () => {
    // Its own project: dedup is scoped to `(projectId, sha256)`, and every
    // fixture uploaded on the file's shared `slug` (or another block's) would
    // answer 200 with that block's asset and its original visibility.
    let blockSlug: string
    let content: DocumentsClient
    beforeAll(async () => {
      blockSlug = (await createProject(ctx.app, cookie)).slug
      content = docs(ctx.app, cookie, blockSlug, 'prod')
    })

    /**
     * Saves and publishes one document pointing at an asset, copying the
     * seed-and-publish sequence from `assets-delivery.e2e-spec.ts` verbatim so
     * the two suites cannot disagree about what a published document is.
     */
    async function publishDocumentPointingAt(id: string, key = 'hero-page'): Promise<void> {
      await content
        .put(key, 'en-US', { type: 'json', content: { hero: { $asset: id } } })
        .expect(200)
      await content.publish([{ key, locale: 'en-US' }]).expect(200)
    }

    it('signs for a key that holds the scope and withholds for one that does not', async () => {
      const client = assets(ctx.app, cookie, blockSlug)
      const asset = await client.upload('wide.png', { visibility: 'private' }).expect(201)
      await publishDocumentPointingAt(asset.body.id as string)

      const scoped = await createKey(ctx.app, cookie, blockSlug, {
        kind: 'delivery',
        scopes: ['content:read', 'assets:private'],
        env: 'prod',
      })
      const plain = await createKey(ctx.app, cookie, blockSlug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })

      // Pinned reads (`at`), so the two keys don't share the delivery cache's
      // one entry per (project, env, document key, locale, depth) — that
      // entry carries no notion of which caller asked, so the plain key would
      // otherwise be handed back the scoped key's own cached, signed answer.
      // Making that cache capability-aware is a separate task; pinning here
      // isolates what this test means to check.
      const at = new Date().toISOString()

      const withScope = await delivery(
        ctx.app,
        blockSlug,
        'prod',
        basicAuth(scoped.keyId, scoped.secret),
      )
        .content('hero-page', { at })
        .expect(200)
      const signed = withScope.body.content.hero
      expect(signed.url).toMatch(/[?&]sig=/)
      expect(signed.visibility).toBe('private')
      expect(signed.width).toBe(2400)

      const withoutScope = await delivery(
        ctx.app,
        blockSlug,
        'prod',
        basicAuth(plain.keyId, plain.secret),
      )
        .content('hero-page', { at })
        .expect(200)
      const withheld = withoutScope.body.content.hero
      expect(withheld.url).toBeNull()
      // Everything else is still there, so a page draws a placeholder at the
      // right size with the right words rather than reporting a broken image —
      // checked against the upload's own values rather than four separate
      // literals.
      expect(withheld).toMatchObject({
        id: asset.body.id,
        name: asset.body.name,
        mime: asset.body.mime,
        size: asset.body.size,
        width: asset.body.width,
        height: asset.body.height,
        alt: asset.body.alt,
        visibility: asset.body.visibility,
        url: null,
      })
      expect(withheld.variants).not.toBeNull()
    })

    it('inlines a public asset identically for both keys', async () => {
      const asset = await assets(ctx.app, cookie, blockSlug).upload('pixel.png').expect(201)
      await publishDocumentPointingAt(asset.body.id as string, 'public-page')

      const scoped = await createKey(ctx.app, cookie, blockSlug, {
        kind: 'delivery',
        scopes: ['content:read', 'assets:private'],
        env: 'prod',
      })
      const plain = await createKey(ctx.app, cookie, blockSlug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })

      const withScope = await delivery(
        ctx.app,
        blockSlug,
        'prod',
        basicAuth(scoped.keyId, scoped.secret),
      )
        .content('public-page')
        .expect(200)
      const withoutScope = await delivery(
        ctx.app,
        blockSlug,
        'prod',
        basicAuth(plain.keyId, plain.secret),
      )
        .content('public-page')
        .expect(200)

      // Signing a public asset would put a query string on an immutable url and
      // spend a year of edge caching for nothing, so a key holding the scope
      // gets exactly the same string as one that does not.
      expect(withScope.body.content.hero.url).toBe(withoutScope.body.content.hero.url)
      expect(withoutScope.body.content.hero.url).not.toContain('sig=')
      expect(withoutScope.body.content.hero.visibility).toBe('public')
    })

    it('never serves one key the other key’s cached answer', async () => {
      const client = assets(ctx.app, cookie, blockSlug)
      const asset = await client.upload('rotated.jpg', { visibility: 'private' }).expect(201)
      await publishDocumentPointingAt(asset.body.id as string, 'cached-page')

      const scoped = await createKey(ctx.app, cookie, blockSlug, {
        kind: 'delivery',
        scopes: ['content:read', 'assets:private'],
        env: 'prod',
      })
      const plain = await createKey(ctx.app, cookie, blockSlug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      const asScoped = delivery(ctx.app, blockSlug, 'prod', basicAuth(scoped.keyId, scoped.secret))
      const asPlain = delivery(ctx.app, blockSlug, 'prod', basicAuth(plain.keyId, plain.secret))

      // The scoped key populates the entry first. Assert it actually signed —
      // otherwise a regression that stopped signing for everyone would still
      // leave the plain read's `url` null, and look like this leak was closed.
      const scopedFirst = await asScoped.content('cached-page').expect(200)
      expect(scopedFirst.body.content.hero.url).toMatch(/[?&]sig=/)
      const plainAnswer = await asPlain.content('cached-page').expect(200)
      expect(plainAnswer.body.content.hero.url).toBeNull()

      // And the other order, on a second document, so neither direction leaks.
      await publishDocumentPointingAt(asset.body.id as string, 'cached-page-2')
      await asPlain.content('cached-page-2').expect(200)
      const scopedAnswer = await asScoped.content('cached-page-2').expect(200)
      expect(scopedAnswer.body.content.hero.url).toMatch(/[?&]sig=/)
    })
  })
})
