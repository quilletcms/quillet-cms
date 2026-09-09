import type { INestApplication, LoggerService, Type } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type Redis from 'ioredis'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/app.setup'
import { REDIS } from '../src/db/redis.module'

export type TestApp = {
  app: INestApplication
  redis: Redis
  close: () => Promise<void>
}

export type TestAppOptions = {
  /**
   * Mounted alongside the real controllers, and subject to the same global
   * middleware and filters. Lets a suite probe cross-cutting behaviour that no
   * shipped route exercises yet.
   */
  controllers?: Type<unknown>[]
  /**
   * Silent by default: Nest's boot lines would otherwise spray through Jest's
   * output. Pass a logger to assert on what the app writes.
   */
  logger?: LoggerService | false
}

/**
 * The Redis database this worker owns. Jest runs test files in parallel, so a
 * shared database would mean one suite's `flushdb()` wiping another's data
 * mid-test. `JEST_WORKER_ID` is 1-based and Redis ships with 16 databases
 * (0-15), so worker N gets database N — which is why `jest.config.js` caps
 * `maxWorkers` at 15. Outside Jest (no worker id) we fall back to database 1.
 */
export function testRedisUrl(): string {
  const url = new URL(process.env.TEST_REDIS_URL ?? 'redis://localhost:6381')
  url.pathname = `/${process.env.JEST_WORKER_ID ?? '1'}`
  return url.toString()
}

/**
 * Boots the whole application against an in-memory Mongo replica set (a replica
 * set rather than a standalone because later tasks need transactions) and a
 * real Redis. Every later task's e2e tests build on this.
 */
export async function withTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
  let app: INestApplication | undefined

  try {
    process.env.MONGO_URI = mongo.getUri('quillet-test')
    process.env.REDIS_URL = testRedisUrl()
    process.env.SESSION_SECRET = 'x'.repeat(32)
    process.env.BASE_URL = 'http://localhost:3000'

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: options.controllers ?? [],
    }).compile()
    app = moduleRef.createNestApplication({ logger: options.logger ?? false })
    // The one function `main.ts` also calls: cookie parsing and anything
    // else the process applies, so the suite cannot pass on a setup the
    // deployed API does not have.
    configureApp(app)
    await app.init()

    // Narrowed alias: `app` stays a `let` only so the catch below can close it.
    const booted = app
    const redis = booted.get<Redis>(REDIS)
    // Flushing this worker's own database gives every suite a clean cache.
    await redis.flushdb()

    return {
      app: booted,
      redis,
      async close() {
        // `finally`, so a failing `app.close()` still reaps the mongod process.
        try {
          await booted.close()
        } finally {
          await mongo.stop()
        }
      },
    }
  } catch (err) {
    // Boot failed, so no `close()` reaches the caller. Release everything we
    // started rather than orphaning it: without the `app.close()` the Redis
    // client keeps retrying forever and Jest never exits. (The usual cause of
    // getting here is Redis not running.)
    await app?.close().catch(() => undefined)
    await mongo.stop()
    throw err
  }
}
