import type { INestApplication } from '@nestjs/common'
import type Redis from 'ioredis'
import request from 'supertest'
import { DeliveryCacheService } from '../src/delivery/delivery-cache.service'
import { INVALID_KEY } from '../src/keys/guards/api-key.guard'
import { ResolverService } from '../src/documents/resolver.service'
import { EnvironmentsService } from '../src/environments/environments.service'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  registerAndLogin,
  sync,
  type DeliveryClient,
  type DocumentsClient,
  type SyncClient,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * Forgets everything the delivery API cached, and nothing else.
 *
 * Not `flushdb()`: sessions live in the same database, and wiping them would
 * sign the owner out halfway through a suite that goes on to publish things.
 */
async function clearCache(redis: Redis): Promise<void> {
  const keys = [
    ...(await redis.keys('q:c:*')),
    ...(await redis.keys('q:l:*')),
    ...(await redis.keys('q:gen:*')),
  ]
  if (keys.length > 0) await redis.del(...keys)
}

/** Long enough that two publishes land in different milliseconds. */
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5))
}

/** Everything one project's delivery tests speak through. */
type Fixture = {
  projectId: string
  slug: string
  envId: string
  /** The owner's management client for `main`, which seeds every fixture. */
  api: DocumentsClient
  /** The same owner on the CLI routes: a push deletes as well as writes. */
  sync: SyncClient
  /** The owner's session, for the project settings a delivery read depends on. */
  cookie: string[]
  /** A delivery key bound to `main`. */
  d: DeliveryClient
  /** The cache itself, for the assertions that look past the HTTP surface. */
  cache: DeliveryCacheService
  mainAuth: string
  stagingAuth: string
  cliAuth: string
}

describe('the delivery api', () => {
  let harness: TestApp
  let app: INestApplication
  let redis: Redis
  let fx: Fixture

  /** Saves and publishes one document, so a fixture is one line per locale. */
  async function live(
    key: string,
    locale: string,
    content: unknown,
    extra: { title?: string; order?: number; tags?: string[] } = {},
  ): Promise<void> {
    await fx.api.put(key, locale, { type: 'json', content, ...extra }).expect(200)
    await fx.api.publish([{ key, locale }]).expect(200)
  }

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    redis = harness.redis

    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, {
      defaultLocale: 'en',
      locales: ['en', 'de'],
    })
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    const main = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'main',
    })
    const staging = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'staging',
    })
    const cli = await createKey(app, cookie, project.slug, { kind: 'cli' })
    const mainAuth = basicAuth(main.keyId, main.secret)

    fx = {
      projectId: project.id,
      slug: project.slug,
      envId: (await app.get(EnvironmentsService).byKey(project.id, 'main'))._id.toString(),
      api: docs(app, cookie, project.slug, 'main'),
      sync: sync(app, cookie, project.slug, 'main'),
      cookie,
      d: delivery(app, project.slug, 'main', mainAuth),
      cache: app.get(DeliveryCacheService),
      mainAuth,
      stagingAuth: basicAuth(staging.keyId, staging.secret),
      cliAuth: basicAuth(cli.keyId, cli.secret),
    }

    // One landing page in two locales, where `de` is missing a field.
    await live('landing/hero', 'en', { title: 'Hello', cta: 'Old CTA' })
    await live('landing/hero', 'de', { title: 'Hallo' })
    // Written and never published: the whole point of a delivery API.
    await fx.api.put('landing/draft', 'en', { type: 'json', content: { v: 1 } }).expect(200)

    // A documentation tree, with folder metadata and a nested folder.
    await live('docs/_index', 'en', { title: 'Docs' })
    await live('docs/guides/_index', 'en', { title: 'Guides', description: 'How-tos', order: 2 })
    await live('docs/first', 'en', { body: 'first' }, { order: 1, tags: ['guide', 'beta'] })
    await live('docs/second', 'en', { body: 'second' }, { order: 1, tags: ['guide'] })
    await live('docs/second', 'de', { body: 'zweite' }, { order: 1, tags: ['guide'] })
    await live('docs/zzz', 'en', { body: 'zzz' }, { order: 5 })
    await live('docs/guides/intro', 'en', { body: 'intro' })
    await live('docs/guides/deep/page', 'en', { body: 'deep' })
    // An unpublished page under a folder nothing else lives in: the folder must
    // not appear, or a listing would leak the existence of unpublished work.
    await fx.api.put('docs/secret/plan', 'en', { type: 'json', content: { v: 1 } }).expect(200)
  })

  afterAll(async () => {
    await harness?.close()
  })

  describe('reading content', () => {
    it('serves a published document and refuses one that was never published', async () => {
      const res = await fx.d.content('landing/hero', { locale: 'en' }).expect(200)
      expect(res.body).toMatchObject({
        key: 'landing/hero',
        locale: 'en',
        type: 'json',
        content: { title: 'Hello', cta: 'Old CTA' },
      })
      expect(res.body._meta).toMatchObject({ resolvedLocale: 'en', version: 1 })

      await fx.d.content('landing/draft').expect(404)
    })

    it('falls back to the default locale field by field', async () => {
      const res = await fx.d.content('landing/hero', { locale: 'de' }).expect(200)
      expect(res.body.content).toEqual({ title: 'Hallo', cta: 'Old CTA' })
      expect(res.body._meta).toMatchObject({
        resolvedLocale: 'de',
        fallbackLocale: 'en',
        fallbacks: ['cta'],
      })
    })

    it('answers 404 for an _index, because folder metadata is not content', async () => {
      await fx.d.content('docs/_index').expect(404)
      await fx.d.content('docs/guides/_index').expect(404)
    })

    it('answers 404 for a malformed key rather than describing the grammar', async () => {
      const res = await fx.d.content('docs/../etc/passwd').expect(404)
      expect(JSON.stringify(res.body)).not.toMatch(/segment|lowercase/i)
      await fx.d.content('docs/UPPER').expect(404)
    })

    it('rejects a locale the project does not have, on the locale field', async () => {
      const res = await fx.d.content('landing/hero', { locale: 'fr' }).expect(422)
      expect(res.body.fields.locale).toBeDefined()
    })

    it('rejects a malformed at parameter on the at field', async () => {
      const res = await fx.d.content('landing/hero', { at: 'yesterday' }).expect(422)
      expect(res.body.fields.at).toBeDefined()
      await fx.d.content('landing/hero', { at: '12/25/2020' }).expect(422)
    })
  })

  describe('authentication', () => {
    it('requires a key at all', async () => {
      const res = await request(app.getHttpServer())
        .get(`/d/v1/${fx.slug}/main/content/landing/hero`)
        .expect(401)
      expect(res.body.message).toBe(INVALID_KEY)
    })

    it('gives the same 401 to a key that does not verify', async () => {
      const res = await request(app.getHttpServer())
        .get(`/d/v1/${fx.slug}/main/content/landing/hero`)
        .set('Authorization', basicAuth('qk_nope', 'qs_nope'))
        .expect(401)
      expect(res.body.message).toBe(INVALID_KEY)
    })

    it('refuses a cli key: this surface is for delivery keys only', async () => {
      await request(app.getHttpServer())
        .get(`/d/v1/${fx.slug}/main/content/landing/hero`)
        .set('Authorization', fx.cliAuth)
        .expect(403)
    })

    it('refuses to read an environment the key is not bound to', async () => {
      await request(app.getHttpServer())
        .get(`/d/v1/${fx.slug}/main/content/landing/hero`)
        .set('Authorization', fx.stagingAuth)
        .expect(403)
      await request(app.getHttpServer())
        .get(`/d/v1/${fx.slug}/staging/content/landing/hero`)
        .set('Authorization', fx.mainAuth)
        .expect(403)
    })

    it('refuses a project the key was not minted for, without confirming it exists', async () => {
      const { cookie } = await registerAndLogin(app)
      const other = await createProject(app, cookie)
      await request(app.getHttpServer())
        .get(`/d/v1/${other.slug}/main/content/landing/hero`)
        .set('Authorization', fx.mainAuth)
        .expect(403)
      await request(app.getHttpServer())
        .get(`/d/v1/no-such-project-at-all/main/content/landing/hero`)
        .set('Authorization', fx.mainAuth)
        .expect(403)
    })

    it('has no route that writes', async () => {
      const base = `/d/v1/${fx.slug}/main`
      const http = () => request(app.getHttpServer())
      await http().put(`${base}/content/landing/hero`).set('Authorization', fx.mainAuth).expect(404)
      await http()
        .delete(`${base}/content/landing/hero`)
        .set('Authorization', fx.mainAuth)
        .expect(404)
      await http().post(`${base}/publish`).set('Authorization', fx.mainAuth).expect(404)
    })
  })

  describe('etags and cache headers', () => {
    it('returns a stable ETag and answers 304 to a matching If-None-Match', async () => {
      const first = await fx.d.content('landing/hero', { locale: 'en' }).expect(200)
      const etag = first.headers.etag as string
      expect(etag).toBe(`W/"${first.body._meta.contentHash}"`)

      const again = await fx.d
        .content('landing/hero', { locale: 'en' })
        .set('If-None-Match', etag)
        .expect(304)
      expect(again.text).toBe('')
      expect(again.headers.etag).toBe(etag)
    })

    it('honours a list of candidates and the wildcard', async () => {
      const first = await fx.d.content('landing/hero', { locale: 'en' }).expect(200)
      const etag = first.headers.etag as string

      await fx.d
        .content('landing/hero', { locale: 'en' })
        .set('If-None-Match', `W/"something-else", ${etag}`)
        .expect(304)
      await fx.d.content('landing/hero', { locale: 'en' }).set('If-None-Match', '*').expect(304)
      await fx.d
        .content('landing/hero', { locale: 'en' })
        .set('If-None-Match', 'W/"something-else"')
        .expect(200)
    })

    it('answers 304 on the list route too', async () => {
      const first = await fx.d.list({ prefix: 'docs/' }).expect(200)
      const etag = first.headers.etag as string
      expect(etag).toMatch(/^W\/"[0-9a-f]{64}"$/)

      await fx.d.list({ prefix: 'docs/' }).set('If-None-Match', etag).expect(304)
      await fx.d.list({ prefix: 'docs/' }).set('If-None-Match', '*').expect(304)
    })

    it('is the same ETag from redis as from mongo', async () => {
      await clearCache(redis)
      const cold = await fx.d.content('landing/hero', { locale: 'de' }).expect(200)
      const warm = await fx.d.content('landing/hero', { locale: 'de' }).expect(200)
      expect(warm.headers.etag).toBe(cold.headers.etag)
      expect(warm.body).toEqual(cold.body)
    })

    it('lets a shared cache hold a live read, and varies on the credential', async () => {
      const res = await fx.d.content('landing/hero', { locale: 'en' }).expect(200)
      expect(res.headers['cache-control']).toBe(
        'public, max-age=60, s-maxage=300, stale-while-revalidate=60',
      )
      expect(res.headers.vary).toBe('Authorization')

      const listed = await fx.d.list({ prefix: 'docs/' }).expect(200)
      expect(listed.headers['cache-control']).toBe(
        'public, max-age=60, s-maxage=300, stale-while-revalidate=60',
      )
      expect(listed.headers.vary).toBe('Authorization')
    })

    it('stores nothing anywhere for a pinned read', async () => {
      const at = new Date().toISOString()
      const res = await fx.d.content('landing/hero', { locale: 'en', at }).expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect((await fx.d.list({ prefix: 'docs/', at }).expect(200)).headers['cache-control']).toBe(
        'no-store',
      )
    })
  })

  describe('the redis cache', () => {
    beforeEach(async () => {
      await clearCache(redis)
    })

    it('serves the second read from the cache, without touching mongo', async () => {
      await fx.d.content('landing/hero', { locale: 'en' }).expect(200)
      expect(await redis.exists(`q:c:${fx.projectId}:${fx.envId}:landing/hero:en`)).toBe(1)

      const resolve = jest.spyOn(app.get(ResolverService), 'resolve')
      try {
        const res = await fx.d.content('landing/hero', { locale: 'en' }).expect(200)
        expect(res.body.content).toEqual({ title: 'Hello', cta: 'Old CTA' })
        expect(resolve).not.toHaveBeenCalled()
      } finally {
        resolve.mockRestore()
      }
    })

    it('caches a listing under a key the whole environment can be retired by', async () => {
      await fx.d.list({ prefix: 'docs/' }).expect(200)
      const keys = await redis.keys('q:l:*')
      expect(keys).toHaveLength(1)
      expect(keys[0]).toContain(`q:l:${fx.projectId}:${fx.envId}:0:docs/:1:en:`)
    })

    it('bypasses the cache entirely for a time-travel read', async () => {
      const at = new Date().toISOString()
      await fx.d.content('landing/hero', { locale: 'en', at }).expect(200)
      await fx.d.list({ prefix: 'docs/', at }).expect(200)
      expect(await redis.keys('q:c:*')).toEqual([])
      expect(await redis.keys('q:l:*')).toEqual([])
    })

    it('reflects a publish immediately, in every locale of the key', async () => {
      // Warm both locales, so the German entry is the one that has to be
      // invalidated by an English publish.
      await fx.d.content('landing/hero', { locale: 'de' }).expect(200)
      await fx.d.content('landing/hero', { locale: 'en' }).expect(200)

      await fx.api
        .put('landing/hero', 'en', { type: 'json', content: { title: 'Hello', cta: 'New CTA' } })
        .expect(200)
      await fx.api.publish([{ key: 'landing/hero', locale: 'en' }]).expect(200)
      // Straight after the response, with nothing waited on: the publish awaits
      // its subscribers, so a 200 is already a promise that the cache has
      // forgotten every locale of the key.
      expect(await redis.exists(`q:c:${fx.projectId}:${fx.envId}:landing/hero:de`)).toBe(0)

      const res = await fx.d.content('landing/hero', { locale: 'de' }).expect(200)
      expect(res.body.content.cta).toBe('New CTA')
    })

    it('reflects an unpublish immediately', async () => {
      await live('landing/temp', 'en', { v: 1 })
      await fx.d.content('landing/temp').expect(200)
      expect(await redis.exists(`q:c:${fx.projectId}:${fx.envId}:landing/temp:en`)).toBe(1)

      await fx.api.unpublish([{ key: 'landing/temp', locale: 'en' }]).expect(200)
      // Taking a page down has to reach the cache exactly as putting one up
      // does, or a withdrawn page would stay readable until the TTL expired.
      expect(await redis.exists(`q:c:${fx.projectId}:${fx.envId}:landing/temp:en`)).toBe(0)
      await fx.d.content('landing/temp').expect(404)
    })

    it('reflects a delete immediately, and drops the key from every listing', async () => {
      await live('landing/doomed', 'en', { v: 1 })
      // Warmed with an *unpinned* read, which is the only kind that caches: a
      // `?at=` read bypasses redis in both directions, so a suite that only
      // ever pinned would prove nothing about invalidation at all.
      await fx.d.content('landing/doomed').expect(200)
      expect(await redis.exists(`q:c:${fx.projectId}:${fx.envId}:landing/doomed:en`)).toBe(1)
      const before = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(before.body.items.map((item: { key: string }) => item.key)).toContain('landing/doomed')

      await fx.api.del('landing/doomed', 'en').expect(204)

      // Deleting is as urgent as unpublishing: the document is gone, and a
      // cached copy of it would outlive it for the whole hour of the TTL.
      expect(await redis.exists(`q:c:${fx.projectId}:${fx.envId}:landing/doomed:en`)).toBe(0)
      await fx.d.content('landing/doomed').expect(404)
      const after = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(after.body.items.map((item: { key: string }) => item.key)).not.toContain(
        'landing/doomed',
      )
    })

    it('reflects a deletion pushed through sync/bulk the same way', async () => {
      await live('landing/pushed', 'en', { v: 1 })
      await fx.d.content('landing/pushed').expect(200)
      expect(await redis.exists(`q:c:${fx.projectId}:${fx.envId}:landing/pushed:en`)).toBe(1)
      const before = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(before.body.items.map((item: { key: string }) => item.key)).toContain('landing/pushed')

      await fx.sync
        .bulk({ documents: [], deletions: [{ key: 'landing/pushed', locale: 'en' }] })
        .expect(200)

      expect(await redis.exists(`q:c:${fx.projectId}:${fx.envId}:landing/pushed:en`)).toBe(0)
      await fx.d.content('landing/pushed').expect(404)
      const after = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(after.body.items.map((item: { key: string }) => item.key)).not.toContain(
        'landing/pushed',
      )
    })

    it('reflects a change to the project locales in what is already cached', async () => {
      await live('landing/localised', 'en', { title: 'Hello', cta: 'CTA' })
      await live('landing/localised', 'de', { title: 'Hallo' })

      const before = await fx.d.content('landing/localised', { locale: 'de' }).expect(200)
      expect(before.body.content).toEqual({ title: 'Hallo', cta: 'CTA' })
      expect(before.body._meta.fallbackLocale).toBe('en')

      try {
        await request(app.getHttpServer())
          .patch(`/api/v1/projects/${fx.slug}`)
          .set('Cookie', fx.cookie)
          .send({ defaultLocale: 'de' })
          .expect(200)

        // `de` is the default now, so there is nothing behind it to fall back
        // to — an answer the cached entry cannot express, and which therefore
        // has to have been thrown away rather than served.
        const after = await fx.d.content('landing/localised', { locale: 'de' }).expect(200)
        expect(after.body.content).toEqual({ title: 'Hallo' })
        expect(after.body._meta.fallbackLocale).toBeNull()
      } finally {
        // Put back, or every test after this one would be reading a project
        // whose default locale this one moved.
        await request(app.getHttpServer())
          .patch(`/api/v1/projects/${fx.slug}`)
          .set('Cookie', fx.cookie)
          .send({ defaultLocale: 'en' })
          .expect(200)
      }
    })

    it('retires every listing of the environment when anything is published', async () => {
      const before = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(await redis.keys('q:l:*')).toHaveLength(1)

      await live('landing/newcomer', 'en', { body: 'new' }, { order: 9 })
      expect(await fx.cache.generation(fx.envId)).toBeGreaterThan(0)

      const after = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(after.body.items.map((item: { key: string }) => item.key)).toContain(
        'landing/newcomer',
      )
      expect(after.headers.etag).not.toBe(before.headers.etag)
    })
  })

  describe('time travel', () => {
    it('serves what was live before a delete and nothing at or after it', async () => {
      await live('landing/retired', 'en', { v: 1 })
      // Unpinned, and first: every read below is `?at=`-pinned and so bypasses
      // redis, which would let a delete that never invalidated anything pass
      // this test. The live read is what puts an entry there to survive.
      await fx.d.content('landing/retired').expect(200)
      await tick()
      const before = new Date().toISOString()
      await tick()
      await fx.api.del('landing/retired', 'en').expect(204)

      await fx.d.content('landing/retired', { at: before }).expect(200)
      await fx.d.content('landing/retired', { at: new Date().toISOString() }).expect(404)
      await fx.d.content('landing/retired').expect(404)
    })

    it('serves the version that was live at the instant, not the newest', async () => {
      await live('landing/moving', 'en', { v: 1 })
      await tick()
      const between = new Date().toISOString()
      await tick()
      await live('landing/moving', 'en', { v: 2 })

      expect(
        (await fx.d.content('landing/moving', { at: between }).expect(200)).body.content,
      ).toEqual({ v: 1 })
      expect((await fx.d.content('landing/moving').expect(200)).body.content).toEqual({ v: 2 })
    })

    it('leaves a document out of a listing pinned before it existed', async () => {
      const res = await fx.d.list({ prefix: 'docs/', at: new Date(1000).toISOString() }).expect(200)
      expect(res.body.items).toEqual([])
      expect(res.body.folders).toEqual([])
    })
  })

  describe('listing', () => {
    it('returns a navigation tree without document bodies', async () => {
      const res = await fx.d.list({ prefix: 'docs/', depth: 2 }).expect(200)
      expect(res.body).toMatchObject({ prefix: 'docs/', locale: 'en' })
      expect(res.body.folders[0]).toMatchObject({
        path: 'docs/guides/',
        title: 'Guides',
        description: 'How-tos',
        order: 2,
      })
      for (const item of res.body.items) {
        expect(item.content).toBeUndefined()
        expect(item._id).toBeUndefined()
        expect(item).toMatchObject({
          key: expect.any(String),
          locale: expect.any(String),
          type: 'json',
          version: expect.any(Number),
          publishedAt: expect.any(String),
          contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        })
      }
    })

    it('orders list results by order then key', async () => {
      const res = await fx.d.list({ prefix: 'docs/' }).expect(200)
      expect(res.body.items.map((item: { key: string }) => item.key)).toEqual([
        'docs/first',
        'docs/second',
        'docs/zzz',
      ])
    })

    it('excludes _index documents from items but reads folder metadata from them', async () => {
      const res = await fx.d.list({ prefix: 'docs/' }).expect(200)
      expect(res.body.items.some((item: { key: string }) => item.key.endsWith('_index'))).toBe(
        false,
      )
      expect(res.body.folders).toEqual([
        { path: 'docs/guides/', title: 'Guides', description: 'How-tos', order: 2 },
      ])
    })

    it('gives a folder with no published _index a null title', async () => {
      const res = await fx.d.list({ prefix: 'docs/guides/', depth: 2 }).expect(200)
      expect(res.body.folders).toEqual([
        { path: 'docs/guides/deep/', title: null, description: null, order: null },
      ])
    })

    it('shows only direct children at depth 1, and deeper ones as it is raised', async () => {
      const shallow = await fx.d.list({ prefix: 'docs/' }).expect(200)
      expect(shallow.body.items.map((item: { key: string }) => item.key)).not.toContain(
        'docs/guides/intro',
      )
      // The folder is still there: something is published under it.
      expect(shallow.body.folders.map((f: { path: string }) => f.path)).toEqual(['docs/guides/'])

      const deep = await fx.d.list({ prefix: 'docs/', depth: 2 }).expect(200)
      expect(deep.body.items.map((item: { key: string }) => item.key)).toContain(
        'docs/guides/intro',
      )
      // `docs/guides/` states an order and `docs/guides/deep/` does not, so
      // the one nobody arranged sorts last.
      expect(deep.body.folders.map((f: { path: string }) => f.path)).toEqual([
        'docs/guides/',
        'docs/guides/deep/',
      ])
    })

    it('never shows a folder whose only content is unpublished', async () => {
      const res = await fx.d.list({ prefix: 'docs/', depth: 3 }).expect(200)
      const paths = res.body.folders.map((folder: { path: string }) => folder.path)
      expect(paths).not.toContain('docs/secret/')
      expect(res.body.items.map((item: { key: string }) => item.key)).not.toContain(
        'docs/secret/plan',
      )
    })

    it('keeps every tag of the filter, not just one of them', async () => {
      const guides = await fx.d.list({ prefix: 'docs/', tags: 'guide' }).expect(200)
      expect(guides.body.items.map((item: { key: string }) => item.key)).toEqual([
        'docs/first',
        'docs/second',
      ])

      const both = await fx.d.list({ prefix: 'docs/', tags: 'guide,beta' }).expect(200)
      expect(both.body.items.map((item: { key: string }) => item.key)).toEqual(['docs/first'])
    })

    it('refuses a filter naming more distinct tags than it will answer', async () => {
      // `$all` means a dropped tag *widens* the answer: silently truncating to
      // sixteen would return items matching only sixteen of the twenty asked
      // for, under a 200, with nothing saying the question had been changed.
      const many = Array.from({ length: 17 }, (_, i) => `tag-${i}`).join(',')
      const res = await fx.d.list({ prefix: 'docs/', tags: many }).expect(422)
      expect(res.body.fields.tags).toBeDefined()

      // Sixteen distinct is the most it will answer, and repeats do not count
      // against it: the same tag twice is one tag.
      const most = Array.from({ length: 16 }, (_, i) => `tag-${i}`).join(',')
      await fx.d.list({ prefix: 'docs/', tags: most }).expect(200)
      await fx.d.list({ prefix: 'docs/', tags: `${most},tag-0,tag-1` }).expect(200)
    })

    it('refuses a tag the grammar rejects rather than dropping it', async () => {
      const res = await fx.d.list({ prefix: 'docs/', tags: 'guide,not a tag' }).expect(422)
      expect(res.body.fields.tags).toBeDefined()
      await fx.d.list({ prefix: 'docs/', tags: '-leading-hyphen' }).expect(422)
      await fx.d.list({ prefix: 'docs/', tags: `guide,${'x'.repeat(65)}` }).expect(422)
    })

    it('still treats a trailing comma as a trailing comma', async () => {
      const res = await fx.d.list({ prefix: 'docs/', tags: 'guide,' }).expect(200)
      expect(res.body.items.map((item: { key: string }) => item.key)).toEqual([
        'docs/first',
        'docs/second',
      ])
    })

    it('collapses the locales of a key and says which one each item came from', async () => {
      const res = await fx.d.list({ prefix: 'docs/', locale: 'de' }).expect(200)
      const byKey = new Map(
        res.body.items.map((item: { key: string; locale: string }) => [item.key, item.locale]),
      )
      // Each key appears exactly once, whether or not it is translated.
      expect(res.body.items).toHaveLength(byKey.size)
      expect(byKey.get('docs/second')).toBe('de')
      expect(byKey.get('docs/first')).toBe('en')
      expect(res.body.locale).toBe('de')
    })

    it('lists the whole environment when no prefix is given', async () => {
      const res = await fx.d.list({ depth: 1 }).expect(200)
      expect(res.body.prefix).toBe('')
      expect(res.body.folders.map((folder: { path: string }) => folder.path).sort()).toEqual([
        'docs/',
        'landing/',
      ])
    })

    it('answers 404 for a prefix that is not a folder path', async () => {
      await fx.d.list({ prefix: 'docs' }).expect(404)
      await fx.d.list({ prefix: '../etc/' }).expect(404)
    })

    it('rejects a depth outside the range it will serve', async () => {
      expect(
        (await fx.d.list({ prefix: 'docs/', depth: 0 }).expect(422)).body.fields.depth,
      ).toBeDefined()
      await fx.d.list({ prefix: 'docs/', depth: 99 }).expect(422)
    })

    it('rejects a locale the project does not have', async () => {
      const res = await fx.d.list({ locale: 'fr' }).expect(422)
      expect(res.body.fields.locale).toBeDefined()
    })
  })
})

describe('the delivery rate limit', () => {
  const LIMIT = 3
  let harness: TestApp
  let d: DeliveryClient

  beforeAll(async () => {
    // Its own application: the budget is per key and per window, and a limit
    // this small would be spent by the fixtures of any other suite.
    harness = await withTestApp({ env: { DELIVERY_RATE_LIMIT: String(LIMIT) } })
    const { cookie } = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, cookie)
    const key = await createKey(harness.app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'main',
    })
    const api = docs(harness.app, cookie, project.slug, 'main')
    await api.put('landing/hero', undefined, { type: 'json', content: { v: 1 } }).expect(200)
    await api.publish([{ key: 'landing/hero' }]).expect(200)

    d = delivery(harness.app, project.slug, 'main', basicAuth(key.keyId, key.secret))
  })

  afterAll(async () => {
    await harness?.close()
  })

  it('turns the key away once its budget for the window is spent', async () => {
    const statuses: number[] = []
    for (let i = 0; i < LIMIT + 1; i++) {
      statuses.push((await d.content('landing/hero')).status)
    }
    expect(statuses.slice(0, LIMIT)).toEqual(Array(LIMIT).fill(200))
    expect(statuses.at(-1)).toBe(429)
  })
})
