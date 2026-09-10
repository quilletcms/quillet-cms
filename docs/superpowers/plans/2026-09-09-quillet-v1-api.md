# Quillet v1 — CMS API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Quillet CMS API — accounts, projects, environments, scoped keys, documents with folders and locales, immutable versions with time-travel reads, and a separately-mounted cached delivery API.

**Architecture:** A NestJS application in a Turborepo monorepo, backed by MongoDB via Mongoose and Redis via ioredis. Two independently mounted API surfaces share a domain layer but not an auth model: `/api/v1` (management — session or CLI key, reads drafts, writes versions) and `/d/v1` (delivery — read-only key, published content only, Redis-cached). Content resolution — locale fallback and point-in-time version selection — lives in one service consumed by both.

**Tech Stack:** Node 26, TypeScript 7, NestJS 12, Mongoose 9, ioredis 6, zod 4, argon2, Jest 30 + supertest, mongodb-memory-server, Turborepo 2, npm workspaces.

**Spec:** `docs/superpowers/specs/2026-09-09-quillet-cms-design.md`

## Versions

Verified against the registry on 2026-09-09. Pin these as caret ranges; do not downgrade a
line without a recorded reason.

| Package | Version | Notes |
|---|---|---|
| Node | **26.x** | Latest release line. Node 24.21.0 (Krypton) is the current LTS; 26 enters LTS in October 2026, before this ships. If you would rather not run a non-LTS line in the interim, `24.21.0` is a drop-in swap — change `.nvmrc`, `engines.node`, and the Docker base tag together |
| TypeScript | ^7.0.2 | The native compiler. See the risk note below |
| @nestjs/core, common, platform-express, testing, swagger | ^12.0.1 | |
| @nestjs/mongoose, config, event-emitter | ^12.0.0 | |
| mongoose | ^9.9.5 | |
| ioredis | ^6.0.0 | |
| zod | ^4.5.4 | |
| express | ^5.2.1 | Nest 12 ships on Express 5 |
| argon2 | ^0.45.1 | |
| jest | ^30.5.1 | with ts-jest ^29.4.12 |
| supertest | ^7.2.2 | |
| mongodb-memory-server | ^11.2.0 | |
| turbo | ^2.10.12 | |
| eslint | ^10.10.0 | flat config |
| prettier | ^3.9.6 | |
| cookie-parser | ^1.4.7 | |

**TypeScript 7 risk, resolved in Task 1.** TypeScript 7 is the natively-compiled toolchain,
and NestJS depends on `emitDecoratorMetadata` for dependency injection. Task 1 exists partly
to prove this combination works end to end before any domain code is written: if the health
endpoint cannot resolve its injected dependencies, the DI metadata pipeline is the cause.
Fall back to `typescript@^5.9` and record why — do not work around it by removing
constructor injection.

## Global Constraints

Copied verbatim from the spec. Every task's requirements implicitly include this section.

- **Node 26.** `package.json` `engines.node` states `>=26.0.0`; `.nvmrc` and the Docker base
  image use the same major.
- **Latest stable dependencies.** New dependencies are added at their current release, not
  at a remembered version. Check with `npm view <pkg> version` before writing it down.
- **MongoDB is the single source of truth.** No part of the API reads content from a filesystem at runtime (spec §4.0).
- **Document identity is the tuple `(projectId, envId, key, locale)`** — unique index (spec §4.5).
- **`key` is a slash-separated path**, arbitrary depth, no leading slash, no trailing slash. Segments match `[a-z0-9][a-z0-9-_.]*`. The segment `_index` is reserved (spec §4.8).
- **Versions are immutable and append-only.** Publishing never mutates `content` (spec §4.6).
- **The delivery API cannot express a write, a draft read, or a cross-environment read** (spec §5.2).
- **Validation failures are field-scoped**, always shaped `{ error, message, fields }` (spec §9.3). A message-only validation error is a defect.
- **Time-travel reads (`?at=`) bypass the cache** (spec §6).
- **Config is validated at startup and fails loudly**; no implicit defaults for secrets (spec §12.3).
- **Structured JSON logs to stdout with a request id on every line** (spec §12.3).
- **Commit style:** conventional commits (`feat:`, `fix:`, `test:`, `chore:`, `docs:`). Never mention AI assistance in commit messages.

---

## File Structure

```
quillet-cms/
  package.json                      workspaces: apps/*, packages/*
  turbo.json
  docker-compose.yml                mongo + redis for local dev and tests
  packages/typescript-config/       shared tsconfig bases
  packages/eslint-config/           shared eslint flat config
  apps/api/
    src/
      main.ts                       bootstrap, graceful shutdown
      app.module.ts                 root module wiring
      config/
        config.schema.ts            zod schema for env vars
        config.module.ts            validated ConfigService provider
      health/
        health.controller.ts        /healthz, /readyz
      common/
        errors/field-error.ts       FieldValidationException + filter
        logging/                    JSON logger + request id middleware
      db/
        mongo.module.ts             Mongoose connection
        redis.module.ts             ioredis provider
      auth/
        auth.module.ts
        auth.controller.ts          register, login, logout, me
        auth.service.ts             password hashing, session lifecycle
        session.store.ts            Redis-backed sessions
        guards/session.guard.ts
        schemas/user.schema.ts
      projects/
        projects.module.ts
        projects.controller.ts
        projects.service.ts
        schemas/project.schema.ts
        schemas/membership.schema.ts
        guards/project-role.guard.ts
      environments/
        environments.controller.ts
        environments.service.ts
        schemas/environment.schema.ts
      keys/
        keys.controller.ts
        keys.service.ts             mint, hash, verify, revoke
        guards/api-key.guard.ts
        schemas/api-key.schema.ts
      documents/
        documents.module.ts
        documents.controller.ts     management CRUD
        documents.service.ts        write path, version creation
        publishing.service.ts       publish/unpublish, point-in-time lookup
        resolver.service.ts         locale fallback + _meta.fallbacks
        folders.service.ts          _index settings inheritance
        sync-source.guard.ts        cli/dashboard write enforcement
        key.util.ts                 key parsing, validation, prefix helpers
        schemas/document.schema.ts
        schemas/document-version.schema.ts
      delivery/
        delivery.module.ts
        delivery.controller.ts      /d/v1 content + list
        delivery-cache.service.ts   Redis keys, generation counter, ETag
      sync/
        sync.controller.ts          :diff and :bulk for the CLI
        sync.service.ts
    test/
      setup.ts                      mongodb-memory-server + redis lifecycle
      helpers/factory.ts            test data builders
      *.e2e-spec.ts                 one per feature area
  openapi.json                      generated, committed
```

Files are split by responsibility, not by layer: everything that changes when the
versioning rules change lives in `documents/`, everything that changes when caching changes
lives in `delivery/`.

---

## Task 1: Monorepo scaffolding and a health endpoint

**Files:**
- Create: `package.json`, `turbo.json`, `docker-compose.yml`, `.nvmrc`
- Create: `packages/typescript-config/base.json`, `packages/typescript-config/package.json`
- Create: `packages/eslint-config/index.js`, `packages/eslint-config/package.json`
- Create: `apps/api/package.json`, `apps/api/tsconfig.json`, `apps/api/nest-cli.json`, `apps/api/jest.config.js`
- Create: `apps/api/src/main.ts`, `apps/api/src/app.module.ts`, `apps/api/src/health/health.controller.ts`
- Test: `apps/api/test/health.e2e-spec.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: a bootable Nest app exporting `AppModule`; `npm test` at the repo root runs the API test suite through Turborepo.

- [ ] **Step 1: Create the workspace root**

`package.json`:

```json
{
  "name": "quillet-cms",
  "private": true,
  "engines": { "node": ">=26.0.0" },
  "workspaces": ["apps/*", "packages/*"],
  "scripts": {
    "build": "turbo build",
    "dev": "turbo dev",
    "lint": "turbo lint",
    "test": "turbo test",
    "openapi": "npm run openapi -w apps/api",
    "format": "prettier --write \"**/*.{ts,tsx,md,json}\""
  },
  "packageManager": "npm@11.19.1",
  "devDependencies": {
    "prettier": "^3.9.6",
    "turbo": "^2.10.12",
    "typescript": "^7.0.2"
  }
}
```

`turbo.json`:

```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": { "dependsOn": ["^build"], "outputs": ["dist/**"] },
    "test": { "dependsOn": ["^build"], "outputs": [] },
    "lint": { "outputs": [] },
    "dev": { "cache": false, "persistent": true }
  }
}
```

`.nvmrc` contains `26`.

- [ ] **Step 2: Add local infrastructure**

`docker-compose.yml`:

```yaml
services:
  mongo:
    image: mongo:8
    command: ["--replSet", "rs0", "--bind_ip_all"]
    ports: ["27017:27017"]
    healthcheck:
      test: ["CMD", "mongosh", "--quiet", "--eval", "rs.status().ok || rs.initiate()"]
      interval: 5s
      retries: 20
  redis:
    image: redis:7-alpine
    ports: ["6379:6379"]
```

A replica set is required because `:bulk` (Task 11) writes documents and versions in one
transaction, and Mongo only offers transactions on a replica set. A single-node replica set
is enough.

Run: `docker compose up -d` and confirm both containers report healthy with
`docker compose ps`.

- [ ] **Step 3: Write the failing test**

`apps/api/test/health.e2e-spec.ts`:

```ts
import { Test } from '@nestjs/testing'
import { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { AppModule } from '../src/app.module'

describe('health', () => {
  let app: INestApplication

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  it('reports the process is alive', async () => {
    const res = await request(app.getHttpServer()).get('/healthz').expect(200)
    expect(res.body).toEqual({ status: 'ok' })
  })
})
```

- [ ] **Step 4: Run the test to verify it fails**

Run: `cd apps/api && npx jest test/health.e2e-spec.ts`
Expected: FAIL — `Cannot find module '../src/app.module'`.

- [ ] **Step 5: Write the minimal implementation**

`apps/api/src/health/health.controller.ts`:

```ts
import { Controller, Get } from '@nestjs/common'

@Controller()
export class HealthController {
  @Get('healthz')
  liveness() {
    return { status: 'ok' }
  }
}
```

`apps/api/src/app.module.ts`:

```ts
import { Module } from '@nestjs/common'
import { HealthController } from './health/health.controller'

@Module({ controllers: [HealthController] })
export class AppModule {}
```

`apps/api/src/main.ts`:

```ts
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  app.enableShutdownHooks()
  await app.listen(process.env.PORT ?? 3000)
}
void bootstrap()
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `cd apps/api && npx jest test/health.e2e-spec.ts`
Expected: PASS, 1 test.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: scaffold monorepo with api app and health endpoint"
```

---

## Task 2: Validated configuration, database connections, and readiness

**Files:**
- Create: `apps/api/src/config/config.schema.ts`, `apps/api/src/config/config.module.ts`
- Create: `apps/api/src/db/mongo.module.ts`, `apps/api/src/db/redis.module.ts`
- Create: `apps/api/src/common/logging/logger.ts`, `apps/api/src/common/logging/request-id.middleware.ts`
- Create: `apps/api/test/setup.ts`
- Modify: `apps/api/src/health/health.controller.ts`, `apps/api/src/app.module.ts`
- Test: `apps/api/test/config.spec.ts`, `apps/api/test/health.e2e-spec.ts`

**Interfaces:**
- Consumes: `AppModule` from Task 1.
- Produces:
  - `parseConfig(env: NodeJS.ProcessEnv): AppConfig` — throws `ConfigError` listing every invalid variable at once.
  - `AppConfig = { port: number; mongoUri: string; redisUrl: string; sessionSecret: string; baseUrl: string; logLevel: 'debug'|'info'|'warn'|'error' }`
  - Injection token `REDIS` resolving to an `ioredis` client.
  - `withTestApp()` in `test/setup.ts` — boots the app against `mongodb-memory-server` and a real Redis, returns `{ app, mongo, redis }`, used by every later task's tests.

- [ ] **Step 1: Write the failing config test**

`apps/api/test/config.spec.ts`:

```ts
import { parseConfig } from '../src/config/config.schema'

const valid = {
  PORT: '3000',
  MONGO_URI: 'mongodb://localhost:27017/quillet',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'x'.repeat(32),
  BASE_URL: 'http://localhost:3000',
}

describe('parseConfig', () => {
  it('accepts a complete environment', () => {
    expect(parseConfig(valid).port).toBe(3000)
  })

  it('reports every missing variable at once, not just the first', () => {
    expect(() => parseConfig({ PORT: '3000' })).toThrow(
      /MONGO_URI[\s\S]*REDIS_URL[\s\S]*SESSION_SECRET/,
    )
  })

  it('rejects a session secret that is too short to be safe', () => {
    expect(() => parseConfig({ ...valid, SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/)
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd apps/api && npx jest test/config.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the config schema**

`apps/api/src/config/config.schema.ts`:

```ts
import { z } from 'zod'

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  MONGO_URI: z.string().url(),
  REDIS_URL: z.string().url(),
  SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
  BASE_URL: z.string().url(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
})

export type AppConfig = {
  port: number
  mongoUri: string
  redisUrl: string
  sessionSecret: string
  baseUrl: string
  logLevel: 'debug' | 'info' | 'warn' | 'error'
}

export class ConfigError extends Error {}

export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const result = schema.safeParse(env)
  if (!result.success) {
    const lines = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
    throw new ConfigError(`Invalid configuration:\n${lines.join('\n')}`)
  }
  const v = result.data
  return {
    port: v.PORT,
    mongoUri: v.MONGO_URI,
    redisUrl: v.REDIS_URL,
    sessionSecret: v.SESSION_SECRET,
    baseUrl: v.BASE_URL,
    logLevel: v.LOG_LEVEL,
  }
}
```

Note `safeParse` collects all issues; using `parse` would throw on the first and fail the
second test.

- [ ] **Step 4: Run it to verify it passes**

Run: `cd apps/api && npx jest test/config.spec.ts`
Expected: PASS, 3 tests.

- [ ] **Step 5: Write the failing readiness test**

Append to `apps/api/test/health.e2e-spec.ts`, replacing the bare `AppModule` boot with the
shared harness:

```ts
it('reports ready when mongo and redis are both reachable', async () => {
  const res = await request(app.getHttpServer()).get('/readyz').expect(200)
  expect(res.body).toEqual({ status: 'ok', mongo: 'up', redis: 'up' })
})

it('reports not ready when redis is unreachable', async () => {
  await redis.disconnect()
  const res = await request(app.getHttpServer()).get('/readyz').expect(503)
  expect(res.body.redis).toBe('down')
  await redis.connect()
})
```

- [ ] **Step 6: Run it to verify it fails**

Run: `cd apps/api && npx jest test/health.e2e-spec.ts`
Expected: FAIL — 404 on `/readyz`.

- [ ] **Step 7: Implement connections and readiness**

`apps/api/src/db/redis.module.ts`:

```ts
import { Global, Module } from '@nestjs/common'
import Redis from 'ioredis'
import { ConfigService } from '../config/config.module'

export const REDIS = Symbol('REDIS')

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new Redis(config.get().redisUrl, { maxRetriesPerRequest: 1, lazyConnect: false }),
    },
  ],
  exports: [REDIS],
})
export class RedisModule {}
```

`apps/api/src/health/health.controller.ts`:

```ts
import { Controller, Get, Inject, Res } from '@nestjs/common'
import { Response } from 'express'
import { InjectConnection } from '@nestjs/mongoose'
import { Connection } from 'mongoose'
import Redis from 'ioredis'
import { REDIS } from '../db/redis.module'

@Controller()
export class HealthController {
  constructor(
    @InjectConnection() private readonly mongo: Connection,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get('healthz')
  liveness() {
    return { status: 'ok' }
  }

  @Get('readyz')
  async readiness(@Res() res: Response) {
    const mongo = this.mongo.readyState === 1 ? 'up' : 'down'
    const redis = await this.redis
      .ping()
      .then(() => 'up' as const)
      .catch(() => 'down' as const)
    const ok = mongo === 'up' && redis === 'up'
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', mongo, redis })
  }
}
```

Liveness deliberately does not check dependencies: a pod whose Redis is briefly unreachable
should stop taking traffic, not be killed and restarted.

- [ ] **Step 8: Build the shared test harness**

`apps/api/test/setup.ts`:

```ts
import { Test } from '@nestjs/testing'
import { INestApplication } from '@nestjs/common'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import Redis from 'ioredis'
import { AppModule } from '../src/app.module'
import { REDIS } from '../src/db/redis.module'

export async function withTestApp() {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
  process.env.MONGO_URI = mongo.getUri('quillet-test')
  process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/1'
  process.env.SESSION_SECRET = 'x'.repeat(32)
  process.env.BASE_URL = 'http://localhost:3000'

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  const app = moduleRef.createNestApplication()
  await app.init()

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
```

`MongoMemoryReplSet` rather than `MongoMemoryServer` — Task 11 needs transactions.
Redis database `1` keeps tests away from a developer's local data, and `flushdb` gives
every suite a clean cache.

- [ ] **Step 9: Run the full suite**

Run: `cd apps/api && npx jest`
Expected: PASS — config 3 tests, health 3 tests.

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "feat: add validated config, mongo and redis connections, readiness probe"
```

---

## Task 3: Field-scoped errors and structured logging

This task exists before any endpoint that validates input, because the error *shape* is a
contract the dashboard depends on (spec §9.3) and retrofitting it endpoint by endpoint is
how it ends up inconsistent.

**Files:**
- Create: `apps/api/src/common/errors/field-error.ts`, `apps/api/src/common/errors/field-error.filter.ts`
- Create: `apps/api/src/common/logging/logger.ts`, `apps/api/src/common/logging/request-id.middleware.ts`
- Modify: `apps/api/src/app.module.ts`, `apps/api/src/main.ts`
- Test: `apps/api/test/field-error.spec.ts`

**Interfaces:**
- Consumes: `AppModule`.
- Produces:
  - `class FieldValidationException extends HttpException` — constructed as
    `new FieldValidationException({ email: 'Already registered.' }, 'Could not create the account.')`
  - Response body `{ error: 'validation_failed', message: string, fields: Record<string, string> }` with status 422.
  - `zodToFields(error: ZodError): Record<string, string>` — maps a Zod error to the field map.
  - Every later task uses these instead of `BadRequestException` for input problems.

- [ ] **Step 1: Write the failing test**

`apps/api/test/field-error.spec.ts`:

```ts
import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../src/common/errors/field-error'

describe('field-scoped errors', () => {
  it('renders a body the dashboard can attach to inputs', () => {
    const ex = new FieldValidationException(
      { email: 'Already registered.' },
      'Could not create the account.',
    )
    expect(ex.getStatus()).toBe(422)
    expect(ex.getResponse()).toEqual({
      error: 'validation_failed',
      message: 'Could not create the account.',
      fields: { email: 'Already registered.' },
    })
  })

  it('maps a zod error onto its fields', () => {
    const schema = z.object({ email: z.string().email(), name: z.string().min(1) })
    const result = schema.safeParse({ email: 'nope', name: '' })
    expect(zodToFields(result.error!)).toEqual({
      email: expect.stringContaining('email'),
      name: expect.any(String),
    })
  })

  it('uses the deepest path segment so nested fields still address one input', () => {
    const schema = z.object({ settings: z.object({ defaultLocale: z.string().min(2) }) })
    const result = schema.safeParse({ settings: { defaultLocale: '' } })
    expect(Object.keys(zodToFields(result.error!))).toEqual(['settings.defaultLocale'])
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd apps/api && npx jest test/field-error.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`apps/api/src/common/errors/field-error.ts`:

```ts
import { HttpException, HttpStatus } from '@nestjs/common'
import type { ZodError } from 'zod'

export type FieldErrors = Record<string, string>

export class FieldValidationException extends HttpException {
  constructor(fields: FieldErrors, message = 'Some fields need your attention.') {
    super(
      { error: 'validation_failed', message, fields },
      HttpStatus.UNPROCESSABLE_ENTITY,
    )
  }
}

export function zodToFields(error: ZodError): FieldErrors {
  const fields: FieldErrors = {}
  for (const issue of error.issues) {
    const path = issue.path.join('.')
    if (path && !fields[path]) fields[path] = issue.message
  }
  return fields
}
```

First issue per path wins, so a field with two problems shows the most specific one rather
than an unstable last-write.

- [ ] **Step 4: Run it to verify it passes**

Run: `cd apps/api && npx jest test/field-error.spec.ts`
Expected: PASS, 3 tests.

- [ ] **Step 5: Add request-scoped JSON logging**

`apps/api/src/common/logging/request-id.middleware.ts`:

```ts
import { Injectable, NestMiddleware } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { Request, Response, NextFunction } from 'express'
import { AsyncLocalStorage } from 'node:async_hooks'

export const requestContext = new AsyncLocalStorage<{ requestId: string }>()

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const requestId = (req.headers['x-request-id'] as string) ?? randomUUID()
    res.setHeader('x-request-id', requestId)
    requestContext.run({ requestId }, next)
  }
}
```

`apps/api/src/common/logging/logger.ts`:

```ts
import { LoggerService } from '@nestjs/common'
import { requestContext } from './request-id.middleware'

export class JsonLogger implements LoggerService {
  private write(level: string, message: unknown, context?: string) {
    process.stdout.write(
      JSON.stringify({
        level,
        time: new Date().toISOString(),
        requestId: requestContext.getStore()?.requestId ?? null,
        context: context ?? null,
        message: typeof message === 'string' ? message : JSON.stringify(message),
      }) + '\n',
    )
  }
  log = (m: unknown, c?: string) => this.write('info', m, c)
  error = (m: unknown, c?: string) => this.write('error', m, c)
  warn = (m: unknown, c?: string) => this.write('warn', m, c)
  debug = (m: unknown, c?: string) => this.write('debug', m, c)
  verbose = (m: unknown, c?: string) => this.write('debug', m, c)
}
```

Wire it in `main.ts` with `NestFactory.create(AppModule, { logger: new JsonLogger() })` and
register `RequestIdMiddleware` for `*` in `AppModule.configure`.

- [ ] **Step 6: Run the suite and commit**

Run: `cd apps/api && npx jest`
Expected: PASS.

```bash
git add -A
git commit -m "feat: add field-scoped validation errors and structured request logging"
```

---

## Task 4: Users, sessions, and the auth endpoints

**Files:**
- Create: `apps/api/src/auth/schemas/user.schema.ts`, `auth.service.ts`, `session.store.ts`, `auth.controller.ts`, `auth.module.ts`, `guards/session.guard.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/auth.e2e-spec.ts`

**Interfaces:**
- Consumes: `FieldValidationException`, `zodToFields` (Task 3); `REDIS` (Task 2).
- Produces:
  - `SessionGuard` — populates `req.actor = { kind: 'user', userId: string }`.
  - `AuthService.register(email, password, name): Promise<UserDoc>`
  - `AuthService.login(email, password): Promise<{ token: string }>`
  - Cookie name `quillet_session`, httpOnly, SameSite=Lax, Secure when `BASE_URL` is https.
  - `Actor` type: `{ kind: 'user'; userId: string } | { kind: 'key'; keyId: string; projectId: string; envId: string | null; scopes: string[] }` — Task 6 adds the second variant.

- [ ] **Step 1: Write the failing test**

`apps/api/test/auth.e2e-spec.ts`:

```ts
import request from 'supertest'
import { withTestApp } from './setup'

describe('auth', () => {
  let ctx: Awaited<ReturnType<typeof withTestApp>>
  const http = () => request(ctx.app.getHttpServer())

  beforeAll(async () => { ctx = await withTestApp() })
  afterAll(async () => { await ctx.close() })

  it('registers a user and returns no password material', async () => {
    const res = await http()
      .post('/api/v1/auth/register')
      .send({ email: 'igor@example.com', password: 'correct horse battery', name: 'Igor' })
      .expect(201)
    expect(res.body).toEqual({ id: expect.any(String), email: 'igor@example.com', name: 'Igor' })
    expect(JSON.stringify(res.body)).not.toContain('password')
  })

  it('rejects a duplicate email with the error attached to the email field', async () => {
    const res = await http()
      .post('/api/v1/auth/register')
      .send({ email: 'igor@example.com', password: 'correct horse battery', name: 'Igor' })
      .expect(422)
    expect(res.body.fields.email).toMatch(/already/i)
  })

  it('rejects a short password on the password field', async () => {
    const res = await http()
      .post('/api/v1/auth/register')
      .send({ email: 'other@example.com', password: 'short', name: 'Other' })
      .expect(422)
    expect(Object.keys(res.body.fields)).toEqual(['password'])
  })

  it('logs in and sets an httpOnly session cookie', async () => {
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: 'correct horse battery' })
      .expect(200)
    const cookie = res.headers['set-cookie'][0]
    expect(cookie).toMatch(/^quillet_session=/)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Lax/)
  })

  it('gives the same generic message for a wrong password and an unknown email', async () => {
    const wrong = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: 'wrong' })
      .expect(401)
    const unknown = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong' })
      .expect(401)
    expect(wrong.body.message).toBe(unknown.body.message)
  })

  it('returns the current user for a valid session and 401 without one', async () => {
    const login = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: 'correct horse battery' })
    const cookie = login.headers['set-cookie']

    await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200)
    await http().get('/api/v1/auth/me').expect(401)
  })

  it('invalidates the session on logout', async () => {
    const login = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'igor@example.com', password: 'correct horse battery' })
    const cookie = login.headers['set-cookie']

    await http().post('/api/v1/auth/logout').set('Cookie', cookie).expect(204)
    await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(401)
  })
})
```

The identical-message test matters: differing responses let an attacker enumerate which
email addresses have accounts.

- [ ] **Step 2: Run it to verify it fails**

Run: `cd apps/api && npx jest test/auth.e2e-spec.ts`
Expected: FAIL — 404 on every route.

- [ ] **Step 3: Implement the user schema**

`apps/api/src/auth/schemas/user.schema.ts`:

```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { HydratedDocument } from 'mongoose'

@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string

  @Prop({ required: true })
  passwordHash: string

  @Prop({ required: true })
  name: string
}

export type UserDocument = HydratedDocument<User>
export const UserSchema = SchemaFactory.createForClass(User)
```

- [ ] **Step 4: Implement the session store**

`apps/api/src/auth/session.store.ts`:

```ts
import { Inject, Injectable } from '@nestjs/common'
import Redis from 'ioredis'
import { randomBytes } from 'node:crypto'
import { REDIS } from '../db/redis.module'

const ABSOLUTE_TTL_SECONDS = 60 * 60 * 24 * 30
const IDLE_TTL_SECONDS = 60 * 60 * 24 * 7

@Injectable()
export class SessionStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  private key(token: string) {
    return `q:session:${token}`
  }

  async create(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url')
    const expiresAt = Date.now() + ABSOLUTE_TTL_SECONDS * 1000
    await this.redis.set(
      this.key(token),
      JSON.stringify({ userId, expiresAt }),
      'EX',
      IDLE_TTL_SECONDS,
    )
    return token
  }

  async resolve(token: string): Promise<string | null> {
    const raw = await this.redis.get(this.key(token))
    if (!raw) return null
    const { userId, expiresAt } = JSON.parse(raw) as { userId: string; expiresAt: number }
    if (Date.now() > expiresAt) {
      await this.destroy(token)
      return null
    }
    await this.redis.expire(this.key(token), IDLE_TTL_SECONDS)
    return userId
  }

  async destroy(token: string): Promise<void> {
    await this.redis.del(this.key(token))
  }
}
```

Two expiries: Redis TTL slides on each request (idle timeout), while `expiresAt` inside the
value is absolute and cannot be extended by activity.

- [ ] **Step 5: Implement the service and controller**

`apps/api/src/auth/auth.service.ts` — hash with `argon2.hash(password, { type: argon2.argon2id })`;
`register` catches Mongo duplicate-key error 11000 and rethrows
`new FieldValidationException({ email: 'This email is already registered.' })`;
`login` returns `null` for both unknown user and bad password so the controller emits one
message.

`apps/api/src/auth/auth.controller.ts`:

```ts
import { Body, Controller, Get, Post, Req, Res, UnauthorizedException, UseGuards, HttpCode } from '@nestjs/common'
import { Request, Response } from 'express'
import { z } from 'zod'
import { AuthService } from './auth.service'
import { SessionGuard } from './guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'

const registerSchema = z.object({
  email: z.string().email('Enter a valid email address.'),
  password: z.string().min(12, 'Use at least 12 characters.'),
  name: z.string().min(1, 'Enter your name.'),
})

@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  async register(@Body() body: unknown) {
    const parsed = registerSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), 'Could not create the account.')
    }
    const user = await this.auth.register(parsed.data.email, parsed.data.password, parsed.data.name)
    return { id: user.id, email: user.email, name: user.name }
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: { email?: string; password?: string }, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(body.email ?? '', body.password ?? '')
    if (!result) throw new UnauthorizedException('That email and password do not match.')
    res.cookie('quillet_session', result.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.auth.secureCookies,
      path: '/',
    })
    return { id: result.user.id, email: result.user.email, name: result.user.name }
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies['quillet_session'])
    res.clearCookie('quillet_session', { path: '/' })
  }

  @Get('me')
  @UseGuards(SessionGuard)
  async me(@Req() req: Request) {
    return this.auth.profile((req as any).actor.userId)
  }
}
```

`cookie-parser` must be registered in `main.ts` and in the test harness.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd apps/api && npx jest test/auth.e2e-spec.ts`
Expected: PASS, 7 tests.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add users, redis-backed sessions and auth endpoints"
```

---

## Task 5: Projects, memberships, and environments

**Files:**
- Create: `apps/api/src/projects/` (schemas, service, controller, module, `guards/project-role.guard.ts`)
- Create: `apps/api/src/environments/` (schema, service, controller)
- Test: `apps/api/test/projects.e2e-spec.ts`

**Interfaces:**
- Consumes: `SessionGuard`, `Actor` (Task 4); `FieldValidationException` (Task 3).
- Produces:
  - `ProjectRoleGuard` with `@RequireRole('owner' | 'editor' | 'viewer')`, resolving `:project` (slug) to `req.project` and asserting membership.
  - `ProjectsService.create(userId, dto): Promise<ProjectDocument>` — creates the project, an `owner` membership, and a default `main` environment in one transaction.
  - `EnvironmentsService.byKey(projectId, key): Promise<EnvironmentDocument>` — used by every content route.

- [ ] **Step 1: Write the failing test**

`apps/api/test/projects.e2e-spec.ts`:

```ts
it('creates a project with an owner membership and a default main environment', async () => {
  const res = await http().post('/api/v1/projects').set('Cookie', cookie)
    .send({ slug: 'quillet', name: 'Quillet', defaultLocale: 'en', locales: ['en', 'de'] })
    .expect(201)
  expect(res.body).toMatchObject({ slug: 'quillet', defaultLocale: 'en' })

  const envs = await http().get('/api/v1/projects/quillet/environments').set('Cookie', cookie).expect(200)
  expect(envs.body).toEqual([expect.objectContaining({ key: 'main', isDefault: true })])
})

it('rejects a duplicate slug on the slug field', async () => {
  const res = await http().post('/api/v1/projects').set('Cookie', cookie)
    .send({ slug: 'quillet', name: 'Again', defaultLocale: 'en', locales: ['en'] })
    .expect(422)
  expect(res.body.fields.slug).toMatch(/already/i)
})

it('rejects a default locale that is not in the locale list', async () => {
  const res = await http().post('/api/v1/projects').set('Cookie', cookie)
    .send({ slug: 'other', name: 'Other', defaultLocale: 'fr', locales: ['en', 'de'] })
    .expect(422)
  expect(res.body.fields.defaultLocale).toMatch(/locales/i)
})

it('hides projects the user is not a member of', async () => {
  const list = await http().get('/api/v1/projects').set('Cookie', otherCookie).expect(200)
  expect(list.body).toEqual([])
  await http().get('/api/v1/projects/quillet').set('Cookie', otherCookie).expect(404)
})

it('refuses to remove the last locale in use as the default', async () => {
  const res = await http().patch('/api/v1/projects/quillet').set('Cookie', cookie)
    .send({ locales: ['de'] })
    .expect(422)
  expect(res.body.fields.locales).toMatch(/default locale/i)
})

it('creates an additional environment', async () => {
  await http().post('/api/v1/projects/quillet/environments').set('Cookie', cookie)
    .send({ key: 'staging', name: 'Staging' })
    .expect(201)
})

it('rejects an environment key that is not a slug', async () => {
  const res = await http().post('/api/v1/projects/quillet/environments').set('Cookie', cookie)
    .send({ key: 'Not A Key', name: 'Nope' })
    .expect(422)
  expect(res.body.fields.key).toBeDefined()
})
```

A non-member gets **404, not 403**, on a project they cannot see — 403 confirms the project
exists, which leaks the slug namespace.

- [ ] **Step 2: Run it to verify it fails**

Run: `cd apps/api && npx jest test/projects.e2e-spec.ts`
Expected: FAIL — 404 on every route.

- [ ] **Step 3: Implement the schemas**

```ts
// project.schema.ts
@Schema({ collection: 'projects', timestamps: true })
export class Project {
  @Prop({ required: true, unique: true, lowercase: true, trim: true }) slug: string
  @Prop({ required: true }) name: string
  @Prop({ required: true }) defaultLocale: string
  @Prop({ type: [String], required: true }) locales: string[]
  @Prop({ type: Object, default: {} }) settings: Record<string, unknown>
}

// membership.schema.ts
@Schema({ collection: 'memberships', timestamps: true })
export class Membership {
  @Prop({ type: Types.ObjectId, required: true, index: true }) userId: Types.ObjectId
  @Prop({ type: Types.ObjectId, required: true, index: true }) projectId: Types.ObjectId
  @Prop({ required: true, enum: ['owner', 'editor', 'viewer'] }) role: string
}
// index: { userId: 1, projectId: 1 } unique

// environment.schema.ts
@Schema({ collection: 'environments', timestamps: true })
export class Environment {
  @Prop({ type: Types.ObjectId, required: true, index: true }) projectId: Types.ObjectId
  @Prop({ required: true }) key: string
  @Prop({ required: true }) name: string
  @Prop({ default: false }) isDefault: boolean
}
// index: { projectId: 1, key: 1 } unique
```

- [ ] **Step 4: Implement the role guard**

`ProjectRoleGuard` reads `req.params.project` as a slug, loads the project, loads the
caller's membership, and throws `NotFoundException` when either is missing — the same
response for "no such project" and "not a member". It attaches `req.project` and
`req.membership` for controllers to use.

Role ordering for comparisons: `viewer < editor < owner`.

- [ ] **Step 5: Implement the service with a transaction**

`ProjectsService.create` opens a session, and inside it inserts the project, the owner
membership, and the `main` environment, so a failure cannot leave a project nobody can
access. Duplicate slug (Mongo error 11000) becomes
`new FieldValidationException({ slug: 'That slug is already taken.' })`.

Validation not expressible in Zod alone — `defaultLocale` must appear in `locales`, and a
`PATCH` must not drop the locale that is currently the default — is checked in the service
and raised as a field error on the field the user would need to change.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd apps/api && npx jest test/projects.e2e-spec.ts`
Expected: PASS, 7 tests.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add projects, memberships and environments"
```

---

## Task 6: Scoped API keys

**Files:**
- Create: `apps/api/src/keys/schemas/api-key.schema.ts`, `keys.service.ts`, `keys.controller.ts`, `guards/api-key.guard.ts`
- Modify: `apps/api/src/auth/guards/session.guard.ts` (share the `Actor` shape)
- Test: `apps/api/test/keys.e2e-spec.ts`

**Interfaces:**
- Consumes: `ProjectRoleGuard` (Task 5), `FieldValidationException` (Task 3).
- Produces:
  - `ApiKeyGuard` — reads `Authorization: Basic base64(keyId:secret)`, populates
    `req.actor = { kind: 'key', keyId, projectId, envId, scopes }`.
  - `@RequireScope('content:write')` decorator.
  - `ActorGuard` — accepts either a session or a key, so content routes serve both the
    dashboard and the CLI.
  - Scopes: `content:read`, `content:write`, `content:publish`. Delivery keys carry only
    `content:read` and always an `envId`.

- [ ] **Step 1: Write the failing test**

```ts
it('returns the secret exactly once, at creation', async () => {
  const created = await http().post('/api/v1/projects/quillet/keys').set('Cookie', cookie)
    .send({ name: 'CI', kind: 'cli', scopes: ['content:read', 'content:write'] })
    .expect(201)
  expect(created.body.secret).toMatch(/^qs_/)
  secret = created.body.secret
  keyId = created.body.keyId

  const list = await http().get('/api/v1/projects/quillet/keys').set('Cookie', cookie).expect(200)
  expect(list.body[0].secret).toBeUndefined()
  expect(list.body[0]).toMatchObject({ keyId, name: 'CI' })
})

it('authenticates a request with the key and rejects a wrong secret', async () => {
  const auth = (id: string, s: string) => 'Basic ' + Buffer.from(`${id}:${s}`).toString('base64')
  await http().get('/api/v1/projects/quillet/environments').set('Authorization', auth(keyId, secret)).expect(200)
  await http().get('/api/v1/projects/quillet/environments').set('Authorization', auth(keyId, 'qs_wrong')).expect(401)
})

it('requires a delivery key to be bound to an environment', async () => {
  const res = await http().post('/api/v1/projects/quillet/keys').set('Cookie', cookie)
    .send({ name: 'Web', kind: 'delivery', scopes: ['content:read'] })
    .expect(422)
  expect(res.body.fields.env).toMatch(/environment/i)
})

it('refuses to grant a delivery key a write scope', async () => {
  const res = await http().post('/api/v1/projects/quillet/keys').set('Cookie', cookie)
    .send({ name: 'Web', kind: 'delivery', env: 'main', scopes: ['content:write'] })
    .expect(422)
  expect(res.body.fields.scopes).toMatch(/read/i)
})

it('stops accepting a revoked key immediately', async () => {
  await http().delete(`/api/v1/projects/quillet/keys/${keyId}`).set('Cookie', cookie).expect(204)
  await http().get('/api/v1/projects/quillet/environments')
    .set('Authorization', 'Basic ' + Buffer.from(`${keyId}:${secret}`).toString('base64'))
    .expect(401)
})

it('only project owners may mint keys', async () => {
  await http().post('/api/v1/projects/quillet/keys').set('Cookie', editorCookie)
    .send({ name: 'Nope', kind: 'cli', scopes: ['content:read'] })
    .expect(403)
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd apps/api && npx jest test/keys.e2e-spec.ts`
Expected: FAIL — 404 on the keys routes.

- [ ] **Step 3: Implement the schema**

```ts
@Schema({ collection: 'api_keys', timestamps: true })
export class ApiKey {
  @Prop({ type: Types.ObjectId, required: true, index: true }) projectId: Types.ObjectId
  @Prop({ type: Types.ObjectId, default: null }) envId: Types.ObjectId | null
  @Prop({ required: true }) name: string
  @Prop({ required: true, unique: true }) keyId: string
  @Prop({ required: true }) secretHash: string
  @Prop({ required: true, enum: ['cli', 'delivery'] }) kind: string
  @Prop({ type: [String], required: true }) scopes: string[]
  @Prop({ type: Date, default: null }) expiresAt: Date | null
  @Prop({ type: Date, default: null }) lastUsedAt: Date | null
  @Prop({ type: Date, default: null }) revokedAt: Date | null
}
```

- [ ] **Step 4: Implement minting and verification**

```ts
async mint(projectId, dto) {
  const keyId = 'qk_' + randomBytes(12).toString('base64url')
  const secret = 'qs_' + randomBytes(32).toString('base64url')
  const secretHash = await argon2.hash(secret, { type: argon2.argon2id })
  const doc = await this.model.create({ ...dto, projectId, keyId, secretHash })
  return { keyId, secret, id: doc.id, name: doc.name }   // secret returned once, never stored
}

async verify(keyId: string, secret: string): Promise<ApiKeyDocument | null> {
  const key = await this.model.findOne({ keyId, revokedAt: null })
  if (!key) return null
  if (key.expiresAt && key.expiresAt.getTime() < Date.now()) return null
  if (!(await argon2.verify(key.secretHash, secret))) return null
  void this.model.updateOne({ _id: key._id }, { lastUsedAt: new Date() }).exec()
  return key
}
```

`lastUsedAt` is updated without awaiting — it is telemetry and must never add latency to
an authenticated request or fail one.

The `kind`/`scopes`/`env` consistency rules live in the service: a `delivery` key requires
`env` and may hold only `content:read`; violations raise a field error on `env` or `scopes`.

- [ ] **Step 5: Run the tests and commit**

Run: `cd apps/api && npx jest test/keys.e2e-spec.ts`
Expected: PASS, 6 tests.

```bash
git add -A
git commit -m "feat: add scoped api keys with argon2 secret hashing"
```

---

## Task 7: Document keys, folders, and inherited settings

Pure logic, no HTTP. Isolating it means the rules that decide what a valid key is — and
what settings a document inherits — are tested exhaustively and cheaply, before any
endpoint depends on them.

**Files:**
- Create: `apps/api/src/documents/key.util.ts`, `apps/api/src/documents/folders.service.ts`
- Test: `apps/api/test/key.util.spec.ts`, `apps/api/test/folders.spec.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `parseKey(raw: string): { segments: string[]; folder: string; name: string; isIndex: boolean }` — throws `InvalidKeyError` with a human message.
  - `ancestorFolders(key: string): string[]` — `'docs/guides/intro'` → `['', 'docs/', 'docs/guides/']`, outermost first.
  - `INDEX_SEGMENT = '_index'`
  - `FolderSettings = { title?: string; description?: string; order?: number; defaultType?: 'json'|'md'|'text'; searchable?: boolean; syncSource?: 'cli'|'dashboard'|'any' }`
  - `FoldersService.effectiveSettings(projectId, envId, key, locale): Promise<Required<Pick<FolderSettings,'searchable'|'syncSource'>> & FolderSettings>` — nearest-ancestor wins, defaults `searchable: true`, `syncSource: 'any'`.

- [ ] **Step 1: Write the failing key tests**

```ts
describe('parseKey', () => {
  it.each([
    ['docs/guides/intro', { folder: 'docs/guides/', name: 'intro', isIndex: false }],
    ['home', { folder: '', name: 'home', isIndex: false }],
    ['blog/_index', { folder: 'blog/', name: '_index', isIndex: true }],
  ])('parses %s', (input, expected) => {
    expect(parseKey(input)).toMatchObject(expected)
  })

  it.each([
    ['/docs/intro', 'leading slash'],
    ['docs/intro/', 'trailing slash'],
    ['docs//intro', 'empty segment'],
    ['docs/../intro', 'traversal'],
    ['Docs/Intro', 'uppercase'],
    ['docs/my intro', 'space'],
    ['', 'empty'],
  ])('rejects %s (%s)', (input) => {
    expect(() => parseKey(input)).toThrow(InvalidKeyError)
  })

  it('rejects _index used anywhere but the final segment', () => {
    expect(() => parseKey('docs/_index/intro')).toThrow(/reserved/i)
  })
})

describe('ancestorFolders', () => {
  it('lists ancestors outermost first, including the root', () => {
    expect(ancestorFolders('docs/guides/intro')).toEqual(['', 'docs/', 'docs/guides/'])
  })
  it('returns only the root for a top-level key', () => {
    expect(ancestorFolders('home')).toEqual([''])
  })
})
```

`docs/../intro` must be rejected explicitly: keys become cache keys and file paths in the
CLI, and traversal in either is a security problem.

- [ ] **Step 2: Run to verify failure, then implement**

```ts
const SEGMENT = /^[a-z0-9][a-z0-9._-]*$/
export const INDEX_SEGMENT = '_index'

export class InvalidKeyError extends Error {}

export function parseKey(raw: string) {
  if (!raw || raw.startsWith('/') || raw.endsWith('/')) {
    throw new InvalidKeyError('A key must not be empty or start or end with a slash.')
  }
  const segments = raw.split('/')
  segments.forEach((seg, i) => {
    const last = i === segments.length - 1
    if (seg === INDEX_SEGMENT) {
      if (!last) throw new InvalidKeyError('"_index" is reserved for folder metadata.')
      return
    }
    if (!SEGMENT.test(seg)) {
      throw new InvalidKeyError(
        `"${seg}" is not a valid path segment. Use lowercase letters, numbers, dots, dashes and underscores.`,
      )
    }
  })
  const name = segments[segments.length - 1]
  return {
    segments,
    folder: segments.slice(0, -1).map((s) => s + '/').join(''),
    name,
    isIndex: name === INDEX_SEGMENT,
  }
}

export function ancestorFolders(key: string): string[] {
  const { segments } = parseKey(key)
  const folders = ['']
  for (let i = 0; i < segments.length - 1; i++) {
    folders.push(segments.slice(0, i + 1).join('/') + '/')
  }
  return folders
}
```

`SEGMENT` rejects `..` because the pattern requires the first character to be
alphanumeric.

- [ ] **Step 3: Write the failing inheritance test**

```ts
it('inherits the nearest ancestor _index setting', async () => {
  await seedIndex('', { searchable: true })
  await seedIndex('docs/', { searchable: true, defaultType: 'md' })
  await seedIndex('docs/internal/', { searchable: false })

  expect(await settings('docs/guides/intro')).toMatchObject({ searchable: true, defaultType: 'md' })
  expect(await settings('docs/internal/runbook')).toMatchObject({ searchable: false, defaultType: 'md' })
})

it('defaults to searchable and syncSource any when no _index exists', async () => {
  expect(await settings('orphan/page')).toMatchObject({ searchable: true, syncSource: 'any' })
})

it('reads _index in the project default locale so settings are not per-translation', async () => {
  await seedIndex('blog/', { syncSource: 'dashboard' }, 'en')
  expect(await settings('blog/post', 'de')).toMatchObject({ syncSource: 'dashboard' })
})
```

That last case is a real decision: folder *policy* is a property of the folder, not of a
translation, so `_index` is always read in the project's default locale.

- [ ] **Step 4: Implement `FoldersService.effectiveSettings`**

Load every `_index` document for `ancestorFolders(key)` in one query
(`{ key: { $in: ancestors.map(f => f + '_index') }, locale: defaultLocale }`), take each
field from the deepest ancestor that defines it, and apply the defaults.

- [ ] **Step 5: Run both suites and commit**

Run: `cd apps/api && npx jest test/key.util.spec.ts test/folders.spec.ts`
Expected: PASS.

```bash
git add -A
git commit -m "feat: add key parsing and inherited folder settings"
```

---

## Task 8: Documents and immutable versions — the write path

**Files:**
- Create: `apps/api/src/documents/schemas/document.schema.ts`, `schemas/document-version.schema.ts`
- Create: `apps/api/src/documents/documents.service.ts`, `documents.controller.ts`, `documents.module.ts`, `sync-source.guard.ts`
- Test: `apps/api/test/documents.e2e-spec.ts`

**Interfaces:**
- Consumes: `parseKey`, `FoldersService` (Task 7); `ActorGuard`, `@RequireScope` (Task 6); `EnvironmentsService.byKey` (Task 5).
- Produces:
  - `DocumentsService.upsert(ctx, { key, locale, type, content, title?, order?, tags?, message? }): Promise<{ document, version }>` — always appends a version; returns the existing version unchanged when `contentHash` is identical.
  - `DocumentsService.contentHash(content: unknown): string` — canonical JSON, sha256, hex. Used by ETags (Task 11) and the CLI diff (Task 12).
  - Version numbers are per-document and start at 1.

- [ ] **Step 1: Write the failing test**

```ts
it('creates a document and its first version', async () => {
  const res = await put('landing/hero', 'en', { type: 'json', content: { title: 'Hi' } }).expect(200)
  expect(res.body).toMatchObject({ key: 'landing/hero', locale: 'en', type: 'json', version: 1 })
})

it('appends a new version on every content change', async () => {
  await put('landing/hero', 'en', { type: 'json', content: { title: 'Hello' } }).expect(200)
  const versions = await get('landing/hero/versions?locale=en').expect(200)
  expect(versions.body.map((v: any) => v.number)).toEqual([2, 1])
  expect(versions.body[1].content).toEqual({ title: 'Hi' })   // v1 was not mutated
})

it('does not create a version when the content is byte-identical', async () => {
  await put('landing/hero', 'en', { type: 'json', content: { title: 'Hello' } }).expect(200)
  const versions = await get('landing/hero/versions?locale=en').expect(200)
  expect(versions.body).toHaveLength(2)
})

it('hashes independently of key order', async () => {
  expect(contentHash({ a: 1, b: 2 })).toBe(contentHash({ b: 2, a: 1 }))
})

it('keeps locales of the same key independent', async () => {
  await put('landing/hero', 'de', { type: 'json', content: { title: 'Hallo' } }).expect(200)
  const en = await get('landing/hero?locale=en').expect(200)
  expect(en.body.content).toEqual({ title: 'Hello' })
})

it('rejects a locale the project does not declare', async () => {
  const res = await put('landing/hero', 'fr', { type: 'json', content: {} }).expect(422)
  expect(res.body.fields.locale).toMatch(/locale/i)
})

it('rejects an invalid key with the message on the key field', async () => {
  const res = await put('Landing/Hero', 'en', { type: 'json', content: {} }).expect(422)
  expect(res.body.fields.key).toBeDefined()
})

it('rejects a string body for a json document and an object for a md document', async () => {
  await put('landing/broken', 'en', { type: 'json', content: 'not an object' }).expect(422)
  await put('docs/broken', 'en', { type: 'md', content: { not: 'a string' } }).expect(422)
})

it('refuses to change the type of an existing document', async () => {
  const res = await put('landing/hero', 'en', { type: 'md', content: '# no' }).expect(422)
  expect(res.body.fields.type).toMatch(/json/i)
})

it('lists documents under a prefix without their bodies', async () => {
  const res = await get('?prefix=landing/').expect(200)
  expect(res.body.items[0].content).toBeUndefined()
  expect(res.body.items[0]).toMatchObject({ key: 'landing/hero' })
})

it('refuses a cli key writing into a dashboard-only folder', async () => {
  await put('blog/_index', 'en', { type: 'json', content: { syncSource: 'dashboard' } }, cookie).expect(200)
  const res = await put('blog/post', 'en', { type: 'md', content: '# hi' }, cliKeyAuth).expect(403)
  expect(res.body.message).toMatch(/dashboard/i)
})

it('allows the dashboard to write the same document', async () => {
  await put('blog/post', 'en', { type: 'md', content: '# hi' }, cookie).expect(200)
})

it('soft-deletes and stops listing the document', async () => {
  await del('landing/hero?locale=de').expect(204)
  const res = await get('?prefix=landing/').expect(200)
  expect(res.body.items.find((i: any) => i.locale === 'de')).toBeUndefined()
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd apps/api && npx jest test/documents.e2e-spec.ts`
Expected: FAIL — 404 on the document routes.

- [ ] **Step 3: Implement the schemas**

```ts
@Schema({ collection: 'documents', timestamps: true })
export class Document {
  @Prop({ type: Types.ObjectId, required: true }) projectId: Types.ObjectId
  @Prop({ type: Types.ObjectId, required: true }) envId: Types.ObjectId
  @Prop({ required: true }) key: string
  @Prop({ required: true }) locale: string
  @Prop({ required: true, enum: ['json', 'md', 'text'] }) type: string
  @Prop({ default: null }) title: string | null
  @Prop({ default: 0 }) order: number
  @Prop({ type: [String], default: [] }) tags: string[]
  @Prop({ type: Boolean, default: null }) searchable: boolean | null   // null = inherit
  @Prop({ type: Types.ObjectId, default: null }) currentVersionId: Types.ObjectId | null
  @Prop({ type: Types.ObjectId, default: null }) publishedVersionId: Types.ObjectId | null
  @Prop({ type: Types.ObjectId, required: true }) createdBy: Types.ObjectId
  @Prop({ type: Date, default: null }) deletedAt: Date | null
}
// indexes:
//   { projectId: 1, envId: 1, key: 1, locale: 1 } unique
//   { projectId: 1, envId: 1, key: 1 }
//   { projectId: 1, envId: 1, tags: 1 }

@Schema({ collection: 'document_versions', timestamps: false })
export class DocumentVersion {
  @Prop({ type: Types.ObjectId, required: true, index: true }) documentId: Types.ObjectId
  @Prop({ type: Types.ObjectId, required: true }) projectId: Types.ObjectId
  @Prop({ type: Types.ObjectId, required: true }) envId: Types.ObjectId
  @Prop({ required: true }) number: number
  @Prop({ type: SchemaTypes.Mixed, required: true }) content: unknown
  @Prop({ required: true }) contentHash: string
  @Prop({ default: null }) message: string | null
  @Prop({ type: Types.ObjectId, required: true }) createdBy: Types.ObjectId
  @Prop({ type: Date, default: () => new Date() }) createdAt: Date
  @Prop({ type: Date, default: null }) publishedAt: Date | null
  @Prop({ type: Date, default: null }) unpublishedAt: Date | null
}
// indexes:
//   { documentId: 1, number: -1 } unique
//   { documentId: 1, publishedAt: -1 }
```

`searchable: null` means "inherit from the folder" — distinct from an explicit `false`,
which is why it is nullable rather than defaulting to a boolean.

- [ ] **Step 4: Implement the canonical hash**

```ts
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  const keys = Object.keys(value as object).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical((value as any)[k])).join(',') + '}'
}

export function contentHash(content: unknown): string {
  return createHash('sha256').update(canonical(content)).digest('hex')
}
```

Key order must not affect the hash, or the CLI would report spurious changes every time a
JSON editor reorders keys.

- [ ] **Step 5: Implement `upsert`**

Order of operations, all inside one transaction:

1. `parseKey(key)` — `InvalidKeyError` becomes a field error on `key`.
2. Assert `locale` is in `project.locales` — field error on `locale`.
3. Assert `content` matches `type` (object for `json`, string for `md`/`text`) — field
   error on `content`.
4. Load the document. If it exists and `type` differs, field error on `type`.
5. `FoldersService.effectiveSettings` → if `syncSource` is `dashboard` and the actor is a
   key, or `cli` and the actor is a session, throw `ForbiddenException` naming the folder.
6. Compute `contentHash`. If it equals the current version's hash, return that version
   untouched.
7. Insert the version with `number = current + 1`, then point `currentVersionId` at it.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd apps/api && npx jest test/documents.e2e-spec.ts`
Expected: PASS, 13 tests.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add documents with immutable append-only versions"
```

---

## Task 9: Publishing and point-in-time resolution

**Files:**
- Create: `apps/api/src/documents/publishing.service.ts`
- Modify: `apps/api/src/documents/documents.controller.ts` (add `:publish`)
- Test: `apps/api/test/publishing.e2e-spec.ts`

**Interfaces:**
- Consumes: `DocumentsService`, the version schema (Task 8).
- Produces:
  - `PublishingService.publish(ctx, targets: {key, locale}[]): Promise<PublishResult[]>`
  - `PublishingService.unpublish(ctx, targets)`
  - `PublishingService.versionAt(documentId, at: Date | null): Promise<DocumentVersion | null>` — `null` means "now", used by the delivery API.
  - Emits `publish.changed` with `{ projectId, envId, key, locale }` — Task 11 subscribes to invalidate the cache.

- [ ] **Step 1: Write the failing test**

```ts
it('publishes the current version and marks the previous one unpublished at the same instant', async () => {
  await put('landing/hero', 'en', { type: 'json', content: { v: 1 } })
  await publish([{ key: 'landing/hero', locale: 'en' }]).expect(200)
  await put('landing/hero', 'en', { type: 'json', content: { v: 2 } })
  await publish([{ key: 'landing/hero', locale: 'en' }]).expect(200)

  const versions = await getVersions('landing/hero', 'en')
  const [v2, v1] = versions.body
  expect(v1.unpublishedAt).toBe(v2.publishedAt)   // no gap, no overlap
  expect(v2.unpublishedAt).toBeNull()
})

it('resolves the version that was live at a past instant', async () => {
  const versions = await getVersions('landing/hero', 'en')
  const [v2, v1] = versions.body
  const between = new Date(new Date(v1.publishedAt).getTime() + 1).toISOString()
  expect((await versionAt(between)).content).toEqual({ v: 1 })
  expect((await versionAt(v2.publishedAt)).content).toEqual({ v: 2 })   // boundary is inclusive
  expect(await versionAt(new Date(0).toISOString())).toBeNull()
})

it('leaves nothing published after unpublishing', async () => {
  await unpublish([{ key: 'landing/hero', locale: 'en' }]).expect(200)
  expect(await versionAt(null)).toBeNull()
})

it('publishing an unchanged document is a no-op, not a new interval', async () => {
  await publish([{ key: 'landing/hero', locale: 'en' }]).expect(200)
  const before = await getVersions('landing/hero', 'en')
  await publish([{ key: 'landing/hero', locale: 'en' }]).expect(200)
  const after = await getVersions('landing/hero', 'en')
  expect(after.body[0].publishedAt).toBe(before.body[0].publishedAt)
})

it('publishes several documents atomically', async () => {
  const res = await publish([
    { key: 'landing/hero', locale: 'en' },
    { key: 'landing/missing', locale: 'en' },
  ]).expect(422)
  expect(res.body.fields['landing/missing']).toMatch(/not found/i)
  const hero = await versionAt(null)
  expect(hero).toBeNull()   // the whole batch was rejected
})

it('requires the content:publish scope', async () => {
  await publishAs(readOnlyKeyAuth, [{ key: 'landing/hero', locale: 'en' }]).expect(403)
})
```

The boundary test is the one that catches an off-by-one: `publishedAt <= at` must be
inclusive and `unpublishedAt > at` exclusive, or a read at the exact publish instant
returns nothing.

- [ ] **Step 2: Run to verify it fails, then implement**

```ts
async publish(ctx, targets) {
  const now = new Date()
  return this.withTransaction(async (session) => {
    for (const target of targets) {
      const doc = await this.loadOrFieldError(ctx, target, session)
      const current = doc.currentVersionId
      if (!current) throw new FieldValidationException({ [target.key]: 'This document has no content to publish.' })
      if (doc.publishedVersionId?.equals(current)) continue          // already live: no-op
      if (doc.publishedVersionId) {
        await this.versions.updateOne({ _id: doc.publishedVersionId }, { unpublishedAt: now }, { session })
      }
      await this.versions.updateOne({ _id: current }, { publishedAt: now, unpublishedAt: null }, { session })
      await this.documents.updateOne({ _id: doc._id }, { publishedVersionId: current }, { session })
      this.events.emit('publish.changed', { projectId: ctx.projectId, envId: ctx.envId, key: doc.key, locale: doc.locale })
    }
  })
}

async versionAt(documentId: Types.ObjectId, at: Date | null) {
  if (!at) {
    const doc = await this.documents.findById(documentId)
    return doc?.publishedVersionId ? this.versions.findById(doc.publishedVersionId) : null
  }
  return this.versions
    .findOne({
      documentId,
      publishedAt: { $ne: null, $lte: at },
      $or: [{ unpublishedAt: null }, { unpublishedAt: { $gt: at } }],
    })
    .sort({ publishedAt: -1 })
}
```

One `now` for the whole batch, so a promotion publishing ten documents produces one
consistent instant rather than ten timestamps a reader could fall between.

- [ ] **Step 3: Run the tests and commit**

Run: `cd apps/api && npx jest test/publishing.e2e-spec.ts`
Expected: PASS, 6 tests.

```bash
git add -A
git commit -m "feat: add publishing with point-in-time version resolution"
```

---

## Task 10: Locale fallback resolution

**Files:**
- Create: `apps/api/src/documents/resolver.service.ts`
- Test: `apps/api/test/resolver.spec.ts`

**Interfaces:**
- Consumes: `PublishingService.versionAt` (Task 9), `Project.defaultLocale` (Task 5).
- Produces:
  - `ResolverService.resolve(ctx, key, locale, at): Promise<ResolvedDocument | null>`
  - `ResolvedDocument = { key, locale, type, content, _meta: { resolvedLocale, fallbackLocale, fallbacks: string[], version: number, publishedAt: string } }`
  - `deepMergeWithFallbacks(base, override): { merged: unknown; fallbacks: string[] }` — exported for direct unit testing.

- [ ] **Step 1: Write the failing merge test**

```ts
describe('deepMergeWithFallbacks', () => {
  it('takes present fields from the override and missing ones from the base', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks(
      { title: 'Hello', body: 'Text', cta: 'Get started' },
      { title: 'Hallo', body: 'Text DE' },
    )
    expect(merged).toEqual({ title: 'Hallo', body: 'Text DE', cta: 'Get started' })
    expect(fallbacks).toEqual(['cta'])
  })

  it('reports nested fallbacks with dotted paths', () => {
    const { fallbacks } = deepMergeWithFallbacks(
      { hero: { title: 'A', sub: 'B' } },
      { hero: { title: 'A-DE' } },
    )
    expect(fallbacks).toEqual(['hero.sub'])
  })

  it('replaces arrays wholesale rather than merging element by element', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks(
      { items: ['a', 'b', 'c'] },
      { items: ['x'] },
    )
    expect(merged).toEqual({ items: ['x'] })
    expect(fallbacks).toEqual([])
  })

  it('treats an explicit empty string as a translation, not a missing field', () => {
    const { merged, fallbacks } = deepMergeWithFallbacks({ note: 'EN' }, { note: '' })
    expect(merged).toEqual({ note: '' })
    expect(fallbacks).toEqual([])
  })

  it('keeps fields the override adds that the base does not have', () => {
    const { merged } = deepMergeWithFallbacks({ a: 1 }, { a: 1, b: 2 })
    expect(merged).toEqual({ a: 1, b: 2 })
  })
})
```

Only `undefined`/absent counts as missing. An empty string is a deliberate translation —
merging over it would make a field impossible to blank out in one locale.

- [ ] **Step 2: Run to verify failure, then implement**

```ts
export function deepMergeWithFallbacks(base: unknown, override: unknown, path = ''): { merged: unknown; fallbacks: string[] } {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return { merged: override === undefined ? base : override, fallbacks: override === undefined && path ? [path] : [] }
  }
  const merged: Record<string, unknown> = {}
  const fallbacks: string[] = []
  for (const key of new Set([...Object.keys(base), ...Object.keys(override)])) {
    const childPath = path ? `${path}.${key}` : key
    if (!(key in override)) {
      merged[key] = (base as any)[key]
      fallbacks.push(childPath)
    } else if (!(key in base)) {
      merged[key] = (override as any)[key]
    } else {
      const child = deepMergeWithFallbacks((base as any)[key], (override as any)[key], childPath)
      merged[key] = child.merged
      fallbacks.push(...child.fallbacks)
    }
  }
  return { merged, fallbacks }
}
```

- [ ] **Step 3: Write the failing resolution test**

```ts
it('merges json against the default locale and reports the fallbacks', async () => {
  const res = await resolve('landing/hero', 'de')
  expect(res.content.cta).toBe('Get started')
  expect(res._meta).toMatchObject({ resolvedLocale: 'de', fallbackLocale: 'en', fallbacks: ['cta'] })
})

it('falls back wholesale for markdown rather than merging text', async () => {
  const res = await resolve('docs/intro', 'de')       // only en exists
  expect(res.content).toBe('# Intro')
  expect(res._meta).toMatchObject({ resolvedLocale: 'en', fallbacks: ['*'] })
})

it('returns the requested locale untouched when it is complete', async () => {
  const res = await resolve('landing/hero', 'en')
  expect(res._meta.fallbacks).toEqual([])
  expect(res._meta.fallbackLocale).toBeNull()
})

it('returns null when neither the locale nor the default is published', async () => {
  expect(await resolve('landing/draft-only', 'de')).toBeNull()
})

it('resolves both locales at the requested instant, not one now and one then', async () => {
  const res = await resolve('landing/hero', 'de', pastInstant)
  expect(res.content.cta).toBe('Old CTA')
})
```

That last test guards a subtle bug: a time-travel read must resolve the fallback document
at the same instant, or a historical page mixes old and current copy.

- [ ] **Step 4: Implement and commit**

Resolution: load both documents by key, `versionAt(doc, at)` for each, merge per §4.9,
`fallbacks: ['*']` for a whole-document fallback on `md`/`text`.

Run: `cd apps/api && npx jest test/resolver.spec.ts`
Expected: PASS, 10 tests.

```bash
git add -A
git commit -m "feat: add locale fallback resolution with per-field fallback reporting"
```

---

## Task 11: The delivery API, Redis caching, and ETags

**Files:**
- Create: `apps/api/src/delivery/delivery.module.ts`, `delivery.controller.ts`, `delivery-cache.service.ts`
- Create: `apps/api/src/delivery/guards/delivery-key.guard.ts`
- Test: `apps/api/test/delivery.e2e-spec.ts`, `apps/api/test/delivery-cache.spec.ts`

**Interfaces:**
- Consumes: `ResolverService` (Task 10), `PublishingService` events (Task 9), `KeysService.verify` (Task 6), `REDIS` (Task 2).
- Produces:
  - `GET /d/v1/:project/:env/content/*key?locale=&at=`
  - `GET /d/v1/:project/:env/list?prefix=&depth=&locale=&tags=&at=`
  - `DeliveryCacheService.contentKey/listKey/generation/invalidate`

- [ ] **Step 1: Write the failing cache-key test**

`apps/api/test/delivery-cache.spec.ts`:

```ts
it('scopes content keys by project, environment, key and locale', () => {
  expect(cache.contentKey('p1', 'e1', 'landing/hero', 'de')).toBe('q:c:p1:e1:landing/hero:de')
})

it('embeds the environment generation in list keys so one INCR orphans them all', async () => {
  const before = await cache.listKey('p1', 'e1', 'docs/', 2, 'en')
  await cache.bumpGeneration('e1')
  const after = await cache.listKey('p1', 'e1', 'docs/', 2, 'en')
  expect(after).not.toBe(before)
})

it('invalidates every locale of a key, because other locales fall back to it', async () => {
  await redis.set('q:c:p1:e1:landing/hero:en', 'x')
  await redis.set('q:c:p1:e1:landing/hero:de', 'x')
  await redis.set('q:c:p1:e1:landing/other:en', 'x')
  await cache.invalidate('p1', 'e1', 'landing/hero')
  expect(await redis.exists('q:c:p1:e1:landing/hero:en')).toBe(0)
  expect(await redis.exists('q:c:p1:e1:landing/hero:de')).toBe(0)
  expect(await redis.exists('q:c:p1:e1:landing/other:en')).toBe(1)
})
```

- [ ] **Step 2: Run to verify failure, then implement the cache service**

```ts
const TTL_SECONDS = 60 * 60

@Injectable()
export class DeliveryCacheService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  contentKey(projectId: string, envId: string, key: string, locale: string) {
    return `q:c:${projectId}:${envId}:${key}:${locale}`
  }

  async generation(envId: string): Promise<number> {
    return Number((await this.redis.get(`q:gen:${envId}`)) ?? 0)
  }

  async listKey(projectId: string, envId: string, prefix: string, depth: number, locale: string) {
    return `q:l:${projectId}:${envId}:${await this.generation(envId)}:${prefix}:${depth}:${locale}`
  }

  async bumpGeneration(envId: string) {
    await this.redis.incr(`q:gen:${envId}`)
  }

  async invalidate(projectId: string, envId: string, key: string) {
    const pattern = `q:c:${projectId}:${envId}:${key}:*`
    const keys: string[] = []
    let cursor = '0'
    do {
      const [next, batch] = await this.redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100)
      cursor = next
      keys.push(...batch)
    } while (cursor !== '0')
    if (keys.length) await this.redis.del(...keys)
    await this.bumpGeneration(envId)
  }

  async remember<T>(cacheKey: string, produce: () => Promise<T>): Promise<T> {
    const hit = await this.redis.get(cacheKey)
    if (hit) return JSON.parse(hit) as T
    const value = await produce()
    if (value !== null) await this.redis.set(cacheKey, JSON.stringify(value), 'EX', TTL_SECONDS)
    return value
  }
}
```

The `SCAN` is bounded to one key's locales — a handful of entries — unlike a scan over the
whole environment, which is exactly what the generation counter exists to avoid.

- [ ] **Step 3: Write the failing delivery test**

```ts
it('serves published content and refuses an unpublished document', async () => {
  await d(`/content/landing/hero?locale=en`).expect(200)
  await d(`/content/landing/draft`).expect(404)
})

it('requires a delivery key and rejects a cli key', async () => {
  await request(app).get(url).expect(401)
  await request(app).get(url).set('Authorization', cliAuth).expect(403)
})

it('refuses to read an environment the key is not bound to', async () => {
  await request(app).get(`/d/v1/quillet/staging/content/landing/hero`).set('Authorization', mainKeyAuth).expect(403)
})

it('returns a stable ETag and answers 304 to a matching If-None-Match', async () => {
  const first = await d('/content/landing/hero?locale=en').expect(200)
  const etag = first.headers.etag
  expect(etag).toBeDefined()
  await d('/content/landing/hero?locale=en').set('If-None-Match', etag).expect(304)
})

it('serves the second read from cache', async () => {
  await redis.flushdb()
  await d('/content/landing/hero?locale=en').expect(200)
  expect(await redis.exists(`q:c:${projectId}:${envId}:landing/hero:en`)).toBe(1)
})

it('reflects a publish immediately, in every locale of the key', async () => {
  await d('/content/landing/hero?locale=de').expect(200)
  await putAndPublish('landing/hero', 'en', { title: 'Hello', cta: 'New CTA' })
  const res = await d('/content/landing/hero?locale=de').expect(200)
  expect(res.body.content.cta).toBe('New CTA')       // de falls back to en
})

it('bypasses the cache for a time-travel read', async () => {
  await redis.flushdb()
  await d(`/content/landing/hero?locale=en&at=${past}`).expect(200)
  const keys = await redis.keys('q:c:*')
  expect(keys).toEqual([])
})

it('returns a navigation tree without document bodies', async () => {
  const res = await d('/list?prefix=docs/&depth=2').expect(200)
  expect(res.body.folders[0]).toMatchObject({ path: 'docs/guides/', title: 'Guides' })
  expect(res.body.items[0].content).toBeUndefined()
})

it('orders list results by order then key', async () => {
  const res = await d('/list?prefix=docs/').expect(200)
  expect(res.body.items.map((i: any) => i.key)).toEqual(['docs/first', 'docs/second', 'docs/zzz'])
})

it('excludes _index documents from list items but uses them for folder metadata', async () => {
  const res = await d('/list?prefix=docs/').expect(200)
  expect(res.body.items.some((i: any) => i.key.endsWith('_index'))).toBe(false)
})

it('rejects a malformed at parameter on the at field', async () => {
  const res = await d('/content/landing/hero?at=yesterday').expect(422)
  expect(res.body.fields.at).toBeDefined()
})
```

- [ ] **Step 4: Implement the controller**

The ETag is `W/"<contentHash of the resolved payload>"`, computed from the resolved
document — so it is identical whether the response came from Redis or Mongo, and a cache
miss never invalidates a client's copy.

The publish listener wires invalidation to Task 9's event:

```ts
@OnEvent('publish.changed')
async onPublish({ projectId, envId, key }: PublishChanged) {
  await this.cache.invalidate(String(projectId), String(envId), key)
}
```

- [ ] **Step 5: Run the tests and commit**

Run: `cd apps/api && npx jest test/delivery.e2e-spec.ts test/delivery-cache.spec.ts`
Expected: PASS, 14 tests.

```bash
git add -A
git commit -m "feat: add cached delivery api with etags and publish invalidation"
```

---

## Task 12: CLI support endpoints — `:diff` and `:bulk`

**Files:**
- Create: `apps/api/src/sync/sync.controller.ts`, `sync.service.ts`
- Test: `apps/api/test/sync.e2e-spec.ts`

**Interfaces:**
- Consumes: `DocumentsService.upsert`, `contentHash` (Task 8).
- Produces:
  - `POST /api/v1/projects/:project/envs/:env/documents:diff` — body `{ documents: [{ key, locale, hash }] }`, response `{ results: [{ key, locale, status: 'unchanged'|'local-change'|'remote-change'|'conflict'|'new-local'|'missing-local', remoteVersion, remoteHash }] }`
  - `POST .../documents:bulk` — body `{ documents: [{ key, locale, type, content, message? }], deletions?: [{key, locale}] }`, applied in one transaction.
  - The CLI (Plan 4) consumes both.

- [ ] **Step 1: Write the failing test**

```ts
it('classifies each document against the version the client last synced', async () => {
  const res = await diff([
    { key: 'landing/hero', locale: 'en', hash: remoteHash, lockVersion: 3 },   // untouched
    { key: 'landing/cta',  locale: 'en', hash: 'localchange', lockVersion: 2 },
    { key: 'landing/faq',  locale: 'en', hash: remoteFaqHash, lockVersion: 1 },// server moved on
    { key: 'landing/both', locale: 'en', hash: 'localchange', lockVersion: 1 },
    { key: 'landing/brand-new', locale: 'en', hash: 'newlocal' },
  ]).expect(200)

  expect(byKey(res, 'landing/hero')).toMatchObject({ status: 'unchanged' })
  expect(byKey(res, 'landing/cta')).toMatchObject({ status: 'local-change' })
  expect(byKey(res, 'landing/faq')).toMatchObject({ status: 'remote-change' })
  expect(byKey(res, 'landing/both')).toMatchObject({ status: 'conflict' })
  expect(byKey(res, 'landing/brand-new')).toMatchObject({ status: 'new-local' })
})

it('reports server documents the client did not send, so pull can restore them', async () => {
  const res = await diff([], { prefix: 'landing/' }).expect(200)
  expect(res.body.results.every((r: any) => r.status === 'missing-local')).toBe(true)
})

it('only reports within the prefixes the client asked about', async () => {
  const res = await diff([], { prefix: 'landing/' }).expect(200)
  expect(res.body.results.some((r: any) => r.key.startsWith('blog/'))).toBe(false)
})

it('applies a batch atomically, rejecting the whole batch on one bad document', async () => {
  const before = await countVersions('landing/hero', 'en')
  const res = await bulk([
    { key: 'landing/hero', locale: 'en', type: 'json', content: { ok: true } },
    { key: 'Landing/BAD',  locale: 'en', type: 'json', content: {} },
  ]).expect(422)
  expect(res.body.fields['Landing/BAD']).toBeDefined()
  expect(await countVersions('landing/hero', 'en')).toBe(before)
})

it('reports every disallowed document in a batch, not just the first', async () => {
  const res = await bulkAs(cliKeyAuth, [
    { key: 'blog/one', locale: 'en', type: 'md', content: '# a' },
    { key: 'blog/two', locale: 'en', type: 'md', content: '# b' },
  ]).expect(403)
  expect(Object.keys(res.body.fields)).toEqual(['blog/one', 'blog/two'])
})

it('requires content:write for bulk and only content:read for diff', async () => {
  await diffAs(readOnlyKeyAuth, []).expect(200)
  await bulkAs(readOnlyKeyAuth, []).expect(403)
})
```

- [ ] **Step 2: Run to verify failure, then implement the classification**

```ts
export type LocalEntry = {
  key: string
  locale: string
  hash: string                 // hash of the file on disk right now
  lockHash?: string            // hash recorded in quillet.lock at last sync
  lockVersion?: number         // version recorded in quillet.lock at last sync
}

export type RemoteEntry = { key: string; locale: string; version: number; hash: string }

export type DiffStatus =
  | 'unchanged' | 'local-change' | 'remote-change' | 'conflict' | 'new-local' | 'missing-local'

export function classify(local: LocalEntry | null, remote: RemoteEntry | null): DiffStatus {
  if (!remote) return 'new-local'
  if (!local) return 'missing-local'
  if (local.lockHash === undefined || local.lockVersion === undefined) {
    // Never synced, but the server has it: treat as a conflict rather than
    // guessing which side wins.
    return local.hash === remote.hash ? 'unchanged' : 'conflict'
  }
  const localChanged = local.hash !== local.lockHash
  const remoteChanged = remote.version !== local.lockVersion
  if (!localChanged && !remoteChanged) return 'unchanged'
  if (localChanged && !remoteChanged) return 'local-change'
  if (!localChanged && remoteChanged) return 'remote-change'
  return 'conflict'
}
```

The client sends three facts per document — the current file hash, and the hash and version
recorded in `quillet.lock` at the last sync. All three are needed: without `lockHash` a
local edit is indistinguishable from an untouched file, and without `lockVersion` a remote
edit is invisible. The unsynced-but-present case is called a conflict on purpose; silently
picking a winner is how content gets lost.

Add this case to the test from Step 1:

```ts
it('treats an unsynced document that already exists on the server as a conflict', async () => {
  const res = await diff([{ key: 'landing/faq', locale: 'en', hash: 'localonly' }]).expect(200)
  expect(byKey(res, 'landing/faq')).toMatchObject({ status: 'conflict' })
})
```

- [ ] **Step 3: Run the tests and commit**

Run: `cd apps/api && npx jest test/sync.e2e-spec.ts`
Expected: PASS, 7 tests.

```bash
git add -A
git commit -m "feat: add diff and bulk endpoints for cli synchronisation"
```

---

## Task 13: OpenAPI generation and contract test

**Files:**
- Create: `apps/api/src/openapi.ts`, `apps/api/scripts/generate-openapi.ts`
- Create: `openapi.json` (generated, committed)
- Modify: root `package.json` (add `openapi` script), `turbo.json`
- Test: `apps/api/test/openapi.spec.ts`

**Interfaces:**
- Consumes: every controller.
- Produces: `openapi.json` at the repo root — the source `@quillet/sdk` and `@quillet/cli` generate their wire types from (spec §3.1).

- [ ] **Step 1: Write the failing test**

```ts
it('documents every delivery and management route', () => {
  const spec = buildOpenApiDocument(app)
  const paths = Object.keys(spec.paths)
  expect(paths).toEqual(expect.arrayContaining([
    '/api/v1/auth/login',
    '/api/v1/projects',
    '/api/v1/projects/{project}/envs/{env}/documents/{key}',
    '/d/v1/{project}/{env}/content/{key}',
    '/d/v1/{project}/{env}/list',
  ]))
})

it('describes the field-scoped validation error as a reusable schema', () => {
  const spec = buildOpenApiDocument(app)
  expect(spec.components.schemas.ValidationError.properties.fields).toBeDefined()
})

it('matches the committed openapi.json, so codegen never silently drifts', () => {
  const generated = buildOpenApiDocument(app)
  const committed = JSON.parse(readFileSync(resolve(__dirname, '../../../openapi.json'), 'utf8'))
  expect(generated).toEqual(committed)
})
```

That third test is the whole point: it fails CI whenever someone changes a route without
regenerating the file the SDK and CLI build against.

- [ ] **Step 2: Implement, generate, and commit**

Run: `npm run openapi` (writes `openapi.json`), then `cd apps/api && npx jest`.
Expected: PASS — the full suite, all tasks.

```bash
git add -A
git commit -m "feat: generate and commit the openapi contract"
```

---

## Task 14: Ship-readiness sweep

**Files:**
- Modify: `apps/api/src/main.ts` (graceful shutdown), `README.md`
- Create: `.env.example`
- Test: `apps/api/test/shutdown.spec.ts`

- [ ] **Step 1: Write the failing test**

```ts
it('drains in-flight requests on SIGTERM instead of dropping them', async () => {
  const slow = request(app.getHttpServer()).get('/api/v1/slow-test-route')
  process.emit('SIGTERM')
  await expect(slow).resolves.toMatchObject({ status: 200 })
})

it('rejects new requests once shutdown has begun', async () => {
  await request(app.getHttpServer()).get('/healthz').expect(503)
})
```

- [ ] **Step 2: Implement graceful shutdown**

`enableShutdownHooks()` plus an `OnApplicationShutdown` handler that flips a flag making
`/healthz` return 503 so the load balancer stops sending traffic, waits for in-flight
requests, then closes Mongo and Redis.

- [ ] **Step 3: Write `.env.example` and the README**

`.env.example` lists every variable from `config.schema.ts` with a safe placeholder.
`README.md` documents: `docker compose up -d`, `npm install`, `npm run dev`, `npm test`,
and how to create the first project and delivery key.

- [ ] **Step 4: Run everything and commit**

Run: `npm test` at the repo root.
Expected: PASS — every suite.

```bash
git add -A
git commit -m "feat: add graceful shutdown, env example and setup documentation"
```

---

## Definition of done

This plan is complete when, from a clean checkout:

1. `docker compose up -d && npm install && npm test` passes.
2. `npm run dev` serves `/healthz`, `/readyz`, `/api/v1/*`, `/d/v1/*`.
3. A user can register, create a project with locales, get a `main` environment, mint a CLI
   key and a delivery key, push a document, publish it, and read it back through the
   delivery API with locale fallback applied and reported.
4. `?at=` returns the version live at that instant, bypassing the cache.
5. A folder marked `syncSource: "dashboard"` rejects a CLI write.
6. `openapi.json` matches the running application.

Spec success criteria 1 and 4–8 (§14) are covered here in full. Criteria 2, 3 and 9 are
covered here only on the server side — this plan lands the `sync/bulk`, `sync/diff` and
delivery endpoints those criteria are stated against, and nothing that satisfies them as
written: 2 and 3 are `quillet init`, `quillet push` and `quillet diff`, which are Plan 4
(CLI), and 9 is an external Next.js application reading through `@quillet/sdk`, which is
Plan 3 (SDK). The three are complete when those plans are. Criteria 10 and 11 belong to
Plan 2 (Dashboard) and criterion 12 to Plan 4 (CLI + deployment).
