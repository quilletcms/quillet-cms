import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type Redis from 'ioredis'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { DeliveryCacheService } from '../src/delivery/delivery-cache.service'
import { INVALID_KEY } from '../src/keys/guards/api-key.guard'
import { PublishingService } from '../src/documents/publishing.service'
import { MAX_INLINED_REFS } from '../src/documents/resolved'
import { ResolverService } from '../src/documents/resolver.service'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import { EnvironmentsService } from '../src/environments/environments.service'
import { PreviewTokenSigner } from '../src/preview/preview-token'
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
import { seedAccessProject, type AccessFixture } from './helpers/access'
import { testKeys, withTestApp, type TestApp } from './setup'

/**
 * Forgets everything the delivery API cached, and nothing else.
 *
 * Not `flushdb()`: sessions live in the same database, and wiping them would
 * sign the owner out halfway through a suite that goes on to publish things.
 */
async function clearCache(redis: Redis): Promise<void> {
  const keys = [
    ...(await testKeys(redis, 'c:*')),
    ...(await testKeys(redis, 'l2:*')),
    ...(await testKeys(redis, 'gen:*')),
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
  /** The owner's management client for `prod`, which seeds every fixture. */
  api: DocumentsClient
  /** The same owner on the CLI routes: a push deletes as well as writes. */
  sync: SyncClient
  /** The owner's session, for the project settings a delivery read depends on. */
  cookie: string[]
  /** A delivery key bound to `prod`. */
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
    extra: { title?: string; order?: number; tags?: string[]; schema?: string } = {},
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
      defaultLocale: 'en-US',
      locales: ['en-US', 'de-DE'],
    })
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    const prod = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'prod',
    })
    const staging = await createKey(app, cookie, project.slug, {
      kind: 'delivery',
      scopes: ['content:read'],
      env: 'staging',
    })
    const cli = await createKey(app, cookie, project.slug, { kind: 'cli' })
    const mainAuth = basicAuth(prod.keyId, prod.secret)

    fx = {
      projectId: project.id,
      slug: project.slug,
      envId: (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString(),
      api: docs(app, cookie, project.slug, 'prod'),
      sync: sync(app, cookie, project.slug, 'prod'),
      cookie,
      d: delivery(app, project.slug, 'prod', mainAuth),
      cache: app.get(DeliveryCacheService),
      mainAuth,
      stagingAuth: basicAuth(staging.keyId, staging.secret),
      cliAuth: basicAuth(cli.keyId, cli.secret),
    }

    // One landing page in two locales, where `de-DE` is missing a field.
    await live('landing/hero', 'en-US', { title: 'Hello', cta: 'Old CTA' })
    await live('landing/hero', 'de-DE', { title: 'Hallo' })
    // Written and never published: the whole point of a delivery API.
    await fx.api.put('landing/draft', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)

    // A documentation tree, with folder metadata and a nested folder.
    await live('docs/_index', 'en-US', { title: 'Docs' })
    await live('docs/guides/_index', 'en-US', { title: 'Guides', description: 'How-tos', order: 2 })
    await live('docs/first', 'en-US', { body: 'first' }, { order: 1, tags: ['guide', 'beta'] })
    await live('docs/second', 'en-US', { body: 'second' }, { order: 1, tags: ['guide'] })
    await live('docs/second', 'de-DE', { body: 'zweite' }, { order: 1, tags: ['guide'] })
    await live('docs/zzz', 'en-US', { body: 'zzz' }, { order: 5 })
    await live('docs/guides/intro', 'en-US', { body: 'intro' })
    await live('docs/guides/deep/page', 'en-US', { body: 'deep' })
    // An unpublished page under a folder nothing else lives in: the folder must
    // not appear, or a listing would leak the existence of unpublished work.
    await fx.api.put('docs/secret/plan', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
  })

  afterAll(async () => {
    await harness?.close()
  })

  describe('reading content', () => {
    it('serves a published document and refuses one that was never published', async () => {
      const res = await fx.d.content('landing/hero', { locale: 'en-US' }).expect(200)
      expect(res.body).toMatchObject({
        key: 'landing/hero',
        locale: 'en-US',
        type: 'json',
        content: { title: 'Hello', cta: 'Old CTA' },
      })
      expect(res.body._meta).toMatchObject({ resolvedLocale: 'en-US', version: 1 })

      await fx.d.content('landing/draft').expect(404)
    })

    it('falls back to the default locale field by field', async () => {
      const res = await fx.d.content('landing/hero', { locale: 'de-DE' }).expect(200)
      expect(res.body.content).toEqual({ title: 'Hallo', cta: 'Old CTA' })
      expect(res.body._meta).toMatchObject({
        resolvedLocale: 'de-DE',
        fallbackLocale: 'en-US',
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
      const res = await fx.d.content('landing/hero', { locale: 'fr-FR' }).expect(422)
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
        .get(`/d/v1/${fx.slug}/prod/content/landing/hero`)
        .expect(401)
      expect(res.body.message).toBe(INVALID_KEY)
    })

    it('gives the same 401 to a key that does not verify', async () => {
      const res = await request(app.getHttpServer())
        .get(`/d/v1/${fx.slug}/prod/content/landing/hero`)
        .set('Authorization', basicAuth('qk_nope', 'qs_nope'))
        .expect(401)
      expect(res.body.message).toBe(INVALID_KEY)
    })

    it('refuses a cli key: this surface is for delivery keys only', async () => {
      await request(app.getHttpServer())
        .get(`/d/v1/${fx.slug}/prod/content/landing/hero`)
        .set('Authorization', fx.cliAuth)
        .expect(403)
    })

    it('refuses to read an environment the key is not bound to', async () => {
      await request(app.getHttpServer())
        .get(`/d/v1/${fx.slug}/prod/content/landing/hero`)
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
        .get(`/d/v1/${other.slug}/prod/content/landing/hero`)
        .set('Authorization', fx.mainAuth)
        .expect(403)
      await request(app.getHttpServer())
        .get(`/d/v1/no-such-project-at-all/prod/content/landing/hero`)
        .set('Authorization', fx.mainAuth)
        .expect(403)
    })

    it('has no route that writes', async () => {
      const base = `/d/v1/${fx.slug}/prod`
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
      const first = await fx.d.content('landing/hero', { locale: 'en-US' }).expect(200)
      const etag = first.headers.etag as string
      expect(etag).toBe(`W/"${first.body._meta.contentHash}"`)

      const again = await fx.d
        .content('landing/hero', { locale: 'en-US' })
        .set('If-None-Match', etag)
        .expect(304)
      expect(again.text).toBe('')
      expect(again.headers.etag).toBe(etag)
    })

    it('honours a list of candidates and the wildcard', async () => {
      const first = await fx.d.content('landing/hero', { locale: 'en-US' }).expect(200)
      const etag = first.headers.etag as string

      await fx.d
        .content('landing/hero', { locale: 'en-US' })
        .set('If-None-Match', `W/"something-else", ${etag}`)
        .expect(304)
      await fx.d.content('landing/hero', { locale: 'en-US' }).set('If-None-Match', '*').expect(304)
      await fx.d
        .content('landing/hero', { locale: 'en-US' })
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
      const cold = await fx.d.content('landing/hero', { locale: 'de-DE' }).expect(200)
      const warm = await fx.d.content('landing/hero', { locale: 'de-DE' }).expect(200)
      expect(warm.headers.etag).toBe(cold.headers.etag)
      expect(warm.body).toEqual(cold.body)
    })

    it('lets a shared cache hold a live read, and varies on the credential', async () => {
      const res = await fx.d.content('landing/hero', { locale: 'en-US' }).expect(200)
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
      const res = await fx.d.content('landing/hero', { locale: 'en-US', at }).expect(200)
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
      await fx.d.content('landing/hero', { locale: 'en-US' }).expect(200)
      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:landing/hero:en-US:3:0`)).toBe(1)

      const resolve = jest.spyOn(app.get(ResolverService), 'resolve')
      try {
        const res = await fx.d.content('landing/hero', { locale: 'en-US' }).expect(200)
        expect(res.body.content).toEqual({ title: 'Hello', cta: 'Old CTA' })
        expect(resolve).not.toHaveBeenCalled()
      } finally {
        resolve.mockRestore()
      }
    })

    it('caches a listing under a key the whole environment can be retired by', async () => {
      await fx.d.list({ prefix: 'docs/' }).expect(200)
      const keys = await testKeys(redis, 'l2:*')
      expect(keys).toHaveLength(1)
      expect(keys[0]).toContain(`l2:${fx.projectId}:${fx.envId}:0:docs/:1:en-US:`)
    })

    it('bypasses the cache entirely for a time-travel read', async () => {
      const at = new Date().toISOString()
      await fx.d.content('landing/hero', { locale: 'en-US', at }).expect(200)
      await fx.d.list({ prefix: 'docs/', at }).expect(200)
      expect(await testKeys(redis, 'c:*')).toEqual([])
      expect(await testKeys(redis, 'l2:*')).toEqual([])
    })

    it('reflects a publish immediately, in every locale of the key', async () => {
      // Warm both locales, so the German entry is the one that has to be
      // invalidated by an English publish.
      await fx.d.content('landing/hero', { locale: 'de-DE' }).expect(200)
      await fx.d.content('landing/hero', { locale: 'en-US' }).expect(200)

      await fx.api
        .put('landing/hero', 'en-US', { type: 'json', content: { title: 'Hello', cta: 'New CTA' } })
        .expect(200)
      await fx.api.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
      // Straight after the response, with nothing waited on: the publish awaits
      // its subscribers, so a 200 is already a promise that the cache has
      // forgotten every locale of the key.
      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:landing/hero:de-DE:3:0`)).toBe(0)

      const res = await fx.d.content('landing/hero', { locale: 'de-DE' }).expect(200)
      expect(res.body.content.cta).toBe('New CTA')
    })

    it('reflects an unpublish immediately', async () => {
      await live('landing/temp', 'en-US', { v: 1 })
      await fx.d.content('landing/temp').expect(200)
      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:landing/temp:en-US:3:0`)).toBe(1)

      await fx.api.unpublish([{ key: 'landing/temp', locale: 'en-US' }]).expect(200)
      // Taking a page down has to reach the cache exactly as putting one up
      // does, or a withdrawn page would stay readable until the TTL expired.
      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:landing/temp:en-US:3:0`)).toBe(0)
      await fx.d.content('landing/temp').expect(404)
    })

    it('reflects a delete immediately, and drops the key from every listing', async () => {
      await live('landing/doomed', 'en-US', { v: 1 })
      // Warmed with an *unpinned* read, which is the only kind that caches: a
      // `?at=` read bypasses redis in both directions, so a suite that only
      // ever pinned would prove nothing about invalidation at all.
      await fx.d.content('landing/doomed').expect(200)
      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:landing/doomed:en-US:3:0`)).toBe(1)
      const before = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(before.body.items.map((item: { key: string }) => item.key)).toContain('landing/doomed')

      await fx.api.del('landing/doomed', 'en-US').expect(204)

      // Deleting is as urgent as unpublishing: the document is gone, and a
      // cached copy of it would outlive it for the whole hour of the TTL.
      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:landing/doomed:en-US:3:0`)).toBe(0)
      await fx.d.content('landing/doomed').expect(404)
      const after = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(after.body.items.map((item: { key: string }) => item.key)).not.toContain(
        'landing/doomed',
      )
    })

    it('reflects a deletion pushed through sync/bulk the same way', async () => {
      await live('landing/pushed', 'en-US', { v: 1 })
      await fx.d.content('landing/pushed').expect(200)
      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:landing/pushed:en-US:3:0`)).toBe(1)
      const before = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(before.body.items.map((item: { key: string }) => item.key)).toContain('landing/pushed')

      await fx.sync
        .bulk({ documents: [], deletions: [{ key: 'landing/pushed', locale: 'en-US' }] })
        .expect(200)

      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:landing/pushed:en-US:3:0`)).toBe(0)
      await fx.d.content('landing/pushed').expect(404)
      const after = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(after.body.items.map((item: { key: string }) => item.key)).not.toContain(
        'landing/pushed',
      )
    })

    /**
     * A soft delete leaves `publishedVersionId` alone, so the write that
     * revives the document puts a *live* page back into delivery — the same
     * transition a publish makes, and the one nothing was telling the cache
     * about. Every listing cached since the delete omits the key, and every
     * page that inlines it holds `null` where it goes.
     */
    it('reflects a revive immediately, on the PUT path', async () => {
      await live('landing/revived', 'en-US', { v: 1 })
      await fx.api.del('landing/revived', 'en-US').expect(204)

      // The gap, cached: the listing is warmed after the delete, so the entry
      // in redis is one that does not name the key.
      const gap = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(gap.body.items.map((item: { key: string }) => item.key)).not.toContain(
        'landing/revived',
      )
      const stale = await fx.cache.listKey(fx.projectId, fx.envId, 'landing/', 1, 'en-US')
      expect(await redis.exists(stale)).toBe(1)

      // The bytes it was deleted with, so nothing is appended and the revive
      // is the only thing that happened.
      await fx.api.put('landing/revived', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)

      // Addressed by nothing now: the revive retired the generation the stale
      // entry was written under, exactly as the delete did.
      expect(await fx.cache.listKey(fx.projectId, fx.envId, 'landing/', 1, 'en-US')).not.toBe(stale)
      const after = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(after.body.items.map((item: { key: string }) => item.key)).toContain('landing/revived')
      await fx.d.content('landing/revived').expect(200)
    })

    it('reflects a revive pushed through sync/bulk the same way', async () => {
      await live('landing/repushed', 'en-US', { v: 1 })
      await fx.api.del('landing/repushed', 'en-US').expect(204)

      const gap = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(gap.body.items.map((item: { key: string }) => item.key)).not.toContain(
        'landing/repushed',
      )
      const stale = await fx.cache.listKey(fx.projectId, fx.envId, 'landing/', 1, 'en-US')
      expect(await redis.exists(stale)).toBe(1)

      const res = await fx.sync
        .bulk({
          documents: [
            { key: 'landing/repushed', locale: 'en-US', type: 'json', content: { v: 1 } },
          ],
        })
        .expect(200)
      expect(res.body.results[0].status).toBe('updated')

      expect(await fx.cache.listKey(fx.projectId, fx.envId, 'landing/', 1, 'en-US')).not.toBe(stale)
      const after = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(after.body.items.map((item: { key: string }) => item.key)).toContain(
        'landing/repushed',
      )
      await fx.d.content('landing/repushed').expect(200)
    })

    it('reflects a change to the project locales in what is already cached', async () => {
      await live('landing/localised', 'en-US', { title: 'Hello', cta: 'CTA' })
      await live('landing/localised', 'de-DE', { title: 'Hallo' })

      const before = await fx.d.content('landing/localised', { locale: 'de-DE' }).expect(200)
      expect(before.body.content).toEqual({ title: 'Hallo', cta: 'CTA' })
      expect(before.body._meta.fallbackLocale).toBe('en-US')

      try {
        await request(app.getHttpServer())
          .patch(`/api/v1/projects/${fx.slug}`)
          .set('Cookie', fx.cookie)
          .send({ defaultLocale: 'de-DE' })
          .expect(200)

        // `de-DE` is the default now, so there is nothing behind it to fall back
        // to — an answer the cached entry cannot express, and which therefore
        // has to have been thrown away rather than served.
        const after = await fx.d.content('landing/localised', { locale: 'de-DE' }).expect(200)
        expect(after.body.content).toEqual({ title: 'Hallo' })
        expect(after.body._meta.fallbackLocale).toBeNull()
      } finally {
        // Put back, or every test after this one would be reading a project
        // whose default locale this one moved.
        await request(app.getHttpServer())
          .patch(`/api/v1/projects/${fx.slug}`)
          .set('Cookie', fx.cookie)
          .send({ defaultLocale: 'en-US' })
          .expect(200)
      }
    })

    it('retires every listing of the environment when anything is published', async () => {
      const before = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(await testKeys(redis, 'l2:*')).toHaveLength(1)

      await live('landing/newcomer', 'en-US', { body: 'new' }, { order: 9 })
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
      await live('landing/retired', 'en-US', { v: 1 })
      // Unpinned, and first: every read below is `?at=`-pinned and so bypasses
      // redis, which would let a delete that never invalidated anything pass
      // this test. The live read is what puts an entry there to survive.
      await fx.d.content('landing/retired').expect(200)
      await tick()
      const before = new Date().toISOString()
      await tick()
      await fx.api.del('landing/retired', 'en-US').expect(204)

      await fx.d.content('landing/retired', { at: before }).expect(200)
      await fx.d.content('landing/retired', { at: new Date().toISOString() }).expect(404)
      await fx.d.content('landing/retired').expect(404)
    })

    it('serves the version that was live at the instant, not the newest', async () => {
      await live('landing/moving', 'en-US', { v: 1 })
      await tick()
      const between = new Date().toISOString()
      await tick()
      await live('landing/moving', 'en-US', { v: 2 })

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
      expect(res.body).toMatchObject({ prefix: 'docs/', locale: 'en-US' })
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

    it('describes the listed folder itself, from its published _index', async () => {
      const root = await fx.d.list({ prefix: 'docs/' }).expect(200)
      expect(root.body.folder).toEqual({ title: 'Docs', description: null, order: null })

      // `folders[]` never contains the prefix itself, so the whole block is the
      // only place a client rendering `docs/` can read its own name from.
      expect(root.body.folders.map((f: { path: string }) => f.path)).not.toContain('docs/')

      const guides = await fx.d.list({ prefix: 'docs/guides/' }).expect(200)
      expect(guides.body.folder).toEqual({
        title: 'Guides',
        description: 'How-tos',
        order: 2,
      })
    })

    it('answers a null folder when the prefix has no published _index', async () => {
      const res = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(res.body.folder).toBeNull()
    })

    it('ignores an _index that has only been saved, never published', async () => {
      await fx.api
        .put('landing/_index', 'en-US', { type: 'json', content: { title: 'Landing' } })
        .expect(200)
      // The operative word of the rule is *published*: a draft `_index` names
      // the folder in the dashboard and says nothing to a reader.
      const res = await fx.d.list({ prefix: 'landing/' }).expect(200)
      expect(res.body.folder).toBeNull()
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
      const res = await fx.d.list({ prefix: 'docs/', locale: 'de-DE' }).expect(200)
      const byKey = new Map(
        res.body.items.map((item: { key: string; locale: string }) => [item.key, item.locale]),
      )
      // Each key appears exactly once, whether or not it is translated.
      expect(res.body.items).toHaveLength(byKey.size)
      expect(byKey.get('docs/second')).toBe('de-DE')
      expect(byKey.get('docs/first')).toBe('en-US')
      expect(res.body.locale).toBe('de-DE')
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
      const res = await fx.d.list({ locale: 'fr-FR' }).expect(422)
      expect(res.body.fields.locale).toBeDefined()
    })
  })

  /**
   * Inlined references, and the cache that has to follow them.
   *
   * The fixtures are seeded in this block rather than with the rest of the
   * suite's, and that is deliberate: `components/` and `pages/` would appear in
   * every listing assertion above, and a nested `beforeAll` runs only when the
   * first test inside it does.
   */
  describe('references', () => {
    /** Five slots, and more slots than `MAX_INLINED_REFS` will inline. */
    const SLOTS = Array.from({ length: 5 }, (_, i) => i)
    const WIDE = Array.from({ length: MAX_INLINED_REFS + 10 }, (_, i) => i)
    /** One numbered slot pointing at the same component as every other. */
    const slot = (index: number) => [`s${index}`, { $ref: 'components/hero-a' }] as const
    /** Forty slots, all pointing at one key: the fan-out of the chain below. */
    const fanned = (key: string) =>
      Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`s${i}`, { $ref: key }]))
    /** An instant between the two published versions of `components/pinned`. */
    let pinnedBefore: string

    /** What `components/bound` is checked against, so a listing has a schema to name. */
    const HERO = {
      type: 'object',
      properties: { title: { type: 'string' } },
      additionalProperties: false,
    }

    beforeAll(async () => {
      await live('components/hero-a', 'en-US', { title: 'A' })
      await live('components/hero-a', 'de-DE', { title: 'A DE' })
      await live('pages/home', 'en-US', { hero: { $ref: 'components/hero-a' } })
      await live('pages/list', 'en-US', {
        blocks: [{ $ref: 'components/hero-a' }, { text: 'plain' }],
      })
      await live('pages/whole', 'en-US', { $ref: 'components/hero-a' })

      // A chain four documents long, for the depth limit to cut.
      await live('components/chain-d', 'en-US', { title: 'D' })
      await live('components/chain-c', 'en-US', { next: { $ref: 'components/chain-d' } })
      await live('components/chain-b', 'en-US', { next: { $ref: 'components/chain-c' } })
      await live('pages/chain', 'en-US', { next: { $ref: 'components/chain-b' } })

      // One target written and never published, one that does not exist at all.
      await fx.api
        .put('components/unpublished', 'en-US', { type: 'json', content: { title: 'X' } })
        .expect(200)
      await live('pages/missing', 'en-US', {
        draft: { $ref: 'components/unpublished' },
        gone: { $ref: 'components/nowhere' },
      })

      // Its own page and its own component: the republish below moves a version
      // number, and a test that shared `pages/home` would depend on the order
      // jest happened to run these in.
      await live('components/hero-b', 'en-US', { title: 'B' })
      await live('pages/etag', 'en-US', { hero: { $ref: 'components/hero-b' } })

      // Two hops, for the invalidation that has to climb them.
      await live('components/leaf', 'en-US', { title: 'Leaf' })
      await live('components/mid', 'en-US', { leaf: { $ref: 'components/leaf' } })
      await live('pages/deep', 'en-US', { mid: { $ref: 'components/mid' } })

      await live('_schemas/hero', 'en-US', HERO)
      await live('components/bound', 'en-US', { title: 'Bound' }, { schema: 'hero' })

      // A reference loop, which is legal to write: neither document names
      // itself, and only resolution has to survive it.
      await live('pages/cycle-a', 'en-US', { next: { $ref: 'components/cycle-b' } })
      await live('components/cycle-b', 'en-US', { back: { $ref: 'pages/cycle-a' } })

      // A document pointing at itself, which is *not* legal to write — the
      // save refuses it — so it is written underneath the API, which is the
      // only way a row saved before that rule existed could look.
      await live('pages/selfie', 'en-US', { me: null })
      const row = await app
        .get<Model<DocumentDocument>>(getModelToken(Document.name))
        .findOne({ envId: new Types.ObjectId(fx.envId), key: 'pages/selfie', locale: 'en-US' })
        .exec()
      await app
        .get<Model<DocumentVersionDocument>>(getModelToken(DocumentVersion.name))
        .updateOne(
          { _id: row?.publishedVersionId },
          { $set: { content: { me: { $ref: 'pages/selfie' } } } },
        )
        .exec()

      // A component with two published versions, and an instant between them.
      await live('components/pinned', 'en-US', { title: 'V1' })
      await live('pages/pinned', 'en-US', { hero: { $ref: 'components/pinned' } })
      await tick()
      pinnedBefore = new Date().toISOString()
      await tick()
      await live('components/pinned', 'en-US', { title: 'V2' })

      // One component in five slots, and a page with more references than one
      // answer will carry.
      await live('pages/repeat', 'en-US', Object.fromEntries(SLOTS.map(slot)))
      await live('pages/wide', 'en-US', Object.fromEntries(WIDE.map(slot)))

      // Five documents, each pointing forty times at the next. Every slot of
      // `fan/a` re-bases the whole of `fan/b`'s `refs` into the answer, and so
      // does every slot below it: the multiplication a per-read budget does not
      // see. Published leaf first, so each one's targets are live before it is.
      await live('fan/e', 'en-US', { title: 'E' })
      await live('fan/d', 'en-US', fanned('fan/e'))
      await live('fan/c', 'en-US', fanned('fan/d'))
      await live('fan/b', 'en-US', fanned('fan/c'))
      await live('fan/a', 'en-US', fanned('fan/b'))
    })

    beforeEach(async () => {
      // Every assertion below is about what resolution did, and a warm entry
      // would answer most of them without resolving anything at all.
      await clearCache(redis)
    })

    it('inlines a published reference and reports it', async () => {
      const res = await fx.d.content('pages/home').expect(200)
      expect(res.body.content).toEqual({ hero: { title: 'A' } })
      expect(res.body._meta.refs).toEqual([
        { path: 'hero', key: 'components/hero-a', resolvedLocale: 'en-US', version: 1 },
      ])
    })

    it('inlines a reference inside an array and one that is the whole body', async () => {
      const listed = await fx.d.content('pages/list').expect(200)
      expect(listed.body.content).toEqual({ blocks: [{ title: 'A' }, { text: 'plain' }] })
      expect(listed.body._meta.refs).toEqual([
        { path: 'blocks.0', key: 'components/hero-a', resolvedLocale: 'en-US', version: 1 },
      ])

      // A json body may be nothing but a reference, and then the target *is*
      // the document — which is the one path with no field to write into.
      const whole = await fx.d.content('pages/whole').expect(200)
      expect(whole.body.content).toEqual({ title: 'A' })
      expect(whole.body._meta.refs).toEqual([
        { path: '', key: 'components/hero-a', resolvedLocale: 'en-US', version: 1 },
      ])
    })

    it('answers null for a missing or unpublished target and says so', async () => {
      const res = await fx.d.content('pages/missing').expect(200)
      // A hole rather than the `{ $ref }` object left in place: a client coded
      // against the inlined shape can check for `null`, and cannot be expected
      // to recognise a reference it asked the API to resolve for it.
      expect(res.body.content).toEqual({ draft: null, gone: null })
      expect(res.body._meta.refs).toEqual([
        { path: 'draft', key: 'components/unpublished', missing: true },
        { path: 'gone', key: 'components/nowhere', missing: true },
      ])
    })

    it('stops at the depth limit and honours refs=0', async () => {
      const one = await fx.d.content('pages/chain', { refs: 1 }).expect(200)
      expect(one.body.content).toEqual({ next: { next: { $ref: 'components/chain-c' } } })
      // Only what was actually reached: the reference left untouched at the
      // limit is not reported, because nothing was decided about it.
      expect(one.body._meta.refs).toEqual([
        { path: 'next', key: 'components/chain-b', resolvedLocale: 'en-US', version: 1 },
      ])

      const none = await fx.d.content('pages/chain', { refs: 0 }).expect(200)
      expect(none.body.content).toEqual({ next: { $ref: 'components/chain-b' } })
      expect(none.body._meta.refs).toEqual([])

      // The default reaches three levels, and every nested path is re-based
      // onto the root document — `next.next.next`, not `next` three times.
      const deep = await fx.d.content('pages/chain').expect(200)
      expect(deep.body.content).toEqual({ next: { next: { next: { title: 'D' } } } })
      expect(deep.body._meta.refs).toEqual([
        { path: 'next', key: 'components/chain-b', resolvedLocale: 'en-US', version: 1 },
        { path: 'next.next', key: 'components/chain-c', resolvedLocale: 'en-US', version: 1 },
        { path: 'next.next.next', key: 'components/chain-d', resolvedLocale: 'en-US', version: 1 },
      ])
    })

    it('refuses a depth outside the range it will serve', async () => {
      const res = await fx.d.content('pages/chain', { refs: 6 }).expect(422)
      expect(res.body.fields.refs).toBe('Ask for between 0 and 5 levels.')
      await fx.d.content('pages/chain', { refs: -1 }).expect(422)
    })

    it('caches the same document separately at each depth', async () => {
      await clearCache(redis)
      await fx.d.content('pages/chain', { refs: 1 }).expect(200)
      await fx.d.content('pages/chain').expect(200)
      expect((await testKeys(redis, 'c:*:pages/chain:en-US:*')).sort()).toEqual([
        `c:${fx.projectId}:${fx.envId}:pages/chain:en-US:1:0`,
        `c:${fx.projectId}:${fx.envId}:pages/chain:en-US:3:0`,
      ])
    })

    it('changes the ETag and the body when the referenced component is republished', async () => {
      const before = await fx.d.content('pages/etag').expect(200)
      expect(before.body.content.hero.title).toBe('B')

      await fx.api
        .put('components/hero-b', 'en-US', { type: 'json', content: { title: 'B2' } })
        .expect(200)
      await fx.api.publish([{ key: 'components/hero-b', locale: 'en-US' }]).expect(200)

      // The page was never touched, so only an invalidation that followed the
      // reference — and a hash taken over the inlined body — can move either.
      const after = await fx.d.content('pages/etag').expect(200)
      expect(after.headers.etag).not.toBe(before.headers.etag)
      expect(after.body.content.hero.title).toBe('B2')
    })

    it('follows a publish two hops up the chain of referrers', async () => {
      const before = await fx.d.content('pages/deep').expect(200)
      expect(before.body.content).toEqual({ mid: { leaf: { title: 'Leaf' } } })
      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:pages/deep:en-US:3:0`)).toBe(1)

      await fx.api
        .put('components/leaf', 'en-US', { type: 'json', content: { title: 'Leaf 2' } })
        .expect(200)
      await fx.api.publish([{ key: 'components/leaf', locale: 'en-US' }]).expect(200)

      // `pages/deep` does not name `components/leaf` at all: it is reached only
      // by asking who points at `components/mid`, which is the second hop.
      expect(await redis.exists(`c:${fx.projectId}:${fx.envId}:pages/deep:en-US:3:0`)).toBe(0)
      const after = await fx.d.content('pages/deep').expect(200)
      expect(after.body.content).toEqual({ mid: { leaf: { title: 'Leaf 2' } } })
    })

    it('a de-DE reader gets the de-DE component with fallbacks reported per document', async () => {
      const res = await fx.d.content('pages/home', { locale: 'de-DE' }).expect(200)
      // The page itself has no German translation and falls back whole...
      expect(res.body._meta).toMatchObject({ resolvedLocale: 'en-US', fallbacks: ['*'] })
      // ...while the component it points at does have one, and is served in it:
      // each document resolves in its own right, and `refs` says which locale
      // each one landed on.
      expect(res.body.content).toEqual({ hero: { title: 'A DE' } })
      expect(res.body._meta.refs).toEqual([
        { path: 'hero', key: 'components/hero-a', resolvedLocale: 'de-DE', version: 1 },
      ])
    })

    it('resolves one component used in many slots exactly once', async () => {
      const versionAt = jest.spyOn(app.get(PublishingService), 'versionAtByKey')
      try {
        const res = await fx.d.content('pages/repeat').expect(200)
        expect(res.body.content.s0).toEqual({ title: 'A' })
        expect(res.body.content.s4).toEqual({ title: 'A' })
        expect(res.body._meta.refs).toHaveLength(5)

        // Five slots, one read: the same key at the same locale and depth is
        // one question, and answering it five times is five round trips per
        // component a page happens to reuse.
        const reads = versionAt.mock.calls.filter((call) => call[2] === 'components/hero-a')
        expect(reads).toHaveLength(1)
      } finally {
        versionAt.mockRestore()
      }
    })

    it('stops inlining at the budget and says that it did', async () => {
      const res = await fx.d.content('pages/wide').expect(200)
      expect(res.body._meta.refsTruncated).toBe(true)
      expect(res.body._meta.refs).toHaveLength(MAX_INLINED_REFS)
      expect(res.body.content.s0).toEqual({ title: 'A' })
      // Past the budget the body keeps what the author wrote, and `refs` says
      // nothing about it: the API did not look.
      expect(res.body.content[`s${MAX_INLINED_REFS}`]).toEqual({ $ref: 'components/hero-a' })
      expect(res.body._meta.refs.map((entry: { path: string }) => entry.path)).not.toContain(
        `s${MAX_INLINED_REFS}`,
      )
    })

    it('bounds refs by what it emits, not only by what it reads', async () => {
      const res = await fx.d.content('fan/a', { refs: 5 }).expect(200)
      // The budget is 200 *entries*, and a memoised target re-pays for every
      // slot that reuses it: without that, five documents of forty references
      // each are a hundred million entries and a dead pod.
      expect(res.body._meta.refs.length).toBeLessThanOrEqual(MAX_INLINED_REFS)
      expect(res.body._meta.refsTruncated).toBe(true)
      expect(res.text.length).toBeLessThan(1024 * 1024)
    })

    it('says nothing about truncation when nothing was truncated', async () => {
      const res = await fx.d.content('pages/home').expect(200)
      expect(res.body._meta.refsTruncated).toBeUndefined()
    })

    it('terminates on a reference loop, and on a document pointing at itself', async () => {
      const cycle = await fx.d.content('pages/cycle-a').expect(200)
      // Four levels of body for three levels of inlining, and then the
      // reference the depth stopped at, exactly as written.
      expect(cycle.body.content).toEqual({
        next: { back: { next: { back: { $ref: 'pages/cycle-a' } } } },
      })
      expect(cycle.body._meta.refs).toEqual([
        { path: 'next', key: 'components/cycle-b', resolvedLocale: 'en-US', version: 1 },
        { path: 'next.back', key: 'pages/cycle-a', resolvedLocale: 'en-US', version: 1 },
        { path: 'next.back.next', key: 'components/cycle-b', resolvedLocale: 'en-US', version: 1 },
      ])

      // A self-reference never gets as far as the depth: it is refused where
      // it is written, so meeting one is a row from before that rule and is
      // answered the way any other unreachable target is.
      const self = await fx.d.content('pages/selfie').expect(200)
      expect(self.body.content).toEqual({ me: null })
      expect(self.body._meta.refs).toEqual([{ path: 'me', key: 'pages/selfie', missing: true }])
    })

    it('inlines the component version that was live at a pinned instant', async () => {
      const then = await fx.d.content('pages/pinned', { at: pinnedBefore }).expect(200)
      // The page never changed; the component did. A pinned read that inlined
      // the current component would describe a page that never existed.
      expect(then.body.content).toEqual({ hero: { title: 'V1' } })
      expect(then.body._meta.refs).toEqual([
        { path: 'hero', key: 'components/pinned', resolvedLocale: 'en-US', version: 1 },
      ])

      const now = await fx.d.content('pages/pinned').expect(200)
      expect(now.body.content).toEqual({ hero: { title: 'V2' } })
      expect(now.body._meta.refs[0].version).toBe(2)
    })

    it('list items carry the effective schema', async () => {
      const res = await fx.d.list({ prefix: 'components/' }).expect(200)
      const byKey = new Map(
        res.body.items.map((item: { key: string; schema: string | null }) => [
          item.key,
          item.schema,
        ]),
      )
      expect(byKey.get('components/bound')).toBe('hero')
      expect(byKey.get('components/hero-a')).toBeNull()
      // A schema is a rule rather than content, and is never listed.
      expect([...byKey.keys()]).not.toContain('_schemas/hero')
    })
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

    /** A project of its own, so its locales can be the two a plural differs in. */
    async function shop(locales: string[]): Promise<{ api: DocumentsClient; d: DeliveryClient }> {
      const { cookie } = await registerAndLogin(app)
      const project = await createProject(app, cookie, { defaultLocale: locales[0], locales })
      const key = await createKey(app, cookie, project.slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'prod',
      })
      const api = docs(app, cookie, project.slug, 'prod')
      await api.put('_schemas/cart', locales[0], { type: 'json', content: CART }).expect(200)
      await api.publish([{ key: '_schemas/cart', locale: locales[0] }]).expect(200)
      return { api, d: delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret)) }
    }

    async function publish(
      api: DocumentsClient,
      locale: string,
      content: unknown,
      schema?: string,
    ): Promise<void> {
      await api
        .put('shop/cart', locale, { type: 'json', content, ...(schema ? { schema } : {}) })
        .expect(200)
      await api.publish([{ key: 'shop/cart', locale }]).expect(200)
    }

    it('serves a translation that leaves it out the default locale’s plural, named once', async () => {
      const { api, d } = await shop(['en-US', 'uk-UA'])
      await publish(api, 'en-US', { title: 'Cart', items: ENGLISH }, 'cart')
      await publish(api, 'uk-UA', {})

      const res = await d.content('shop/cart', { locale: 'uk-UA' }).expect(200)
      expect(res.body.content.items).toEqual(ENGLISH)
      expect(res.body._meta.fallbacks).toContain('items')
      expect(res.body._meta.fallbacks).not.toContain('items.one')
      expect(res.body._meta.fallbacks).not.toContain('items.other')
    })

    it('serves a translation that holds it its own forms and none of the default’s', async () => {
      // The default locale has more forms than the translation: merged form by
      // form, an English reader would get Ukrainian `few` and `many`.
      const { api, d } = await shop(['uk-UA', 'en-US'])
      await publish(api, 'uk-UA', { title: 'Кошик', items: UKRAINIAN }, 'cart')
      await publish(api, 'en-US', { items: ENGLISH })

      const res = await d.content('shop/cart', { locale: 'en-US' }).expect(200)
      expect(res.body.content).toEqual({ title: 'Кошик', items: ENGLISH })
      expect(res.body._meta.fallbacks).toEqual(['title'])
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
      env: 'prod',
    })
    const api = docs(harness.app, cookie, project.slug, 'prod')
    await api.put('landing/hero', undefined, { type: 'json', content: { v: 1 } }).expect(200)
    await api.publish([{ key: 'landing/hero' }]).expect(200)

    d = delivery(harness.app, project.slug, 'prod', basicAuth(key.keyId, key.secret))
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

describe('the delivery api under access limits', () => {
  let harness: TestApp
  let owner: string[]
  let fx: AccessFixture

  beforeAll(async () => {
    harness = await withTestApp()
    owner = (await registerAndLogin(harness.app)).cookie
    fx = await seedAccessProject(harness.app, owner)
  }, 60_000)

  afterAll(async () => {
    await harness?.close()
  })

  /** What every live answer carries when no limit shapes it. */
  const SHARED = 'public, max-age=60, s-maxage=300, stale-while-revalidate=60'
  /** What a live answer a limit shapes carries instead. */
  const LIMITED = 'private, max-age=60'

  /** What a reader is told about a document that does not exist. */
  const missing = async () => (await fx.d.M.content('email/nothing').expect(404)).body

  const keysOf = (body: { items: { key: string }[] }) => body.items.map((item) => item.key).sort()
  const pathsOf = (body: { folders: { path: string }[] }) => body.folders.map((f) => f.path)
  /** Deep enough to list every document of the fixture from the root. */
  const everything = { depth: 2 }

  it('serves a limited document to its group’s key only, refused as a missing one is', async () => {
    // The key inside first, so a shared cache entry would be there to serve.
    await fx.d.M.content('email/welcome').expect(200)
    const outside = await fx.d.W.content('email/welcome').expect(404)
    expect(outside.body).toEqual(await missing())
    await fx.d.N.content('email/welcome').expect(404)
  })

  it('refuses a key outside a limit before a conditional request is answered', async () => {
    const inside = await fx.d.M.content('email/welcome').expect(200)
    const etag = inside.headers.etag as string
    expect(etag).toBeTruthy()

    const outside = await fx.d.W.content('email/welcome').set('If-None-Match', etag)
    expect(outside.status).toBe(404)
    expect(outside.headers.etag).toBeUndefined()
  })

  it('holds a preview read of a limited draft, or a preview listing, to the same rule', async () => {
    await fx.api
      .put('email/welcome', undefined, { type: 'md', content: 'A unicorn writes again.' })
      .expect(200)
    const signer = harness.app.get(PreviewTokenSigner)
    const scope = { projectId: fx.projectId, envId: fx.envId, locale: 'en-US' }
    const token = signer.mint({ ...scope, key: 'email/welcome' }).token

    const inside = await fx.d.M.content('email/welcome', { preview: token }).expect(200)
    expect(inside.body.content).toBe('A unicorn writes again.')
    await fx.d.W.content('email/welcome', { preview: token }).expect(404)

    // A token opens every listing of its environment, whatever key it names.
    const outside = await fx.d.W.list({ ...everything, preview: token }).expect(200)
    expect(keysOf(outside.body)).toEqual(['site/card', 'site/home'])
    const inLimit = await fx.d.W.list({ prefix: 'email/', preview: token }).expect(200)
    expect(inLimit.body).toMatchObject({ folder: null, folders: [], items: [] })
  })

  it('inlines a limited document into a public one that points at it', async () => {
    const res = await fx.d.W.content('site/card', { refs: 1 }).expect(200)
    expect(res.body.content).toBe('A unicorn writes to you.')
    expect(res.body._meta.refs).toEqual([expect.objectContaining({ key: 'email/welcome' })])
  })

  it('leaves a limited folder out of a listing', async () => {
    // The key inside lists first: an entry it left behind must not answer W.
    const inside = await fx.d.M.list(everything).expect(200)
    expect(keysOf(inside.body)).toEqual(['email/welcome', 'site/card', 'site/home'])
    expect(pathsOf(inside.body)).toContain('email/')

    const outside = await fx.d.W.list(everything).expect(200)
    expect(keysOf(outside.body)).toEqual(['site/card', 'site/home'])
    expect(pathsOf(outside.body)).not.toContain('email/')
  })

  it('lists a prefix inside a limited folder as one with nothing under it, for a key outside', async () => {
    // The key inside lists first: an entry it left behind must not answer W.
    const inside = await fx.d.M.list({ prefix: 'email/' }).expect(200)
    expect(keysOf(inside.body)).toEqual(['email/welcome'])

    for (const reader of ['W', 'N'] as const) {
      const denied = await fx.d[reader].list({ prefix: 'email/' }).expect(200)
      const empty = await fx.d[reader].list({ prefix: 'nothing/' }).expect(200)
      expect(denied.body).toMatchObject({ folder: null, folders: [], items: [] })
      expect({ ...denied.body, prefix: '-' }).toEqual({ ...empty.body, prefix: '-' })
      expect(Object.keys(denied.headers).sort()).toEqual(Object.keys(empty.headers).sort())
      // The header a project with no limits sends, so it confirms no guess.
      expect(denied.headers['cache-control']).toBe(empty.headers['cache-control'])
      expect(denied.headers['cache-control']).toBe(SHARED)
    }
  })

  it('answers a key outside every limit a listing with no prefix as a shared cache may keep it', async () => {
    for (const reader of ['W', 'N'] as const) {
      const res = await fx.d[reader].list(everything).expect(200)
      expect(keysOf(res.body)).toEqual(['site/card', 'site/home'])
      expect(res.headers['cache-control']).toBe(SHARED)
    }
  })

  it('marks private only the listings that reach a folder the asking key may read', async () => {
    // A project of its own: `site/` limited to `web` beside `email/` limited to `mail`.
    const two = await seedAccessProject(harness.app, owner)
    await two.setLimit('folder', 'site/', 'limited', ['web'])
    const answers = [
      [two.d.W.list(everything), LIMITED, ['site/card', 'site/home']],
      [two.d.W.list({ prefix: 'site/' }), LIMITED, ['site/card', 'site/home']],
      [two.d.W.list({ prefix: 'email/' }), SHARED, []],
      [two.d.W.list({ prefix: 'nothing/' }), SHARED, []],
    ] as const
    for (const [answer, cacheControl, keys] of answers) {
      const res = await answer.expect(200)
      expect([res.req.path, res.headers['cache-control']]).toEqual([res.req.path, cacheControl])
      expect(keysOf(res.body)).toEqual(keys)
    }
    const search = async (prefix?: string) =>
      two.d.W.search({ q: 'unicorn', ...(prefix ? { prefix } : {}) }).expect(200)
    expect((await search()).headers['cache-control']).toBe(LIMITED)
    expect((await search('site/')).headers['cache-control']).toBe(LIMITED)
    const denied = await search('email/')
    expect(denied.body).toMatchObject({ hits: [], total: 0 })
    expect(denied.headers['cache-control']).toBe(SHARED)
  }, 60_000)

  it('answers a key outside a limit its own listing for the ETag of the listing inside', async () => {
    const inside = await fx.d.M.list(everything).expect(200)
    const etag = inside.headers.etag as string
    expect(etag).toBeTruthy()

    const outside = await fx.d.W.list(everything).set('If-None-Match', etag)
    expect(outside.status).toBe(200)
    expect(keysOf(outside.body)).toEqual(['site/card', 'site/home'])
    expect(outside.headers.etag).not.toBe(etag)
  })

  it('answers the key inside its whole listing after a key outside was answered', async () => {
    await fx.d.W.list(everything).expect(200)
    const inside = await fx.d.M.list(everything).expect(200)
    expect(keysOf(inside.body)).toEqual(['email/welcome', 'site/card', 'site/home'])
    await fx.d.M.list({ prefix: 'email/' }).expect(200)
  })

  it('marks an answer a limit shapes private, and leaves every other answer as it was', async () => {
    const answers = [
      // A document in a limited folder, and one beside it.
      [fx.d.M.content('email/welcome'), LIMITED],
      [fx.d.M.content('site/home'), SHARED],
      // A public document that inlines a limited one, read from inside and out.
      [fx.d.M.content('site/card', { refs: 1 }), SHARED],
      [fx.d.W.content('site/card', { refs: 1 }), SHARED],
      // A limited lake, and a public one that holds limited copies.
      [fx.d.M.lake('mail'), LIMITED],
      [fx.d.M.lake('all'), SHARED],
      [fx.d.W.lake('all'), SHARED],
      // A listing or a search with no prefix, a prefix in a limit, and one beside it.
      [fx.d.M.list(everything), LIMITED],
      [fx.d.M.list({ prefix: 'email/' }), LIMITED],
      [fx.d.M.list({ prefix: 'site/' }), SHARED],
      [fx.d.M.search({ q: 'unicorn' }), LIMITED],
      [fx.d.M.search({ q: 'unicorn', prefix: 'email/' }), LIMITED],
      [fx.d.M.search({ q: 'unicorn', prefix: 'site/' }), SHARED],
    ] as const
    for (const [answer, cacheControl] of answers) {
      const res = await answer.expect(200)
      expect([res.req.path, res.headers['cache-control']]).toEqual([res.req.path, cacheControl])
      expect(res.headers.vary).toBe('Authorization')
    }
  })

  it('answers a 304 with the Cache-Control its 200 carries', async () => {
    const reads = [
      () => fx.d.M.content('email/welcome'),
      () => fx.d.M.content('site/home'),
      () => fx.d.M.lake('mail'),
      () => fx.d.M.list(everything),
      () => fx.d.M.search({ q: 'unicorn', prefix: 'site/' }),
    ]
    for (const read of reads) {
      const first = await read().expect(200)
      const again = await read()
        .set('If-None-Match', first.headers.etag as string)
        .expect(304)
      expect(again.headers['cache-control']).toBe(first.headers['cache-control'])
      expect(again.headers.vary).toBe('Authorization')
    }
  })

  it('answers every route of a project with no limits as a shared cache may keep it', async () => {
    const open = await seedAccessProject(harness.app, owner)
    await open.setLimit('folder', 'email/', 'public')
    await open.setLimit('lake', 'mail', 'public')
    for (const answer of [
      open.d.M.content('email/welcome'),
      open.d.M.lake('mail'),
      open.d.M.list(everything),
      open.d.M.list({ prefix: 'email/' }),
      open.d.M.search({ q: 'unicorn' }),
      open.d.M.search({ q: 'unicorn', prefix: 'email/' }),
    ]) {
      const res = await answer.expect(200)
      expect([res.req.path, res.headers['cache-control']]).toEqual([res.req.path, SHARED])
      expect(res.headers.vary).toBe('Authorization')
    }
  }, 60_000)

  it('reads a key row with no group field as a key in no group', async () => {
    const { key, d } = await fx.mint()
    await fx.forgetKeyGroup(key.keyId)
    await d.content('site/home').expect(200)
    await d.content('email/welcome').expect(404)
  })

  it('applies a key’s move to another group on its next request, with the same secret', async () => {
    await fx.d.W.content('email/welcome').expect(404)
    await fx.moveKey(fx.keys.W.keyId, 'mail')
    // `fx.d.W` still sends the secret W was minted with.
    await fx.d.W.content('email/welcome').expect(200)

    await fx.moveKey(fx.keys.W.keyId, 'web')
    await fx.d.W.content('email/welcome').expect(404)
  })

  it('holds a key whose group no longer exists to the limits that still name that group', async () => {
    // A project of its own: the group goes from the project's row while the
    // key and the limit on `email/` both still hold its id, so only a check
    // that the group exists keeps the key out.
    const gone = await seedAccessProject(harness.app, owner)
    await gone.d.M.content('email/welcome').expect(200)
    await gone.dropGroup('mail')
    await gone.d.M.content('email/welcome').expect(404)
    await gone.d.M.content('site/home').expect(200)
  }, 60_000)

  it('shuts every key out of a limit that loses its last group', async () => {
    await fx.d.M.content('email/welcome').expect(200)
    await fx.setLimit('folder', 'email/', 'limited', [])
    await fx.d.M.content('email/welcome').expect(404)
    await fx.d.N.content('email/welcome').expect(404)
    expect(keysOf((await fx.d.M.list(everything).expect(200)).body)).toEqual([
      'site/card',
      'site/home',
    ])
  })
})
