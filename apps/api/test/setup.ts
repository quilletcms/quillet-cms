import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type Redis from 'ioredis'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import { AppModule } from '../src/app.module'
import { REDIS } from '../src/db/redis.module'

export type TestApp = {
  app: INestApplication
  redis: Redis
  close: () => Promise<void>
}

/**
 * Boots the whole application against an in-memory Mongo replica set (a replica
 * set rather than a standalone because later tasks need transactions) and a
 * real Redis. Every later task's e2e tests build on this.
 */
export async function withTestApp(): Promise<TestApp> {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } })

  process.env.MONGO_URI = mongo.getUri('quillet-test')
  process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6381/1'
  process.env.SESSION_SECRET = 'x'.repeat(32)
  process.env.BASE_URL = 'http://localhost:3000'

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  const app = moduleRef.createNestApplication()
  await app.init()

  // Database 1 keeps tests off a developer's local data; flushing gives every
  // suite a clean cache.
  const redis = app.get<Redis>(REDIS)
  await redis.flushdb()

  return {
    app,
    redis,
    async close() {
      await app.close()
      await mongo.stop()
    },
  }
}
