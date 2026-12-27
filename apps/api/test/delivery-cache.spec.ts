import { getModelToken } from '@nestjs/mongoose'
import type Redis from 'ioredis'
import { Types, type Model } from 'mongoose'
import { DeliveryCacheService } from '../src/delivery/delivery-cache.service'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import { Project, type ProjectDocument } from '../src/projects/schemas/project.schema'
import { testKeys, withTestApp, type TestApp } from './setup'

describe('the delivery cache', () => {
  let harness: TestApp
  let cache: DeliveryCacheService
  let redis: Redis

  beforeAll(async () => {
    harness = await withTestApp()
    cache = harness.app.get(DeliveryCacheService)
    redis = harness.redis
  })
  afterAll(async () => {
    await harness?.close()
  })
  beforeEach(async () => {
    // Not `flushdb()`: this Redis may be holding another run's data, and this
    // suite has no business touching anything outside its own namespace.
    const keys = await testKeys(redis, '*')
    if (keys.length > 0) await redis.del(...keys)
  })

  describe('keys', () => {
    it('scopes content keys by project, environment, key, locale and reference depth', () => {
      expect(cache.contentKey('p1', 'e1', 'landing/hero', 'de-DE', 3, false)).toBe(
        'c:p1:e1:landing/hero:de-DE:3:0',
      )
    })

    it('separates the same document asked for at two reference depths', () => {
      // Two different answers to two different questions: at depth 0 the body
      // still carries `{ $ref }` objects, and at depth 3 it carries the
      // documents they point at.
      expect(cache.contentKey('p1', 'e1', 'landing/hero', 'en-US', 0, false)).not.toBe(
        cache.contentKey('p1', 'e1', 'landing/hero', 'en-US', 3, false),
      )
    })

    it('keys a scoped answer apart from an unscoped one', () => {
      expect(cache.contentKey('p', 'e', 'k', 'en', 0, true)).not.toBe(
        cache.contentKey('p', 'e', 'k', 'en', 0, false),
      )
    })

    it('leaves every purge pattern matching by prefix', () => {
      expect(cache.contentKey('p', 'e', 'k', 'en', 0, true)).toMatch(/^c:p:e:k:/)
      expect(cache.contentKey('p', 'e', 'k', 'en', 0, false)).toMatch(/^c:p:e:k:/)
    })

    it('keys a lake as the refs=0 content entry of its document', () => {
      expect(cache.lakeKey('p1', 'e1', 'checkout-errors', 'uk-UA', false)).toBe(
        'c:p1:e1:_lakes/checkout-errors:uk-UA:0:0',
      )
    })

    it('embeds the environment generation in list keys so one INCR orphans them all', async () => {
      const before = await cache.listKey('p1', 'e1', 'docs/', 2, 'en-US')
      await cache.bumpGeneration('e1')
      const after = await cache.listKey('p1', 'e1', 'docs/', 2, 'en-US')
      expect(after).not.toBe(before)
    })

    it('separates listings that differ only in their tag filter', async () => {
      const all = await cache.listKey('p1', 'e1', 'docs/', 1, 'en-US')
      const tagged = await cache.listKey('p1', 'e1', 'docs/', 1, 'en-US', ['guide'])
      const other = await cache.listKey('p1', 'e1', 'docs/', 1, 'en-US', ['guide', 'beta'])
      expect(new Set([all, tagged, other]).size).toBe(3)
    })

    it('keys a listing and a search by the denied set only when there is one', async () => {
      const plain = await cache.listKey('p1', 'e1', 'docs/', 1, 'en-US', ['guide'])
      expect(plain).toBe('l2:p1:e1:0:docs/:1:en-US:guide')
      expect(await cache.listKey('p1', 'e1', 'docs/', 1, 'en-US', ['guide'], '-')).toBe(plain)
      const limited = await cache.listKey(
        'p1',
        'e1',
        'docs/',
        1,
        'en-US',
        ['guide'],
        '0123456789abcdef',
      )
      expect(limited).not.toBe(plain)
      expect(limited).toMatch(/:0123456789abcdef$/)

      const search = (access?: string) =>
        cache.searchKey('p1', 'e1', 'en-US', 'docs/', ['guide'], 10, 0, 'a unicorn', access)
      expect(await search()).toBe('s1:p1:e1:0:en-US:docs/:guide:10:0:a unicorn')
      expect(await search('-')).toBe(await search())
      expect(await search('0123456789abcdef')).not.toBe(await search())
      expect(await search('0123456789abcdef')).toMatch(/:0123456789abcdef$/)
    })

    it('never gives a search under a denied set the key of a plain search', async () => {
      // `q` is free text, so a plain question can itself end in a colon and a
      // fingerprint; the two must still be told apart.
      const denied = await cache.searchKey('p', 'e', 'en', '', [], 10, 0, 'q', '0123456789abcdef')
      const plain = await cache.searchKey('p', 'e', 'en', '', [], 10, 0, 'q:0123456789abcdef')
      expect(denied).not.toBe(plain)
    })

    it('never gives a listing under a denied set the key of a plain listing', async () => {
      // No segment of a listing's key can hold a colon, so a tag or a prefix
      // spelled like a fingerprint still never lines up with one.
      const fingerprint = '0123456789abcdef'
      const denied = [
        await cache.listKey('p', 'e', '', 1, 'en-US', [], fingerprint),
        await cache.listKey('p', 'e', 'docs/', 1, 'en-US', ['guide'], fingerprint),
      ]
      const plain = [
        await cache.listKey('p', 'e', '', 1, 'en-US'),
        await cache.listKey('p', 'e', '', 1, 'en-US', [fingerprint]),
        await cache.listKey('p', 'e', 'docs/', 1, 'en-US', ['guide']),
        await cache.listKey('p', 'e', 'docs/', 1, 'en-US', ['guide', fingerprint]),
        await cache.listKey('p', 'e', `${fingerprint}/`, 1, 'en-US'),
        await cache.listKey('p', 'e', `docs/${fingerprint}/`, 1, 'en-US', ['guide']),
      ]
      for (const key of denied) expect(plain).not.toContain(key)
    })

    it('counts the generation of each environment separately', async () => {
      await cache.bumpGeneration('e1')
      expect(await cache.generation('e1')).toBe(1)
      expect(await cache.generation('e2')).toBe(0)
    })
  })

  describe('invalidation', () => {
    it('invalidates every locale and every depth of a key', async () => {
      // Every locale, because the others fall back to it; every depth, because
      // the same document is cached once per `refs=` it was asked for. The
      // trailing `:0` is the `assets:private` flag `contentKey` appends —
      // written out here rather than through `contentKey` so the test still
      // catches a change to that shape, not just to `invalidate`'s pattern.
      await redis.set('c:p1:e1:landing/hero:en-US:0:0', 'x')
      await redis.set('c:p1:e1:landing/hero:en-US:3:0', 'x')
      await redis.set('c:p1:e1:landing/hero:de-DE:5:0', 'x')
      await redis.set('c:p1:e1:landing/other:en-US:3:0', 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')
      expect(await redis.keys('c:p1:e1:landing/hero:*')).toEqual([])
      expect(await redis.exists('c:p1:e1:landing/other:en-US:3:0')).toBe(1)
    })

    it('leaves another environment holding the same key alone', async () => {
      await redis.set('c:p1:e2:landing/hero:en-US:3:0', 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')
      expect(await redis.exists('c:p1:e2:landing/hero:en-US:3:0')).toBe(1)
    })

    it('does not take a key with the invalidated one as a prefix', async () => {
      // `landing/heroine` is a different document, and `c:…:landing/hero:*`
      // must not reach it — the locale separator is what stops it.
      await redis.set('c:p1:e1:landing/heroine:en-US:3:0', 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')
      expect(await redis.exists('c:p1:e1:landing/heroine:en-US:3:0')).toBe(1)
    })

    it('orphans every listing of the environment by moving the generation on', async () => {
      const before = await cache.listKey('p1', 'e1', '', 1, 'en-US')
      await redis.set(before, 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')

      const after = await cache.listKey('p1', 'e1', '', 1, 'en-US')
      expect(after).not.toBe(before)
      // The old entry is still there, addressed by nothing, and expires on its
      // own — which is the point: one INCR retires a whole environment's
      // listings without a scan over them.
      expect(await redis.exists(before)).toBe(1)
    })
  })

  describe('invalidateEnvironment', () => {
    it('forgets one environment’s content and retires its listings, leaving the others alone', async () => {
      const gone = cache.contentKey('p1', 'e1', 'landing/hero', 'en-US', 0, false)
      const kept = cache.contentKey('p1', 'e2', 'landing/hero', 'en-US', 0, false)
      await redis.set(gone, '{}')
      await redis.set(kept, '{}')
      const before = await cache.generation('e1')

      await cache.invalidateEnvironment('p1', 'e1')

      expect(await redis.exists(gone)).toBe(0)
      expect(await redis.exists(kept)).toBe(1)
      expect(await cache.generation('e1')).toBe(before + 1)
      expect(await cache.generation('e2')).toBe(0)
    })
  })

  describe('invalidating through references', () => {
    /** Its own project and environment, so no other block's rows are in range. */
    const projectId = new Types.ObjectId().toString()
    const envId = new Types.ObjectId().toString()
    const LOCALES = ['en-US', 'de-DE']
    let documents: Model<DocumentDocument>

    /**
     * One row whose current version points at `refs` and whose live version
     * points at `publishedRefs` — the same keys unless a test says otherwise,
     * which is what a row that has never been edited since its publish holds.
     */
    async function referrer(
      key: string,
      refs: string[],
      deleted = false,
      publishedRefs: string[] = refs,
    ): Promise<void> {
      await documents.create({
        projectId: new Types.ObjectId(projectId),
        envId: new Types.ObjectId(envId),
        key,
        locale: 'en-US',
        type: 'json',
        refs,
        publishedRefs,
        createdBy: 'user:test',
        deletedAt: deleted ? new Date() : null,
      })
    }

    /** A warm content entry for `key`, at the depth a default read uses. */
    const warm = (key: string) => redis.set(`c:${projectId}:${envId}:${key}:en-US:3:0`, 'x')
    const cached = (key: string) => redis.exists(`c:${projectId}:${envId}:${key}:en-US:3:0`)

    beforeAll(async () => {
      documents = harness.app.get(getModelToken(Document.name))
      const projects: Model<ProjectDocument> = harness.app.get(getModelToken(Project.name))
      await projects.create({
        _id: new Types.ObjectId(projectId),
        slug: `cache-refs-${projectId}`,
        name: 'Cache refs',
        defaultLocale: 'en-US',
        locales: LOCALES,
      })
    })

    it('forgets every document whose body names the published key', async () => {
      await referrer('pages/one', ['components/hero'])
      await referrer('pages/two', ['components/hero', 'components/cta'])
      await referrer('pages/other', ['components/cta'])
      await Promise.all([warm('pages/one'), warm('pages/two'), warm('pages/other')])

      await cache.invalidateReferrers(projectId, envId, 'components/hero')

      expect(await cached('pages/one')).toBe(0)
      expect(await cached('pages/two')).toBe(0)
      expect(await cached('pages/other')).toBe(1)
    })

    it('names the keys it deletes instead of scanning for them', async () => {
      await referrer('named/a', ['named/leaf'])
      await referrer('named/b', ['named/leaf'])
      await referrer('named/c', ['named/a'])
      const scan = jest.spyOn(redis, 'scan')
      const unlink = jest.spyOn(redis, 'unlink')

      try {
        await cache.invalidateReferrers(projectId, envId, 'named/leaf')

        // Three referrers across the two hops, each owning one entry per
        // locale per inline depth per caller kind: 3 × 2 × 6 × 2.
        const deleted = unlink.mock.calls.flat()
        expect(deleted).toHaveLength(72)
        expect(new Set(deleted).size).toBe(72)
        expect(deleted).toContain(`c:${projectId}:${envId}:named/c:de-DE:5:1`)
        // A `SCAN` here walks a keyspace holding every live session, and would
        // do it once per referrer, inside the publish the caller is waiting on.
        expect(scan).not.toHaveBeenCalled()
      } finally {
        scan.mockRestore()
        unlink.mockRestore()
      }
    })

    it('climbs one more hop, and stops there', async () => {
      await referrer('deep/mid', ['deep/leaf'])
      await referrer('deep/page', ['deep/mid'])
      await referrer('deep/top', ['deep/page'])
      await Promise.all([warm('deep/mid'), warm('deep/page'), warm('deep/top')])

      await cache.invalidateReferrers(projectId, envId, 'deep/leaf')

      expect(await cached('deep/mid')).toBe(0)
      // The second hop: `deep/page` never names `deep/leaf`, and inlines it
      // only because `deep/mid` does.
      expect(await cached('deep/page')).toBe(0)
      // The third is left to the TTL. Two hops cover the depth a page is read
      // at in practice, and following the whole closure would be an unbounded
      // walk on the hot path of every publish.
      expect(await cached('deep/top')).toBe(1)
    })

    it('still purges a page whose draft dropped the reference its live version holds', async () => {
      // What readers are served still inlines `stale/leaf`; only the draft has
      // let go of it. The purge follows what is live.
      await referrer('stale/page', [], false, ['stale/leaf'])
      await warm('stale/page')

      await cache.invalidateReferrers(projectId, envId, 'stale/leaf')

      expect(await cached('stale/page')).toBe(0)
    })

    it('ignores a referrer that has been deleted', async () => {
      await referrer('gone/page', ['gone/leaf'], true)
      await warm('gone/page')
      await cache.invalidateReferrers(projectId, envId, 'gone/leaf')
      expect(await cached('gone/page')).toBe(1)
    })

    it('does nothing at all when nothing references the key', async () => {
      const unlink = jest.spyOn(redis, 'unlink')
      try {
        await cache.invalidateReferrers(projectId, envId, 'nobody/points/here')
        expect(unlink).not.toHaveBeenCalled()
      } finally {
        unlink.mockRestore()
      }
    })

    it('leaves the listing generation alone', async () => {
      // The publish that triggered this already bumped it, and a listing
      // carries no bodies — so nothing a reference inlines can change one.
      await cache.bumpGeneration(envId)
      const before = await cache.generation(envId)
      await cache.invalidateReferrers(projectId, envId, 'components/hero')
      expect(await cache.generation(envId)).toBe(before)
    })
  })

  /**
   * An asset is project-scoped where a document is environment-scoped (§2), so
   * the purge is wider than a publish's: every environment of the project, and
   * one hop further for the pages that inline a component holding the asset.
   */
  describe('invalidating through assets', () => {
    /** Its own project, so no other block's rows are in range, and a second to stay out of it. */
    const projectId = new Types.ObjectId().toString()
    const otherProjectId = new Types.ObjectId().toString()
    const mainId = new Types.ObjectId().toString()
    const stagingId = new Types.ObjectId().toString()
    const LOCALES = ['en-US', 'de-DE']
    /** A legal asset id; nothing here reads a row, only the field that names one. */
    const ASSET = 'a'.repeat(26)
    let documents: Model<DocumentDocument>

    /**
     * One live row in `envId` whose body holds `assets` and whose refs point at
     * `refs` — live and draft alike, as an unedited published row holds them.
     */
    async function holder(
      envId: string,
      key: string,
      assets: string[],
      refs: string[] = [],
      options: { project?: string; deleted?: boolean } = {},
    ): Promise<void> {
      await documents.create({
        projectId: new Types.ObjectId(options.project ?? projectId),
        envId: new Types.ObjectId(envId),
        key,
        locale: 'en-US',
        type: 'json',
        assets,
        refs,
        publishedRefs: refs,
        createdBy: 'user:test',
        deletedAt: options.deleted ? new Date() : null,
      })
    }

    const warm = (envId: string, key: string, project = projectId) =>
      redis.set(`c:${project}:${envId}:${key}:en-US:3:0`, 'x')
    const cached = (envId: string, key: string, project = projectId) =>
      redis.exists(`c:${project}:${envId}:${key}:en-US:3:0`)

    beforeAll(async () => {
      documents = harness.app.get(getModelToken(Document.name))
      const projects: Model<ProjectDocument> = harness.app.get(getModelToken(Project.name))
      await projects.create([
        {
          _id: new Types.ObjectId(projectId),
          slug: `cache-assets-${projectId}`,
          name: 'Cache assets',
          defaultLocale: 'en-US',
          locales: LOCALES,
        },
        {
          _id: new Types.ObjectId(otherProjectId),
          slug: `cache-assets-${otherProjectId}`,
          name: 'Another project',
          defaultLocale: 'en-US',
          locales: LOCALES,
        },
      ])
    })

    it('forgets every document holding the asset, in every environment of the project', async () => {
      await holder(mainId, 'pages/one', [ASSET])
      await holder(stagingId, 'pages/two', [ASSET])
      await holder(mainId, 'pages/other', [])
      await Promise.all([
        warm(mainId, 'pages/one'),
        warm(stagingId, 'pages/two'),
        warm(mainId, 'pages/other'),
      ])

      await cache.invalidateAssetReferrers(projectId, ASSET)

      expect(await cached(mainId, 'pages/one')).toBe(0)
      // A pointer in `staging` is a different document in a different
      // environment, and the asset it names is the same file.
      expect(await cached(stagingId, 'pages/two')).toBe(0)
      expect(await cached(mainId, 'pages/other')).toBe(1)
    })

    it('climbs one hop to the pages that inline a component holding it', async () => {
      await holder(mainId, 'hop/logo', [ASSET])
      await holder(mainId, 'hop/page', [], ['hop/logo'])
      await Promise.all([warm(mainId, 'hop/logo'), warm(mainId, 'hop/page')])

      await cache.invalidateAssetReferrers(projectId, ASSET)

      expect(await cached(mainId, 'hop/logo')).toBe(0)
      // `hop/page` names no asset at all: it holds a copy of the component's
      // body, and the alt text that moved is inside it.
      expect(await cached(mainId, 'hop/page')).toBe(0)
    })

    it('climbs the second hop, exactly as a publish does', async () => {
      // The chain the docblock claims to follow: the asset is named by a
      // component, that component is inlined by another, and a page inlines
      // *that*. A publish of the leaf climbs two hops; an asset change said it
      // climbed "exactly as `invalidateReferrers` climbs" and climbed one, so
      // the page two hops away served the old name and alt for the whole TTL.
      await holder(mainId, 'deep/logo', [ASSET])
      await holder(mainId, 'deep/card', [], ['deep/logo'])
      await holder(mainId, 'deep/page', [], ['deep/card'])
      await Promise.all([
        warm(mainId, 'deep/logo'),
        warm(mainId, 'deep/card'),
        warm(mainId, 'deep/page'),
      ])

      await cache.invalidateAssetReferrers(projectId, ASSET)

      expect(await cached(mainId, 'deep/logo')).toBe(0)
      expect(await cached(mainId, 'deep/card')).toBe(0)
      expect(await cached(mainId, 'deep/page')).toBe(0)
    })

    it('stops at the second hop, as a publish does', async () => {
      await holder(mainId, 'far/logo', [ASSET])
      await holder(mainId, 'far/one', [], ['far/logo'])
      await holder(mainId, 'far/two', [], ['far/one'])
      await holder(mainId, 'far/three', [], ['far/two'])
      await Promise.all([warm(mainId, 'far/two'), warm(mainId, 'far/three')])

      await cache.invalidateAssetReferrers(projectId, ASSET)

      expect(await cached(mainId, 'far/two')).toBe(0)
      // Three hops away: covered by the TTL, exactly as a publish leaves it.
      expect(await cached(mainId, 'far/three')).toBe(1)
    })

    it('never reaches across projects', async () => {
      await holder(mainId, 'shared/page', [ASSET], [], { project: otherProjectId })
      await warm(mainId, 'shared/page', otherProjectId)

      await cache.invalidateAssetReferrers(projectId, ASSET)

      expect(await cached(mainId, 'shared/page', otherProjectId)).toBe(1)
    })

    it('ignores a document that has been deleted', async () => {
      await holder(mainId, 'dead/page', [ASSET], [], { deleted: true })
      await warm(mainId, 'dead/page')
      await cache.invalidateAssetReferrers(projectId, ASSET)
      expect(await cached(mainId, 'dead/page')).toBe(1)
    })

    it('does nothing at all when no document holds the asset', async () => {
      const unlink = jest.spyOn(redis, 'unlink')
      try {
        await cache.invalidateAssetReferrers(projectId, 'b'.repeat(26))
        expect(unlink).not.toHaveBeenCalled()
      } finally {
        unlink.mockRestore()
      }
    })

    it('names the keys it deletes instead of scanning for them', async () => {
      await holder(mainId, 'named/holder', [ASSET])
      const scan = jest.spyOn(redis, 'scan')
      const unlink = jest.spyOn(redis, 'unlink')
      try {
        await cache.invalidateAssetReferrers(projectId, ASSET)
        // A `SCAN` walks a keyspace holding every live session; the entries a
        // referrer owns are one per locale per inline depth and can be named.
        expect(scan).not.toHaveBeenCalled()
        const deleted = unlink.mock.calls.flat()
        expect(deleted).toContain(`c:${projectId}:${mainId}:named/holder:de-DE:5:1`)
      } finally {
        scan.mockRestore()
        unlink.mockRestore()
      }
    })

    it('leaves the listing generation alone', async () => {
      // A listing carries no bodies and so carries no assets: renaming one
      // changes no listing anywhere.
      await holder(mainId, 'gen/page', [ASSET])
      await cache.bumpGeneration(mainId)
      const before = await cache.generation(mainId)
      await cache.invalidateAssetReferrers(projectId, ASSET)
      expect(await cache.generation(mainId)).toBe(before)
    })
  })

  describe('remember', () => {
    it('produces on a miss, stores the answer, and serves the next read from redis', async () => {
      const produce = jest.fn().mockResolvedValue({ key: 'landing/hero', n: 1 })

      expect(await cache.remember('e1', 'c:p1:e1:landing/hero:en-US:3', produce)).toEqual({
        key: 'landing/hero',
        n: 1,
      })
      expect(await cache.remember('e1', 'c:p1:e1:landing/hero:en-US:3', produce)).toEqual({
        key: 'landing/hero',
        n: 1,
      })
      expect(produce).toHaveBeenCalledTimes(1)
    })

    it('gives the entry a finite life, so nothing is cached for ever', async () => {
      await cache.remember('e1', 'c:p1:e1:landing/hero:en-US:3', async () => ({ n: 1 }))
      const ttl = await redis.ttl('c:p1:e1:landing/hero:en-US:3')
      expect(ttl).toBeGreaterThan(0)
      expect(ttl).toBeLessThanOrEqual(3600)
    })

    it('does not store an answer a publish overtook while it was being produced', async () => {
      // Cache-aside's losing race: the read misses, reads the database, and a
      // publish invalidates in between — so the write that follows would store
      // content that was already out of date, for the whole of the TTL.
      const value = await cache.remember('e1', 'c:p1:e1:landing/hero:en-US:3', async () => {
        await cache.invalidate('p1', 'e1', 'landing/hero')
        return { n: 1 }
      })
      expect(value).toEqual({ n: 1 })
      expect(await redis.exists('c:p1:e1:landing/hero:en-US:3')).toBe(0)
    })

    it('does not store an answer the environment has already moved past', async () => {
      // The other half of the same race, and the half two round trips could not
      // see: the publish lands after the generation was read, so the number
      // `remember` is holding is already out of date. Comparing it on this side
      // compared it against itself and stored anyway; the comparison now
      // happens inside Redis, against the counter as it actually stands.
      await redis.incr('gen:e1')
      jest.spyOn(cache, 'generation').mockResolvedValue(0)

      const value = await cache.remember('e1', 'c:p1:e1:landing/hero:en-US:3', async () => ({
        n: 1,
      }))

      // The caller still gets the answer it asked for — it is only *caching* it
      // that the publish took away.
      expect(value).toEqual({ n: 1 })
      expect(await redis.exists('c:p1:e1:landing/hero:en-US:3')).toBe(0)
      jest.restoreAllMocks()
    })

    it('never caches a miss: a document published a second later must appear', async () => {
      expect(
        await cache.remember('e1', 'c:p1:e1:landing/hero:en-US:3', async () => null),
      ).toBeNull()
      expect(await redis.exists('c:p1:e1:landing/hero:en-US:3')).toBe(0)
    })
  })
})
