import type { INestApplication } from '@nestjs/common'
import type Redis from 'ioredis'
import request from 'supertest'
import { testKeyPrefix, testRedisUrl, withTestApp, type TestApp } from './setup'

describe('health', () => {
  let harness: TestApp | undefined
  let app: INestApplication
  let redis: Redis

  /**
   * `disconnect()` tears the socket down asynchronously, so calling `connect()`
   * straight after it races the close and throws "already connecting/connected".
   * Waiting for `end` (emitted only because `disconnect()` suppresses the
   * automatic retry) leaves the client in the one state `connect()` accepts.
   */
  const takeRedisDown = async () => {
    const ended = new Promise<void>((resolve) => redis.once('end', resolve))
    redis.disconnect()
    await ended
  }

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    redis = harness.redis
  })

  afterAll(async () => {
    // Optional: if `beforeAll` failed there is no harness, and a TypeError here
    // would bury the real boot error under a second failure.
    await harness?.close()
  })

  it('reports the process is alive', async () => {
    const res = await request(app.getHttpServer()).get('/healthz').expect(200)
    expect(res.body).toEqual({ status: 'ok' })
  })

  it('gives each jest worker a key namespace, so parallel suites cannot flush each other', () => {
    // Every key this application writes goes under the namespace, so two runs
    // on one Redis cannot see — or clear — each other's sessions, counters and
    // caches. It used to be a database per worker, which isolated the workers
    // of *one* run and nothing else: a second run's worker 1 took database 1
    // too, whatever URL it had been given, and flushed the first run's out.
    expect(redis.options.keyPrefix).toBe(testKeyPrefix())

    // Asserting on the live client alone would pass vacuously whenever this
    // suite happens to land on worker 1, so pin the mapping for another worker.
    const thisWorker = process.env.JEST_WORKER_ID
    try {
      process.env.JEST_WORKER_ID = '4'
      expect(testKeyPrefix()).toMatch(/w4:$/)
    } finally {
      process.env.JEST_WORKER_ID = thisWorker
    }
  })

  it('leaves the database the run was pointed at exactly where it was', () => {
    // The harness used to overwrite it with the worker id, which is what made
    // "point the other run at another database" quietly do nothing.
    const configured = process.env.TEST_REDIS_URL ?? 'redis://localhost:6381'
    expect(testRedisUrl()).toBe(configured)
    expect(redis.options.db).toBe(Number(new URL(configured).pathname.slice(1) || '0'))
  })

  it('reports ready when mongo and redis are both reachable', async () => {
    const res = await request(app.getHttpServer()).get('/readyz').expect(200)
    expect(res.body).toEqual({ status: 'ok', mongo: 'up', redis: 'up' })
  })

  it('reports not ready when redis is unreachable', async () => {
    await takeRedisDown()
    const res = await request(app.getHttpServer()).get('/readyz').expect(503)
    expect(res.body.redis).toBe('down')
    await redis.connect()
  })

  it('stays alive even while redis is unreachable', async () => {
    await takeRedisDown()
    const res = await request(app.getHttpServer()).get('/healthz').expect(200)
    expect(res.body).toEqual({ status: 'ok' })
    await redis.connect()
  })
})
