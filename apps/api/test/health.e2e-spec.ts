import type { INestApplication } from '@nestjs/common'
import type Redis from 'ioredis'
import request from 'supertest'
import { withTestApp, type TestApp } from './setup'

describe('health', () => {
  let harness: TestApp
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
    await harness.close()
  })

  it('reports the process is alive', async () => {
    const res = await request(app.getHttpServer()).get('/healthz').expect(200)
    expect(res.body).toEqual({ status: 'ok' })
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
