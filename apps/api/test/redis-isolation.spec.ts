import Redis from 'ioredis'
import { parseConfig } from '../src/config/config.schema'
import { TEST_WEBHOOK_SECRET_KEY, testKeyPrefix, testRedisUrl, withTestApp } from './setup'

const valid = {
  MONGO_URI: 'mongodb://localhost:27017/quillet',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'x'.repeat(32),
  BASE_URL: 'http://localhost:3000',
  WEBHOOK_SECRET_KEY: TEST_WEBHOOK_SECRET_KEY,
}

/**
 * Isolation between two suite runs sharing one Redis.
 *
 * The harness used to take the database number from `JEST_WORKER_ID` and
 * `flushdb()` it, which made "point the second run at another database" — the
 * advice the README gave — do nothing: worker 1 of both runs landed on database
 * 1 and each wiped the other's sessions, counters and caches mid-flight. What
 * isolates a run now is the key namespace it owns, so this is the suite that
 * says the namespace is real and that cleanup stays inside it.
 */
describe('the Redis key namespace', () => {
  it('defaults to the prefix every deployed Quillet has used', () => {
    expect(parseConfig(valid).redisKeyPrefix).toBe('q:')
  })

  it('lets a deployment move every key under a namespace of its own', () => {
    expect(parseConfig({ ...valid, REDIS_KEY_PREFIX: 'tenant-a:' }).redisKeyPrefix).toBe(
      'tenant-a:',
    )
  })
})

describe('the test harness', () => {
  it('keeps the database the run was pointed at', () => {
    const configured = process.env.TEST_REDIS_URL ?? 'redis://localhost:6381'
    expect(new URL(testRedisUrl()).pathname).toBe(new URL(configured).pathname)
  })

  it('gives the run a namespace no other run can be using', () => {
    expect(testKeyPrefix()).toMatch(/^q:/)
    expect(testKeyPrefix().endsWith(':')).toBe(true)
    // Stable within the process: two suites in one worker must agree on where
    // their keys are, or cleanup would leave half of them behind.
    expect(testKeyPrefix()).toBe(testKeyPrefix())
  })

  it('writes every key it makes inside that namespace, and leaves a neighbour alone', async () => {
    const outsider = new Redis(testRedisUrl())
    // Another run's session, on the same database, under its own namespace.
    const foreign = `q:someoneelse:${Date.now()}:session:x`
    await outsider.set(foreign, 'not ours')

    const ctx = await withTestApp()
    try {
      await ctx.redis.set('session:probe', 'ours')
      const mine = await outsider.keys(`${testKeyPrefix()}*`)
      expect(mine).toContain(`${testKeyPrefix()}session:probe`)
    } finally {
      await ctx.close()
    }

    // Booting and closing an app must not have touched the neighbour.
    expect(await outsider.get(foreign)).toBe('not ours')
    await outsider.del(foreign)
    await outsider.quit()
  })
})
