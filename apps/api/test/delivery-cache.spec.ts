import { getModelToken } from '@nestjs/mongoose'
import type Redis from 'ioredis'
import { Types, type Model } from 'mongoose'
import { DeliveryCacheService } from '../src/delivery/delivery-cache.service'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import { Project, type ProjectDocument } from '../src/projects/schemas/project.schema'
import { withTestApp, type TestApp } from './setup'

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
    await redis.flushdb()
  })

  describe('keys', () => {
    it('scopes content keys by project, environment, key, locale and reference depth', () => {
      expect(cache.contentKey('p1', 'e1', 'landing/hero', 'de-DE', 3)).toBe(
        'q:c:p1:e1:landing/hero:de-DE:3',
      )
    })

    it('separates the same document asked for at two reference depths', () => {
      // Two different answers to two different questions: at depth 0 the body
      // still carries `{ $ref }` objects, and at depth 3 it carries the
      // documents they point at.
      expect(cache.contentKey('p1', 'e1', 'landing/hero', 'en-US', 0)).not.toBe(
        cache.contentKey('p1', 'e1', 'landing/hero', 'en-US', 3),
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

    it('counts the generation of each environment separately', async () => {
      await cache.bumpGeneration('e1')
      expect(await cache.generation('e1')).toBe(1)
      expect(await cache.generation('e2')).toBe(0)
    })
  })

  describe('invalidation', () => {
    it('invalidates every locale and every depth of a key', async () => {
      // Every locale, because the others fall back to it; every depth, because
      // the same document is cached once per `refs=` it was asked for.
      await redis.set('q:c:p1:e1:landing/hero:en-US:0', 'x')
      await redis.set('q:c:p1:e1:landing/hero:en-US:3', 'x')
      await redis.set('q:c:p1:e1:landing/hero:de-DE:5', 'x')
      await redis.set('q:c:p1:e1:landing/other:en-US:3', 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')
      expect(await redis.keys('q:c:p1:e1:landing/hero:*')).toEqual([])
      expect(await redis.exists('q:c:p1:e1:landing/other:en-US:3')).toBe(1)
    })

    it('leaves another environment holding the same key alone', async () => {
      await redis.set('q:c:p1:e2:landing/hero:en-US:3', 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')
      expect(await redis.exists('q:c:p1:e2:landing/hero:en-US:3')).toBe(1)
    })

    it('does not take a key with the invalidated one as a prefix', async () => {
      // `landing/heroine` is a different document, and `q:c:…:landing/hero:*`
      // must not reach it — the locale separator is what stops it.
      await redis.set('q:c:p1:e1:landing/heroine:en-US:3', 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')
      expect(await redis.exists('q:c:p1:e1:landing/heroine:en-US:3')).toBe(1)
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
      const gone = cache.contentKey('p1', 'e1', 'landing/hero', 'en-US', 0)
      const kept = cache.contentKey('p1', 'e2', 'landing/hero', 'en-US', 0)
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

    /** One row whose current version points at `refs`. */
    async function referrer(key: string, refs: string[], deleted = false): Promise<void> {
      await documents.create({
        projectId: new Types.ObjectId(projectId),
        envId: new Types.ObjectId(envId),
        key,
        locale: 'en-US',
        type: 'json',
        refs,
        createdBy: 'user:test',
        deletedAt: deleted ? new Date() : null,
      })
    }

    /** A warm content entry for `key`, at the depth a default read uses. */
    const warm = (key: string) => redis.set(`q:c:${projectId}:${envId}:${key}:en-US:3`, 'x')
    const cached = (key: string) => redis.exists(`q:c:${projectId}:${envId}:${key}:en-US:3`)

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
        // locale per inline depth: 3 × 2 × 6.
        const deleted = unlink.mock.calls.flat()
        expect(deleted).toHaveLength(36)
        expect(new Set(deleted).size).toBe(36)
        expect(deleted).toContain(`q:c:${projectId}:${envId}:named/c:de-DE:5`)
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

  describe('remember', () => {
    it('produces on a miss, stores the answer, and serves the next read from redis', async () => {
      const produce = jest.fn().mockResolvedValue({ key: 'landing/hero', n: 1 })

      expect(await cache.remember('e1', 'q:c:p1:e1:landing/hero:en-US:3', produce)).toEqual({
        key: 'landing/hero',
        n: 1,
      })
      expect(await cache.remember('e1', 'q:c:p1:e1:landing/hero:en-US:3', produce)).toEqual({
        key: 'landing/hero',
        n: 1,
      })
      expect(produce).toHaveBeenCalledTimes(1)
    })

    it('gives the entry a finite life, so nothing is cached for ever', async () => {
      await cache.remember('e1', 'q:c:p1:e1:landing/hero:en-US:3', async () => ({ n: 1 }))
      const ttl = await redis.ttl('q:c:p1:e1:landing/hero:en-US:3')
      expect(ttl).toBeGreaterThan(0)
      expect(ttl).toBeLessThanOrEqual(3600)
    })

    it('does not store an answer a publish overtook while it was being produced', async () => {
      // Cache-aside's losing race: the read misses, reads the database, and a
      // publish invalidates in between — so the write that follows would store
      // content that was already out of date, for the whole of the TTL.
      const value = await cache.remember('e1', 'q:c:p1:e1:landing/hero:en-US:3', async () => {
        await cache.invalidate('p1', 'e1', 'landing/hero')
        return { n: 1 }
      })
      expect(value).toEqual({ n: 1 })
      expect(await redis.exists('q:c:p1:e1:landing/hero:en-US:3')).toBe(0)
    })

    it('never caches a miss: a document published a second later must appear', async () => {
      expect(
        await cache.remember('e1', 'q:c:p1:e1:landing/hero:en-US:3', async () => null),
      ).toBeNull()
      expect(await redis.exists('q:c:p1:e1:landing/hero:en-US:3')).toBe(0)
    })
  })
})
