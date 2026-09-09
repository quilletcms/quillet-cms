import type Redis from 'ioredis'
import { DeliveryCacheService } from '../src/delivery/delivery-cache.service'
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
    it('scopes content keys by project, environment, key and locale', () => {
      expect(cache.contentKey('p1', 'e1', 'landing/hero', 'de')).toBe('q:c:p1:e1:landing/hero:de')
    })

    it('embeds the environment generation in list keys so one INCR orphans them all', async () => {
      const before = await cache.listKey('p1', 'e1', 'docs/', 2, 'en')
      await cache.bumpGeneration('e1')
      const after = await cache.listKey('p1', 'e1', 'docs/', 2, 'en')
      expect(after).not.toBe(before)
    })

    it('separates listings that differ only in their tag filter', async () => {
      const all = await cache.listKey('p1', 'e1', 'docs/', 1, 'en')
      const tagged = await cache.listKey('p1', 'e1', 'docs/', 1, 'en', ['guide'])
      const other = await cache.listKey('p1', 'e1', 'docs/', 1, 'en', ['guide', 'beta'])
      expect(new Set([all, tagged, other]).size).toBe(3)
    })

    it('counts the generation of each environment separately', async () => {
      await cache.bumpGeneration('e1')
      expect(await cache.generation('e1')).toBe(1)
      expect(await cache.generation('e2')).toBe(0)
    })
  })

  describe('invalidation', () => {
    it('invalidates every locale of a key, because other locales fall back to it', async () => {
      await redis.set('q:c:p1:e1:landing/hero:en', 'x')
      await redis.set('q:c:p1:e1:landing/hero:de', 'x')
      await redis.set('q:c:p1:e1:landing/other:en', 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')
      expect(await redis.exists('q:c:p1:e1:landing/hero:en')).toBe(0)
      expect(await redis.exists('q:c:p1:e1:landing/hero:de')).toBe(0)
      expect(await redis.exists('q:c:p1:e1:landing/other:en')).toBe(1)
    })

    it('leaves another environment holding the same key alone', async () => {
      await redis.set('q:c:p1:e2:landing/hero:en', 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')
      expect(await redis.exists('q:c:p1:e2:landing/hero:en')).toBe(1)
    })

    it('does not take a key with the invalidated one as a prefix', async () => {
      // `landing/heroine` is a different document, and `q:c:…:landing/hero:*`
      // must not reach it — the locale separator is what stops it.
      await redis.set('q:c:p1:e1:landing/heroine:en', 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')
      expect(await redis.exists('q:c:p1:e1:landing/heroine:en')).toBe(1)
    })

    it('orphans every listing of the environment by moving the generation on', async () => {
      const before = await cache.listKey('p1', 'e1', '', 1, 'en')
      await redis.set(before, 'x')
      await cache.invalidate('p1', 'e1', 'landing/hero')

      const after = await cache.listKey('p1', 'e1', '', 1, 'en')
      expect(after).not.toBe(before)
      // The old entry is still there, addressed by nothing, and expires on its
      // own — which is the point: one INCR retires a whole environment's
      // listings without a scan over them.
      expect(await redis.exists(before)).toBe(1)
    })
  })

  describe('remember', () => {
    it('produces on a miss, stores the answer, and serves the next read from redis', async () => {
      const produce = jest.fn().mockResolvedValue({ key: 'landing/hero', n: 1 })

      expect(await cache.remember('e1', 'q:c:p1:e1:landing/hero:en', produce)).toEqual({
        key: 'landing/hero',
        n: 1,
      })
      expect(await cache.remember('e1', 'q:c:p1:e1:landing/hero:en', produce)).toEqual({
        key: 'landing/hero',
        n: 1,
      })
      expect(produce).toHaveBeenCalledTimes(1)
    })

    it('gives the entry a finite life, so nothing is cached for ever', async () => {
      await cache.remember('e1', 'q:c:p1:e1:landing/hero:en', async () => ({ n: 1 }))
      const ttl = await redis.ttl('q:c:p1:e1:landing/hero:en')
      expect(ttl).toBeGreaterThan(0)
      expect(ttl).toBeLessThanOrEqual(3600)
    })

    it('does not store an answer a publish overtook while it was being produced', async () => {
      // Cache-aside's losing race: the read misses, reads the database, and a
      // publish invalidates in between — so the write that follows would store
      // content that was already out of date, for the whole of the TTL.
      const value = await cache.remember('e1', 'q:c:p1:e1:landing/hero:en', async () => {
        await cache.invalidate('p1', 'e1', 'landing/hero')
        return { n: 1 }
      })
      expect(value).toEqual({ n: 1 })
      expect(await redis.exists('q:c:p1:e1:landing/hero:en')).toBe(0)
    })

    it('never caches a miss: a document published a second later must appear', async () => {
      expect(await cache.remember('e1', 'q:c:p1:e1:landing/hero:en', async () => null)).toBeNull()
      expect(await redis.exists('q:c:p1:e1:landing/hero:en')).toBe(0)
    })
  })
})
