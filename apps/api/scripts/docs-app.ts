import type { INestApplication } from '@nestjs/common'
import { getConnectionToken } from '@nestjs/mongoose'
import { Test } from '@nestjs/testing'
import { AppModule } from '../src/app.module'
import { REDIS } from '../src/db/redis.module'

/**
 * The environment the documentation build runs under.
 *
 * Every variable `config.schema` insists on, with values that are well formed
 * and unreachable: nothing here is dialled, because the two providers that
 * would dial are replaced below. Set rather than read from the ambient
 * environment so the document does not change with the machine building it.
 */
const DOCS_ENV = {
  MONGO_URI: 'mongodb://127.0.0.1:27017/quillet-openapi',
  REDIS_URL: 'redis://127.0.0.1:6379',
  SESSION_SECRET: 'x'.repeat(32),
  BASE_URL: 'http://localhost:3000',
  WEBHOOK_SECRET_KEY: Buffer.alloc(32).toString('base64'),
}

/**
 * Stands in for the Mongoose connection.
 *
 * `MongooseModule.forFeature` compiles each model off the connection at wiring
 * time, and nothing else touches it before a request arrives — so a `model()`
 * that hands back an inert object is enough to build the whole graph. Anything
 * that did reach for the database would fail loudly rather than quietly read
 * from whatever happened to be listening on 27017.
 */
function stubConnection() {
  const models: Record<string, unknown> = {}
  return {
    models,
    model(name: string) {
      models[name] ??= {}
      return models[name]
    },
  }
}

/**
 * The application, wired but never connected, for reading routes off.
 *
 * Documentation is a property of the decorators, not of the data, so the
 * document must be buildable without a database, a cache, or a port — a
 * generator that needed `docker compose up` would be a generator nobody runs
 * before committing, which is exactly what the contract test exists to catch.
 *
 * `compile()` alone, without `app.init()`: initialising would run the modules'
 * `onApplicationBootstrap` hooks, and those wait for Mongo to build indexes.
 */
export async function createDocsApp(): Promise<INestApplication> {
  Object.assign(process.env, DOCS_ENV)

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(getConnectionToken())
    .useValue(stubConnection())
    .overrideProvider(REDIS)
    .useValue({})
    .compile()

  return moduleRef.createNestApplication({ logger: false })
}
