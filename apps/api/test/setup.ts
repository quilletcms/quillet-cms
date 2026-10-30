import type { INestApplication, LoggerService, ModuleMetadata, Type } from '@nestjs/common'
import { getConnectionToken } from '@nestjs/mongoose'
import { Test } from '@nestjs/testing'
import Redis from 'ioredis'
import type { Connection } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
   * Extra modules for the root test module, so a `controllers` entry can sit
   * behind the real guards. Nest keeps one instance per module class, so
   * importing a module the app already uses shares that instance rather than
   * building a second one — it only makes what the module exports resolvable
   * for the test's own controllers.
   */
  imports?: ModuleMetadata['imports']
  /**
   * Silent by default: Nest's boot lines would otherwise spray through Jest's
   * output. Pass a logger to assert on what the app writes.
   */
  logger?: LoggerService | false
  /**
   * Runs on the created application just before `init()`.
   *
   * The one window `main.ts` uses for anything that has to be registered ahead
   * of Nest's own routing — Swagger is mounted there, and a route added after
   * `init()` is never reached, because by then Nest has installed its not-found
   * handler at the end of the chain.
   */
  beforeInit?: (app: INestApplication) => void
  /**
   * Environment variables to boot this app with, overriding the harness's own
   * defaults. For settings a suite has to exercise as configured — the rate
   * limit, the proxy hop count — rather than as a test convenience.
   */
  env?: Record<string, string>
  /**
   * Providers to replace in the compiled module, by token. The one door for
   * a stub: the OAuth providers are the only thing the API talks to over the
   * network, and a suite must not.
   */
  overrides?: { provide: unknown; useValue: unknown }[]
}

/**
 * The Redis this run was pointed at — database and all, exactly as given.
 *
 * It used to overwrite the database with `JEST_WORKER_ID` and then `flushdb()`
 * it, which quietly made the README's advice ("give the second run a different
 * database number") do nothing at all: worker 1 of both runs landed on database
 * 1 whatever the URL said, and each flushed the other's sessions, rate-limit
 * counters and caches out from under it. The symptom was never a collision —
 * it was spurious 401s and 429s in suites that had nothing to do with either
 * run.
 *
 * What isolates a run now is `testKeyPrefix`, not the database, so the database
 * is left where the operator put it.
 */
export function testRedisUrl(): string {
  return (process.env.TEST_REDIS_URL ?? 'redis://localhost:6381').toString()
}

/**
 * The Redis key namespace this *run* owns, worker by worker.
 *
 * Two things have to be true at once. Two jest workers must not share one
 * namespace, because they run at the same time — hence the worker id. And two
 * whole runs must not share one either, however they were started and whatever
 * database they were pointed at — hence the random token, drawn once per
 * process.
 *
 * Under `q:` so that a stray key is still recognisably Quillet's to whoever
 * finds it, and so a human clearing up after a killed run can `SCAN q:t*`.
 */
const RUN_TOKEN = randomBytes(4).toString('hex')

export function testKeyPrefix(): string {
  return `q:t${RUN_TOKEN}w${process.env.JEST_WORKER_ID ?? '1'}:`
}

/**
 * Deletes every key this run's namespace holds, and nothing else.
 *
 * The replacement for `flushdb()`, which took the whole database — every other
 * run's data on it included. `SCAN` rather than `KEYS` for the reason the
 * delivery cache gives: this is a Redis somebody else's sessions may be living
 * on, and `KEYS` blocks the server for the length of the keyspace.
 */
/**
 * The keys in this run's namespace matching `pattern`, named the way the rest
 * of a test names them — without the prefix.
 *
 * A suite cannot call `redis.keys('c:*')` itself: ioredis puts the namespace on
 * keys but not on the `MATCH` of a scan, so the bare pattern would find
 * nothing, and what a scan *answers* with carries the prefix that `del` would
 * then add again. Both halves are handled here, so a suite passes the same
 * spelling to this as it passes to `get` and `set`.
 */
export async function testKeys(redis: Redis, pattern: string): Promise<string[]> {
  const prefix = testKeyPrefix()
  const found: string[] = []
  let cursor = '0'
  do {
    const [next, batch] = await redis.scan(cursor, 'MATCH', `${prefix}${pattern}`, 'COUNT', 500)
    cursor = next
    found.push(...batch.map((key) => key.slice(prefix.length)))
  } while (cursor !== '0')
  return found
}

async function purgeNamespace(redis: Redis): Promise<void> {
  const prefix = testKeyPrefix()
  let cursor = '0'
  const keys: string[] = []
  do {
    const [next, batch] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 500)
    cursor = next
    keys.push(...batch)
  } while (cursor !== '0')
  // The client carries the prefix itself, so `del` must be handed the keys
  // without it or it would look for them under the prefix twice over.
  if (keys.length > 0) await redis.del(...keys.map((key) => key.slice(prefix.length)))
}

/** How many databases this file has taken, for a name a human can place. */
let databases = 0

/**
 * A database of this application's own, on the replica set `globalSetup`
 * started.
 *
 * A whole mongod per suite is what this replaces: starting one costs seconds,
 * and inside a `beforeAll` those seconds were racing jest's hook deadline. A
 * database is free to create, free to drop, and isolates a suite just as
 * completely — nothing here reads across databases.
 *
 * The random suffix is the part that matters, and the worker id and counter are
 * only there to make a name readable in a log. Jest gives every *file* a fresh
 * module registry, so the counter restarts at one in each of them: worker 2's
 * `keys` and `sync` suites would otherwise both be handed
 * `quillet-test-2-1`, and a database dropped by one as it finishes is a
 * database the next is entitled to be using. Files in a worker are meant to be
 * sequential, but nothing enforces that against work a finished file left in
 * flight, and the failure it produces — a 404 from a route whose project has
 * silently vanished — costs a day to read.
 */
export function testMongoUri(): string {
  const base = process.env.TEST_MONGO_URI
  if (!base) {
    throw new Error(
      'TEST_MONGO_URI is not set: jest must run with the globalSetup in ' +
        'jest.config.js, which is what starts the shared replica set.',
    )
  }
  const url = new URL(base)
  const unique = randomBytes(4).toString('hex')
  url.pathname = `/quillet-test-${process.env.JEST_WORKER_ID ?? '1'}-${++databases}-${unique}`
  return url.toString()
}

/**
 * The key every suite encrypts webhook secrets under. Fixed and committed on
 * purpose: nothing sealed under it outlives a test database, and a random one
 * would make a row seeded by one boot unreadable to the next.
 */
export const TEST_WEBHOOK_SECRET_KEY = Buffer.alloc(32, 7).toString('base64')

/** Every variable the harness owns, and therefore resets on each boot. */
const HARNESS_ENV = [
  'MONGO_URI',
  'REDIS_URL',
  'REDIS_KEY_PREFIX',
  'SESSION_SECRET',
  'BASE_URL',
  'BUILD_REVISION',
  'TRUST_PROXY',
  'AUTH_RATE_LIMIT',
  'AUTH_RATE_LIMIT_WINDOW_MS',
  'AUTH_REGISTRATION',
  'AUTH_GITHUB',
  'AUTH_GITHUB_CLIENT_ID',
  'AUTH_GITHUB_CLIENT_SECRET',
  'AUTH_GITHUB_ALLOWED_ORGS',
  'AUTH_GOOGLE',
  'AUTH_GOOGLE_CLIENT_ID',
  'AUTH_GOOGLE_CLIENT_SECRET',
  'AUTH_GOOGLE_ALLOWED_DOMAINS',
  'DELIVERY_RATE_LIMIT',
  'DELIVERY_RATE_LIMIT_WINDOW_MS',
  'JSON_BODY_LIMIT',
  'SHUTDOWN_GRACE_MS',
  'DASHBOARD_DIST',
  'SERVE_API',
  'SERVE_DASHBOARD',
  'SERVE_MCP',
  'ASSET_BACKEND',
  'ASSET_DISK_ROOT',
  'ASSET_S3_ENDPOINT',
  'ASSET_S3_REGION',
  'ASSET_S3_BUCKET',
  'ASSET_S3_ACCESS_KEY_ID',
  'ASSET_S3_SECRET_ACCESS_KEY',
  'ASSET_S3_FORCE_PATH_STYLE',
  'ASSET_S3_PREFIX',
  'ASSET_PUBLIC_URL',
  'ASSET_MAX_BYTES',
  'ASSET_PROJECT_QUOTA_BYTES',
  'ASSET_MIME_ALLOWLIST',
  'ASSET_IMAGE_WIDTHS',
  'ASSET_UPLOAD_RATE_LIMIT',
  'ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS',
  'WEBHOOK_SECRET_KEY',
  'WEBHOOK_ALLOW_HTTP',
  'WEBHOOK_ALLOW_PRIVATE_NETWORKS',
  'WEBHOOK_TIMEOUT_MS',
  'WEBHOOK_RATE_LIMIT',
  'WEBHOOK_WORKER',
  'MCP_ISSUER_URL',
  'MCP_RESOURCE_URLS',
  'MCP_RATE_LIMIT',
  'MCP_RATE_LIMIT_WINDOW_MS',
]

/**
 * Boots the whole application against an in-memory Mongo replica set (a replica
 * set rather than a standalone because later tasks need transactions) and a
 * real Redis. Every later task's e2e tests build on this.
 */
export async function withTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  let app: INestApplication | undefined
  /**
   * An asset root of this application's own, removed when it closes.
   *
   * The default would be `apps/api/data/assets` in the checkout, so every suite
   * that uploads anything would be writing into the working tree and reading
   * back what a previous run left there. A temporary directory per boot is the
   * same isolation the Mongo database and the Redis database already get.
   */
  let assetRoot: string | undefined

  try {
    // Cleared first: jest reuses a worker process across test files, so a
    // variable one suite overrode would otherwise still be set for the next.
    for (const key of HARNESS_ENV) delete process.env[key]
    assetRoot = mkdtempSync(join(tmpdir(), 'quillet-assets-'))
    Object.assign(
      process.env,
      {
        MONGO_URI: testMongoUri(),
        REDIS_URL: testRedisUrl(),
        REDIS_KEY_PREFIX: testKeyPrefix(),
        SESSION_SECRET: 'x'.repeat(32),
        BASE_URL: 'http://localhost:3000',
        // Effectively unlimited: a suite creating fixtures must not trip the
        // auth rate limit. The suite that tests the limit asks for a real one.
        AUTH_RATE_LIMIT: '1000',
        // Effectively unlimited too: a delivery suite makes hundreds of reads
        // against one key, and only the suite testing the limit asks for a
        // real one.
        DELIVERY_RATE_LIMIT: '100000',
        // No dashboard, unless a suite asks for one. Left at its default this
        // would point at `apps/dashboard/dist`, so a suite would serve the
        // real dashboard — and its catch-all fallback — on whichever machines
        // happened to have run a build. What the API answers must not depend
        // on that.
        DASHBOARD_DIST: '/nonexistent/quillet-dashboard-dist',
        // Never the configured default, which is inside the checkout.
        ASSET_DISK_ROOT: assetRoot,
        // Effectively unlimited, for the reason the two above are: a suite
        // uploading its fixtures must not spend the upload budget. The suite
        // that tests the limit asks for a real one.
        ASSET_UPLOAD_RATE_LIMIT: '1000',
        WEBHOOK_SECRET_KEY: TEST_WEBHOOK_SECRET_KEY,
        // The receiver every suite talks to is `http://127.0.0.1:<port>`, which
        // production refuses twice over. Only the egress and https suites boot
        // without these, and they say so.
        WEBHOOK_ALLOW_HTTP: '1',
        WEBHOOK_ALLOW_PRIVATE_NETWORKS: '1',
        // The loop stays off: a suite that wants a delivery calls `runOnce()`.
        WEBHOOK_WORKER: '0',
      },
      options.env ?? {},
    )

    // Cleared *before* the application boots, on a client of its own, rather
    // than after `init()` on the app's.
    //
    // A component that writes to Redis while it starts — the webhook worker
    // taking its leader lease — would otherwise have what it wrote deleted
    // from under it a moment later, and would not write it again until its
    // next renewal. The purge exists to clear what a previous run left, and a
    // previous run is over by now, so nothing wants it any later than this.
    const cleaner = new Redis(testRedisUrl(), {
      keyPrefix: testKeyPrefix(),
      maxRetriesPerRequest: 1,
    })
    try {
      await purgeNamespace(cleaner)
    } finally {
      cleaner.disconnect()
    }

    let builder = Test.createTestingModule({
      imports: [AppModule, ...(options.imports ?? [])],
      controllers: options.controllers ?? [],
    })
    for (const { provide, useValue } of options.overrides ?? []) {
      builder = builder.overrideProvider(provide as never).useValue(useValue)
    }
    const moduleRef = await builder.compile()
    // `bodyParser: false` for the same reason `main.ts` passes it: the parser
    // this application uses is `JsonBodyMiddleware`, and Nest's built-in one
    // would shadow it with a 100kB limit.
    app = moduleRef.createNestApplication({
      logger: options.logger ?? false,
      bodyParser: false,
    })
    // The one function `main.ts` also calls: cookie parsing and anything
    // else the process applies, so the suite cannot pass on a setup the
    // deployed API does not have.
    configureApp(app)
    options.beforeInit?.(app)
    await app.init()
    // Listening for the whole life of the harness, on a port of its own.
    //
    // Not a detail: supertest, handed a server that is not listening, calls
    // `listen(0)` itself — and closes it again as soon as that one request
    // finishes. A suite that never listens therefore performs a bind and an
    // unbind *per request*, thousands of them across a run, churning ephemeral
    // ports that the operating system hands straight back out. Two things then
    // go wrong at random: a request can arrive at a listener already being torn
    // down, which reads as `socket hang up`, and a port freed by one
    // application can be re-bound by another, so a request meant for one app is
    // answered by a different one — a 404 from a route that certainly exists.
    // Both looked like bugs in whatever endpoint the failing test happened to
    // call. One stable port per harness removes the churn entirely.
    //
    // `127.0.0.1` because that is the address supertest dials, whatever the
    // server is bound to.
    await app.listen(0, '127.0.0.1')

    // Narrowed aliases: both stay `let` only so the catch below can clean up.
    const booted = app
    const root = assetRoot
    const redis = booted.get<Redis>(REDIS)

    return {
      app: booted,
      redis,
      async close() {
        // Dropped before the connection that would drop it is closed, and best
        // effort: a database left behind costs the run nothing, while throwing
        // here would bury whatever the suite was actually failing on.
        const connection = booted.get<Connection>(getConnectionToken())
        try {
          await connection.dropDatabase()
        } catch {
          // The suite is over; nothing here is worth failing it for.
        } finally {
          await booted.close()
          // After `close()`, not before: a shutdown hook may still be writing.
          rmSync(root, { recursive: true, force: true })
        }
      },
    }
  } catch (err) {
    // Boot failed, so no `close()` reaches the caller. Release what we started
    // rather than orphaning it: without the `app.close()` the Redis client
    // keeps retrying forever and jest never exits. (The usual cause of getting
    // here is Redis not running.)
    await app?.close().catch(() => undefined)
    if (assetRoot) rmSync(assetRoot, { recursive: true, force: true })
    // Rethrown with a heading rather than passed through. A boot that fails
    // quietly leaves the suite running against a half-built application, whose
    // routes answer 404 — a failure that looks like a bug in whatever endpoint
    // the first test happened to call, and reads nothing like "Redis is down".
    throw new Error(`withTestApp: the test application did not boot: ${messageOf(err)}`, {
      cause: err,
    })
  }
}

/** Whatever was thrown, as one line fit for a heading. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
