import type { RedisWithScripts } from '../src/db/redis.module'
import { DeliveryCacheService } from '../src/delivery/delivery-cache.service'

/**
 * `searchKey` reads the generation and builds a string; nothing else of the
 * service is reached, so nothing else is stood up.
 */
const redis = { get: async () => '7' } as unknown as RedisWithScripts
const cache = new DeliveryCacheService(redis, null as never, null as never)

const keyFor = (q: string) => cache.searchKey('p1', 'e1', 'en-US', '', [], 10, 0, q)

describe('searchKey', () => {
  it('keeps two spellings of one quoted phrase apart', async () => {
    // The spacing inside a phrase is part of the question — Mongo matches the
    // phrase literally — so an entry shared between the two would answer both
    // with whichever was asked first.
    expect(await keyFor('"revalidate webhook"')).not.toBe(await keyFor('"revalidate  webhook"'))
  })

  it('carries the query last and exactly as it was asked, case and all', async () => {
    // Not lower-cased: the cached payload echoes `_meta.q` back, so sharing an
    // entry across casings would hand one caller another caller's spelling.
    expect(await keyFor('Promotion')).toBe('s1:p1:e1:7:en-US:::10:0:Promotion')
    expect(await keyFor('promotion')).not.toBe(await keyFor('Promotion'))
  })

  it('puts every other parameter that changes the answer in the key', async () => {
    const base = await cache.searchKey('p1', 'e1', 'en-US', '', [], 10, 0, 'q')
    const variants = await Promise.all([
      cache.searchKey('p2', 'e1', 'en-US', '', [], 10, 0, 'q'),
      cache.searchKey('p1', 'e2', 'en-US', '', [], 10, 0, 'q'),
      cache.searchKey('p1', 'e1', 'de-DE', '', [], 10, 0, 'q'),
      cache.searchKey('p1', 'e1', 'en-US', 'docs/', [], 10, 0, 'q'),
      cache.searchKey('p1', 'e1', 'en-US', '', ['guide'], 10, 0, 'q'),
      cache.searchKey('p1', 'e1', 'en-US', '', [], 20, 0, 'q'),
      cache.searchKey('p1', 'e1', 'en-US', '', [], 10, 5, 'q'),
    ])
    expect(new Set([base, ...variants]).size).toBe(variants.length + 1)
  })
})
