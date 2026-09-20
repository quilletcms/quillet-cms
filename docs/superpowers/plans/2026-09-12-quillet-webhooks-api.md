# Quillet Webhooks — API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything server-side in the webhooks design: project-scoped subscriptions with AES-256-GCM-encrypted secrets shown once, an outbox row written inside the same transaction as every publish, unpublish, delete, schema publish, environment creation and asset write, an in-process worker (Redis lease, Mongo claim, fixed backoff, pause after 20 failures) that POSTs a signed identifier-only envelope through an `undici` `Agent` whose DNS lookup refuses private addresses at the socket, the owner-only management API under `/projects/:project/webhooks` (CRUD, rotate, synchronous test ping, deliveries paging, redeliver), the configuration, chart, README consumer section and spec confirmations — all in `apps/api` (plus `.env.example`, `turbo.json`, `charts/quillet`, `scripts/`, `README.md`, `apps/dashboard/e2e/api.env`). The dashboard half (spec §10) is a separate plan; this one hands it `WebhookView`, `CreatedWebhookView`, `DeliveryView`, `DeliveryDetailView`, `DeliveryPage`, the 422/404/429 shapes, `verifySnippet` on every view and the regenerated `schema.d.ts`.

**Architecture:** Two modules. `WebhooksCoreModule` owns the two models, the secret box, the ULID, the outbox (`WebhooksOutbox.enqueue(session, …)` — the one function every producer calls, inside its transaction), the wake-up, the egress guard and the `undici` client, the attempt (`WebhookDeliverer`), the §6.3 runner (`DeliveryRunner`), the Redis lease and the `WebhookWorker`; it imports nothing project-shaped, so `ProjectsModule`, `DocumentsModule`, `SyncModule` and `AssetsModule` can import it without a cycle. `WebhooksModule` owns the controller, the service and the views, and imports `ProjectsModule` for `ProjectRoleGuard`. Producers stay unaware of delivery: they insert rows in their session and call `wake()` after the commit, beside the `emitAsync` calls they already make. The worker is deterministic under test: an injected `Clock` and `runOnce()` drive every backoff step without timers.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, ioredis 6, zod 4, Jest 30 + supertest (existing harness: `test/helpers/factory.ts`, `withTestApp`, one shared mongod, Redis db per worker on 6381), Node 26, TypeScript 6.0.3. New: `undici` 8.10.2 (re-checked with `npm view` at install) — for an `Agent` whose `connect.lookup` pins the address check to the socket. Signing, encryption and the test receiver are `node:crypto` and `node:http`.

**Spec:** `docs/superpowers/specs/2026-09-12-quillet-webhooks-design.md` (binding) over `2026-09-12-quillet-file-storage-design.md` (slice 3), `2026-09-11-quillet-components-design.md` (slice 2) and `2026-09-09-quillet-cms-design.md` (v1). Rulings from earlier plans in `docs/superpowers/plans/*-rulings.md` apply — in particular: 422 `fields` use dotted request paths and `_form` for the body as a whole; `PUBLISH_CHANGED`/`SCHEMA_CHANGED`/`FOLDER_SETTINGS_CHANGED` are raised post-commit with `emitAsync` and stay exactly as they are; every response carries `x-request-id`; one machine code per envelope. **This plan runs after `2026-09-12-quillet-file-storage-api.md` has merged**: Task 2 hooks `asset.*` into the write paths that plan defines, and names its files and symbols.

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/webhooks-api` from `main` (after `feat/file-storage-api` is merged). Never push. Merge locally when the final review is clean (standing authorisation).
- **Node 26** (`source ~/.nvm/nvm.sh && nvm use 26`); **TypeScript 6.0.3**; `docker compose up -d` (Mongo replica set on 27017, Redis on **6381**).
- **The only new dependency is `undici` 8.10.2** — `npm view undici version` before `npm i`, never recalled; if the registry has moved, record the number in this plan's header and the spec's version line. **Nothing else is added**: no `ulid`/`ulidx` (a ULID is thirty lines over `node:crypto`), no queue, no HTTP mocking library — the test receiver is an in-process `http.createServer` on `127.0.0.1`.
- **Suites:** `npm test -w apps/api` (Jest; it stays green), `npm run lint`, `npm run openapi` regenerating `openapi.json` **committed with every contract change** (the drift test is byte-for-byte), `npm run api:types` for `apps/dashboard/src/api/schema.d.ts` in the last task. **Never two Jest runs at once** — each worker owns a Redis database and a parallel run would flush another's.
- **Deterministic worker under test:** `WebhookWorker` takes a `Clock` provider (`now(): Date`) and exposes `runOnce(): Promise<number>` — one leader-free pass of claim-and-deliver — and every e2e advances a faked `Clock` and calls `runOnce()`; **no real timers, no `jest.useFakeTimers`** (they would fight the Mongo driver's own). `WEBHOOK_WORKER=0` in the harness keeps the loop unstarted.
- **Test env:** the harness boots every suite with `WEBHOOK_SECRET_KEY` (a fixed test-only key), `WEBHOOK_ALLOW_HTTP=1`, `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1`, `WEBHOOK_WORKER=0`; the receiver listens on `127.0.0.1` and an ephemeral port. Only the egress suite boots without `WEBHOOK_ALLOW_PRIVATE_NETWORKS`, and only the https suite without `WEBHOOK_ALLOW_HTTP`. Nothing in the suites reaches the network.
- **Configuration:** `WEBHOOK_SECRET_KEY` (**required**, 32 bytes base64), `WEBHOOK_ALLOW_HTTP` (`0`), `WEBHOOK_ALLOW_PRIVATE_NETWORKS` (`0`), `WEBHOOK_TIMEOUT_MS` (`10000`), `WEBHOOK_RATE_LIMIT` (`60`), `WEBHOOK_WORKER` (`1`) — each validated in `config.schema.ts`, in `.env.example`, in `turbo.json`, in the README table; `env-example.spec.ts` keeps them in step.
- **Constants, not configuration:** 20 subscriptions per project; 8 in-flight deliveries per process; 6 attempts (`ping`: 1); delays **1 m, 5 m, 30 m, 2 h, 12 h**; 60 s claim lock; 30 s lease with 10 s renewal; 1 s poll; pause at **20** consecutive failed attempts; 1 MB read cap, 4 KB stored; 30-day TTL (`expireAfterSeconds: 2592000`); 24 h rotate overlap; 10 test events a minute per subscription; 5-minute replay window in the snippet.
- **Grammar and copy pinned by the spec:** delivery id `^[0-9A-HJKMNP-TV-Z]{26}$`; secret `whsec_` + 32 random bytes base64url; ciphertext `v1.<base64(iv || ciphertext || tag)>` with the subscription id as AAD; headers `Content-Type: application/json; charset=utf-8`, `User-Agent: quillet/<version>`, `Quillet-Event`, `Quillet-Delivery`, `Quillet-Signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]`; `v1 = HMAC-SHA256(secret, "<t>." + rawBody)` lower-case hex; envelope keys in the order `id, type, project, env, occurredAt, attempt, data`; every sentence quoted in the spec is the copy.
- **Error envelopes:** 422 `validation_failed` with `fields` keyed by dotted request path (`name`, `url`, `events`, `envs`, `envs.N`, `active`, `status`, `limit`, `cursor`, `_form`) and the message `Could not save the webhook.` unless stated; 404 `not_found` `No such webhook.` / `No such delivery.`; 403 `forbidden` for every non-owner; 429 `rate_limited` on the test route.
- **Logging (§7.5):** a delivery log line names the delivery id, the subscription id, the event, the attempt, the status code or the error class, and the duration — **never** the URL, the body, the secret, the signature or the response.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`; comment voice matches the surrounding code (short "why" docblocks).
- **Commits:** conventional prefix, imperative subject, a why-body; **no AI/Claude attribution or session trailers — ever.** Spec paragraphs amended in the same commit as the code they describe.

---

## File Structure

```
apps/api/src/webhooks/
  webhooks-core.module.ts       WebhookSubscription + WebhookDelivery + Project + Environment models (forFeature), SecretBox,
                                Clock, WebhookWakeup, WebhooksOutbox, DnsResolver, WebhookHttpClient, WebhookDeliverer,
                                DeliveryRunner, LeaderLease, WebhookWorker; exports what producers and the API module need
  webhooks.module.ts            WebhooksController, WebhooksService, WebhookTestRateLimitGuard; imports Auth/Keys/Projects/Core
  schemas/webhook-subscription.schema.ts   §3.1 row; index (projectId, createdAt)
  schemas/webhook-delivery.schema.ts       §3.2 row, string _id; indexes (status,nextAttemptAt), (subscriptionId,_id),
                                           (subscriptionId,status,_id), (createdAt) TTL 2592000
  secret-box.ts                 SecretBox.seal(plain, aad) → 'v1.…', open(sealed, aad); SecretBoxError
  events.ts                     SUBSCRIBABLE_EVENTS, PING_EVENT, WEBHOOK_EVENTS, WebhookEventType, per-type data types
  envelope.ts                   WebhookEnvelope, serialiseEnvelope() — key order fixed, no whitespace
  backoff.ts                    RETRY_DELAYS_MS, MAX_ATTEMPTS = 6, PING_MAX_ATTEMPTS = 1, nextAttemptAt()
  wakeup.ts                     WebhookWakeup.wake() / waitFor(ms) — the in-process nudge
  outbox.ts                     WebhooksOutbox.enqueue(session, input) → rows written; wake(); matchingSubscriptions()
  clock.ts                      Clock.now() — a provider so a suite can spy on it
  signing.ts                    signBody(secret, t, body) → hex; signatureHeader(secrets, t, body)
  verify-snippet.ts             VERIFY_SNIPPET — the §4.3 text, one string, served on every view and quoted in the README
  egress-guard.ts               checkWebhookUrl(), isBlockedAddress(), guardedLookup(), BlockedAddressError, sentences
  dns-resolver.ts               DnsResolver.lookup — node:dns by default, a spy target under test
  http-client.ts                WebhookHttpClient: one undici Agent (connections 8, connect.lookup guarded); send(); resolveForSave()
  truncate.ts                   readCapped(body, cap), truncateUtf8(bytes, max)
  deliverer.ts                  WebhookDeliverer.send({ url, headers, body }) → AttemptResult; the §6.4 sentences
  runner.ts                     DeliveryRunner.run(row) — §6.3 steps 1–7 and the §6.5 pause; used by the worker and the test route
  lease.ts                      LeaderLease.tryLead() / release() — SET NX PX + compare-and-PEXPIRE / compare-and-DEL in Lua
  worker.ts                     WebhookWorker: loop, wake(), runOnce(), claim(), start/stop on the lifecycle hooks
  inputs.ts                     zod bodies (create/patch), deliveries query, sentences, COULD_NOT_SAVE_WEBHOOK …
  views.ts / views.schema.ts    WebhookView, CreatedWebhookView, DeliveryView, DeliveryDetailView, DeliveryPage (+ nested shapes)
  webhooks.service.ts           list/create/get/patch/remove/rotate/test/deliveries/delivery/redeliver
  webhooks.controller.ts        the ten routes of §9, owner-only, session-only
  test-rate-limit.guard.ts      WebhookTestRateLimitGuard = RateLimitGuard.with(10/min per subscription)
apps/api/src/common/ulid.ts     ULID_PATTERN, newUlid(now?), isUlid()
apps/api/src/common/rate-limit.counter.ts   countHit(redis, key, windowMs) → { hits, resetInMs } — shared by the guard and the runner
apps/api/src/auth/guards/rate-limit.guard.ts   count() delegates to countHit
apps/api/src/db/redis.module.ts     quit in onApplicationShutdown, so the worker's onModuleDestroy still has Redis
apps/api/src/config/config.schema.ts   WEBHOOK_* variables, AppConfig.webhooks
apps/api/src/documents/publishing.service.ts   apply(): content.published/unpublished + schema.published rows in the transaction; wake after
apps/api/src/documents/documents.service.ts    remove() in a transaction with its content.deleted row; revive row in writeInSession
apps/api/src/sync/sync.service.ts              one content.deleted row per push; wake after announce
apps/api/src/environments/environments.service.ts   create() in a transaction with its environment.created row
apps/api/src/assets/assets.service.ts          upload step 7 / patch / remove in a session with their asset.* rows (file-storage plan's Task 3)
apps/api/src/{documents,sync,projects,assets}/*.module.ts   import WebhooksCoreModule
apps/api/src/openapi/{components.ts, parameters.ts, tags.ts}   webhook views, `webhook`/`deliveryId` params, `webhooks` tag
apps/api/src/app.module.ts      WebhooksCoreModule, WebhooksModule
apps/api/scripts/docs-app.ts    DOCS_ENV gains WEBHOOK_SECRET_KEY
apps/api/test/helpers/webhook-receiver.ts   startReceiver(): node:http on 127.0.0.1, records requests, answers what is queued
apps/api/test/helpers/factory.ts            seedWebhook(), webhooks() client, TestWebhook
apps/api/test/setup.ts          HARNESS_ENV + WEBHOOK_* defaults
apps/api/test/                  ulid.spec, secret-box.spec, signature.spec, egress-guard.spec, backoff.spec, truncate.spec,
                                outbox.spec, pause.spec, lease.spec, webhook-outbox.e2e-spec, webhook-delivery.e2e-spec,
                                webhooks.e2e-spec, webhook-egress.e2e-spec, webhook-security.e2e-spec;
                                config.spec, env-example.spec, migrate.spec, openapi.spec, views.e2e-spec (cases)
.env.example, turbo.json, README.md, scripts/{chart-check.sh, image-smoke.sh}, charts/quillet/{values.yaml, values.schema.json,
README.md, templates/{_helpers.tpl, NOTES.txt}}, apps/dashboard/e2e/api.env, docs/superpowers/specs/*.md
```

---

### Task 1: Data model, configuration, the secret box and the ULID

**Files:**
- Create: `apps/api/src/webhooks/{webhooks-core.module.ts, secret-box.ts}`, `apps/api/src/webhooks/schemas/{webhook-subscription.schema.ts, webhook-delivery.schema.ts}`, `apps/api/src/common/ulid.ts`
- Modify: `apps/api/src/config/config.schema.ts`, `apps/api/src/app.module.ts`, `.env.example`, `turbo.json`, `apps/api/test/setup.ts`, `apps/api/scripts/docs-app.ts`, `apps/api/test/migrate.spec.ts`, `apps/api/test/config.spec.ts`
- Test: `apps/api/test/{ulid.spec.ts, secret-box.spec.ts, config.spec.ts, env-example.spec.ts, migrate.spec.ts}`

**Interfaces:**
- Consumes: `ConfigError`, `CONFIG_VARIABLES`, `parseConfig` (config); `withTestApp`, `testMongoUri`, `testRedisUrl` (harness).
- Produces: `ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/`, `newUlid(now?: number): string`, `isUlid(value: unknown): value is string`; `SecretBox` (`seal(plain: string, aad: string): string`, `open(sealed: string, aad: string): string`), `SecretBoxError`; `WebhookConfig` on `AppConfig.webhooks` = `{ secretKey: Buffer; allowHttp: boolean; allowPrivateNetworks: boolean; timeoutMs: number; rateLimit: number; worker: boolean }`; `WebhookSubscription`/`WebhookSubscriptionDocument`, `SUBSCRIPTION_STATUSES = ['delivered', 'failed']`; `WebhookDelivery`/`WebhookDeliveryDocument`, `DELIVERY_STATUSES = ['pending', 'delivering', 'delivered', 'failed']`, `DeliveryStatus`, `DeliveryLogEntry = { at: Date; code: number | null; error: string | null; durationMs: number }`, `DeliveryPayload = { occurredAt: Date; data: unknown }`, `DELIVERY_TTL_SECONDS = 2592000`; `MAX_SUBSCRIPTIONS = 20`; `WebhooksCoreModule` (this task: the models and `SecretBox` only); `TEST_WEBHOOK_SECRET_KEY` (harness).

- [ ] **Step 1: Branch, and the failing unit tests**

```bash
cd ~/projects/Quillet/quillet-cms && git checkout main && git pull --ff-only && git checkout -b feat/webhooks-api
source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d
```

`apps/api/test/ulid.spec.ts`:
```ts
import { isUlid, newUlid, ULID_PATTERN } from '../src/common/ulid'

describe('ulid', () => {
  it('is 26 upper-case Crockford base32 characters', () => {
    for (let i = 0; i < 100; i++) {
      const id = newUlid()
      expect(id).toHaveLength(26)
      expect(id).toMatch(ULID_PATTERN)
      expect(id).toBe(id.toUpperCase())
    }
  })

  it('sorts by the millisecond it was made in, whatever the random half says', () => {
    // Two ids one millisecond apart, a thousand times: the later one always
    // sorts after the earlier one, which is what makes `_id` the listing keyset.
    const base = Date.parse('2026-09-12T09:14:05.000Z')
    for (let i = 0; i < 1000; i++) {
      const earlier = newUlid(base + i)
      const later = newUlid(base + i + 1)
      expect(earlier < later).toBe(true)
    }
  })

  it('carries the timestamp in its first ten characters', () => {
    // 2026-09-12T09:14:05.000Z is 1789204445000 ms, which is 01M2AEADT8 in
    // Crockford base32 — a vector, so a change to the alphabet cannot pass.
    expect(newUlid(1789204445000).slice(0, 10)).toBe('01M2AEADT8')
  })

  it('never repeats', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 10_000; i++) seen.add(newUlid(1))
    expect(seen.size).toBe(10_000)
  })

  it('recognises only its own grammar', () => {
    expect(isUlid(newUlid())).toBe(true)
    expect(isUlid('01J7QZ3M8T5V9X2K4N6P8R0S2T')).toBe(true)
    expect(isUlid('01j7qz3m8t5v9x2k4n6p8r0s2t')).toBe(false) // lower case
    expect(isUlid('01J7QZ3M8T5V9X2K4N6P8R0S2')).toBe(false) // 25
    expect(isUlid('01J7QZ3M8T5V9X2K4N6P8R0S2TI')).toBe(false) // 27, and I is not in the alphabet
    expect(isUlid('01J7QZ3M8T5V9X2K4N6P8R0S2L')).toBe(false) // L is not either
    expect(isUlid(null)).toBe(false)
    expect(isUlid(42)).toBe(false)
  })
})
```

`apps/api/test/secret-box.spec.ts`:
```ts
import { randomBytes } from 'node:crypto'
import { SecretBox, SecretBoxError } from '../src/webhooks/secret-box'

describe('SecretBox', () => {
  const key = randomBytes(32)
  const box = new SecretBox(key)
  const aad = '66f1c0b8a1b2c3d4e5f60718'

  it('refuses a key that is not 32 bytes', () => {
    expect(() => new SecretBox(randomBytes(16))).toThrow(/32 bytes/)
  })

  it('round-trips, and never produces the same ciphertext twice', () => {
    const secret = 'whsec_' + randomBytes(32).toString('base64url')
    const sealed = box.seal(secret, aad)
    expect(box.open(sealed, aad)).toBe(secret)
    expect(box.seal(secret, aad)).not.toBe(sealed) // a fresh IV every time
  })

  it('prefixes the key version, so a later key can re-encrypt rows under v2', () => {
    expect(box.seal('x', aad)).toMatch(/^v1\.[A-Za-z0-9+/]+=*$/)
    expect(() => box.open('v2.AAAA', aad)).toThrow(SecretBoxError)
    expect(() => box.open('not sealed at all', aad)).toThrow(SecretBoxError)
  })

  it('refuses a tampered ciphertext', () => {
    const sealed = box.seal('whsec_secret', aad)
    const bytes = Buffer.from(sealed.slice(3), 'base64')
    bytes[12] ^= 0x01 // the first byte of the ciphertext
    expect(() => box.open(`v1.${bytes.toString('base64')}`, aad)).toThrow(SecretBoxError)
  })

  it('refuses a ciphertext copied to another row', () => {
    // The subscription id is the additional authenticated data: the bytes are
    // intact, but they were sealed for a different row.
    const sealed = box.seal('whsec_secret', aad)
    expect(() => box.open(sealed, '000000000000000000000000')).toThrow(SecretBoxError)
  })

  it('refuses a ciphertext sealed under another key', () => {
    const sealed = new SecretBox(randomBytes(32)).seal('whsec_secret', aad)
    expect(() => box.open(sealed, aad)).toThrow(SecretBoxError)
  })
})
```

Add to `apps/api/test/config.spec.ts` — `valid` gains `WEBHOOK_SECRET_KEY: Buffer.alloc(32, 1).toString('base64')` (the existing tests keep passing because a required variable is now supplied), and these cases:
```ts
  it('requires the webhook secret key, and takes only 32 base64 bytes', () => {
    const { WEBHOOK_SECRET_KEY: _omitted, ...without } = valid
    expect(() => parseConfig(without)).toThrow(/WEBHOOK_SECRET_KEY/)
    expect(() => parseConfig({ ...valid, WEBHOOK_SECRET_KEY: 'short' })).toThrow(/WEBHOOK_SECRET_KEY/)
    expect(() =>
      parseConfig({ ...valid, WEBHOOK_SECRET_KEY: Buffer.alloc(31, 1).toString('base64') }),
    ).toThrow(/32 bytes/)
    // base64url spells 0xfb as `-_`, which standard base64 never does.
    expect(() =>
      parseConfig({ ...valid, WEBHOOK_SECRET_KEY: Buffer.alloc(32, 0xfb).toString('base64url') }),
    ).toThrow(/base64/)
    expect(parseConfig(valid).webhooks.secretKey).toEqual(Buffer.alloc(32, 1))
  })

  it('ships the webhook defaults: https only, no private networks, 10 s, 60 a minute, the loop on', () => {
    const { webhooks } = parseConfig(valid)
    expect(webhooks).toMatchObject({
      allowHttp: false,
      allowPrivateNetworks: false,
      timeoutMs: 10_000,
      rateLimit: 60,
      worker: true,
    })
  })

  it('reads the webhook switches as 0 or 1 and nothing else', () => {
    const on = parseConfig({
      ...valid,
      WEBHOOK_ALLOW_HTTP: '1',
      WEBHOOK_ALLOW_PRIVATE_NETWORKS: '1',
      WEBHOOK_WORKER: '0',
      WEBHOOK_TIMEOUT_MS: '1000',
      WEBHOOK_RATE_LIMIT: '2',
    })
    expect(on.webhooks).toMatchObject({
      allowHttp: true,
      allowPrivateNetworks: true,
      worker: false,
      timeoutMs: 1000,
      rateLimit: 2,
    })
    expect(() => parseConfig({ ...valid, WEBHOOK_ALLOW_HTTP: 'true' })).toThrow(/WEBHOOK_ALLOW_HTTP/)
    expect(() => parseConfig({ ...valid, WEBHOOK_TIMEOUT_MS: '0' })).toThrow(/WEBHOOK_TIMEOUT_MS/)
  })
```

Add to `apps/api/test/migrate.spec.ts`, inside `describe('the index migration')` after the idempotency test:
```ts
  /**
   * The one index with a clock in it. `syncIndexes` builds it like any other,
   * and the number is asserted because a TTL that drifted — to a day, to a
   * year — would be a retention policy nobody decided.
   */
  it('expires webhook deliveries after thirty days, and holds the worker and listing keysets', async () => {
    await syncEveryIndex(connection)
    const found = (await connection.collection('webhook_deliveries').indexes()) as {
      key: Record<string, number>
      expireAfterSeconds?: number
    }[]
    const ttl = found.find((index) => JSON.stringify(index.key) === JSON.stringify({ createdAt: 1 }))
    expect(ttl?.expireAfterSeconds).toBe(2_592_000)
    expect(sortedKeys(found.filter((index) => index.key._id !== 1 || Object.keys(index.key).length > 1).map((index) => index.key))).toEqual(
      sortedKeys([
        { createdAt: 1 },
        { status: 1, nextAttemptAt: 1 },
        { subscriptionId: 1, _id: 1 },
        { subscriptionId: 1, status: 1, _id: 1 },
      ]),
    )
    const subscriptions = await indexesOf('webhook_subscriptions')
    expect(sortedKeys(subscriptions)).toEqual(sortedKeys([{ projectId: 1, createdAt: 1 }]))
  })
```
And its `describe('the migration job boot')` `Object.assign(process.env, { … })` gains `WEBHOOK_SECRET_KEY: TEST_WEBHOOK_SECRET_KEY` (import it from `./setup`), and its `ENV` list gains `'WEBHOOK_SECRET_KEY'`.

- [ ] **Step 2: Run them to see them fail**

Run: `npm test -w apps/api -- ulid secret-box config migrate env-example`
Expected: FAIL — `Cannot find module '../src/common/ulid'`, `'../src/webhooks/secret-box'`; `config.spec` fails on `webhooks` being undefined; `env-example.spec` fails once Step 3 adds the variables and `.env.example` lags (it is fixed in the same step).

- [ ] **Step 3: The ULID and the secret box**

`apps/api/src/common/ulid.ts`:
```ts
import { randomBytes } from 'node:crypto'

/**
 * Crockford's base32: digits, then the letters with I, L, O and U left out.
 * Ascending in ASCII, which is what lets a string comparison order ids by time.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** The delivery id's grammar (§3.2). Upper-case only; the encoder never emits lower. */
export const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/

const TIME_CHARS = 10
const RANDOM_CHARS = 16
const RANDOM_BYTES = 10

/**
 * A ULID: 48 bits of millisecond timestamp, 80 bits of randomness, 26
 * characters of Crockford base32.
 *
 * Written here rather than taken from a package because it is thirty lines,
 * and because the one property that matters — the timestamp is the most
 * significant part, so ids sort by the moment they were made — is worth being
 * able to read. Not monotonic within a millisecond: two ids made in the same
 * one sort either way, and nothing here depends on that.
 */
export function newUlid(now: number = Date.now()): string {
  const chars = new Array<string>(TIME_CHARS + RANDOM_CHARS)
  let time = now
  for (let i = TIME_CHARS - 1; i >= 0; i--) {
    chars[i] = ALPHABET[time % 32]
    time = Math.floor(time / 32)
  }
  // Ten random bytes are 80 bits, which is 16 characters of 5 bits exactly.
  let random = BigInt(`0x${randomBytes(RANDOM_BYTES).toString('hex')}`)
  for (let i = TIME_CHARS + RANDOM_CHARS - 1; i >= TIME_CHARS; i--) {
    chars[i] = ALPHABET[Number(random & 31n)]
    random >>= 5n
  }
  return chars.join('')
}

/** Whether `value` is a string this module could have produced. */
export function isUlid(value: unknown): value is string {
  return typeof value === 'string' && ULID_PATTERN.test(value)
}
```

`apps/api/src/webhooks/secret-box.ts`:
```ts
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

/** The key version in front of every ciphertext. A rotation tool would write `v2`. */
const VERSION = 'v1'
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32

/** A ciphertext that will not open: tampered, sealed for another row, or under another key. */
export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SecretBoxError'
  }
}

/**
 * AES-256-GCM under `WEBHOOK_SECRET_KEY`, for the one secret the server has to
 * be able to read back (§2, §7.1).
 *
 * An API key's secret is hashed because the server only ever verifies it; a
 * webhook secret is what the server *signs with*, so it is encrypted and
 * decrypted on every delivery. The additional authenticated data is the
 * subscription id, so a ciphertext copied from one row to another fails to
 * open rather than quietly signing for the wrong endpoint.
 */
export class SecretBox {
  constructor(private readonly key: Buffer) {
    if (key.length !== KEY_BYTES) throw new Error(`SecretBox needs a ${KEY_BYTES}-byte key`)
  }

  seal(plain: string, aad: string): string {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(Buffer.from(aad, 'utf8'))
    const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return `${VERSION}.${Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString('base64')}`
  }

  open(sealed: string, aad: string): string {
    if (!sealed.startsWith(`${VERSION}.`)) throw new SecretBoxError('not a v1 ciphertext')
    const bytes = Buffer.from(sealed.slice(VERSION.length + 1), 'base64')
    if (bytes.length < IV_BYTES + TAG_BYTES) throw new SecretBoxError('ciphertext too short')
    const iv = bytes.subarray(0, IV_BYTES)
    const tag = bytes.subarray(bytes.length - TAG_BYTES)
    const ciphertext = bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES)
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv)
    decipher.setAAD(Buffer.from(aad, 'utf8'))
    decipher.setAuthTag(tag)
    try {
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    } catch {
      // Node says "Unsupported state or unable to authenticate data" for every
      // way the tag can fail to verify; one class for all of them.
      throw new SecretBoxError('the ciphertext did not authenticate')
    }
  }
}
```

- [ ] **Step 4: Configuration, `.env.example`, `turbo.json`, the harness**

`apps/api/src/config/config.schema.ts` — add after `SHUTDOWN_GRACE_MS_DEFAULT`:
```ts
/** How long one webhook attempt waits for the whole response (§6.3). */
export const WEBHOOK_TIMEOUT_MS_DEFAULT = 10_000

/** Deliveries per minute per subscription before the rest wait (§7.3). */
export const WEBHOOK_RATE_LIMIT_DEFAULT = 60

/**
 * A switch spelled `0` or `1` and nothing else: `true`, `yes` and `on` are
 * refused, because a variable that accepted several spellings of "on" would
 * one day accept a misspelling of "off".
 */
const flag = (fallback: '0' | '1') =>
  z
    .enum(['0', '1'], 'must be 0 or 1')
    .default(fallback)
    .transform((value) => value === '1')

/** Exactly 32 bytes of standard base64, the shape `openssl rand -base64 32` writes. */
const base64Key32 = z
  .string('required: 32 bytes, base64 (openssl rand -base64 32)')
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'must be standard base64 (openssl rand -base64 32)')
  .refine((value) => Buffer.from(value, 'base64').length === 32, 'must decode to exactly 32 bytes')
```
and these entries at the end of `schema` (after `DASHBOARD_DIST` and whatever the file-storage plan added):
```ts
  // Encrypts every subscription's secret at rest (§7.1). Required: a
  // deployment that could mint subscriptions it cannot sign for is worse than
  // one that refuses to start. Losing it means a rotate per subscription.
  WEBHOOK_SECRET_KEY: base64Key32,
  // `1` accepts `http://` webhook URLs. Local development and the suites; never
  // production. A separate switch from the private-network one because they
  // are separate decisions (§7.2).
  WEBHOOK_ALLOW_HTTP: flag('0'),
  // `1` lets a webhook reach private, loopback and link-local addresses — a
  // consumer in the same cluster, and the suites' receiver on 127.0.0.1.
  WEBHOOK_ALLOW_PRIVATE_NETWORKS: flag('0'),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(WEBHOOK_TIMEOUT_MS_DEFAULT),
  WEBHOOK_RATE_LIMIT: z.coerce.number().int().positive().default(WEBHOOK_RATE_LIMIT_DEFAULT),
  // `0` keeps this process from running the delivery loop: the e2e suites,
  // which drive delivery by hand, and a future dedicated worker deployment.
  WEBHOOK_WORKER: flag('1'),
```
`AppConfig` gains:
```ts
  webhooks: WebhookConfig
```
with, above it:
```ts
/** The webhook slice's settings, decoded once (§8). */
export type WebhookConfig = {
  /** The 32 raw bytes, not the base64: what `SecretBox` takes. */
  secretKey: Buffer
  allowHttp: boolean
  allowPrivateNetworks: boolean
  timeoutMs: number
  rateLimit: number
  worker: boolean
}
```
and `parseConfig` returns, after `dashboardDist` (and the file-storage plan's `assets`):
```ts
    webhooks: {
      secretKey: Buffer.from(v.WEBHOOK_SECRET_KEY, 'base64'),
      allowHttp: v.WEBHOOK_ALLOW_HTTP,
      allowPrivateNetworks: v.WEBHOOK_ALLOW_PRIVATE_NETWORKS,
      timeoutMs: v.WEBHOOK_TIMEOUT_MS,
      rateLimit: v.WEBHOOK_RATE_LIMIT,
      worker: v.WEBHOOK_WORKER,
    },
```
(If the file-storage plan already introduced a `0`/`1` flag helper in this file, use it and do not define a second.)

`.env.example` — append (every comment block is what `env-example.spec` reads, and the value is what a copied file boots with):
```
# Encrypts every webhook's secret at rest. Required: the API refuses to start
# without it. Exactly 32 bytes, base64 — `openssl rand -base64 32` — and not
# this one, which is thirty-two zero bytes. Losing it means every webhook has
# to be rotated: the server can no longer sign for them.
WEBHOOK_SECRET_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=

# 1 accepts http:// webhook URLs. For local development and the test suites;
# never in production, where a webhook is https:// only.
WEBHOOK_ALLOW_HTTP=0

# 1 lets a webhook reach private, loopback and link-local addresses — for a
# consumer that lives in the same cluster as the API, and for the suites. Off,
# a URL at 10.0.0.1 or a hostname that resolves there is refused at the form
# and again at the socket.
WEBHOOK_ALLOW_PRIVATE_NETWORKS=0

# How long one delivery attempt waits for the whole response, in milliseconds.
WEBHOOK_TIMEOUT_MS=10000

# Deliveries per minute per webhook; the rest wait for the next minute.
WEBHOOK_RATE_LIMIT=60

# 0 keeps this process from running the delivery loop. Every API replica runs
# it by default and a Redis lease picks one to poll; a dedicated worker
# deployment would set 0 on the API pods.
WEBHOOK_WORKER=1
```

`turbo.json` — `globalPassThroughEnv` gains, before `"TEST_REDIS_URL"`: `"WEBHOOK_SECRET_KEY", "WEBHOOK_ALLOW_HTTP", "WEBHOOK_ALLOW_PRIVATE_NETWORKS", "WEBHOOK_TIMEOUT_MS", "WEBHOOK_RATE_LIMIT", "WEBHOOK_WORKER"`.

`apps/api/test/setup.ts` — export a fixed key and boot every suite with it:
```ts
/**
 * The key every suite encrypts webhook secrets under. Fixed and committed on
 * purpose: nothing sealed under it outlives a test database, and a random one
 * would make a row seeded by one boot unreadable to the next.
 */
export const TEST_WEBHOOK_SECRET_KEY = Buffer.alloc(32, 7).toString('base64')
```
`HARNESS_ENV` gains `'WEBHOOK_SECRET_KEY', 'WEBHOOK_ALLOW_HTTP', 'WEBHOOK_ALLOW_PRIVATE_NETWORKS', 'WEBHOOK_TIMEOUT_MS', 'WEBHOOK_RATE_LIMIT', 'WEBHOOK_WORKER'`, and the `Object.assign(process.env, { … })` defaults gain:
```ts
        WEBHOOK_SECRET_KEY: TEST_WEBHOOK_SECRET_KEY,
        // The receiver every suite talks to is `http://127.0.0.1:<port>`, which
        // production refuses twice over. Only the egress and https suites boot
        // without these, and they say so.
        WEBHOOK_ALLOW_HTTP: '1',
        WEBHOOK_ALLOW_PRIVATE_NETWORKS: '1',
        // The loop stays off: a suite that wants a delivery calls `runOnce()`.
        WEBHOOK_WORKER: '0',
```

`apps/api/scripts/docs-app.ts` — `DOCS_ENV` gains `WEBHOOK_SECRET_KEY: Buffer.alloc(32).toString('base64')` (the generator boots `AppModule`, and `ConfigModule` parses the environment on the way).

- [ ] **Step 5: The two models and the core module**

`apps/api/src/webhooks/schemas/webhook-subscription.schema.ts`:
```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Types, type HydratedDocument } from 'mongoose'
import { SUBSCRIBABLE_EVENTS, type SubscribableEvent } from '../events'

/** The outcome of the most recent attempt on any delivery of the subscription. */
export const SUBSCRIPTION_STATUSES = ['delivered', 'failed'] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]

/** How many subscriptions one project may hold (§3.1, §9.2). */
export const MAX_SUBSCRIPTIONS = 20

/**
 * One endpoint an owner asked to be told about a project's events (§3.1).
 *
 * The secret is here *encrypted*, not hashed, because the server signs with it
 * on every delivery — see `SecretBox`. Nothing reaches a view by spreading this
 * class; `WebhookView` is built field by field.
 */
@Schema({ collection: 'webhook_subscriptions', timestamps: true })
export class WebhookSubscription {
  @Prop({ type: Types.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ required: true })
  name!: string

  /** As typed, after `new URL` — at most 2048 characters, validated by the egress guard. */
  @Prop({ required: true })
  url!: string

  // `enum` on the array: a type no release ever defined cannot be written even
  // by something that bypasses the controller.
  @Prop({ type: [String], required: true, enum: SUBSCRIBABLE_EVENTS })
  events!: SubscribableEvent[]

  /** Environment ids, or `null` for every environment in the project. */
  @Prop({ type: [Types.ObjectId], default: null })
  envIds!: Types.ObjectId[] | null

  /** `false` stops new rows being written; set by the owner or by the pause. */
  @Prop({ default: true })
  active!: boolean

  /** Non-null only for the worker's pause (§6.5); an owner turning it off leaves them null. */
  @Prop({ type: Date, default: null })
  pausedAt!: Date | null

  @Prop({ type: String, default: null })
  pausedReason!: string | null

  /** `v1.<base64>` — see `SecretBox`. */
  @Prop({ required: true })
  secretEnc!: string

  /** The secret before the last rotate, signing alongside for 24 hours (§4.3). */
  @Prop({ type: String, default: null })
  previousSecretEnc!: string | null

  @Prop({ type: Date, default: null })
  previousSecretExpiresAt!: Date | null

  /** Failed attempts since the last 2xx, across deliveries. Twenty is the pause. */
  @Prop({ type: Number, default: 0 })
  consecutiveFailures!: number

  @Prop({ type: Date, default: null })
  lastDeliveryAt!: Date | null

  @Prop({ type: String, default: null, enum: [...SUBSCRIPTION_STATUSES, null] })
  lastStatus!: SubscriptionStatus | null

  @Prop({ type: Number, default: null })
  lastCode!: number | null

  /** `user:<userId>`, as `Document.createdBy`; the routes are session-only. */
  @Prop({ required: true })
  createdBy!: string

  /** Added by `timestamps: true`; declared so callers can see they exist. */
  createdAt!: Date
  updatedAt!: Date
}

export type WebhookSubscriptionDocument = HydratedDocument<WebhookSubscription>
export const WebhookSubscriptionSchema = SchemaFactory.createForClass(WebhookSubscription)

// The listing, oldest first; also what the outbox reads a project's subscriptions by.
WebhookSubscriptionSchema.index({ projectId: 1, createdAt: 1 })
```

`apps/api/src/webhooks/schemas/webhook-delivery.schema.ts`:
```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Types, type HydratedDocument } from 'mongoose'
import { WEBHOOK_EVENTS, type WebhookEventType } from '../events'

export const DELIVERY_STATUSES = ['pending', 'delivering', 'delivered', 'failed'] as const
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]

/** Thirty days, after which Mongo removes the row on its own (§3.2). A constant, not a knob. */
export const DELIVERY_TTL_SECONDS = 30 * 24 * 60 * 60

/** `occurredAt` and `data` exactly as they will be sent; `attempt` is added at send time. */
export type DeliveryPayload = { occurredAt: Date; data: unknown }

/** One attempt, as the sheet shows it. */
export type DeliveryLogEntry = { at: Date; code: number | null; error: string | null; durationMs: number }

/**
 * The outbox and the log in one collection (§3.2): a row is written `pending`
 * inside the transaction that made the change, and stays as the record of
 * what happened to it until the TTL takes it.
 *
 * `_id` is a ULID string rather than an ObjectId: it is the envelope's `id`,
 * time-ordered so the listing's keyset is the id alone.
 */
@Schema({ collection: 'webhook_deliveries', timestamps: false, minimize: false })
export class WebhookDelivery {
  @Prop({ type: String, required: true })
  _id!: string

  @Prop({ type: Types.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ type: Types.ObjectId, required: true })
  subscriptionId!: Types.ObjectId

  @Prop({ type: String, required: true, enum: WEBHOOK_EVENTS })
  event!: WebhookEventType

  /** `null` for a project-wide event — assets, and `ping`. */
  @Prop({ type: Types.ObjectId, default: null })
  envId!: Types.ObjectId | null

  @Prop({ type: Object, required: true })
  payload!: DeliveryPayload

  @Prop({ type: String, required: true, enum: DELIVERY_STATUSES })
  status!: DeliveryStatus

  /** How many attempts have been *claimed*: a crashed worker has spent one. */
  @Prop({ type: Number, default: 0 })
  attempts!: number

  @Prop({ type: Number, required: true })
  maxAttempts!: number

  /** When the worker may next claim it; `null` once terminal. */
  @Prop({ type: Date, default: null })
  nextAttemptAt!: Date | null

  /** Set on claim to `now + 60 s`; a `delivering` row past it is a crashed worker's. */
  @Prop({ type: Date, default: null })
  lockedUntil!: Date | null

  @Prop({ type: Number, default: null })
  lastCode!: number | null

  /** One sentence for a person (§6.4). */
  @Prop({ type: String, default: null })
  lastError!: string | null

  @Prop({ type: Date, default: null })
  lastAttemptAt!: Date | null

  /** The first 4 KB of the last response body, or `null`. */
  @Prop({ type: String, default: null })
  response!: string | null

  @Prop({ type: [Object], default: [] })
  log!: DeliveryLogEntry[]

  /** The delivery this one re-sends (§9.6), or `null`. */
  @Prop({ type: String, default: null })
  redeliveredFrom!: string | null

  /** Written explicitly (no `timestamps`): the TTL index counts from it. */
  @Prop({ type: Date, required: true })
  createdAt!: Date

  @Prop({ type: Date, default: null })
  completedAt!: Date | null
}

export type WebhookDeliveryDocument = HydratedDocument<WebhookDelivery>
export const WebhookDeliverySchema = SchemaFactory.createForClass(WebhookDelivery)

// The worker's claim: what is due, and what a crashed worker left locked.
WebhookDeliverySchema.index({ status: 1, nextAttemptAt: 1 })
// The listing's keyset, newest first by walking the ULID descending.
WebhookDeliverySchema.index({ subscriptionId: 1, _id: 1 })
// The filtered listing.
WebhookDeliverySchema.index({ subscriptionId: 1, status: 1, _id: 1 })
// Thirty days. A pending row cannot reach it: the whole retry schedule is under
// sixteen hours, so the TTL only ever removes finished rows.
WebhookDeliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: DELIVERY_TTL_SECONDS })
```

`apps/api/src/webhooks/events.ts` is written in Task 2; for this task create it with only the two constants the schemas import, and Task 2 completes it:
```ts
export const SUBSCRIBABLE_EVENTS = [
  'content.published',
  'content.unpublished',
  'content.deleted',
  'schema.published',
  'asset.created',
  'asset.updated',
  'asset.deleted',
  'environment.created',
  'environment.deleted',
] as const
export type SubscribableEvent = (typeof SUBSCRIBABLE_EVENTS)[number]

/** Only ever sent by the test route; not subscribable. */
export const PING_EVENT = 'ping'
export const WEBHOOK_EVENTS = [...SUBSCRIBABLE_EVENTS, PING_EVENT] as const
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number]
```

`apps/api/src/webhooks/webhooks-core.module.ts` (this task's shape; Tasks 2–4 add providers):
```ts
import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { ConfigService } from '../config/config.module'
import { Environment, EnvironmentSchema } from '../environments/schemas/environment.schema'
import { Project, ProjectSchema } from '../projects/schemas/project.schema'
import { WebhookDelivery, WebhookDeliverySchema, type WebhookDeliveryDocument } from './schemas/webhook-delivery.schema'
import {
  WebhookSubscription,
  WebhookSubscriptionSchema,
  type WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { SecretBox } from './secret-box'

/**
 * The half of webhooks that producers and the worker need, with no project
 * routing in it.
 *
 * It deliberately imports no feature module: `ProjectsModule` has to raise
 * `environment.created`, `DocumentsModule` and `SyncModule` the content
 * events, `AssetsModule` the asset ones — and every one of them importing a
 * module that imported `ProjectsModule` back would be a cycle. The `Project`
 * and `Environment` models are registered again here for the same reason:
 * the envelope needs a slug and a key, and `forFeature` on a schema already
 * compiled elsewhere shares the model rather than making a second one.
 * `WebhooksModule` is the other half: the controller behind `ProjectRoleGuard`.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: WebhookSubscription.name, schema: WebhookSubscriptionSchema },
      { name: WebhookDelivery.name, schema: WebhookDeliverySchema },
      { name: Project.name, schema: ProjectSchema },
      { name: Environment.name, schema: EnvironmentSchema },
    ]),
  ],
  providers: [
    {
      provide: SecretBox,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new SecretBox(config.get().webhooks.secretKey),
    },
  ],
  exports: [SecretBox, MongooseModule],
})
export class WebhooksCoreModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(WebhookSubscription.name)
    private readonly subscriptions: Model<WebhookSubscriptionDocument>,
    @InjectModel(WebhookDelivery.name) private readonly deliveries: Model<WebhookDeliveryDocument>,
  ) {}

  async onApplicationBootstrap() {
    // Waited for, as every other module does: the worker's claim query and the
    // listing's keyset are these indexes, and the TTL is the retention policy.
    await Promise.all([this.subscriptions.init(), this.deliveries.init()])
  }
}
```

`apps/api/src/app.module.ts` — import `WebhooksCoreModule` after `SyncModule` (and after `AssetsModule`, which the file-storage plan placed before `DeliveryModule`); `WebhooksModule` joins it in Task 5.

- [ ] **Step 6: Run, lint, commit**

Run: `npm test -w apps/api && npm run lint`
Expected: green — `ulid.spec` 5, `secret-box.spec` 6, the three new `config.spec` cases, `env-example.spec` (both directions and turbo), `migrate.spec` with the TTL case; every other suite boots with the new required variable because the harness supplies it.

```bash
git add apps/api .env.example turbo.json
git commit -m "feat(api): webhook subscriptions and deliveries — models, config, secret box, ulid

A subscription keeps its secret encrypted under a required deployment key
rather than hashed, because the server signs with it; a delivery is the
outbox row and the log in one, keyed by a ULID so the listing's keyset is
the id alone and the TTL index takes it after thirty days. The harness
boots every suite with a fixed test key, so a required variable is not a
hundred failing boots."
```

---

### Task 2: Events, envelope, the outbox and every producer

**Files:**
- Create: `apps/api/src/webhooks/{envelope.ts, backoff.ts, wakeup.ts, outbox.ts, clock.ts}`, `apps/api/test/{backoff.spec.ts, outbox.spec.ts, webhook-outbox.e2e-spec.ts}`
- Modify: `apps/api/src/webhooks/{events.ts, webhooks-core.module.ts}`, `apps/api/src/documents/{publishing.service.ts, documents.service.ts, documents.module.ts}`, `apps/api/src/sync/{sync.service.ts, sync.module.ts}`, `apps/api/src/environments/environments.service.ts`, `apps/api/src/projects/projects.module.ts`, `apps/api/src/assets/{assets.service.ts, assets.module.ts}` (file-storage plan's Task 1 and Task 3), `apps/api/test/helpers/factory.ts`
- Test: `backoff.spec.ts`, `outbox.spec.ts`, `webhook-outbox.e2e-spec.ts`, and every existing content suite (they keep passing)

**Interfaces:**
- Consumes: `WebhookSubscription`/`WebhookDelivery` models, `SecretBox`, `newUlid` (Task 1); `PublishingService.apply`, `DocumentsService.{remove, removeInSession, writeInSession, upsert}`, `SyncService.{bulk, applyBatch, announce, applyDeletion}`, `EnvironmentsService.create`; `AssetsService.{upload, patch, remove}` and `AssetContext` as introduced by the file-storage plan's Task 3, `AssetsModule` as introduced by its Task 1.
- Produces: `events.ts` — `WebhookEventData` (the per-type `data` shapes), `ContentItem = { key: string; locale: string; version: number }`, `DeletedItem = { key: string; locale: string; wasPublished: boolean }`; `WebhookEnvelope`, `serialiseEnvelope(envelope): string`; `RETRY_DELAYS_MS`, `MAX_ATTEMPTS = 6`, `PING_MAX_ATTEMPTS = 1`, `nextAttemptAt(attemptsMade, maxAttempts, failedAt): Date | null`; `WebhookWakeup` (`wake(): void`, `waitFor(ms): Promise<void>`); `Clock` (`now(): Date`); `EnqueueInput = { projectId: Types.ObjectId; envId: Types.ObjectId | null; type: SubscribableEvent; occurredAt: Date; data: unknown }`, `WebhooksOutbox.enqueue(session: ClientSession, input): Promise<number>`, `WebhooksOutbox.wake()`, `matchingSubscriptions(subscriptions, type, envId)`; `DocumentsService.removeInSession` now answers `RemoveOutcome = { deleted: boolean; wasPublished: boolean; at: Date }`; factory `seedWebhook(app, options): Promise<TestWebhook>` and `TestWebhook = { id: string; secret: string; url: string }`.

- [ ] **Step 1: Failing unit tests**

`apps/api/test/backoff.spec.ts`:
```ts
import { MAX_ATTEMPTS, nextAttemptAt, PING_MAX_ATTEMPTS, RETRY_DELAYS_MS } from '../src/webhooks/backoff'

describe('the retry schedule', () => {
  const failedAt = new Date('2026-09-12T09:14:05.000Z')
  const at = (ms: number) => new Date(failedAt.getTime() + ms)

  it('is 1 m, 5 m, 30 m, 2 h and 12 h after each failure, then nothing', () => {
    expect(RETRY_DELAYS_MS).toEqual([60_000, 300_000, 1_800_000, 7_200_000, 43_200_000])
    expect(nextAttemptAt(1, MAX_ATTEMPTS, failedAt)).toEqual(at(60_000))
    expect(nextAttemptAt(2, MAX_ATTEMPTS, failedAt)).toEqual(at(300_000))
    expect(nextAttemptAt(3, MAX_ATTEMPTS, failedAt)).toEqual(at(1_800_000))
    expect(nextAttemptAt(4, MAX_ATTEMPTS, failedAt)).toEqual(at(7_200_000))
    expect(nextAttemptAt(5, MAX_ATTEMPTS, failedAt)).toEqual(at(43_200_000))
    expect(nextAttemptAt(6, MAX_ATTEMPTS, failedAt)).toBeNull()
  })

  // Corrected to 14 h 36 m in spec §6.4 (Task 2).
  it('adds up to fifteen hours and thirty-six minutes end to end', () => {
    expect(RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0)).toBe(15 * 3_600_000 + 36 * 60_000)
  })

  it('gives a ping one attempt and no schedule', () => {
    expect(PING_MAX_ATTEMPTS).toBe(1)
    expect(nextAttemptAt(1, PING_MAX_ATTEMPTS, failedAt)).toBeNull()
  })
})
```

`apps/api/test/outbox.spec.ts`:
```ts
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { WebhooksOutbox, matchingSubscriptions } from '../src/webhooks/outbox'
import { WebhookDelivery, type WebhookDeliveryDocument } from '../src/webhooks/schemas/webhook-delivery.schema'
import { SecretBox } from '../src/webhooks/secret-box'
import { seedWebhook } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** The subset of a subscription the matcher reads. */
const sub = (events: string[], envIds: string[] | null, active = true) => ({
  _id: new Types.ObjectId(),
  events,
  envIds: envIds === null ? null : envIds.map((id) => new Types.ObjectId(id)),
  active,
})

describe('matchingSubscriptions', () => {
  const main = new Types.ObjectId().toString()
  const staging = new Types.ObjectId().toString()

  it('matches on the event, and on the environment when the subscription filters', () => {
    const all = sub(['content.published'], null)
    const mainOnly = sub(['content.published'], [main])
    const stagingOnly = sub(['content.published'], [staging])
    const other = sub(['content.deleted'], null)
    const off = sub(['content.published'], null, false)
    const matched = matchingSubscriptions([all, mainOnly, stagingOnly, other, off], 'content.published', new Types.ObjectId(main))
    expect(matched.map((s) => s._id)).toEqual([all._id, mainOnly._id])
  })

  it('sends a project-wide event to every subscription that lists it, whatever its filter', () => {
    const mainOnly = sub(['asset.created'], [main])
    const none = sub(['asset.created'], null)
    const other = sub(['content.published'], [main])
    const matched = matchingSubscriptions([mainOnly, none, other], 'asset.created', null)
    expect(matched.map((s) => s._id)).toEqual([mainOnly._id, none._id])
  })
})

describe('WebhooksOutbox', () => {
  let harness: TestApp
  let outbox: WebhooksOutbox
  let deliveries: Model<WebhookDeliveryDocument>

  beforeAll(async () => {
    harness = await withTestApp()
    outbox = harness.app.get(WebhooksOutbox)
    deliveries = harness.app.get(getModelToken(WebhookDelivery.name))
    expect(harness.app.get(SecretBox)).toBeInstanceOf(SecretBox)
  })
  afterAll(async () => {
    await harness?.close()
  })

  it('writes one pending row per matching subscription, inside the caller’s session, and none otherwise', async () => {
    const projectId = new Types.ObjectId()
    const envId = new Types.ObjectId()
    const occurredAt = new Date('2026-09-12T09:14:05.000Z')
    // Twenty subscriptions is the cap, and therefore the whole fan-out.
    for (let i = 0; i < 20; i++) {
      await seedWebhook(harness.app, { projectId, events: ['content.published'], envIds: i % 2 ? [envId] : null })
    }
    await seedWebhook(harness.app, { projectId, events: ['content.published'], envIds: [new Types.ObjectId()] })
    await seedWebhook(harness.app, { projectId, events: ['content.deleted'], envIds: null })
    await seedWebhook(harness.app, { projectId, events: ['content.published'], envIds: null, active: false })

    const connection = deliveries.db
    const session = await connection.startSession()
    let written = 0
    try {
      await session.withTransaction(async () => {
        written = await outbox.enqueue(session, {
          projectId,
          envId,
          type: 'content.published',
          occurredAt,
          data: { items: [{ key: 'landing/hero', locale: 'en', version: 7 }] },
        })
      })
    } finally {
      await session.endSession()
    }
    expect(written).toBe(20)

    const rows = await deliveries.find({ projectId }).lean().exec()
    expect(rows).toHaveLength(20)
    for (const row of rows) {
      expect(row).toMatchObject({
        event: 'content.published',
        status: 'pending',
        attempts: 0,
        maxAttempts: 6,
        nextAttemptAt: occurredAt,
        createdAt: occurredAt,
        lockedUntil: null,
        redeliveredFrom: null,
        payload: { occurredAt, data: { items: [{ key: 'landing/hero', locale: 'en', version: 7 }] } },
      })
      expect(row._id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    }

    // No match, no write: the same project, an event nobody listed.
    const session2 = await connection.startSession()
    try {
      await session2.withTransaction(async () => {
        written = await outbox.enqueue(session2, { projectId, envId, type: 'schema.published', occurredAt, data: { items: [] } })
      })
    } finally {
      await session2.endSession()
    }
    expect(written).toBe(0)
    expect(await deliveries.countDocuments({ projectId })).toBe(20)
  })

  it('writes nothing when the transaction aborts', async () => {
    const projectId = new Types.ObjectId()
    await seedWebhook(harness.app, { projectId, events: ['content.published'], envIds: null })
    const session = await deliveries.db.startSession()
    await expect(
      session.withTransaction(async () => {
        await outbox.enqueue(session, { projectId, envId: null, type: 'content.published', occurredAt: new Date(), data: { items: [] } })
        throw new Error('the publish was refused')
      }),
    ).rejects.toThrow('the publish was refused')
    await session.endSession()
    expect(await deliveries.countDocuments({ projectId })).toBe(0)
  })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm test -w apps/api -- backoff outbox`
Expected: FAIL — `Cannot find module '../src/webhooks/backoff'`, `'../src/webhooks/outbox'`, and `seedWebhook` is not exported by the factory.

- [ ] **Step 3: Events, envelope, backoff, wake-up, clock, outbox**

`apps/api/src/webhooks/events.ts` — complete the Task 1 file:
```ts
/**
 * The catalogue (§4.2). The order here is the order the 422 sentence lists
 * them in and the order the dashboard draws them, so it is not alphabetical.
 */
export const SUBSCRIBABLE_EVENTS = [
  'content.published',
  'content.unpublished',
  'content.deleted',
  'schema.published',
  'asset.created',
  'asset.updated',
  'asset.deleted',
  'environment.created',
  // Reserved: no route deletes an environment today. Subscribable now, raised
  // by slice 6 when the route exists.
  'environment.deleted',
] as const
export type SubscribableEvent = (typeof SUBSCRIBABLE_EVENTS)[number]

/** Only ever sent by the test route (§9.5); not subscribable. */
export const PING_EVENT = 'ping'
export const WEBHOOK_EVENTS = [...SUBSCRIBABLE_EVENTS, PING_EVENT] as const
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number]

/** One document of a publish or unpublish batch: `version` is what is (or was) served. */
export type ContentItem = { key: string; locale: string; version: number | null }

/** One deleted document: `wasPublished` lets a consumer skip a draft that was never live. */
export type DeletedItem = { key: string; locale: string; wasPublished: boolean }

/**
 * The `data` of each type. Identifiers only — never a body, a title, a tag or
 * a setting (§2): the worst a wrong URL can leak is that a key called
 * `landing/hero` was published to `main`.
 */
export type WebhookEventData = {
  'content.published': { items: ContentItem[] }
  'content.unpublished': { items: ContentItem[] }
  'content.deleted': { items: DeletedItem[] }
  /** An unpublished schema has `version: null`. */
  'schema.published': { items: { name: string; version: number | null }[] }
  'asset.created': { asset: { id: string; mime: string; size: number } }
  'asset.updated': { asset: { id: string }; changed: ('name' | 'alt')[] }
  'asset.deleted': { asset: { id: string } }
  'environment.created': { environment: { key: string; name: string } }
  'environment.deleted': { environment: { key: string } }
  ping: { subscription: { id: string; name: string }; message: 'Hello from Quillet.' }
}

export const PING_MESSAGE = 'Hello from Quillet.'
```

`apps/api/src/webhooks/envelope.ts`:
```ts
import type { WebhookEventType } from './events'

/** Every delivery is one of these (§4.1); only `type` and `data` vary. */
export type WebhookEnvelope = {
  id: string
  type: WebhookEventType
  project: string
  env: string | null
  occurredAt: string
  attempt: number
  data: unknown
}

/**
 * The bytes on the wire, and the bytes that are signed.
 *
 * Built from an object literal in the documented key order and serialised
 * with no whitespace, once per attempt: the signature is over exactly this
 * string, so anything that re-serialised it — a logger, a proxy — would be
 * signing something else.
 */
export function serialiseEnvelope(envelope: WebhookEnvelope): string {
  return JSON.stringify({
    id: envelope.id,
    type: envelope.type,
    project: envelope.project,
    env: envelope.env,
    occurredAt: envelope.occurredAt,
    attempt: envelope.attempt,
    data: envelope.data,
  })
}
```

`apps/api/src/webhooks/backoff.ts`:
```ts
/**
 * Fixed delays after each failed attempt (§6.4): 1 m, 5 m, 30 m, 2 h, 12 h.
 *
 * Fixed rather than jittered because the fan-out is small and the schedule is
 * something an owner can read in the sheet; constants rather than
 * configuration because nothing in the README should invite a deployment to
 * retry for a week.
 */
export const RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000, 7_200_000, 43_200_000] as const

/** Six attempts for every event but `ping`, which gets one. */
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1
export const PING_MAX_ATTEMPTS = 1

/**
 * When the next attempt may be claimed, given how many have been made — or
 * `null` when the one that just failed was the last.
 */
export function nextAttemptAt(attemptsMade: number, maxAttempts: number, failedAt: Date): Date | null {
  if (attemptsMade >= maxAttempts) return null
  const delay = RETRY_DELAYS_MS[attemptsMade - 1]
  if (delay === undefined) return null
  return new Date(failedAt.getTime() + delay)
}
```

`apps/api/src/webhooks/wakeup.ts`:
```ts
import { Injectable } from '@nestjs/common'

/**
 * The in-process nudge (§5, §6.1).
 *
 * Not an event on the emitter: there is exactly one consumer and it is in the
 * same module. A producer calls `wake()` after its commit; the loop's
 * `waitFor(ms)` resolves at once if a wake arrived since it last looked, and
 * otherwise when one arrives or `ms` passes, whichever is first.
 */
@Injectable()
export class WebhookWakeup {
  private pending = false
  private waiters: (() => void)[] = []

  wake(): void {
    this.pending = true
    for (const waiter of this.waiters.splice(0)) waiter()
  }

  waitFor(ms: number): Promise<void> {
    if (this.pending) {
      this.pending = false
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      let timer: NodeJS.Timeout | undefined
      const done = (): void => {
        if (timer) clearTimeout(timer)
        this.waiters = this.waiters.filter((waiter) => waiter !== done)
        this.pending = false
        resolve()
      }
      timer = setTimeout(done, ms)
      // The loop's own sleep must not keep a process alive that has nothing
      // else to do — jest reports that as a leaked handle.
      timer.unref()
      this.waiters.push(done)
    })
  }
}
```

`apps/api/src/webhooks/clock.ts`:
```ts
import { Injectable } from '@nestjs/common'

/**
 * The worker's clock, as a provider.
 *
 * Every "now" in the delivery path — the claim, the lock, the schedule, the
 * signature's `t`, the rotate window — reads this rather than `Date`, so a
 * suite can `jest.spyOn(clock, 'now')` and walk through sixteen hours of
 * backoff in a few hundred milliseconds without faking Node's timers, which
 * the Mongo driver's own would fight.
 */
@Injectable()
export class Clock {
  now(): Date {
    return new Date()
  }
}
```

`apps/api/src/webhooks/outbox.ts`:
```ts
import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { ClientSession, Model, Types } from 'mongoose'
import { newUlid } from '../common/ulid'
import { MAX_ATTEMPTS } from './backoff'
import type { SubscribableEvent } from './events'
import { WebhookDelivery, type WebhookDeliveryDocument } from './schemas/webhook-delivery.schema'
import {
  WebhookSubscription,
  type WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { WebhookWakeup } from './wakeup'

/** What a producer knows: which project, which environment (or none), what happened. */
export type EnqueueInput = {
  projectId: Types.ObjectId
  /** `null` for a project-wide event, which reaches every subscription that lists the type. */
  envId: Types.ObjectId | null
  type: SubscribableEvent
  /** The transaction's `now` — the one instant a batch shares. */
  occurredAt: Date
  data: unknown
}

/** The fields the matcher reads; a lean row or a document both satisfy it. */
export type MatchableSubscription = {
  _id: Types.ObjectId
  events: readonly string[]
  envIds: Types.ObjectId[] | null
  active: boolean
}

/**
 * The rule of §5, as one pure function: active, lists the type, and either
 * filters nothing, or lists the row's environment, or the row has none.
 */
export function matchingSubscriptions<T extends MatchableSubscription>(
  subscriptions: T[],
  type: SubscribableEvent,
  envId: Types.ObjectId | null,
): T[] {
  return subscriptions.filter(
    (subscription) =>
      subscription.active &&
      subscription.events.includes(type) &&
      (subscription.envIds === null ||
        envId === null ||
        subscription.envIds.some((id) => id.equals(envId))),
  )
}

/**
 * Where every producer writes (§5).
 *
 * `enqueue` runs in the caller's session, after the caller's last write, so a
 * committed change has its rows and an aborted one has none. It reads the
 * project's active subscriptions — at most twenty, one indexed query — and
 * inserts a pending row per match. No match, no write: a project without
 * webhooks pays one small read per publish. The producer does not learn
 * whether anything was written, and does not care; after its commit it calls
 * `wake()`, which is the worker's nudge by another name.
 */
@Injectable()
export class WebhooksOutbox {
  constructor(
    @InjectModel(WebhookSubscription.name)
    private readonly subscriptions: Model<WebhookSubscriptionDocument>,
    @InjectModel(WebhookDelivery.name) private readonly deliveries: Model<WebhookDeliveryDocument>,
    private readonly wakeup: WebhookWakeup,
  ) {}

  async enqueue(session: ClientSession, input: EnqueueInput): Promise<number> {
    const candidates = await this.subscriptions
      .find({ projectId: input.projectId, active: true })
      .select({ events: 1, envIds: 1, active: 1 })
      .session(session)
      .lean<MatchableSubscription[]>()
      .exec()
    const matched = matchingSubscriptions(candidates, input.type, input.envId)
    if (matched.length === 0) return 0

    await this.deliveries.insertMany(
      matched.map((subscription) => ({
        _id: newUlid(input.occurredAt.getTime()),
        projectId: input.projectId,
        subscriptionId: subscription._id,
        event: input.type,
        envId: input.envId,
        payload: { occurredAt: input.occurredAt, data: input.data },
        status: 'pending',
        attempts: 0,
        maxAttempts: MAX_ATTEMPTS,
        nextAttemptAt: input.occurredAt,
        lockedUntil: null,
        lastCode: null,
        lastError: null,
        lastAttemptAt: null,
        response: null,
        log: [],
        redeliveredFrom: null,
        createdAt: input.occurredAt,
        completedAt: null,
      })),
      { session },
    )
    return matched.length
  }

  /** After the commit, beside the `emitAsync` calls: poll now rather than at the next tick. */
  wake(): void {
    this.wakeup.wake()
  }
}
```

`webhooks-core.module.ts` — providers gain `Clock, WebhookWakeup, WebhooksOutbox`; exports gain `Clock, WebhookWakeup, WebhooksOutbox`.

`apps/api/test/helpers/factory.ts` — a fixture that writes a subscription past the API (which does not exist until Task 5), sealing the secret the way the service will:
```ts
import { randomBytes } from 'node:crypto'
import {
  WebhookSubscription as WebhookSubscriptionSchemaClass,
  type WebhookSubscriptionDocument,
} from '../../src/webhooks/schemas/webhook-subscription.schema'
import { SecretBox } from '../../src/webhooks/secret-box'

export type SeedWebhookOptions = {
  projectId: string | Types.ObjectId
  events: string[]
  /** `null` for every environment. */
  envIds?: (string | Types.ObjectId)[] | null
  url?: string
  name?: string
  active?: boolean
}

export type TestWebhook = { id: string; secret: string; url: string }

/**
 * Writes a subscription straight through the model, sealed under the app's
 * own `SecretBox` so the worker can open it.
 *
 * Past the API on purpose: the outbox and the worker are built before the
 * routes are, and a delivery suite should not depend on the management API it
 * is not testing. Everything a real owner could do goes through HTTP.
 */
export async function seedWebhook(app: INestApplication, options: SeedWebhookOptions): Promise<TestWebhook> {
  const subscriptions = app.get<Model<WebhookSubscriptionDocument>>(
    getModelToken(WebhookSubscriptionSchemaClass.name),
  )
  const box = app.get(SecretBox)
  const id = new Types.ObjectId()
  const secret = 'whsec_' + randomBytes(32).toString('base64url')
  const url = options.url ?? 'http://127.0.0.1:9/never-reached'
  await subscriptions.create({
    _id: id,
    projectId: new Types.ObjectId(options.projectId),
    name: options.name ?? 'Seeded',
    url,
    events: options.events,
    envIds: options.envIds === undefined || options.envIds === null ? null : options.envIds.map((e) => new Types.ObjectId(e)),
    active: options.active ?? true,
    secretEnc: box.seal(secret, id.toString()),
    createdBy: 'user:000000000000000000000000',
  })
  return { id: id.toString(), secret, url }
}
```

- [ ] **Step 4: Run the unit tests**

Run: `npm test -w apps/api -- backoff outbox`
Expected: PASS (3 + 4).

- [ ] **Step 5: The failing e2e for the producers**

`apps/api/test/webhook-outbox.e2e-spec.ts`:
```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import request from 'supertest'
import { WebhookDelivery, type WebhookDeliveryDocument } from '../src/webhooks/schemas/webhook-delivery.schema'
import {
  createProject,
  docs,
  registerAndLogin,
  seedWebhook,
  sync,
  type DocumentsClient,
  type TestProject,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/**
 * Every producer of §5, proved by the rows it leaves behind. Nothing is
 * delivered here — the loop is off and `runOnce` is never called — so what is
 * asserted is exactly the outbox write and its transaction.
 */
describe('the webhook outbox', () => {
  let harness: TestApp
  let app: INestApplication
  let cookie: string[]
  let project: TestProject
  let mainId: string
  let content: DocumentsClient
  let deliveries: Model<WebhookDeliveryDocument>
  /** Subscribed to everything on `main`, and to everything on a `staging` nobody publishes to. */
  let onMain: string
  let onStaging: string

  const rowsFor = (subscriptionId: string, event?: string) =>
    deliveries.find({ subscriptionId, ...(event ? { event } : {}) }).sort({ _id: 1 }).lean().exec()

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    deliveries = app.get(getModelToken(WebhookDelivery.name))
    cookie = (await registerAndLogin(app)).cookie
    project = await createProject(app, cookie, { locales: ['en', 'de'] })
    const environments = await request(app.getHttpServer())
      .get(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
    mainId = (environments.body as { id: string; key: string }[]).find((e) => e.key === 'main')!.id
    const staging = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    const every = ['content.published', 'content.unpublished', 'content.deleted', 'schema.published', 'environment.created']
    onMain = (await seedWebhook(app, { projectId: project.id, events: every, envIds: [mainId] })).id
    onStaging = (await seedWebhook(app, { projectId: project.id, events: every, envIds: [staging.body.id] })).id
    content = docs(app, cookie, project.slug, 'main')
  }, 60_000)

  afterAll(async () => {
    await harness?.close()
  })

  it('writes one content.published row per batch, items in request order, and none for another environment', async () => {
    for (const key of ['landing/a', 'landing/b', 'landing/c']) {
      await content.put(key, 'en', { type: 'json', content: { key } }).expect(200)
    }
    const published = await content.publish([{ key: 'landing/c' }, { key: 'landing/a' }, { key: 'landing/b' }]).expect(200)
    expect(published.body.results).toHaveLength(3)

    const rows = await rowsFor(onMain, 'content.published')
    expect(rows).toHaveLength(1)
    expect(rows[0].payload.data).toEqual({
      items: [
        { key: 'landing/c', locale: 'en', version: 1 },
        { key: 'landing/a', locale: 'en', version: 1 },
        { key: 'landing/b', locale: 'en', version: 1 },
      ],
    })
    expect(rows[0].envId?.toString()).toBe(mainId)
    expect(await rowsFor(onStaging)).toHaveLength(0)
  })

  it('writes nothing for a batch that changed nothing, and nothing for a batch the API refused', async () => {
    const before = (await rowsFor(onMain)).length
    await content.publish([{ key: 'landing/a' }]).expect(200) // unchanged
    await content.publish([{ key: 'landing/a' }, { key: 'landing/no-such-key' }]).expect(422)
    expect((await rowsFor(onMain)).length).toBe(before)
  })

  it('writes one content.unpublished row naming the version that was served', async () => {
    await content.unpublish([{ key: 'landing/a' }, { key: 'landing/b' }]).expect(200)
    const rows = await rowsFor(onMain, 'content.unpublished')
    expect(rows).toHaveLength(1)
    expect(rows[0].payload.data).toEqual({
      items: [
        { key: 'landing/a', locale: 'en', version: 1 },
        { key: 'landing/b', locale: 'en', version: 1 },
      ],
    })
  })

  it('writes one content.deleted row for a DELETE, saying whether the key was live', async () => {
    await content.del('landing/c', 'en').expect(204) // still published
    await content.del('landing/a', 'en').expect(204) // unpublished above
    const rows = await rowsFor(onMain, 'content.deleted')
    expect(rows.map((row) => row.payload.data)).toEqual([
      { items: [{ key: 'landing/c', locale: 'en', wasPublished: true }] },
      { items: [{ key: 'landing/a', locale: 'en', wasPublished: false }] },
    ])
  })

  it('writes one content.deleted row per sync/bulk push, every deletion in it', async () => {
    const syncing = sync(app, cookie, project.slug, 'main')
    await syncing
      .bulk({ documents: [{ key: 'docs/x', locale: 'en', type: 'md', content: '# x' }, { key: 'docs/y', locale: 'en', type: 'md', content: '# y' }] })
      .expect(200)
    const before = (await rowsFor(onMain, 'content.deleted')).length
    await syncing.bulk({ deletions: [{ key: 'docs/x', locale: 'en' }, { key: 'docs/y', locale: 'en' }, { key: 'docs/never', locale: 'en' }] }).expect(200)
    const rows = await rowsFor(onMain, 'content.deleted')
    expect(rows).toHaveLength(before + 1)
    // Only what was actually removed: `docs/never` was a `not-found` line.
    expect(rows.at(-1)?.payload.data).toEqual({
      items: [
        { key: 'docs/x', locale: 'en', wasPublished: false },
        { key: 'docs/y', locale: 'en', wasPublished: false },
      ],
    })
  })

  it('writes a content.published row with one item when a write revives a published document', async () => {
    await content.put('landing/z', 'en', { type: 'json', content: { v: 1 } }).expect(200)
    await content.publish([{ key: 'landing/z' }]).expect(200)
    await content.del('landing/z', 'en').expect(204)
    const before = (await rowsFor(onMain, 'content.published')).length
    // The same body: no version appended, and the key is live again.
    await content.put('landing/z', 'en', { type: 'json', content: { v: 1 } }).expect(200)
    const rows = await rowsFor(onMain, 'content.published')
    expect(rows).toHaveLength(before + 1)
    expect(rows.at(-1)?.payload.data).toEqual({ items: [{ key: 'landing/z', locale: 'en', version: 1 }] })
  })

  it('writes one schema.published row for the schemas of a publish batch', async () => {
    await content.put('_schemas/hero', 'en', { type: 'json', content: { type: 'object' } }).expect(200)
    await content.put('_schemas/page', 'en', { type: 'json', content: { type: 'object' } }).expect(200)
    await content.publish([{ key: '_schemas/hero' }, { key: '_schemas/page' }]).expect(200)
    let rows = await rowsFor(onMain, 'schema.published')
    expect(rows).toHaveLength(1)
    expect(rows[0].payload.data).toEqual({ items: [{ name: 'hero', version: 1 }, { name: 'page', version: 1 }] })

    await content.unpublish([{ key: '_schemas/page' }]).expect(200)
    rows = await rowsFor(onMain, 'schema.published')
    expect(rows).toHaveLength(2)
    expect(rows[1].payload.data).toEqual({ items: [{ name: 'page', version: null }] })
  })

  it('writes an environment.created row, for the environment it created', async () => {
    const everywhere = await seedWebhook(app, { projectId: project.id, events: ['environment.created'], envIds: null })
    const created = await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'preview', name: 'Preview' })
      .expect(201)
    const rows = await rowsFor(everywhere.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ event: 'environment.created', payload: { data: { environment: { key: 'preview', name: 'Preview' } } } })
    expect(rows[0].envId?.toString()).toBe(created.body.id)
    // A duplicate key aborts the transaction and its row with it.
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.slug}/environments`)
      .set('Cookie', cookie)
      .send({ key: 'preview', name: 'Again' })
      .expect(422)
    expect(await rowsFor(everywhere.id)).toHaveLength(1)
  })

  it('shares one occurredAt across a batch, and it is the transaction’s instant', async () => {
    await content.put('landing/t1', 'en', { type: 'json', content: {} }).expect(200)
    await content.put('landing/t2', 'en', { type: 'json', content: {} }).expect(200)
    const published = await content.publish([{ key: 'landing/t1' }, { key: 'landing/t2' }]).expect(200)
    const row = (await rowsFor(onMain, 'content.published')).at(-1)!
    expect(row.payload.occurredAt.toISOString()).toBe(published.body.results[0].publishedAt)
    expect(row.nextAttemptAt).toEqual(row.payload.occurredAt)
  })
})
```

Run: `npm test -w apps/api -- webhook-outbox`
Expected: FAIL — every `rowsFor` answers `[]`: no producer writes yet.

- [ ] **Step 6: `PublishingService.apply` — the batch's rows inside the transaction**

In `apps/api/src/documents/publishing.service.ts`:

Imports gain `import { WebhooksOutbox } from '../webhooks/outbox'` and `import type { ContentItem, SubscribableEvent } from '../webhooks/events'`; the constructor gains `private readonly outbox: WebhooksOutbox,` after `events`.

`Transition` gains the item the outbox needs:
```ts
type Transition = {
  result: PublishResult
  /** Whether this document's `publish.changed` event should go out. */
  changed: boolean
  /** What the webhook row says about it: the number now served, or the one that was. */
  item: ContentItem
  write?: () => Promise<void>
}
```
`publish` returns `item: { key: document.key, locale: document.locale, version: version.number }` alongside `changed: true` (and `item: { …, version: version.number }` on the `unchanged` branch too — it is never read); `unpublish`'s changed branch returns `item: { key: document.key, locale: document.locale, version: state.versionOf(published)?.number ?? null }` — `null` only for a pointer at a version that had gone, which the unpublish still clears — and `publish`/`unpublish` pass their type as a new argument: `this.apply(ctx, targets, COULD_NOT_PUBLISH, 'content.published', (state) => …, check)` and `this.apply(ctx, targets, COULD_NOT_UNPUBLISH, 'content.unpublished', (state) => …)`.

`load` fetches the published pointers' numbers too, so an unpublish can name the version that was served:
```ts
    // The current version of each, and the published one where it differs:
    // publishing reports the number it made live, an already-live document
    // reports when it went live, and an unpublish names the number that was
    // being served.
    const ids = [
      ...new Set(
        documents
          .flatMap((document) => [document.currentVersionId, document.publishedVersionId])
          .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
          .map(String),
      ),
    ].map((id) => new Types.ObjectId(id))
```

`apply` gains the parameter `type: Extract<SubscribableEvent, 'content.published' | 'content.unpublished'>` after `message`, collects the items, writes the rows at the end of the callback and wakes after the commit — the method body from `const now = new Date()` becomes:
```ts
    const now = new Date()
    const session = await this.connection.startSession()
    let results: PublishResult[] = []
    let changed: PublishChangedEvent[] = []
    let schemas: SchemaChangedEvent[] = []
    let items: ContentItem[] = []
    let schemaItems: { name: string; version: number | null }[] = []
    let enqueued = 0

    try {
      await session.withTransaction(async () => {
        // Reset rather than appended to: `withTransaction` runs the callback
        // again on a transient error, and a second run must not report the
        // first one's results twice — nor write its rows twice.
        results = []
        changed = []
        schemas = []
        items = []
        schemaItems = []
        enqueued = 0

        const { documents, versionOf } = await this.load(ctx, resolved, message, session)
        await check?.(documents, resolved, session)
        for (const document of documents) {
          const transition = decide({ document, now, session, versionOf, message })
          await transition.write?.()
          results.push(transition.result)
          if (transition.changed) {
            changed.push({
              projectId: ctx.project._id.toString(),
              envId: ctx.environment._id.toString(),
              key: document.key,
              locale: document.locale,
            })
            items.push(transition.item)
            const name = schemaNameOf(document.key)
            if (name !== null) {
              schemas.push({
                projectId: ctx.project._id.toString(),
                envId: ctx.environment._id.toString(),
                name,
              })
              // A schema in a publish batch went live at `version`; in an
              // unpublish batch it stopped being served, which is `null`.
              schemaItems.push({
                name,
                version: type === 'content.published' ? transition.item.version : null,
              })
            }
          }
        }

        // After the last write of the transaction (§5): one row per matching
        // subscription for the batch, and one more for its schemas. Inside the
        // callback, so a retry re-runs the insert with the rest.
        if (items.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type,
            occurredAt: now,
            data: { items },
          })
        }
        if (schemaItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'schema.published',
            occurredAt: now,
            data: { items: schemaItems },
          })
        }
      })
    } finally {
      await session.endSession()
    }

    // The nudge, after the commit and beside the events: the rows are there
    // whether or not the worker hears this, so nothing waits on it.
    if (enqueued > 0) this.outbox.wake()
    for (const event of changed) await this.events.emitAsync(PUBLISH_CHANGED, event)
    for (const event of schemas) await this.events.emitAsync(SCHEMA_CHANGED, event)
    return results
```
(Keep the existing docblocks on the loop and the `emitAsync` calls; only the lines above change.)

- [ ] **Step 7: `DocumentsService` — the delete in a transaction, the revive in the write**

In `apps/api/src/documents/documents.service.ts`:

Imports gain `import { WebhooksOutbox } from '../webhooks/outbox'`; the constructor gains `private readonly outbox: WebhooksOutbox,`.

`removeInSession` answers what the outbox needs instead of a boolean. Its docblock gains: "Answers `wasPublished` — read from the row before anything moves, because the delete leaves the pointer alone — so the caller's `content.deleted` row can say whether delivery was serving the key." Signature and body:
```ts
/** What a delete did, in the terms the caller's outbox row needs. */
export type RemoveOutcome = { deleted: boolean; wasPublished: boolean; at: Date }

const NOT_DELETED: RemoveOutcome = { deleted: false, wasPublished: false, at: new Date(0) }

  async removeInSession(
    session: ClientSession,
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    _checked: EffectiveFolderSettings,
    guardReferences = false,
  ): Promise<RemoveOutcome> {
    const document = await this.documents
      .findOne(documentFilter(ctx, parsed.key, locale))
      .session(session)
      .exec()
    if (!document) return NOT_DELETED

    if (guardReferences) await this.assertKeysFree(session, ctx, [parsed.key])

    const at = new Date()
    document.deletedAt = at
    await document.save({ session })
    return { deleted: true, wasPublished: document.publishedVersionId !== null, at }
  }
```
`remove` runs it in a transaction of its own and writes the row beside it:
```ts
  async remove(ctx: ContentContext, key: string, locale: string | undefined): Promise<void> {
    const parsed = parseRequestKey(key, COULD_NOT_DELETE)
    const wanted = resolveLocale(ctx.project, locale, COULD_NOT_DELETE)
    const checked = await assertMayWrite(this.folders, ctx, parsed)

    // A transaction, where there used to be a bare save: the webhook row has
    // to commit with the delete or not at all (§5), and `withTransaction`
    // retries the transient errors a replica set raises mid-election.
    const session = await this.connection.startSession()
    let outcome: RemoveOutcome = NOT_DELETED
    try {
      await session.withTransaction(async () => {
        outcome = await this.removeInSession(session, ctx, parsed, wanted, checked, true)
        if (!outcome.deleted) return
        await this.outbox.enqueue(session, {
          projectId: ctx.project._id,
          envId: ctx.environment._id,
          type: 'content.deleted',
          occurredAt: outcome.at,
          data: { items: [{ key: parsed.key, locale: wanted, wasPublished: outcome.wasPublished }] },
        })
      })
    } finally {
      await session.endSession()
    }
    if (!outcome.deleted) throw new NotFoundException(NO_SUCH_DOCUMENT)

    this.outbox.wake()
    await this.announceLiveChange(ctx, parsed.key, wanted)
    await announceSchema(this.events, ctx, parsed.key)
  }
```
(The existing docblocks on `remove` and `removeInSession` stay; `assertKeysFree` keeps its `ClientSession | null` parameter.)

The revive, in `writeInSession`, after `await document.save({ session })` and the `bases` line — the published version is read once and reused by the view below:
```ts
    // What is live: read once here, because the view reports it and — on a
    // revive — the outbox row names it.
    const published = await this.publishedVersion(document, latest, session)

    // A revive of a published document puts it back into delivery without
    // publishing anything, so it is a `content.published` to a consumer, with
    // the version that is serving again. In the session, like the write.
    if (revived && published) {
      await this.outbox.enqueue(session, {
        projectId,
        envId,
        type: 'content.published',
        occurredAt: new Date(),
        data: { items: [{ key: parsed.key, locale, version: published.number }] },
      })
    }
```
and the `toDocumentView(...)` call passes `published` where it called `await this.publishedVersion(document, latest, session)`. In `upsert`, after the commit, before `announceLiveChange`: `if (outcome.revived) this.outbox.wake()`.

`apps/api/src/documents/documents.module.ts` — `imports` gains `WebhooksCoreModule` (from `'../webhooks/webhooks-core.module'`), with the comment "The outbox: every publish, delete and revive writes its webhook rows in its own transaction."

- [ ] **Step 8: `SyncService` — one row per push**

In `apps/api/src/sync/sync.service.ts`: imports gain `import { WebhooksOutbox } from '../webhooks/outbox'` and `import type { DeletedItem } from '../webhooks/events'`; the constructor gains `private readonly outbox: WebhooksOutbox,`.

`applyBatch` returns `{ results, revived, enqueued }` — declare `let deleted: DeletedItem[] = []` and `let enqueued = 0` beside `results`, reset both at the top of the callback with `const now = new Date()`, and replace the deletion loop's tail:
```ts
        for (const deletion of deletions) {
          const applied = await this.applyDeletion(session, ctx, deletion, binding)
          results.push(applied.result)
          if (applied.deleted) deleted.push(applied.deleted)
        }
        // One row for the push, every deletion in it (§4.2): a push removing
        // five hundred files is one event to a consumer. After the last write.
        if (deleted.length > 0) {
          enqueued = await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'content.deleted',
            occurredAt: now,
            data: { items: deleted },
          })
        }
```
with `applyDeletion` answering `{ result: BulkResult; deleted: DeletedItem | null }`:
```ts
  private async applyDeletion(
    session: ClientSession,
    ctx: ContentContext,
    deletion: PreparedDeletion,
    settings: FolderSettingsByKey,
  ): Promise<{ result: BulkResult; deleted: DeletedItem | null }> {
    const outcome = await this.documents.removeInSession(
      session,
      ctx,
      deletion.parsed,
      deletion.locale,
      settings.get(deletion.parsed.key) ?? FOLDER_DEFAULTS,
    )
    return {
      result: {
        key: deletion.parsed.key,
        locale: deletion.locale,
        status: outcome.deleted ? 'deleted' : 'not-found',
        version: null,
      },
      deleted: outcome.deleted
        ? { key: deletion.parsed.key, locale: deletion.locale, wasPublished: outcome.wasPublished }
        : null,
    }
  }
```
(Keep its docblock.) In `bulk`, after `applyBatch` returns: `if (enqueued > 0 || revived.size > 0) this.outbox.wake()` before `await this.announce(ctx, results, revived)` — the revives wrote their rows through `writeInSession`.

`apps/api/src/sync/sync.module.ts` — `imports` gains `WebhooksCoreModule`.

- [ ] **Step 9: `EnvironmentsService.create` — a session around it**

`apps/api/src/environments/environments.service.ts` — the constructor gains `@InjectConnection() private readonly connection: Connection,` (import `InjectConnection` from `@nestjs/mongoose` and `type Connection` from `mongoose`) and `private readonly outbox: WebhooksOutbox,`; `create` becomes:
```ts
  async create(projectId: string, key: string, name: string): Promise<EnvironmentDocument> {
    const session = await this.connection.startSession()
    try {
      let created: EnvironmentDocument | undefined
      // A transaction, so the environment and its webhook row commit together
      // (§5) — and a duplicate key aborts both, which is what the 422 means.
      await session.withTransaction(async () => {
        const [environment] = await this.environments.create(
          [{ projectId: new Types.ObjectId(projectId), key, name, isDefault: false }],
          { session },
        )
        await this.outbox.enqueue(session, {
          projectId: environment.projectId,
          envId: environment._id,
          type: 'environment.created',
          occurredAt: environment.createdAt,
          data: { environment: { key: environment.key, name: environment.name } },
        })
        created = environment
      })
      if (!created) throw new Error('The environment transaction committed nothing.')
      this.outbox.wake()
      return created
    } catch (err) {
      if (isDuplicateKeyOn(err, 'key')) {
        throw new FieldValidationException(
          { key: 'This project already has an environment with that key.' },
          COULD_NOT_CREATE,
        )
      }
      throw err
    } finally {
      await session.endSession()
    }
  }
```
(`createDefault` is untouched: the `main` a project starts with predates any subscription.) `apps/api/src/projects/projects.module.ts` — `imports` gains `WebhooksCoreModule`, with the comment "For `EnvironmentsService`, which raises `environment.created` through the outbox. The core module imports nothing back."

- [ ] **Step 10: The `asset.*` hooks into the file-storage write paths**

The file-storage plan's Task 3 defines `apps/api/src/assets/assets.service.ts` with `upload(ctx, file, alt)` (step 7 does `this.assets.create({...})` inside a `try` that reverses the quota reservation on failure), `patch(ctx, id, input)` (`asset.save()` then `announce`) and `remove(ctx, id)` (`deleteOne` then the quota decrement then `announce`), and its Task 1 defines `assets.module.ts`. Pin the names before editing:
```bash
grep -n 'async upload(\|async patch(\|async remove(\|private async announce(\|await this.assets.create(' apps/api/src/assets/assets.service.ts
grep -n 'MongooseModule.forFeature\|imports: \[' apps/api/src/assets/assets.module.ts
```
Expected: one line each for `upload`, `patch`, `remove`, `announce` and the `create`; an `imports` array in the module. If a name differs, the file-storage plan's own Task 3 text is the reference — apply the same three changes to the methods it actually named.

`assets.service.ts` — the constructor gains `@InjectConnection() private readonly connection: Connection,` and `private readonly outbox: WebhooksOutbox,` (imports as in Step 9). Step 7 of `upload` — replace the `const created = await this.assets.create({ … })` statement with a session around the same insert:
```ts
        const created = await this.inSession(async (session) => {
          const [row] = await this.assets.create(
            [
              {
                _id: id, projectId, name: normaliseAssetName(file.filename, mime), mime, size: stored.size, sha256: stored.sha256,
                width, height, animated, alt: alt ?? null, storageKey: key, createdBy: actorRef(ctx.actor),
              },
            ],
            { session },
          )
          // A dedup hit above answered before this point, so this is only ever a new record (§4.2).
          await this.outbox.enqueue(session, {
            projectId,
            envId: null,
            type: 'asset.created',
            occurredAt: row.createdAt,
            data: { asset: { id: row._id, mime: row.mime, size: row.size } },
          })
          return row
        })
        this.outbox.wake()
```
(The surrounding `try`/`catch` — the quota reversal and the `sha256` race — is unchanged: a duplicate key still comes out of `withTransaction` as the same error.) `patch`:
```ts
  async patch(ctx: AssetContext, id: string, input: PatchAssetInput): Promise<AssetView> {
    const asset = await this.rowOf(ctx, id)
    const changed: ('name' | 'alt')[] = []
    if (input.name !== undefined) {
      const name = normaliseAssetName(input.name, asset.mime)
      if (input.name.trim().replace(/\p{Cc}/gu, '') === '') throw new FieldValidationException({ name: 'Enter a name.' }, COULD_NOT_SAVE)
      if (name !== asset.name) changed.push('name')
      asset.name = name
    }
    if (input.alt !== undefined && input.alt !== asset.alt) {
      changed.push('alt')
      asset.alt = input.alt
    }
    await this.inSession(async (session) => {
      await asset.save({ session })
      // Only when something moved: a PATCH that re-sent the same alt is not a change anybody has to react to.
      if (changed.length > 0) {
        await this.outbox.enqueue(session, {
          projectId: ctx.project._id,
          envId: null,
          type: 'asset.updated',
          occurredAt: new Date(),
          data: { asset: { id: asset._id }, changed },
        })
      }
    })
    if (changed.length > 0) this.outbox.wake()
    await this.announce(ctx, asset._id)
    return this.view(ctx, asset)
  }
```
`remove` — the `deleteOne` and the quota decrement go into one session with the row:
```ts
    await this.inSession(async (session) => {
      await this.assets.deleteOne({ _id: asset._id }).session(session).exec()
      await this.projects.updateOne({ _id: ctx.project._id }, { $inc: { assetBytes: -asset.size } }).session(session).exec()
      await this.outbox.enqueue(session, {
        projectId: ctx.project._id,
        envId: null,
        type: 'asset.deleted',
        occurredAt: new Date(),
        data: { asset: { id: asset._id } },
      })
    })
    this.outbox.wake()
    await this.announce(ctx, asset._id)
```
and one private helper:
```ts
  /**
   * One transaction around a metadata write and its webhook row (§4.2). The
   * design ran these one statement at a time; the outbox is why they gain a
   * session, and `withTransaction` retries what a replica set raises.
   */
  private async inSession<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = await this.connection.startSession()
    try {
      let result: T | undefined
      await session.withTransaction(async () => {
        result = await work(session)
      })
      return result as T
    } finally {
      await session.endSession()
    }
  }
```
`assets.module.ts` — `imports` gains `WebhooksCoreModule`.

Add to `apps/api/test/assets.e2e-spec.ts` (the file-storage plan's Task 3 suite; it has an owner cookie, a project and its `assets()` client — use those names), one case, after its upload cases:
```ts
  it('writes asset.created, asset.updated and asset.deleted rows, and nothing for a dedup hit', async () => {
    const deliveries = app.get<Model<WebhookDeliveryDocument>>(getModelToken(WebhookDelivery.name))
    const hook = await seedWebhook(app, { projectId: project.id, events: ['asset.created', 'asset.updated', 'asset.deleted'], envIds: [new Types.ObjectId()] })
    const uploaded = await client.upload(fixture('pixel.png'), 'A pixel').expect(201)
    await client.upload(fixture('pixel.png')).expect(200) // the same bytes: no row
    await client.patch(uploaded.body.id, { alt: 'One pixel' }).expect(200)
    await client.patch(uploaded.body.id, { alt: 'One pixel' }).expect(200) // nothing moved: no row
    await client.del(uploaded.body.id).expect(204)
    const rows = await deliveries.find({ subscriptionId: hook.id }).sort({ _id: 1 }).lean().exec()
    // The filter names an environment nothing uses; asset events are project-wide and reach it anyway.
    expect(rows.map((row) => [row.event, row.envId, row.payload.data])).toEqual([
      ['asset.created', null, { asset: { id: uploaded.body.id, mime: 'image/png', size: uploaded.body.size } }],
      ['asset.updated', null, { asset: { id: uploaded.body.id }, changed: ['alt'] }],
      ['asset.deleted', null, { asset: { id: uploaded.body.id } }],
    ])
  })
```
(`fixture()` and `client` are whatever that suite calls its fixture path helper and its `assets()` client; the assertion above is the contract.)

- [ ] **Step 11: Run everything, lint, commit**

Run: `npm test -w apps/api && npm run lint`
Expected: green — `webhook-outbox.e2e-spec` 9 cases; `documents`, `publishing`, `sync`, `references`, `schemas`, `assets` and `delivery` suites unchanged in outcome (the delete's new transaction and the revive's read are behaviour-preserving).

```bash
git add apps/api
git commit -m "feat(api): write webhook deliveries in the transaction that makes the change

One outbox call for every producer — a publish or unpublish batch, a
schema going live, a DELETE, a sync/bulk push's deletions, a revive, a new
environment, an asset written, renamed or removed — inserted after the
last write of the same session, so a committed change has its rows and an
aborted one has none. The DELETE gains the transaction it never had, and
the asset writes gain the session their design said they would; the
in-process events are untouched and the worker is only nudged."
```

---

### Task 3: Signing, the verification snippet, the egress guard, the `undici` client and one attempt

**Files:**
- Create: `apps/api/src/webhooks/{signing.ts, verify-snippet.ts, egress-guard.ts, dns-resolver.ts, http-client.ts, truncate.ts, deliverer.ts}`, `apps/api/test/helpers/webhook-receiver.ts`, `apps/api/test/{signature.spec.ts, egress-guard.spec.ts, truncate.spec.ts, deliverer.spec.ts}`
- Modify: `apps/api/package.json` (deps), `apps/api/src/webhooks/webhooks-core.module.ts`
- Test: the four new suites

**Interfaces:**
- Consumes: `serialiseEnvelope`, `WebhookEnvelope` (Task 2); `AppConfig.webhooks` (Task 1).
- Produces: `signBody(secret: string, t: number, body: string): string`, `signatureHeader(secrets: string[], t: number, body: string): string`, `unixSeconds(at: Date): number`; `VERIFY_SNIPPET: string`; `checkWebhookUrl(raw: string, options: { allowHttp: boolean; allowPrivateNetworks: boolean }): UrlCheck` where `UrlCheck = { ok: true; url: URL; host: string } | { ok: false; sentence: string }`, `isBlockedAddress(address: string): boolean`, `isLocalhostName(host: string): boolean`, `guardedLookup(resolver: DnsResolver, allowPrivateNetworks: boolean): LookupFn`, `BlockedAddressError`, the sentences `ENTER_URL`, `HTTPS_ONLY`, `HTTP_OR_HTTPS`, `NO_USERINFO`, `URL_TOO_LONG`, `PRIVATE_ADDRESS` (form), `UNRESOLVED_HOST` (form), `MAX_URL_LENGTH = 2048`; `DnsResolver.lookup(hostname, { all: true, order: 'verbatim' }, callback)`; `WebhookHttpClient.send(url, init): Promise<Response>`, `WebhookHttpClient.resolveForSave(host): Promise<string | null>`; `readCapped(body, cap): Promise<Buffer>`, `truncateUtf8(bytes, max): string`, `READ_CAP_BYTES = 1048576`, `STORED_BYTES = 4096`; `WebhookDeliverer.send({ url, headers, body }): Promise<AttemptResult>` with `AttemptResult = { outcome: 'delivered' | 'failed'; code: number | null; error: string | null; response: string | null; durationMs: number; failure: string | null; detail: string | null }`, and the §6.4 sentences (`PRIVATE_ADDRESS_AT_DELIVERY`, `UNRESOLVED_HOST_AT_DELIVERY`, `CONNECTION_REFUSED`, `UNREADABLE_RESPONSE`, `CONNECTION_FAILED`, `timeoutSentence(ms)`, `tlsSentence(reason)`, `redirectSentence(status, location)`, `answeredSentence(status)`); the test receiver `startReceiver(): Promise<Receiver>` with `Receiver = { url: string; origin: string; requests: ReceivedRequest[]; answer(next): void; close(): Promise<void> }`, `ReceivedRequest = { method: string; url: string; headers: IncomingHttpHeaders; body: string }`, `ReceiverAnswer = { status: number; headers?: Record<string, string>; body?: string | Buffer; stallMs?: number }`.

- [ ] **Step 1: Install `undici` at its verified version**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm view undici version   # Expected: 8.10.2. If the registry has moved, record the new number in this plan's header and the spec's version line.
npm i -w apps/api undici@8.10.2
```
Node's global `fetch` is undici underneath but exposes no `Agent`; the package's own `fetch` takes a `dispatcher`, which is the whole reason it is adopted (§7.2).

- [ ] **Step 2: Failing unit tests**

`apps/api/test/signature.spec.ts`:
```ts
import { createHmac } from 'node:crypto'
import ts from 'typescript'
import { serialiseEnvelope } from '../src/webhooks/envelope'
import { signatureHeader, signBody } from '../src/webhooks/signing'
import { VERIFY_SNIPPET } from '../src/webhooks/verify-snippet'

type Verify = (rawBody: string, header: string, secret: string) => boolean

/**
 * The snippet is TypeScript with one import, exactly as a consumer pastes it.
 * Transpiled here rather than reimplemented, so the function under test is
 * the text the dashboard shows and the README quotes — and not a twin of it.
 */
function loadSnippet(): Verify {
  const { outputText } = ts.transpileModule(VERIFY_SNIPPET, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} as { verifyQuilletSignature?: Verify } }
  new Function('require', 'module', 'exports', outputText)(require, module, module.exports)
  if (!module.exports.verifyQuilletSignature) throw new Error('the snippet exports no verifyQuilletSignature')
  return module.exports.verifyQuilletSignature
}

/** The §4.1 example, serialised the way the worker serialises it. */
const BODY = serialiseEnvelope({
  id: '01J7QZ3M8T5V9X2K4N6P8R0S2T',
  type: 'ping',
  project: 'acme',
  env: null,
  occurredAt: '2026-09-12T09:14:05.000Z',
  attempt: 1,
  data: { subscription: { id: '66f1c0b8a1b2c3d4e5f60718', name: 'Marketing site' }, message: 'Hello from Quillet.' },
})

describe('signing', () => {
  it('serialises the envelope in the documented key order with no whitespace', () => {
    expect(BODY).toBe(
      '{"id":"01J7QZ3M8T5V9X2K4N6P8R0S2T","type":"ping","project":"acme","env":null,' +
        '"occurredAt":"2026-09-12T09:14:05.000Z","attempt":1,"data":{"subscription":' +
        '{"id":"66f1c0b8a1b2c3d4e5f60718","name":"Marketing site"},"message":"Hello from Quillet."}}',
    )
  })

  it('is HMAC-SHA256 over "<t>.<body>" in lower-case hex — a recorded vector', () => {
    expect(signBody('whsec_test-secret', 1757668445, BODY)).toBe(
      '12183eea803e9b263bc5c596cb3fcba94f79bc6e2dec50e1087b1bc60809eb96',
    )
    expect(signBody('whsec_test-secret', 1757668445, BODY)).toBe(
      createHmac('sha256', 'whsec_test-secret').update(`1757668445.${BODY}`).digest('hex'),
    )
  })

  it('writes one v1 per secret, the current one first', () => {
    expect(signatureHeader(['whsec_test-secret'], 1757668445, BODY)).toBe(
      't=1757668445,v1=12183eea803e9b263bc5c596cb3fcba94f79bc6e2dec50e1087b1bc60809eb96',
    )
    expect(signatureHeader(['whsec_test-secret', 'whsec_other'], 1757668445, BODY)).toBe(
      't=1757668445,v1=12183eea803e9b263bc5c596cb3fcba94f79bc6e2dec50e1087b1bc60809eb96,' +
        'v1=3d8c4307f9bc373fa2b5a5f1e999b0849f08f512b779aa989ae261514ac67848',
    )
  })
})

describe('the verification snippet', () => {
  const verify = loadSnippet()
  const now = Math.floor(Date.now() / 1000)

  it('accepts what the signer produces', () => {
    expect(verify(BODY, signatureHeader(['whsec_a'], now, BODY), 'whsec_a')).toBe(true)
  })

  it('refuses a changed byte, a wrong secret, and a t six minutes old', () => {
    const header = signatureHeader(['whsec_a'], now, BODY)
    expect(verify(BODY.replace('"attempt":1', '"attempt":2'), header, 'whsec_a')).toBe(false)
    expect(verify(BODY, header, 'whsec_b')).toBe(false)
    expect(verify(BODY, signatureHeader(['whsec_a'], now - 360, BODY), 'whsec_a')).toBe(false)
    expect(verify(BODY, 'garbage', 'whsec_a')).toBe(false)
    expect(verify(BODY, '', 'whsec_a')).toBe(false)
  })

  it('accepts the second of two v1 entries, which is what the rotate window relies on', () => {
    const header = signatureHeader(['whsec_new', 'whsec_old'], now, BODY)
    expect(verify(BODY, header, 'whsec_old')).toBe(true)
    expect(verify(BODY, header, 'whsec_new')).toBe(true)
    expect(verify(BODY, header, 'whsec_older')).toBe(false)
  })

  it('is the §4.3 text: node:crypto only, and a five-minute window', () => {
    expect(VERIFY_SNIPPET).toContain("from 'node:crypto'")
    expect(VERIFY_SNIPPET).toContain('timingSafeEqual')
    expect(VERIFY_SNIPPET).toContain('> 300')
    expect(VERIFY_SNIPPET).not.toMatch(/import .* from '(?!node:crypto')/)
  })
})
```

`apps/api/test/egress-guard.spec.ts`:
```ts
import {
  checkWebhookUrl,
  ENTER_URL,
  HTTP_OR_HTTPS,
  HTTPS_ONLY,
  isBlockedAddress,
  isLocalhostName,
  NO_USERINFO,
  PRIVATE_ADDRESS,
  URL_TOO_LONG,
} from '../src/webhooks/egress-guard'

describe('isBlockedAddress', () => {
  const blocked = [
    '0.0.0.0', '0.255.255.255',
    '10.0.0.1', '10.255.255.255',
    '100.64.0.1', '100.127.255.255',
    '127.0.0.1', '127.255.255.255',
    '169.254.1.1', '169.254.169.254',
    '172.16.0.1', '172.31.255.255',
    '192.0.0.1',
    '192.168.1.1',
    '198.18.0.1', '198.19.255.255',
    '224.0.0.1', '239.255.255.255',
    '240.0.0.1', '255.255.255.255',
    '::', '::1',
    'fc00::1', 'fdff::1',
    'fe80::1', 'febf::1',
    '::ffff:10.0.0.1', '::ffff:127.0.0.1', '::ffff:a00:1',
    '64:ff9b::10.0.0.1', '64:ff9b::a00:1',
    'fe80::1%eth0',
  ]
  const allowed = [
    '1.1.1.1', '8.8.8.8', '93.184.216.34',
    '100.63.255.255', '100.128.0.0',
    '172.15.255.255', '172.32.0.0',
    '192.0.1.1', '192.167.255.255', '192.169.0.0',
    '198.17.255.255', '198.20.0.0',
    '223.255.255.255',
    '2606:4700:4700::1111', '2001:db8::1',
    '::ffff:93.184.216.34', '64:ff9b::5db8:d822',
    'fbff::1', 'fec0::1',
  ]

  it.each(blocked)('refuses %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true)
  })

  it.each(allowed)('allows %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false)
  })

  it('refuses what it cannot classify', () => {
    expect(isBlockedAddress('not an address')).toBe(true)
    expect(isBlockedAddress('')).toBe(true)
  })
})

describe('isLocalhostName', () => {
  it('names localhost and everything under it, without a lookup', () => {
    expect(isLocalhostName('localhost')).toBe(true)
    expect(isLocalhostName('LOCALHOST')).toBe(true)
    expect(isLocalhostName('api.localhost')).toBe(true)
    expect(isLocalhostName('localhost.')).toBe(true)
    expect(isLocalhostName('localhost.example.com')).toBe(false)
    expect(isLocalhostName('notlocalhost')).toBe(false)
  })
})

describe('checkWebhookUrl', () => {
  const strict = { allowHttp: false, allowPrivateNetworks: false }
  const sentence = (raw: string, options = strict) => {
    const check = checkWebhookUrl(raw, options)
    return check.ok ? null : check.sentence
  }

  it('accepts an https URL with a path, a query and any port', () => {
    const check = checkWebhookUrl('https://www.example.com:8443/api/quillet?token=abc', strict)
    expect(check.ok).toBe(true)
    if (check.ok) {
      expect(check.host).toBe('www.example.com')
      expect(check.url.href).toBe('https://www.example.com:8443/api/quillet?token=abc')
    }
  })

  it('refuses an empty, over-long or unparseable URL', () => {
    expect(sentence('')).toBe(ENTER_URL)
    expect(sentence('   ')).toBe(ENTER_URL)
    expect(sentence(`https://example.com/${'a'.repeat(2048)}`)).toBe(URL_TOO_LONG)
    expect(sentence('not a url')).toBe(HTTPS_ONLY)
    expect(sentence('https://')).toBe(HTTPS_ONLY)
  })

  it('refuses every scheme but https, and http only when allowed — and says which', () => {
    expect(sentence('http://example.com/hook')).toBe(HTTPS_ONLY)
    expect(sentence('ftp://example.com/hook')).toBe(HTTPS_ONLY)
    expect(sentence('file:///etc/passwd')).toBe(HTTPS_ONLY)
    expect(sentence('javascript:alert(1)')).toBe(HTTPS_ONLY)
    expect(sentence('ftp://example.com/hook', { ...strict, allowHttp: true })).toBe(HTTP_OR_HTTPS)
    expect(sentence('http://example.com/hook', { ...strict, allowHttp: true })).toBeNull()
  })

  it('refuses userinfo', () => {
    expect(sentence('https://user:pass@example.com/hook')).toBe(NO_USERINFO)
    expect(sentence('https://user@example.com/hook')).toBe(NO_USERINFO)
  })

  it('refuses a literal private address and localhost, unless private networks are allowed', () => {
    expect(sentence('https://10.0.0.1/hook')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://[::1]/hook')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://[::ffff:127.0.0.1]/hook')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://169.254.169.254/latest/meta-data')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://localhost/hook')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://api.localhost/hook')).toBe(PRIVATE_ADDRESS)
    const lifted = { allowHttp: true, allowPrivateNetworks: true }
    expect(sentence('http://127.0.0.1:4000/hook', lifted)).toBeNull()
    expect(sentence('http://localhost:4000/hook', lifted)).toBeNull()
    // Lifting the address rule does not lift the scheme rule.
    expect(sentence('http://127.0.0.1:4000/hook', { allowHttp: false, allowPrivateNetworks: true })).toBe(HTTPS_ONLY)
  })

  it('reports the host without IPv6 brackets', () => {
    const check = checkWebhookUrl('https://[2001:db8::1]/hook', strict)
    expect(check.ok && check.host).toBe('2001:db8::1')
  })
})
```

`apps/api/test/truncate.spec.ts`:
```ts
import { truncateUtf8 } from '../src/webhooks/truncate'

describe('truncateUtf8', () => {
  it('decodes a short body whole', () => {
    expect(truncateUtf8(Buffer.from('busy'), 4096)).toBe('busy')
  })

  it('cuts at 4 KB on a character boundary, so nothing broken is stored', () => {
    // Two thousand euro signs are six thousand bytes; 4096 falls one byte into
    // the 1366th character, which is dropped rather than half-kept.
    const cut = truncateUtf8(Buffer.from('€'.repeat(2000)), 4096)
    expect(cut).toBe('€'.repeat(1365))
    expect(cut).not.toContain('�')
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(4096)
  })

  it('keeps a full 4 KB when the cut lands on a boundary', () => {
    expect(truncateUtf8(Buffer.from('x'.repeat(10_000)), 4096)).toBe('x'.repeat(4096))
    expect(truncateUtf8(Buffer.from('é'.repeat(3000)), 4096)).toBe('é'.repeat(2048))
  })

  it('replaces invalid sequences rather than throwing', () => {
    expect(truncateUtf8(Buffer.from([0x62, 0xff, 0x75]), 4096)).toBe('b�u')
  })
})
```

`apps/api/test/deliverer.spec.ts`:
```ts
import { WebhookDeliverer } from '../src/webhooks/deliverer'
import { DnsResolver } from '../src/webhooks/dns-resolver'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'quillet-event': 'ping' }

describe('one delivery attempt', () => {
  let harness: TestApp
  let deliverer: WebhookDeliverer
  let receiver: Receiver

  beforeAll(async () => {
    harness = await withTestApp()
    deliverer = harness.app.get(WebhookDeliverer)
    receiver = await startReceiver()
  })
  afterAll(async () => {
    await receiver.close()
    await harness?.close()
  })
  afterEach(() => {
    jest.restoreAllMocks()
    receiver.requests.length = 0
    receiver.answer({ status: 204 })
  })

  it('delivers on a 2xx, and keeps no excerpt of an empty body', async () => {
    const result = await deliverer.send({ url: receiver.url, headers: HEADERS, body: '{"a":1}' })
    expect(result).toMatchObject({ outcome: 'delivered', code: 204, error: null, response: null, failure: null })
    expect(result.durationMs).toBeGreaterThanOrEqual(0)
    expect(receiver.requests).toHaveLength(1)
    expect(receiver.requests[0]).toMatchObject({ method: 'POST', url: '/hook', body: '{"a":1}' })
    expect(receiver.requests[0].headers['content-type']).toBe('application/json; charset=utf-8')
  })

  it('fails on a 5xx with the sentence and the body as the excerpt', async () => {
    receiver.answer({ status: 503, body: 'busy' })
    const result = await deliverer.send({ url: receiver.url, headers: HEADERS, body: '{}' })
    expect(result).toMatchObject({ outcome: 'failed', code: 503, error: 'The endpoint answered 503.', response: 'busy', failure: 'Http503' })
  })

  it('never follows a redirect, and names where it pointed', async () => {
    receiver.answer({ status: 302, headers: { location: `https://elsewhere.example/${'x'.repeat(300)}` } })
    const result = await deliverer.send({ url: receiver.url, headers: HEADERS, body: '{}' })
    expect(result.outcome).toBe('failed')
    expect(result.code).toBe(302)
    expect(result.error).toBe(`Redirects are not followed (302 to https://elsewhere.example/${'x'.repeat(200 - 'https://elsewhere.example/'.length)}).`)
    expect(receiver.requests).toHaveLength(1)
  })

  it('reads at most a megabyte and stores four kilobytes', async () => {
    receiver.answer({ status: 200, body: Buffer.alloc(2 * 1024 * 1024, 'x') })
    const result = await deliverer.send({ url: receiver.url, headers: HEADERS, body: '{}' })
    expect(result.outcome).toBe('delivered')
    expect(result.response).toBe('x'.repeat(4096))
  })

  it('says the connection was refused when nothing is listening', async () => {
    const closed = await startReceiver()
    await closed.close()
    const result = await deliverer.send({ url: closed.url, headers: HEADERS, body: '{}' })
    expect(result).toMatchObject({ outcome: 'failed', code: null, error: 'The connection was refused.', failure: 'ECONNREFUSED' })
  })

  it('says the host could not be resolved when DNS says so', async () => {
    jest.spyOn(harness.app.get(DnsResolver), 'lookup').mockImplementation((_hostname, _options, callback) => {
      callback(Object.assign(new Error('getaddrinfo ENOTFOUND nowhere.example'), { code: 'ENOTFOUND' }), [])
    })
    const result = await deliverer.send({ url: 'http://nowhere.example/hook', headers: HEADERS, body: '{}' })
    expect(result).toMatchObject({ outcome: 'failed', code: null, error: 'The host could not be resolved.', failure: 'ENOTFOUND' })
  })
})

describe('one delivery attempt against a stalled endpoint', () => {
  let harness: TestApp
  let receiver: Receiver

  beforeAll(async () => {
    harness = await withTestApp({ env: { WEBHOOK_TIMEOUT_MS: '1000' } })
    receiver = await startReceiver()
  })
  afterAll(async () => {
    await receiver.close()
    await harness?.close()
  })

  it('gives up at the timeout with the sentence', async () => {
    receiver.answer({ status: 204, stallMs: 20_000 })
    const started = Date.now()
    const result = await harness.app.get(WebhookDeliverer).send({ url: receiver.url, headers: HEADERS, body: '{}' })
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(result).toMatchObject({ outcome: 'failed', code: null, error: 'The endpoint did not answer within 1 second.', failure: 'Timeout' })
  })
})
```

Run: `npm test -w apps/api -- signature egress-guard truncate deliverer`
Expected: FAIL — the five modules and the receiver helper do not exist.

- [ ] **Step 3: Signing and the snippet**

`apps/api/src/webhooks/signing.ts`:
```ts
import { createHmac } from 'node:crypto'

/** `v1` of §4.3: HMAC-SHA256 over `"<t>." + rawBody`, lower-case hex. */
export function signBody(secret: string, t: number, body: string): string {
  return createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
}

/**
 * The `Quillet-Signature` value: the timestamp, then one `v1` per secret in
 * the order given — the current secret first, the previous one second for
 * the 24 hours after a rotate. A consumer accepts the header if any matches.
 */
export function signatureHeader(secrets: string[], t: number, body: string): string {
  return [`t=${t}`, ...secrets.map((secret) => `v1=${signBody(secret, t, body)}`)].join(',')
}

/** `t`: whole seconds, the attempt's time. */
export function unixSeconds(at: Date): number {
  return Math.floor(at.getTime() / 1000)
}
```

`apps/api/src/webhooks/verify-snippet.ts`:
```ts
/**
 * The consumer's half of §4.3, as one string.
 *
 * Served on every `WebhookView` (so the dashboard shows the text the server
 * tested), quoted verbatim in the README, and run — transpiled, not
 * reimplemented — by `signature.spec.ts` against what `signing.ts` produces.
 * Three places, one text: change it here and nowhere else.
 */
export const VERIFY_SNIPPET = `import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyQuilletSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]))
  const t = Number(parts.t)
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) return false
  const expected = createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest()
  return header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex')
      return given.length === expected.length && timingSafeEqual(given, expected)
    })
}
`
```
(The backticks and `${…}` inside the template are escaped so the string holds the §4.3 text character for character; the test that transpiles it is what proves the escaping.)

- [ ] **Step 4: The egress guard, the resolver, the client, the reader**

`apps/api/src/webhooks/egress-guard.ts`:
```ts
import { isIP, isIPv4, isIPv6 } from 'node:net'
import type { LookupAddress, LookupOptions } from 'node:dns'
import type { DnsResolver } from './dns-resolver'

export const MAX_URL_LENGTH = 2048

// The `url` field's sentences (§9.2).
export const ENTER_URL = 'Enter a URL.'
export const HTTPS_ONLY = 'Use an https:// URL.'
export const HTTP_OR_HTTPS = 'Use an http:// or https:// URL.'
export const NO_USERINFO = 'Do not put a username or password in the URL.'
export const URL_TOO_LONG = `Use at most ${MAX_URL_LENGTH} characters.`
export const PRIVATE_ADDRESS = 'This host resolves to a private address, which webhooks cannot reach.'
export const UNRESOLVED_HOST = 'This host could not be resolved.'

export type UrlCheck =
  | { ok: true; url: URL; host: string }
  | { ok: false; sentence: string }

export type EgressOptions = { allowHttp: boolean; allowPrivateNetworks: boolean }

/** A name that would connect to the resolver's own machine; refused without a lookup. */
export function isLocalhostName(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '')
  return name === 'localhost' || name.endsWith('.localhost')
}

/**
 * What the string looked like when it was saved (§7.2): scheme, userinfo,
 * length, and a literal or localhost that is refused without a lookup.
 * Whether a *name* resolves somewhere private is the lookup's question —
 * `WebhookHttpClient.resolveForSave` at the form, `guardedLookup` at the socket.
 */
export function checkWebhookUrl(raw: string, options: EgressOptions): UrlCheck {
  const text = raw.trim()
  const scheme = options.allowHttp ? HTTP_OR_HTTPS : HTTPS_ONLY
  if (text === '') return { ok: false, sentence: ENTER_URL }
  if (text.length > MAX_URL_LENGTH) return { ok: false, sentence: URL_TOO_LONG }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, sentence: scheme }
  }
  const allowed = options.allowHttp ? ['https:', 'http:'] : ['https:']
  if (!allowed.includes(url.protocol) || url.hostname === '') return { ok: false, sentence: scheme }
  if (url.username !== '' || url.password !== '') return { ok: false, sentence: NO_USERINFO }
  // `new URL` keeps the brackets on an IPv6 literal; nothing below wants them.
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1')
  if (!options.allowPrivateNetworks) {
    if (isLocalhostName(host)) return { ok: false, sentence: PRIVATE_ADDRESS }
    if (isIP(host) && isBlockedAddress(host)) return { ok: false, sentence: PRIVATE_ADDRESS }
  }
  return { ok: true, url, host }
}

function parseIPv4(text: string): [number, number, number, number] | null {
  if (!isIPv4(text)) return null
  const [a, b, c, d] = text.split('.').map(Number)
  return [a, b, c, d]
}

/** Eight 16-bit groups, with `::` expanded and a dotted-quad tail folded in. */
function parseIPv6(text: string): number[] | null {
  const bare = text.split('%')[0]
  if (!isIPv6(bare)) return null
  const expand = (part: string): number[] =>
    part === ''
      ? []
      : part.split(':').flatMap((group) => {
          if (group.includes('.')) {
            const v4 = parseIPv4(group)
            return v4 ? [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]] : [Number.NaN]
          }
          return [Number.parseInt(group, 16)]
        })
  const halves = bare.split('::')
  if (halves.length > 2) return null
  const left = expand(halves[0])
  const right = halves.length === 2 ? expand(halves[1]) : []
  if ([...left, ...right].some(Number.isNaN)) return null
  const missing = 8 - left.length - right.length
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null
  return [...left, ...new Array<number>(missing).fill(0), ...right]
}

/** The v4 classes of §7.2. `a >= 224` is multicast and everything after it. */
function isBlockedIPv4([a, b, c]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

/**
 * Whether an address is one a webhook may not reach (§7.2). An IPv4-mapped or
 * NAT64 address is checked as the IPv4 it embeds. Anything that is not an
 * address at all is refused: what cannot be classified cannot be allowed.
 */
export function isBlockedAddress(address: string): boolean {
  const v4 = parseIPv4(address)
  if (v4) return isBlockedIPv4(v4)
  const g = parseIPv6(address)
  if (!g) return true
  const embedded = (): number[] => [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]
  if (g.every((group) => group === 0)) return true // ::
  if (g.slice(0, 7).every((group) => group === 0) && g[7] === 1) return true // ::1
  if ((g[0] & 0xfe00) === 0xfc00) return true // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true // fe80::/10
  if (g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff) return isBlockedIPv4(embedded())
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((group) => group === 0)) {
    return isBlockedIPv4(embedded())
  }
  return false
}

/** Thrown by the lookup, so the attempt can name the reason (§6.4). */
export class BlockedAddressError extends Error {
  readonly code = 'EBLOCKED'
  constructor(hostname: string) {
    super(`${hostname} resolves to an address webhooks cannot reach`)
    this.name = 'BlockedAddressError'
  }
}

export type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | LookupAddress[],
  family?: number,
) => void
export type LookupFn = (hostname: string, options: LookupOptions, callback: LookupCallback) => void

/**
 * The check pinned to the socket (§7.2): resolve every address, refuse if any
 * of them is blocked — a name that resolves to one public and one private
 * address is a rebinding attempt, not a mixed host — and hand undici the
 * first. There is no window between "checked" and "connected" for a DNS
 * answer to change in, which is the reason the package is adopted at all.
 */
export function guardedLookup(resolver: DnsResolver, allowPrivateNetworks: boolean): LookupFn {
  return (hostname, options, callback) => {
    if (!allowPrivateNetworks && isLocalhostName(hostname)) {
      callback(new BlockedAddressError(hostname))
      return
    }
    resolver.lookup(hostname, { all: true, order: 'verbatim' }, (err, addresses) => {
      if (err) {
        callback(err)
        return
      }
      if (addresses.length === 0) {
        callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }))
        return
      }
      if (!allowPrivateNetworks && addresses.some((entry) => isBlockedAddress(entry.address))) {
        callback(new BlockedAddressError(hostname))
        return
      }
      if (options.all) {
        callback(null, addresses)
        return
      }
      callback(null, addresses[0].address, addresses[0].family)
    })
  }
}
```

`apps/api/src/webhooks/dns-resolver.ts`:
```ts
import { Injectable } from '@nestjs/common'
import dns, { type LookupAddress, type LookupAllOptions } from 'node:dns'

/**
 * The one thing about the egress guard that is injectable: where names come
 * from. `node:dns` in the process; a spy in the suite that makes a hostname
 * move to a private address between the form and the delivery.
 */
@Injectable()
export class DnsResolver {
  lookup(
    hostname: string,
    options: LookupAllOptions,
    callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
  ): void {
    dns.lookup(hostname, options, callback)
  }
}
```

`apps/api/src/webhooks/http-client.ts`:
```ts
import { Injectable, type OnModuleDestroy } from '@nestjs/common'
import { isIP } from 'node:net'
import { Agent, fetch, type Response } from 'undici'
import { ConfigService } from '../config/config.module'
import { DnsResolver } from './dns-resolver'
import { BlockedAddressError, guardedLookup, PRIVATE_ADDRESS, UNRESOLVED_HOST, type LookupFn } from './egress-guard'

/** In-flight deliveries per process, and the agent's connection pool with it (§6.1). */
export const CONNECTIONS = 8

export type SendInit = {
  method: 'POST'
  headers: Record<string, string>
  body: string
  signal: AbortSignal
}

/**
 * One `undici.Agent` for every delivery, built once: its `connect.lookup` is
 * the guarded one, so the address rule runs inside the connection rather
 * than before it. `redirect: 'manual'` on every request — a 3xx is answered,
 * never followed (§7.2).
 */
@Injectable()
export class WebhookHttpClient implements OnModuleDestroy {
  private readonly lookup: LookupFn
  private readonly agent: Agent

  constructor(resolver: DnsResolver, config: ConfigService) {
    this.lookup = guardedLookup(resolver, config.get().webhooks.allowPrivateNetworks)
    // If undici's declared `connect.lookup` type disagrees with `LookupFn` in
    // a detail, cast here (`this.lookup as never`) rather than loosening the guard's own type.
    this.agent = new Agent({ connections: CONNECTIONS, connect: { lookup: this.lookup } })
  }

  send(url: string, init: SendInit): Promise<Response> {
    return fetch(url, { ...init, dispatcher: this.agent, redirect: 'manual' })
  }

  /**
   * The creation-time check (§7.2): the same lookup, once, so an owner is
   * told at the form rather than in the log. A literal was classified by
   * `checkWebhookUrl` already and resolves to itself.
   */
  resolveForSave(host: string): Promise<string | null> {
    if (isIP(host)) return Promise.resolve(null)
    return new Promise((resolve) => {
      this.lookup(host, {}, (err) => {
        if (!err) resolve(null)
        else resolve(err instanceof BlockedAddressError ? PRIVATE_ADDRESS : UNRESOLVED_HOST)
      })
    })
  }

  async onModuleDestroy(): Promise<void> {
    await this.agent.close()
  }
}
```

`apps/api/src/webhooks/truncate.ts`:
```ts
/** How much of a response is read before the rest is abandoned (§6.3). */
export const READ_CAP_BYTES = 1024 * 1024

/** How much of it is kept as the row's `response`. */
export const STORED_BYTES = 4096

/**
 * The body up to `cap` bytes, then cancelled: the status decides the outcome
 * and the body is only kept for the log, so nothing past that is worth the
 * memory.
 */
export async function readCapped(body: ReadableStream<Uint8Array> | null, cap: number): Promise<Buffer> {
  if (!body) return Buffer.alloc(0)
  const reader = body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value))
      size += value.byteLength
      if (size >= cap) {
        await reader.cancel()
        break
      }
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks).subarray(0, cap)
}

/**
 * The first `max` bytes as text, cut back to a character boundary so a
 * multi-byte character straddling the cut is dropped rather than half-kept,
 * and decoded with replacement so an invalid body still stores something.
 */
export function truncateUtf8(bytes: Uint8Array, max: number): string {
  let end = Math.min(max, bytes.length)
  // The first excluded byte being a continuation byte means the cut is
  // inside a sequence: step back to that sequence's lead and drop it whole.
  if (end < bytes.length && (bytes[end] & 0xc0) === 0x80) {
    while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, end))
}
```

- [ ] **Step 5: One attempt**

`apps/api/src/webhooks/deliverer.ts`:
```ts
import { Injectable } from '@nestjs/common'
import { performance } from 'node:perf_hooks'
import type { Response } from 'undici'
import { ConfigService } from '../config/config.module'
import { BlockedAddressError } from './egress-guard'
import { WebhookHttpClient } from './http-client'
import { readCapped, STORED_BYTES, READ_CAP_BYTES, truncateUtf8 } from './truncate'

// The §6.4 sentences: one a person can act on, chosen from what the failure was.
export const PRIVATE_ADDRESS_AT_DELIVERY = 'The host resolves to a private address, which webhooks cannot reach.'
export const UNRESOLVED_HOST_AT_DELIVERY = 'The host could not be resolved.'
export const CONNECTION_REFUSED = 'The connection was refused.'
export const UNREADABLE_RESPONSE = 'The response could not be read.'
export const CONNECTION_FAILED = 'The connection failed.'
export const timeoutSentence = (ms: number): string => {
  const seconds = Math.round(ms / 1000)
  return `The endpoint did not answer within ${seconds} second${seconds === 1 ? '' : 's'}.`
}
export const tlsSentence = (reason: string): string => `The TLS handshake failed: ${reason}.`
export const redirectSentence = (status: number, location: string): string =>
  `Redirects are not followed (${status} to ${location}).`
export const answeredSentence = (status: number): string => `The endpoint answered ${status}.`

/** How much of a `Location` the redirect sentence carries. */
const LOCATION_CHARS = 200
/** How much of an underlying error message reaches the log line. */
const DETAIL_CHARS = 200

export type AttemptResult = {
  outcome: 'delivered' | 'failed'
  /** The HTTP status, or `null` when none was received. */
  code: number | null
  /** The §6.4 sentence, or `null` on success. */
  error: string | null
  /** The 4 KB excerpt, or `null` for an empty body. */
  response: string | null
  durationMs: number
  /** The error class for the log line — never the URL, the body or the response. */
  failure: string | null
  /** The underlying error's message, for the log line at `warn`; never stored. */
  detail: string | null
}

export type SendInput = { url: string; headers: Record<string, string>; body: string }

/**
 * Steps 4–6 of §6.3: one POST through the guarded agent, the response read
 * to the cap, and the outcome decided in order — a thrown error, a 3xx, a
 * 2xx, anything else. It knows nothing about rows or subscriptions; the
 * runner does.
 */
@Injectable()
export class WebhookDeliverer {
  constructor(
    private readonly http: WebhookHttpClient,
    private readonly config: ConfigService,
  ) {}

  async send(input: SendInput): Promise<AttemptResult> {
    const timeoutMs = this.config.get().webhooks.timeoutMs
    const started = performance.now()
    const elapsed = () => Math.round(performance.now() - started)
    const failed = (
      code: number | null,
      error: string,
      failure: string,
      response: string | null = null,
      detail: string | null = null,
    ): AttemptResult => ({ outcome: 'failed', code, error, response, durationMs: elapsed(), failure, detail })

    let res: Response
    try {
      res = await this.http.send(input.url, {
        method: 'POST',
        headers: input.headers,
        body: input.body,
        // The whole response, headers and body, within the one timeout.
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      const described = describeFailure(err, timeoutMs)
      return failed(null, described.sentence, described.failure, null, described.detail)
    }

    let excerpt: string | null
    try {
      const bytes = await readCapped(res.body, READ_CAP_BYTES)
      excerpt = bytes.length === 0 ? null : truncateUtf8(bytes, STORED_BYTES)
    } catch (err) {
      const described = describeFailure(err, timeoutMs)
      return described.failure === 'Timeout'
        ? failed(res.status, described.sentence, described.failure, null, described.detail)
        : failed(res.status, UNREADABLE_RESPONSE, 'ReadError', null, described.detail)
    }

    if (res.status >= 300 && res.status < 400) {
      const location = (res.headers.get('location') ?? '').slice(0, LOCATION_CHARS)
      return failed(res.status, redirectSentence(res.status, location), 'Redirect', excerpt)
    }
    if (res.status >= 200 && res.status < 300) {
      return { outcome: 'delivered', code: res.status, error: null, response: excerpt, durationMs: elapsed(), failure: null, detail: null }
    }
    return failed(res.status, answeredSentence(res.status), `Http${res.status}`, excerpt)
  }
}

/** The error under undici's `fetch failed`, however deep it is wrapped. */
function rootCause(err: unknown): unknown {
  let current = err
  for (let depth = 0; depth < 5; depth++) {
    const cause = typeof current === 'object' && current !== null && 'cause' in current ? current.cause : undefined
    if (cause === undefined || cause === null) return current
    current = cause
  }
  return current
}

function codeOf(err: unknown): string | null {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string' ? err.code : null
}

function messageOf(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\.$/, '').slice(0, DETAIL_CHARS)
}

const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
  'HOSTNAME_MISMATCH',
  'ERR_TLS_CERT_ALTNAME_INVALID',
])

function isTlsFailure(code: string | null): boolean {
  return code !== null && (TLS_CODES.has(code) || code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_') || code.startsWith('ERR_OSSL_'))
}

/** Which of the §6.4 sentences a thrown error earns, and the class the log names. */
function describeFailure(err: unknown, timeoutMs: number): { sentence: string; failure: string; detail: string } {
  const cause = rootCause(err)
  const detail = messageOf(cause)
  const name = cause instanceof Error ? cause.name : ''
  const code = codeOf(cause)
  if (cause instanceof BlockedAddressError) return { sentence: PRIVATE_ADDRESS_AT_DELIVERY, failure: 'BlockedAddress', detail }
  if (name === 'TimeoutError' || name === 'AbortError') return { sentence: timeoutSentence(timeoutMs), failure: 'Timeout', detail }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NONAME') return { sentence: UNRESOLVED_HOST_AT_DELIVERY, failure: code, detail }
  if (code === 'ECONNREFUSED') return { sentence: CONNECTION_REFUSED, failure: code, detail }
  if (isTlsFailure(code)) return { sentence: tlsSentence(detail), failure: code ?? 'TLS', detail }
  return { sentence: CONNECTION_FAILED, failure: code ?? name || 'Unknown', detail }
}
```
The `CONNECTION_FAILED` fallback (a reset, a broken pipe) is the one sentence §6.4 does not list; Task 7 records it in the spec.

`apps/api/test/helpers/webhook-receiver.ts`:
```ts
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type ReceivedRequest = { method: string; url: string; headers: IncomingHttpHeaders; body: string }

export type ReceiverAnswer = {
  status: number
  headers?: Record<string, string>
  body?: string | Buffer
  /** Hold the response for this long first — against a short `WEBHOOK_TIMEOUT_MS`. */
  stallMs?: number
}

export type Receiver = {
  /** `http://127.0.0.1:<port>/hook` — what a subscription points at. */
  url: string
  origin: string
  /** Every request received, in order, headers and raw body. */
  requests: ReceivedRequest[]
  /** What requests are answered with from now on; a function decides per request. */
  answer(next: ReceiverAnswer | ((req: ReceivedRequest) => ReceiverAnswer)): void
  close(): Promise<void>
}

/**
 * The endpoint every delivery suite talks to: `node:http` on the loopback
 * and an ephemeral port, recording what arrives and answering what the test
 * queued. Nothing leaves the machine — which is what
 * `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1` in the harness exists for.
 */
export async function startReceiver(): Promise<Receiver> {
  const requests: ReceivedRequest[] = []
  let current: ReceiverAnswer | ((req: ReceivedRequest) => ReceiverAnswer) = { status: 204 }
  const stalled = new Set<ServerResponse>()

  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const received: ReceivedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }
      requests.push(received)
      const answer = typeof current === 'function' ? current(received) : current
      const reply = () => {
        stalled.delete(res)
        res.writeHead(answer.status, answer.headers ?? {})
        res.end(answer.body)
      }
      if (!answer.stallMs) {
        reply()
        return
      }
      const timer = setTimeout(reply, answer.stallMs)
      timer.unref()
      stalled.add(res)
      res.on('close', () => {
        clearTimeout(timer)
        stalled.delete(res)
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`

  return {
    url: `${origin}/hook`,
    origin,
    requests,
    answer(next) {
      current = next
    },
    close() {
      for (const res of stalled) res.destroy()
      server.closeAllConnections()
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
```

`webhooks-core.module.ts` — providers gain `DnsResolver, WebhookHttpClient, WebhookDeliverer`; exports gain `DnsResolver, WebhookHttpClient, WebhookDeliverer`.

- [ ] **Step 6: Run, lint, commit**

Run: `npm test -w apps/api -- signature egress-guard truncate deliverer && npm run lint`
Expected: PASS — signing 3, snippet 4, `isBlockedAddress` 32 + 19 + 1, `isLocalhostName` 1, `checkWebhookUrl` 6, truncate 4, deliverer 6 + 1.

```bash
git add apps/api package-lock.json
git commit -m "feat(api): sign, guard and attempt a webhook delivery

The signature is HMAC-SHA256 over the timestamp and the exact bytes on the
wire, with a second v1 for the previous secret; the verification snippet
is one string the suite transpiles and runs against the signer. The
address rule runs inside undici's connect, on every resolved address, so
a name that moves between the form and the socket is refused at the
socket; a 3xx is never followed, the response is read to a megabyte and
kept to four kilobytes, and every failure is one sentence a person can act on."
```

---

### Task 4: The worker — lease, claim, one attempt end to end, backoff, pause, shutdown

**Files:**
- Create: `apps/api/src/webhooks/{runner.ts, lease.ts, worker.ts}`, `apps/api/src/common/rate-limit.counter.ts`, `apps/api/test/{lease.spec.ts, pause.spec.ts, webhook-delivery.e2e-spec.ts}`
- Modify: `apps/api/src/auth/guards/rate-limit.guard.ts`, `apps/api/src/db/redis.module.ts`, `apps/api/src/webhooks/webhooks-core.module.ts`, `apps/api/test/helpers/factory.ts`
- Test: the three new suites; `auth-rate-limit.e2e-spec`, `delivery.e2e-spec` and `shutdown.spec` (the guard refactor and the Redis hook move keep them green)

**Interfaces:**
- Consumes: `WebhookDeliverer`, `signatureHeader`, `unixSeconds`, `serialiseEnvelope`, `SecretBox`, `Clock`, `WebhookWakeup`, `nextAttemptAt`, `PING_EVENT`, `REDIS`, `apiVersion()`.
- Produces: `countHit(redis: Redis, key: string, windowMs: number): Promise<{ hits: number; resetInMs: number }>`; `LeaderLease` (`tryLead(now: number): Promise<boolean>`, `release(): Promise<void>`, `holding: boolean`, `instanceId`), `LEASE_KEY = 'q:wh:leader'`, `LEASE_TTL_MS = 30_000`, `LEASE_RENEW_MS = 10_000`; `DeliveryRunner.run(row: WebhookDeliveryDocument): Promise<RunOutcome>` with `RunOutcome = 'delivered' | 'failed' | 'deferred' | 'cancelled' | 'abandoned'`, `PAUSE_AFTER = 20`, `CLAIM_LOCK_MS = 60_000`, `CANCELLED_DELETED`, `CANCELLED_OFF`, `CANCELLED_PAUSED`, `CANCELLED_ENVIRONMENT`, `pausedReason(lastError)`; `WebhookWorker` (`wake()`, `runOnce(): Promise<number>`, `start()`, `stop()`, `isRunning`), `POLL_MS = 1_000`, `CONCURRENCY = 8`; factory `seedDelivery(app, options): Promise<string>` (the id).

- [ ] **Step 1: The shared counter, and Redis closing later**

`apps/api/src/common/rate-limit.counter.ts`:
```ts
import type Redis from 'ioredis'

export type RateLimitHit = { hits: number; resetInMs: number }

/**
 * One hit against a fixed window, as `RateLimitGuard` has always counted it —
 * lifted out so the webhook worker's per-subscription cap is the same
 * counter (§7.3) rather than a second one that fails differently.
 *
 * One round trip. The `NX` keeps the window anchored to the first hit: a
 * plain `pexpire` would let a steady stream push the deadline out forever.
 * `pttl` is what a caller that has to wait — or send `Retry-After` — needs.
 *
 * Throws on every way the counter can be wrong: an aborted `MULTI`, a
 * per-command error, a value that is not a number. What "fail closed" means
 * is the caller's: the guard answers 503, the worker defers the delivery.
 */
export async function countHit(redis: Redis, key: string, windowMs: number): Promise<RateLimitHit> {
  const result = await redis.multi().incr(key).pexpire(key, windowMs, 'NX').pttl(key).exec()
  if (!result) throw new Error('the transaction was aborted')
  for (const [error] of result) if (error) throw error
  const hits = result[0][1]
  const ttl = result[2][1]
  if (typeof hits !== 'number') throw new Error(`INCR returned ${typeof hits}, not a number`)
  return { hits, resetInMs: typeof ttl === 'number' && ttl > 0 ? ttl : windowMs }
}
```
`apps/api/src/auth/guards/rate-limit.guard.ts` — `count` keeps its `try`/`catch` and its 503, and its body becomes the one call (if the file-storage plan's `Retry-After` reads a window value here, `resetInMs` is that value):
```ts
  private async count(key: string, windowMs: number): Promise<number> {
    try {
      const { hits } = await countHit(this.redis, key, windowMs)
      return hits
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.warn(`Rate limit counter unavailable for ${key}: ${reason}`)
      throw new HttpException(
        { error: 'rate_limit_unavailable', message: 'Please try again shortly.' },
        HttpStatus.SERVICE_UNAVAILABLE,
      )
    }
  }
```
with `import { countHit } from '../../common/rate-limit.counter'`; the docblock on the old body moves onto `countHit`.

`apps/api/src/db/redis.module.ts` — the class implements `OnApplicationShutdown` instead of `OnModuleDestroy`, and the method is `onApplicationShutdown()` with the same body and this docblock line added: "In `onApplicationShutdown`, where Mongoose closes too: `onModuleDestroy` is the first hook `app.close()` runs, and the webhook worker uses it to release its lease and finish its in-flight attempts — which needs Redis and Mongo still open."

Run: `npm test -w apps/api -- auth-rate-limit delivery.e2e shutdown`
Expected: PASS — unchanged behaviour.

- [ ] **Step 2: Failing tests for the lease, the pause and the worker**

`apps/api/test/helpers/factory.ts` gains, beside `seedWebhook`:
```ts
export type SeedDeliveryOptions = {
  subscriptionId: string
  projectId: string | Types.ObjectId
  envId?: string | Types.ObjectId | null
  event?: string
  data?: unknown
  /** Defaults to now — due at once. */
  nextAttemptAt?: Date
  maxAttempts?: number
}

/**
 * A pending row, straight through the model, for a suite that wants to drive
 * the worker without publishing anything first.
 */
export async function seedDelivery(app: INestApplication, options: SeedDeliveryOptions): Promise<string> {
  const deliveries = app.get<Model<WebhookDeliveryDocument>>(getModelToken(WebhookDeliverySchemaClass.name))
  const now = options.nextAttemptAt ?? new Date()
  const id = newUlid(now.getTime())
  await deliveries.create({
    _id: id,
    projectId: new Types.ObjectId(options.projectId),
    subscriptionId: new Types.ObjectId(options.subscriptionId),
    event: options.event ?? 'content.published',
    envId: options.envId ? new Types.ObjectId(options.envId) : null,
    payload: { occurredAt: now, data: options.data ?? { items: [{ key: 'landing/hero', locale: 'en', version: 1 }] } },
    status: 'pending',
    attempts: 0,
    maxAttempts: options.maxAttempts ?? (options.event === 'ping' ? 1 : 6),
    nextAttemptAt: now,
    createdAt: now,
    log: [],
  })
  return id
}
```
(imports: `newUlid` from `../../src/common/ulid`, `WebhookDelivery as WebhookDeliverySchemaClass, type WebhookDeliveryDocument` from the schema.)

`apps/api/test/lease.spec.ts`:
```ts
import Redis from 'ioredis'
import { LEASE_KEY, LEASE_TTL_MS, LeaderLease } from '../src/webhooks/lease'
import { WebhookWorker } from '../src/webhooks/worker'
import { testRedisUrl, withTestApp, type TestApp } from './setup'

describe('the leader lease', () => {
  let harness: TestApp
  beforeAll(async () => {
    harness = await withTestApp()
  })
  afterAll(async () => {
    await harness?.close()
  })
  beforeEach(async () => {
    await harness.redis.del(LEASE_KEY)
  })

  it('is won by exactly one of two instances, and by the other once the first releases it', async () => {
    const a = new LeaderLease(harness.redis)
    const b = new LeaderLease(harness.redis)
    expect(await a.tryLead(Date.now())).toBe(true)
    expect(await b.tryLead(Date.now())).toBe(false)
    expect(await harness.redis.get(LEASE_KEY)).toBe(a.instanceId)
    const ttl = await harness.redis.pttl(LEASE_KEY)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(LEASE_TTL_MS)

    await a.release()
    expect(await harness.redis.get(LEASE_KEY)).toBeNull()
    expect(await b.tryLead(Date.now())).toBe(true)
    expect(await a.tryLead(Date.now())).toBe(false)
    await b.release()
  })

  it('renews only its own lease: a holder that lost it cannot extend somebody else’s', async () => {
    const a = new LeaderLease(harness.redis)
    const b = new LeaderLease(harness.redis)
    const start = Date.now()
    expect(await a.tryLead(start)).toBe(true)
    // The lease lapsed (a long pause) and b took it.
    await harness.redis.del(LEASE_KEY)
    expect(await b.tryLead(start)).toBe(true)
    // a's renewal, ten seconds on, finds b's id and gives up rather than extending it.
    expect(await a.tryLead(start + 10_001)).toBe(false)
    expect(await harness.redis.get(LEASE_KEY)).toBe(b.instanceId)
    // And a's release does not delete b's lease either.
    await a.release()
    expect(await harness.redis.get(LEASE_KEY)).toBe(b.instanceId)
    await b.release()
  })
})

describe('the worker loop', () => {
  it('takes the lease when it runs, and releases it on shutdown', async () => {
    const harness = await withTestApp({ env: { WEBHOOK_WORKER: '1' } })
    let closed = false
    try {
      const worker = harness.app.get(WebhookWorker)
      expect(worker.isRunning).toBe(true)
      worker.wake()
      // The first tick is a wake away; a bounded poll rather than a sleep.
      let holder: string | null = null
      for (let i = 0; i < 50 && holder === null; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        holder = await harness.redis.get(LEASE_KEY)
      }
      expect(holder).not.toBeNull()
      closed = true
      await harness.close()
      // Released explicitly on the way out, not left to lapse in thirty seconds.
      const probe = new Redis(testRedisUrl(), { maxRetriesPerRequest: 1 })
      try {
        expect(await probe.get(LEASE_KEY)).toBeNull()
      } finally {
        probe.disconnect()
      }
    } finally {
      if (!closed) await harness.close().catch(() => undefined)
    }
  })

  it('stays off under WEBHOOK_WORKER=0, which is what every other suite runs under', async () => {
    const harness = await withTestApp()
    try {
      expect(harness.app.get(WebhookWorker).isRunning).toBe(false)
    } finally {
      await harness.close()
    }
  })
})
```

`apps/api/test/pause.spec.ts`:
```ts
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { CANCELLED_PAUSED, PAUSE_AFTER, pausedReason } from '../src/webhooks/runner'
import { WebhookDelivery, type WebhookDeliveryDocument } from '../src/webhooks/schemas/webhook-delivery.schema'
import { WebhookSubscription, type WebhookSubscriptionDocument } from '../src/webhooks/schemas/webhook-subscription.schema'
import { WebhookWorker } from '../src/webhooks/worker'
import { seedDelivery, seedWebhook } from './helpers/factory'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

describe('the pause', () => {
  let harness: TestApp
  let worker: WebhookWorker
  let receiver: Receiver
  let subscriptions: Model<WebhookSubscriptionDocument>
  let deliveries: Model<WebhookDeliveryDocument>
  const projectId = new Types.ObjectId()
  let hook: string

  const subscription = () => subscriptions.findById(hook).lean().exec()
  const seed = (count: number, extra: { nextAttemptAt?: Date; event?: string } = {}) =>
    Promise.all(Array.from({ length: count }, () => seedDelivery(harness.app, { subscriptionId: hook, projectId, ...extra })))

  beforeAll(async () => {
    harness = await withTestApp()
    worker = harness.app.get(WebhookWorker)
    subscriptions = harness.app.get(getModelToken(WebhookSubscription.name))
    deliveries = harness.app.get(getModelToken(WebhookDelivery.name))
    receiver = await startReceiver()
    hook = (await seedWebhook(harness.app, { projectId, events: ['content.published'], url: receiver.url })).id
  })
  afterAll(async () => {
    await receiver.close()
    await harness?.close()
  })

  it('counts failed attempts across deliveries, and a success resets the count', async () => {
    receiver.answer({ status: 503 })
    await seed(PAUSE_AFTER - 1)
    expect(await worker.runOnce()).toBe(PAUSE_AFTER - 1)
    expect(await subscription()).toMatchObject({ active: true, consecutiveFailures: PAUSE_AFTER - 1, lastStatus: 'failed', lastCode: 503 })

    receiver.answer({ status: 204 })
    await seed(1)
    expect(await worker.runOnce()).toBe(1)
    expect(await subscription()).toMatchObject({ active: true, consecutiveFailures: 0, lastStatus: 'delivered', lastCode: 204, pausedAt: null })
  })

  it('pauses at twenty, with the reason, and cancels every waiting row', async () => {
    receiver.answer({ status: 503 })
    // Three rows that are not due: the pause has to cancel them without ever attempting them.
    const later = await seed(3, { nextAttemptAt: new Date(Date.now() + 3_600_000) })
    await seed(PAUSE_AFTER)
    await worker.runOnce()

    const paused = await subscription()
    expect(paused).toMatchObject({ active: false, pausedReason: pausedReason('The endpoint answered 503.') })
    expect(paused?.pausedReason).toBe('Paused after 20 consecutive failed deliveries; the last was: The endpoint answered 503.')
    expect(paused?.pausedAt).toBeInstanceOf(Date)
    expect(paused?.consecutiveFailures).toBeGreaterThanOrEqual(PAUSE_AFTER)

    const rows = await deliveries.find({ subscriptionId: hook }).lean().exec()
    expect(rows.filter((row) => row.status === 'pending' || row.status === 'delivering')).toHaveLength(0)
    for (const id of later) {
      expect(await deliveries.findById(id).lean().exec()).toMatchObject({ status: 'failed', lastError: CANCELLED_PAUSED, attempts: 0, nextAttemptAt: null })
    }
    // And nothing more is attempted for a paused subscription.
    const before = receiver.requests.length
    await seed(1)
    await worker.runOnce()
    expect(receiver.requests.length).toBe(before)
    expect(await deliveries.findOne({ subscriptionId: hook, attempts: 1, lastError: CANCELLED_PAUSED }).lean().exec()).not.toBeNull()
  })

  it('never counts a ping', async () => {
    await subscriptions.updateOne({ _id: hook }, { $set: { active: true, pausedAt: null, pausedReason: null, consecutiveFailures: 0 } })
    receiver.answer({ status: 503 })
    await seed(1, { event: 'ping' })
    await worker.runOnce()
    expect(await subscription()).toMatchObject({ active: true, consecutiveFailures: 0, lastStatus: 'failed', lastCode: 503 })
  })
})
```

`apps/api/test/webhook-delivery.e2e-spec.ts`:
```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { Environment, type EnvironmentDocument } from '../src/environments/schemas/environment.schema'
import { RETRY_DELAYS_MS } from '../src/webhooks/backoff'
import { Clock } from '../src/webhooks/clock'
import { CLAIM_LOCK_MS } from '../src/webhooks/runner'
import { WebhookDelivery, type WebhookDeliveryDocument } from '../src/webhooks/schemas/webhook-delivery.schema'
import { WebhookSubscription, type WebhookSubscriptionDocument } from '../src/webhooks/schemas/webhook-subscription.schema'
import { SecretBox } from '../src/webhooks/secret-box'
import { signBody } from '../src/webhooks/signing'
import { WebhookWorker } from '../src/webhooks/worker'
import { createProject, docs, registerAndLogin, seedDelivery, seedWebhook, type TestProject } from './helpers/factory'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

/**
 * A recorded request, verified against one secret at the byte level. The
 * snippet's own five-minute window is against the wall clock, and the clock
 * under test has been walked a day ahead of it — `signature.spec` is where
 * the snippet itself is proved.
 */
function verifies(req: { headers: Record<string, unknown>; body: string }, secret: string): boolean {
  const header = String(req.headers['quillet-signature'])
  const t = Number(header.split(',')[0].slice(2))
  const expected = signBody(secret, t, req.body)
  return header.split(',').slice(1).some((part) => part === `v1=${expected}`)
}

describe('webhook delivery', () => {
  let harness: TestApp
  let app: INestApplication
  let worker: WebhookWorker
  let receiver: Receiver
  let deliveries: Model<WebhookDeliveryDocument>
  let subscriptions: Model<WebhookSubscriptionDocument>
  let project: TestProject
  let mainId: string
  let cookie: string[]
  /** The faked clock: every "now" the worker reads. */
  let now: Date
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms)
  }

  const row = (id: string) => deliveries.findById(id).lean().exec()

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    worker = app.get(WebhookWorker)
    deliveries = app.get(getModelToken(WebhookDelivery.name))
    subscriptions = app.get(getModelToken(WebhookSubscription.name))
    receiver = await startReceiver()
    now = new Date()
    jest.spyOn(app.get(Clock), 'now').mockImplementation(() => now)
    cookie = (await registerAndLogin(app)).cookie
    project = await createProject(app, cookie)
    const environments = app.get<Model<EnvironmentDocument>>(getModelToken(Environment.name))
    mainId = String((await environments.findOne({ projectId: new Types.ObjectId(project.id) }).lean().exec())?._id)
  }, 60_000)

  afterAll(async () => {
    jest.restoreAllMocks()
    await receiver.close()
    await harness?.close()
  })
  afterEach(() => {
    receiver.requests.length = 0
    receiver.answer({ status: 204 })
  })

  it('delivers a published batch with the four headers, a verifying signature and attempt 1', async () => {
    const hook = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: receiver.url, envIds: [mainId] })
    const content = docs(app, cookie, project.slug, 'main')
    await content.put('landing/hero', 'en', { type: 'json', content: { h: 1 } }).expect(200)
    await content.publish([{ key: 'landing/hero' }]).expect(200)

    expect(await worker.runOnce()).toBe(1)
    expect(receiver.requests).toHaveLength(1)
    const [req] = receiver.requests
    const stored = await deliveries.findOne({ subscriptionId: hook.id }).lean().exec()
    expect(req.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(req.headers['user-agent']).toBe('quillet/0.0.0')
    expect(req.headers['quillet-event']).toBe('content.published')
    expect(req.headers['quillet-delivery']).toBe(stored?._id)
    expect(req.headers['quillet-signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)
    expect(verifies(req, hook.secret)).toBe(true)
    expect(JSON.parse(req.body)).toEqual({
      id: stored?._id,
      type: 'content.published',
      project: project.slug,
      env: 'main',
      occurredAt: stored?.payload.occurredAt.toISOString(),
      attempt: 1,
      data: { items: [{ key: 'landing/hero', locale: 'en', version: 1 }] },
    })
    // The key order is the documented one, byte for byte.
    expect(req.body.startsWith('{"id":"')).toBe(true)
    expect(stored).toMatchObject({ status: 'delivered', attempts: 1, lastCode: 204, lastError: null, response: null, nextAttemptAt: null, lockedUntil: null })
    expect(stored?.completedAt).toEqual(now)
    expect(stored?.log).toEqual([{ at: now, code: 204, error: null, durationMs: expect.any(Number) }])
    expect(await subscriptions.findById(hook.id).lean().exec()).toMatchObject({ lastDeliveryAt: now, lastStatus: 'delivered', lastCode: 204, consecutiveFailures: 0 })
  })

  it('schedules a failed attempt one minute later, then five, thirty, two hours, twelve — then gives up', async () => {
    receiver.answer({ status: 503, body: 'busy' })
    const hook = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: receiver.url })
    const id = await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id, envId: mainId, nextAttemptAt: now })

    expect(await worker.runOnce()).toBe(1)
    expect(await row(id)).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastCode: 503,
      lastError: 'The endpoint answered 503.',
      response: 'busy',
      nextAttemptAt: new Date(now.getTime() + 60_000),
      lockedUntil: null,
      completedAt: null,
    })
    // Not due yet: nothing is claimed.
    expect(await worker.runOnce()).toBe(0)
    expect(receiver.requests).toHaveLength(1)

    for (const [index, delay] of RETRY_DELAYS_MS.entries()) {
      advance(delay)
      expect(await worker.runOnce()).toBe(1)
      const attempt = index + 2
      const after = await row(id)
      expect(after?.attempts).toBe(attempt)
      expect(JSON.parse(receiver.requests.at(-1)!.body).attempt).toBe(attempt)
      if (attempt < 6) expect(after?.nextAttemptAt).toEqual(new Date(now.getTime() + RETRY_DELAYS_MS[index + 1]))
    }
    const done = await row(id)
    expect(done).toMatchObject({ status: 'failed', attempts: 6, nextAttemptAt: null, lastError: 'The endpoint answered 503.' })
    expect(done?.completedAt).toEqual(now)
    expect(done?.log).toHaveLength(6)
    expect(receiver.requests).toHaveLength(6)
    expect(await subscriptions.findById(hook.id).lean().exec()).toMatchObject({ consecutiveFailures: 6, lastStatus: 'failed', lastCode: 503 })
  })

  it('fails a 3xx with the target in the sentence, and never follows it', async () => {
    receiver.answer({ status: 301, headers: { location: 'https://www.example.com/moved' } })
    const hook = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: receiver.url })
    const id = await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id, nextAttemptAt: now })
    await worker.runOnce()
    expect(await row(id)).toMatchObject({ status: 'pending', lastCode: 301, lastError: 'Redirects are not followed (301 to https://www.example.com/moved).' })
    expect(receiver.requests).toHaveLength(1)
  })

  it('stores four kilobytes of a two-megabyte answer', async () => {
    receiver.answer({ status: 200, body: Buffer.alloc(2 * 1024 * 1024, 'y') })
    const hook = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: receiver.url })
    const id = await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id, nextAttemptAt: now })
    await worker.runOnce()
    const stored = await row(id)
    expect(stored?.status).toBe('delivered')
    expect(stored?.response).toBe('y'.repeat(4096))
  })

  it('signs with the previous secret for twenty-four hours after a rotate, then drops it', async () => {
    const hook = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: receiver.url })
    const box = app.get(SecretBox)
    const previous = 'whsec_previous'
    await subscriptions.updateOne(
      { _id: hook.id },
      { $set: { previousSecretEnc: box.seal(previous, hook.id), previousSecretExpiresAt: new Date(now.getTime() + 24 * 3_600_000) } },
    )
    await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id, nextAttemptAt: now })
    await worker.runOnce()
    let req = receiver.requests.at(-1)!
    expect(String(req.headers['quillet-signature']).split(',')).toHaveLength(3)
    expect(verifies(req, hook.secret)).toBe(true)
    expect(verifies(req, previous)).toBe(true)

    advance(24 * 3_600_000 + 1)
    await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id, nextAttemptAt: now })
    await worker.runOnce()
    req = receiver.requests.at(-1)!
    expect(String(req.headers['quillet-signature']).split(',')).toHaveLength(2)
    expect(verifies(req, previous)).toBe(false)
    expect(await subscriptions.findById(hook.id).lean().exec()).toMatchObject({ previousSecretEnc: null, previousSecretExpiresAt: null })
  })

  it('cancels a row whose subscription was turned off or deleted', async () => {
    const off = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: receiver.url })
    const gone = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: receiver.url })
    const offRow = await seedDelivery(app, { subscriptionId: off.id, projectId: project.id, nextAttemptAt: now })
    const goneRow = await seedDelivery(app, { subscriptionId: gone.id, projectId: project.id, nextAttemptAt: now })
    await subscriptions.updateOne({ _id: off.id }, { $set: { active: false } })
    await subscriptions.deleteOne({ _id: gone.id })
    expect(await worker.runOnce()).toBe(2)
    expect(await row(offRow)).toMatchObject({ status: 'failed', lastError: 'Cancelled: the subscription was turned off.', nextAttemptAt: null })
    expect(await row(goneRow)).toMatchObject({ status: 'failed', lastError: 'Cancelled: the subscription was deleted.', nextAttemptAt: null })
    expect(receiver.requests).toHaveLength(0)
  })

  it('claims each row once, however many workers race for it', async () => {
    const hook = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: receiver.url })
    const id = await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id, nextAttemptAt: now })
    const [a, b] = await Promise.all([worker.runOnce(), worker.runOnce()])
    expect(a + b).toBe(1)
    expect(receiver.requests).toHaveLength(1)
    expect(await row(id)).toMatchObject({ status: 'delivered', attempts: 1 })
  })

  it('re-claims a row a crashed worker left locked, once its lock expires, and that attempt was spent', async () => {
    const hook = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: receiver.url })
    const id = await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id, nextAttemptAt: now })
    await deliveries.updateOne({ _id: id }, { $set: { status: 'delivering', lockedUntil: new Date(now.getTime() + CLAIM_LOCK_MS), lastAttemptAt: now }, $inc: { attempts: 1 } })
    expect(await worker.runOnce()).toBe(0)
    advance(CLAIM_LOCK_MS + 1)
    expect(await worker.runOnce()).toBe(1)
    expect(await row(id)).toMatchObject({ status: 'delivered', attempts: 2 })
    expect(JSON.parse(receiver.requests[0].body).attempt).toBe(2)
  })
})

describe('the per-subscription cap', () => {
  it('defers, rather than sends, past it — and a deferral is not an attempt', async () => {
    const capped = await withTestApp({ env: { WEBHOOK_RATE_LIMIT: '2' } })
    const local = await startReceiver()
    try {
      const cappedNow = new Date()
      jest.spyOn(capped.app.get(Clock), 'now').mockImplementation(() => cappedNow)
      const projectId = new Types.ObjectId()
      const hook = await seedWebhook(capped.app, { projectId, events: ['content.published'], url: local.url })
      const ids = await Promise.all([1, 2, 3].map(() => seedDelivery(capped.app, { subscriptionId: hook.id, projectId, nextAttemptAt: cappedNow })))
      expect(await capped.app.get(WebhookWorker).runOnce()).toBe(2)
      expect(local.requests).toHaveLength(2)
      const model = capped.app.get<Model<WebhookDeliveryDocument>>(getModelToken(WebhookDelivery.name))
      const rows = await Promise.all(ids.map((id) => model.findById(id).lean().exec()))
      const deferred = rows.filter((r) => r?.status === 'pending')
      expect(deferred).toHaveLength(1)
      // Nothing counted, nothing logged, due at the end of the window.
      expect(deferred[0]).toMatchObject({ attempts: 0, log: [], lastError: null })
      expect(deferred[0]?.nextAttemptAt?.getTime()).toBeGreaterThan(cappedNow.getTime())
      expect(deferred[0]?.nextAttemptAt?.getTime()).toBeLessThanOrEqual(cappedNow.getTime() + 60_000)
    } finally {
      jest.restoreAllMocks()
      await local.close()
      await capped.close()
    }
  })
})
```

Run: `npm test -w apps/api -- lease pause webhook-delivery`
Expected: FAIL — `../src/webhooks/lease`, `runner`, `worker` do not exist; `seedDelivery` is not exported.

- [ ] **Step 3: The lease**

`apps/api/src/webhooks/lease.ts`:
```ts
import { Inject, Injectable } from '@nestjs/common'
import type Redis from 'ioredis'
import { randomBytes } from 'node:crypto'
import { REDIS } from '../db/redis.module'

export const LEASE_KEY = 'q:wh:leader'
export const LEASE_TTL_MS = 30_000
export const LEASE_RENEW_MS = 10_000

// Compare-and-PEXPIRE / compare-and-DEL as one script each, so a replica that
// lost the lease during a GC pause cannot renew or delete somebody else's.
const RENEW = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end`
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`

/**
 * Which replica polls (§6.2). Every replica tries on every tick; one wins and
 * polls Mongo; the rest sleep. A leader that dies stops renewing and the
 * lease lapses within thirty seconds. This exists so ten replicas are not ten
 * pollers of one collection — not for correctness, which is the Mongo claim.
 */
@Injectable()
export class LeaderLease {
  readonly instanceId = randomBytes(8).toString('hex')
  private held = false
  private renewedAt = 0

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  get holding(): boolean {
    return this.held
  }

  /** Whether this instance holds the lease now — taken, kept, or renewed if ten seconds have passed. */
  async tryLead(now: number): Promise<boolean> {
    if (this.held) {
      if (now - this.renewedAt < LEASE_RENEW_MS) return true
      const renewed = await this.redis.eval(RENEW, 1, LEASE_KEY, this.instanceId, LEASE_TTL_MS)
      this.held = renewed === 1
      if (this.held) this.renewedAt = now
      return this.held
    }
    const set = await this.redis.set(LEASE_KEY, this.instanceId, 'PX', LEASE_TTL_MS, 'NX')
    this.held = set === 'OK'
    if (this.held) this.renewedAt = now
    return this.held
  }

  /** On shutdown: hand the lease over at once rather than in thirty seconds. Best effort. */
  async release(): Promise<void> {
    if (!this.held) return
    this.held = false
    await this.redis.eval(RELEASE, 1, LEASE_KEY, this.instanceId).catch(() => undefined)
  }
}
```

- [ ] **Step 4: The runner — §6.3 and §6.5**

`apps/api/src/webhooks/runner.ts`:
```ts
import { Inject, Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type Redis from 'ioredis'
import type { Model } from 'mongoose'
import { countHit } from '../common/rate-limit.counter'
import { ConfigService } from '../config/config.module'
import { REDIS } from '../db/redis.module'
import { Environment, type EnvironmentDocument } from '../environments/schemas/environment.schema'
import { apiVersion } from '../openapi/workspace'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import { nextAttemptAt } from './backoff'
import { Clock } from './clock'
import { WebhookDeliverer, type AttemptResult } from './deliverer'
import { serialiseEnvelope } from './envelope'
import { PING_EVENT } from './events'
import { WebhookDelivery, type DeliveryLogEntry, type WebhookDeliveryDocument } from './schemas/webhook-delivery.schema'
import {
  WebhookSubscription,
  type WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { SecretBox } from './secret-box'
import { signatureHeader, unixSeconds } from './signing'

/** Failed attempts, across deliveries, at which a subscription is paused (§6.5). */
export const PAUSE_AFTER = 20
/** How long a claim holds a row: well past the request timeout (§3.2). */
export const CLAIM_LOCK_MS = 60_000
/** The per-subscription cap's window (§7.3). */
const RATE_CAP_WINDOW_MS = 60_000
/** Failing closed, for the worker, means deferred by this much — not sent uncounted. */
const RATE_CAP_UNAVAILABLE_DEFER_MS = 5_000

export const CANCELLED_DELETED = 'Cancelled: the subscription was deleted.'
export const CANCELLED_OFF = 'Cancelled: the subscription was turned off.'
export const CANCELLED_PAUSED = 'Cancelled: the subscription was paused.'
export const CANCELLED_ENVIRONMENT = 'Cancelled: the environment was deleted.'

export const pausedReason = (lastError: string): string =>
  `Paused after ${PAUSE_AFTER} consecutive failed deliveries; the last was: ${lastError}`

export type RunOutcome = 'delivered' | 'failed' | 'deferred' | 'cancelled' | 'abandoned'

/**
 * One attempt on a claimed row, start to finish (§6.3), and the pause (§6.5).
 *
 * Shared by the worker and by the test route, which delivers a `ping`
 * synchronously through exactly this code — guard, sign, timeout, excerpt —
 * so "does this work?" is answered by the thing that will do the work.
 *
 * Nothing thrown reaches the caller: a Mongo error writing the outcome is
 * logged with the delivery id and the row is left `delivering` for its lock
 * to expire, which re-runs the attempt. That is a duplicate a consumer's
 * `id` dedup absorbs, and it beats a row nobody ever finishes.
 */
@Injectable()
export class DeliveryRunner {
  private readonly logger = new Logger(DeliveryRunner.name)
  /** `apps/api/package.json`'s version, read once at boot: `quillet/0.0.0` until releases are tagged. */
  private readonly userAgent = `quillet/${apiVersion()}`

  constructor(
    @InjectModel(WebhookSubscription.name)
    private readonly subscriptions: Model<WebhookSubscriptionDocument>,
    @InjectModel(WebhookDelivery.name) private readonly deliveries: Model<WebhookDeliveryDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly box: SecretBox,
    private readonly deliverer: WebhookDeliverer,
    private readonly config: ConfigService,
    private readonly clock: Clock,
  ) {}

  /** `row` has been claimed: `delivering`, `attempts` already counting this one. */
  async run(row: WebhookDeliveryDocument): Promise<RunOutcome> {
    try {
      return await this.attempt(row)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.error(`Delivery ${row._id} attempt ${row.attempts} could not be recorded: ${reason}`)
      return 'abandoned'
    }
  }

  private async attempt(row: WebhookDeliveryDocument): Promise<RunOutcome> {
    const now = this.clock.now()

    // 1. The subscription, as it is now — deleted or off since the row was written is the race this closes.
    const subscription = await this.subscriptions.findById(row.subscriptionId).exec()
    if (!subscription) return this.cancel(row, CANCELLED_DELETED, now)
    if (!subscription.active) {
      return this.cancel(row, subscription.pausedAt ? CANCELLED_PAUSED : CANCELLED_OFF, now)
    }

    // 2. The per-subscription cap. Over it: back to pending at the end of the
    // window, the attempt un-counted. A ping is bounded by its own route's
    // guard and is an owner waiting at a button, so it is not deferred.
    if (row.event !== PING_EVENT) {
      const wait = await this.overCap(subscription._id.toString())
      if (wait !== null) {
        await this.defer(row, new Date(now.getTime() + wait))
        return 'deferred'
      }
    }

    // 3. The body: the stored payload plus what only the row knows, signed
    // with the current secret and, inside its 24 hours, the previous one.
    const project = await this.projects.findById(row.projectId).select({ slug: 1 }).lean<{ slug: string } | null>().exec()
    if (!project) return this.cancel(row, CANCELLED_DELETED, now)
    let env: string | null = null
    if (row.envId) {
      const environment = await this.environments.findById(row.envId).select({ key: 1 }).lean<{ key: string } | null>().exec()
      if (!environment) return this.cancel(row, CANCELLED_ENVIRONMENT, now)
      env = environment.key
    }
    const body = serialiseEnvelope({
      id: row._id,
      type: row.event,
      project: project.slug,
      env,
      occurredAt: row.payload.occurredAt.toISOString(),
      attempt: row.attempts,
      data: row.payload.data,
    })
    const aad = subscription._id.toString()
    const secrets = [this.box.open(subscription.secretEnc, aad)]
    const previousLive =
      subscription.previousSecretEnc !== null &&
      subscription.previousSecretExpiresAt !== null &&
      subscription.previousSecretExpiresAt.getTime() > now.getTime()
    if (previousLive && subscription.previousSecretEnc) secrets.push(this.box.open(subscription.previousSecretEnc, aad))
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      'user-agent': this.userAgent,
      'quillet-event': row.event,
      'quillet-delivery': row._id,
      'quillet-signature': signatureHeader(secrets, unixSeconds(now), body),
    }

    // 4–6.
    const result = await this.deliverer.send({ url: subscription.url, headers, body })

    // 7. The row, then the subscription, then — at twenty — the pause.
    const finishedAt = this.clock.now()
    const delivered = result.outcome === 'delivered'
    const next = delivered ? null : nextAttemptAt(row.attempts, row.maxAttempts, finishedAt)
    const terminal = delivered || next === null
    const entry: DeliveryLogEntry = { at: finishedAt, code: result.code, error: result.error, durationMs: result.durationMs }
    // Conditional on `delivering`: a row cancelled while this attempt was in flight stays cancelled.
    await this.deliveries
      .updateOne(
        { _id: row._id, status: 'delivering' },
        {
          $set: {
            status: delivered ? 'delivered' : next ? 'pending' : 'failed',
            nextAttemptAt: next,
            lockedUntil: null,
            lastCode: result.code,
            lastError: result.error,
            response: result.response,
            completedAt: terminal ? finishedAt : null,
          },
          $push: { log: entry },
        },
      )
      .exec()

    const isPing = row.event === PING_EVENT
    const clearPrevious = subscription.previousSecretEnc !== null && !previousLive
    const updated = await this.subscriptions
      .findOneAndUpdate(
        { _id: subscription._id },
        {
          $set: {
            lastDeliveryAt: finishedAt,
            lastStatus: delivered ? 'delivered' : 'failed',
            lastCode: result.code,
            ...(clearPrevious ? { previousSecretEnc: null, previousSecretExpiresAt: null } : {}),
            // A ping is the owner testing, not the world failing: it moves neither way.
            ...(delivered && !isPing ? { consecutiveFailures: 0 } : {}),
          },
          ...(!delivered && !isPing ? { $inc: { consecutiveFailures: 1 } } : {}),
        },
        { new: true },
      )
      .exec()

    this.report(row, result)
    if (!delivered && !isPing && updated?.consecutiveFailures === PAUSE_AFTER) {
      await this.pause(updated, result.error ?? '', finishedAt)
    }
    return delivered ? 'delivered' : 'failed'
  }

  /** Over the cap: how long to wait, or `null` when the delivery may go now. */
  private async overCap(subscriptionId: string): Promise<number | null> {
    const limit = this.config.get().webhooks.rateLimit
    try {
      const { hits, resetInMs } = await countHit(this.redis, `q:ratelimit:webhook:${subscriptionId}`, RATE_CAP_WINDOW_MS)
      return hits > limit ? resetInMs : null
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.warn(`Rate cap counter unavailable for subscription ${subscriptionId}: ${reason}`)
      return RATE_CAP_UNAVAILABLE_DEFER_MS
    }
  }

  private async defer(row: WebhookDeliveryDocument, until: Date): Promise<void> {
    // Not a failure, not logged, and not an attempt: the claim's increment is undone.
    await this.deliveries
      .updateOne({ _id: row._id, status: 'delivering' }, { $set: { status: 'pending', nextAttemptAt: until, lockedUntil: null }, $inc: { attempts: -1 } })
      .exec()
  }

  private async cancel(row: WebhookDeliveryDocument, sentence: string, now: Date): Promise<RunOutcome> {
    await this.deliveries
      .updateOne(
        { _id: row._id, status: 'delivering' },
        { $set: { status: 'failed', lastError: sentence, nextAttemptAt: null, lockedUntil: null, completedAt: now } },
      )
      .exec()
    return 'cancelled'
  }

  /**
   * The pause (§6.5): off, with the reason, and every waiting row of the
   * subscription cancelled — a paused endpoint is a dead one, and a queue of
   * retries against it would keep the dashboard's status moving for a
   * subscription that is off. `active: true` in the filter, so two attempts
   * reaching twenty at once pause it once.
   */
  private async pause(subscription: WebhookSubscriptionDocument, lastError: string, now: Date): Promise<void> {
    const paused = await this.subscriptions
      .updateOne(
        { _id: subscription._id, active: true },
        { $set: { active: false, pausedAt: now, pausedReason: pausedReason(lastError) } },
      )
      .exec()
    if (paused.modifiedCount === 0) return
    await this.deliveries
      .updateMany(
        { subscriptionId: subscription._id, status: { $in: ['pending', 'delivering'] } },
        { $set: { status: 'failed', lastError: CANCELLED_PAUSED, nextAttemptAt: null, lockedUntil: null, completedAt: now } },
      )
      .exec()
    this.logger.warn(`Subscription ${subscription._id} paused after ${PAUSE_AFTER} consecutive failed deliveries`)
  }

  /**
   * §7.5: the delivery id, the subscription id, the event, the attempt, the
   * status code or the error class, and the duration. Never the URL, the
   * body, the secret, the signature or the response. The underlying error's
   * message goes with a failure, at `warn`, and is not stored.
   */
  private report(row: WebhookDeliveryDocument, result: AttemptResult): void {
    const line =
      `Delivery ${row._id} (${row.event}) for subscription ${row.subscriptionId} ` +
      `attempt ${row.attempts}/${row.maxAttempts}: ` +
      (result.outcome === 'delivered' ? `delivered ${result.code}` : `failed ${result.failure}`) +
      ` in ${result.durationMs}ms`
    if (result.outcome === 'delivered') this.logger.log(line)
    else this.logger.warn(result.detail ? `${line} — ${result.detail}` : line)
  }
}
```

- [ ] **Step 5: The worker**

`apps/api/src/webhooks/worker.ts`:
```ts
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { ConfigService } from '../config/config.module'
import { Clock } from './clock'
import { LeaderLease } from './lease'
import { CLAIM_LOCK_MS, DeliveryRunner } from './runner'
import { WebhookDelivery, type WebhookDeliveryDocument } from './schemas/webhook-delivery.schema'
import { WebhookWakeup } from './wakeup'

/** How long a tick sleeps when nothing wakes it (§6.1). */
export const POLL_MS = 1_000
/** In-flight deliveries per process. Past it, due rows wait for the next claim. */
export const CONCURRENCY = 8

/**
 * The loop (§6.1): sleep until the earlier of the poll interval or a
 * `wake()`, try to become the leader, and while leader claim and deliver
 * until nothing is due.
 *
 * Started in `onApplicationBootstrap` and stopped in `onModuleDestroy` — the
 * first hook `app.close()` runs, so the lease is released and the in-flight
 * attempts have finished before Mongo and Redis close in
 * `onApplicationShutdown`. `WEBHOOK_WORKER=0` leaves it unstarted, which is
 * what the suites set so they can drive delivery by hand through `runOnce`.
 */
@Injectable()
export class WebhookWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(WebhookWorker.name)
  private running = false
  private loop: Promise<void> | null = null

  constructor(
    @InjectModel(WebhookDelivery.name) private readonly deliveries: Model<WebhookDeliveryDocument>,
    private readonly runner: DeliveryRunner,
    private readonly lease: LeaderLease,
    private readonly wakeup: WebhookWakeup,
    private readonly clock: Clock,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.get().webhooks.worker) {
      this.logger.log('webhooks.worker.disabled: WEBHOOK_WORKER=0, this process delivers nothing')
      return
    }
    this.start()
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop()
  }

  get isRunning(): boolean {
    return this.running
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.loop = this.run()
  }

  /** Finishes or abandons the pass in progress, then hands the lease over. */
  async stop(): Promise<void> {
    this.running = false
    this.wakeup.wake()
    await this.loop
    this.loop = null
    await this.lease.release()
  }

  /** The producer's nudge: poll now rather than at the next tick. */
  wake(): void {
    this.wakeup.wake()
  }

  private async run(): Promise<void> {
    while (this.running) {
      await this.wakeup.waitFor(POLL_MS)
      if (!this.running) break
      try {
        if (!(await this.lease.tryLead(Date.now()))) continue
        await this.runOnce()
      } catch (err) {
        // A tick that fails — Redis away, Mongo away — is the next tick's problem.
        const reason = err instanceof Error ? err.message : String(err)
        this.logger.error(`Webhook worker tick failed: ${reason}`)
      }
    }
  }

  /**
   * One leader-free pass: claim and deliver until nothing is due, at most
   * eight in flight, and answer how many rows finished — delivered, failed
   * or cancelled; a deferral is not finishing. The suites call this directly.
   */
  async runOnce(): Promise<number> {
    const inFlight = new Set<Promise<void>>()
    let finished = 0
    for (;;) {
      if (inFlight.size >= CONCURRENCY) {
        await Promise.race(inFlight)
        continue
      }
      const row = await this.claim()
      if (!row) break
      const task: Promise<void> = this.runner
        .run(row)
        .then((outcome) => {
          if (outcome === 'delivered' || outcome === 'failed' || outcome === 'cancelled') finished += 1
        })
        .finally(() => inFlight.delete(task))
      inFlight.add(task)
    }
    await Promise.all(inFlight)
    return finished
  }

  /**
   * The Mongo claim (§6.2), which is the correctness: one atomic update per
   * row, so even two leaders cannot both send the same attempt. A
   * `delivering` row past its lock is a crashed worker's and is claimed like
   * a pending one; its attempt was counted at claim time, so a crash spends
   * one of six.
   */
  private async claim(): Promise<WebhookDeliveryDocument | null> {
    const now = this.clock.now()
    return this.deliveries
      .findOneAndUpdate(
        {
          $or: [
            { status: 'pending', nextAttemptAt: { $lte: now } },
            { status: 'delivering', lockedUntil: { $lt: now } },
          ],
        },
        {
          $set: { status: 'delivering', lockedUntil: new Date(now.getTime() + CLAIM_LOCK_MS), lastAttemptAt: now },
          $inc: { attempts: 1 },
        },
        { sort: { nextAttemptAt: 1 }, new: true },
      )
      .exec()
  }
}
```

`webhooks-core.module.ts` — providers gain `LeaderLease, DeliveryRunner, WebhookWorker`; exports gain `DeliveryRunner, WebhookWorker`.

- [ ] **Step 6: Run everything, lint, commit**

Run: `npm test -w apps/api && npm run lint`
Expected: green — `lease.spec` 2 + 2, `pause.spec` 3, `webhook-delivery.e2e-spec` 8 + 1; `shutdown.spec` still passes with Redis closing later.

```bash
git add apps/api
git commit -m "feat(api): deliver webhooks — lease, claim, one attempt, backoff, pause

One replica polls, chosen by a Redis lease it renews with a
compare-and-expire; every row is owned by an atomic Mongo claim, which is
what keeps two leaders from sending one attempt. An attempt loads the
subscription as it is now, honours the per-subscription cap by deferring
rather than dropping, signs with the current secret and the previous one
inside its day, and writes the outcome conditionally so a cancelled row
stays cancelled. Twenty failed attempts pause the subscription and cancel
what was waiting. Redis now closes in onApplicationShutdown, so the
worker's onModuleDestroy can release its lease against a live connection."
```

---

### Task 5: The management API — CRUD, rotate, test, deliveries, redeliver, OpenAPI

**Files:**
- Create: `apps/api/src/webhooks/{inputs.ts, views.ts, views.schema.ts, webhooks.service.ts, webhooks.controller.ts, test-rate-limit.guard.ts, webhooks.module.ts}`, `apps/api/test/webhooks.e2e-spec.ts`
- Modify: `apps/api/src/openapi/{components.ts, parameters.ts, tags.ts}`, `apps/api/src/app.module.ts`, `apps/api/test/helpers/factory.ts` (`webhooks()` client), `apps/api/test/{openapi.spec.ts, views.e2e-spec.ts}`, `openapi.json`
- Test: `webhooks.e2e-spec.ts`, `openapi.spec.ts`, `views.e2e-spec.ts`

**Interfaces:**
- Consumes: `checkWebhookUrl`, `WebhookHttpClient.resolveForSave`, `SecretBox`, `DeliveryRunner.run`, `CLAIM_LOCK_MS`, `CANCELLED_OFF`, `WebhookWakeup`, `Clock`, `newUlid`, `isUlid`, `PING_EVENT`, `PING_MESSAGE`, `PING_MAX_ATTEMPTS`, `MAX_ATTEMPTS`, `MAX_SUBSCRIPTIONS`, `VERIFY_SNIPPET`, `EnvironmentsService.list`, `ProjectRoleGuard`/`projectOf`, `RequireRole`, `RateLimitGuard.with`, `FieldValidationException`, `FORM_FIELD`, `zodToFields`, `actorRef`, `ApiRoute`/`ApiResource`, `view`/`viewArray`, `SESSION_AUTH`.
- Produces: `WebhookView`, `CreatedWebhookView`, `WebhookPause`, `WebhookLastDelivery`, `DeliveryView`, `DeliveryDetailView`, `DeliveryAttempt`, `DeliveryPayload` (wire), `DeliveryPage`, `toWebhookView(sub, envKeys)`, `toDeliveryView(row, envKeys)`, `toDeliveryDetailView(row, envKeys)`; the zod views `webhookViewSchema`, `createdWebhookViewSchema`, `deliveryViewSchema`, `deliveryDetailViewSchema`, `deliveryPageSchema` and their nested `webhookPauseSchema`, `webhookLastDeliverySchema`, `deliveryAttemptSchema`, `deliveryPayloadSchema`; `createWebhookSchema`, `patchWebhookSchema`, `deliveriesQuerySchema`, `WebhookBody`, `WebhookPatch`, `DeliveriesQuery`; the sentences `COULD_NOT_SAVE_WEBHOOK`, `COULD_NOT_LIST_DELIVERIES`, `COULD_NOT_SEND_TEST`, `COULD_NOT_REDELIVER`, `NO_SUCH_WEBHOOK`, `NO_SUCH_DELIVERY`, `TOO_MANY_WEBHOOKS`, `TURN_ON_TO_TEST`, `TURN_ON_TO_REDELIVER`, `NO_SUCH_ENVIRONMENT`, `BAD_CURSOR`, `TEST_EVENTS_PER_MINUTE = 10`; `WebhooksService.{list, create, get, patch, remove, rotate, test, deliveries, delivery, redeliver}` taking `WebhookContext = { project: ProjectDocument; actor: Actor }`; the routes of §9 with operation ids `webhooks.list/create/get/update/delete/rotateSecret/test/listDeliveries/getDelivery/redeliver`; `PATH_PARAMETERS.webhook` (wire name `id`) and `PATH_PARAMETERS.deliveryId`; the `webhooks` tag; factory `webhooks(app, cookie, slug)` client `{ list(), create(body), get(id), patch(id, body), del(id), rotate(id), test(id), deliveries(id, params?), delivery(id, deliveryId), redeliver(id, deliveryId) }` and `TestWebhookView`.

- [ ] **Step 1: The failing e2e**

`apps/api/test/helpers/factory.ts` gains:
```ts
export type DeliveriesParams = { status?: string; limit?: number | string; cursor?: string }

/** Every webhook route of one project, as one owner. */
export type WebhooksClient = {
  list: () => request.Test
  create: (body: unknown) => request.Test
  get: (id: string) => request.Test
  patch: (id: string, body: unknown) => request.Test
  del: (id: string) => request.Test
  rotate: (id: string) => request.Test
  test: (id: string) => request.Test
  deliveries: (id: string, params?: DeliveriesParams) => request.Test
  delivery: (id: string, deliveryId: string) => request.Test
  redeliver: (id: string, deliveryId: string) => request.Test
}

export function webhooks(app: INestApplication, auth: TestAuth, projectSlug: string): WebhooksClient {
  const base = `/api/v1/projects/${projectSlug}/webhooks`
  const send = (method: 'get' | 'delete' | 'post' | 'patch', path: string, body?: unknown) => {
    const req = authorize(request(app.getHttpServer())[method](path), auth)
    return body === undefined ? req : req.send(body)
  }
  return {
    list: () => send('get', base),
    create: (body) => send('post', base, body),
    get: (id) => send('get', `${base}/${id}`),
    patch: (id, body) => send('patch', `${base}/${id}`, body),
    del: (id) => send('delete', `${base}/${id}`),
    rotate: (id) => send('post', `${base}/${id}/rotate-secret`),
    test: (id) => send('post', `${base}/${id}/test`),
    deliveries: (id, params = {}) => send('get', `${base}/${id}/deliveries${query({ ...params })}`),
    delivery: (id, deliveryId) => send('get', `${base}/${id}/deliveries/${deliveryId}`),
    redeliver: (id, deliveryId) => send('post', `${base}/${id}/deliveries/${deliveryId}/redeliver`),
  }
}
```

`apps/api/test/webhooks.e2e-spec.ts`:
```ts
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { Clock } from '../src/webhooks/clock'
import { SUBSCRIBABLE_EVENTS } from '../src/webhooks/events'
import { signBody } from '../src/webhooks/signing'
import { VERIFY_SNIPPET } from '../src/webhooks/verify-snippet'
import { WebhookWorker } from '../src/webhooks/worker'
import { createProject, docs, registerAndLogin, webhooks, type TestProject, type WebhooksClient } from './helpers/factory'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

const VIEW_KEYS = [
  'active', 'consecutiveFailures', 'createdAt', 'createdBy', 'envs', 'events', 'id', 'lastDelivery', 'name', 'paused', 'updatedAt', 'url', 'verifySnippet',
]

describe('the webhooks API', () => {
  let harness: TestApp
  let app: INestApplication
  let receiver: Receiver
  let owner: string[]
  let editor: string[]
  let project: TestProject
  let api: WebhooksClient
  let now: Date
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms)
  }
  const valid = () => ({ name: 'Marketing site', url: receiver.url, events: ['content.published', 'content.deleted'], envs: ['main'] })

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    receiver = await startReceiver()
    now = new Date()
    jest.spyOn(app.get(Clock), 'now').mockImplementation(() => now)
    owner = (await registerAndLogin(app)).cookie
    project = await createProject(app, owner)
    const member = await registerAndLogin(app)
    editor = member.cookie
    await request(app.getHttpServer()).post(`/api/v1/projects/${project.slug}/members`).set('Cookie', owner).send({ email: member.user.email, role: 'editor' }).expect(201)
    api = webhooks(app, owner, project.slug)
  }, 60_000)

  afterAll(async () => {
    jest.restoreAllMocks()
    await receiver.close()
    await harness?.close()
  })
  afterEach(() => {
    receiver.requests.length = 0
    receiver.answer({ status: 204 })
  })

  describe('create, list, get', () => {
    let id: string
    let secret: string

    it('creates with the secret shown once, and the snippet on every view', async () => {
      const created = await api.create(valid()).expect(201)
      expect(created.body.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/)
      expect(Object.keys(created.body).sort()).toEqual([...VIEW_KEYS, 'secret'].sort())
      expect(created.body).toMatchObject({ name: 'Marketing site', url: receiver.url, events: ['content.published', 'content.deleted'], envs: ['main'], active: true, paused: null, lastDelivery: null, consecutiveFailures: 0, verifySnippet: VERIFY_SNIPPET })
      expect(created.body.createdBy).toMatch(/^user:[0-9a-f]{24}$/)
      id = created.body.id
      secret = created.body.secret

      const list = await api.list().expect(200)
      expect(list.body).toHaveLength(1)
      expect(Object.keys(list.body[0]).sort()).toEqual([...VIEW_KEYS].sort())
      expect(JSON.stringify(list.body)).not.toContain(secret)
      expect(JSON.stringify(list.body)).not.toContain('secretEnc')

      const one = await api.get(id).expect(200)
      expect(one.body.id).toBe(id)
      expect(one.body.secret).toBeUndefined()
    })

    it('answers 404 for an id that is not a webhook, or not this project’s', async () => {
      await api.get('not-an-id').expect(404)
      const res = await api.get('000000000000000000000000').expect(404)
      expect(res.body).toEqual({ error: 'not_found', message: 'No such webhook.' })
      const other = await createProject(app, owner)
      await webhooks(app, owner, other.slug).get(id).expect(404)
    })

    it('lists oldest first, envs as keys, and null for every environment', async () => {
      const everywhere = await api.create({ ...valid(), name: 'Everywhere', envs: null }).expect(201)
      expect(everywhere.body.envs).toBeNull()
      const omitted = await api.create({ name: 'Omitted', url: receiver.url, events: ['asset.created'] }).expect(201)
      expect(omitted.body.envs).toBeNull()
      const list = await api.list().expect(200)
      expect(list.body.map((w: { name: string }) => w.name)).toEqual(['Marketing site', 'Everywhere', 'Omitted'])
    })

    it('refuses input field by field, with the spec’s sentences', async () => {
      const cases: [Record<string, unknown>, string, string][] = [
        [{ ...valid(), name: '' }, 'name', 'Enter a name.'],
        [{ ...valid(), name: 'x'.repeat(65) }, 'name', 'Use at most 64 characters.'],
        [{ ...valid(), url: '' }, 'url', 'Enter a URL.'],
        [{ ...valid(), url: 'ftp://example.com/hook' }, 'url', 'Use an http:// or https:// URL.'],
        [{ ...valid(), url: 'https://user:pw@example.com/hook' }, 'url', 'Do not put a username or password in the URL.'],
        [{ ...valid(), url: `https://example.com/${'a'.repeat(2048)}` }, 'url', 'Use at most 2048 characters.'],
        [{ ...valid(), events: [] }, 'events', 'Choose at least one event.'],
        [{ ...valid(), events: ['content.published', 'nope'] }, 'events.1', `Choose from: ${SUBSCRIBABLE_EVENTS.join(', ')}.`],
        [{ ...valid(), events: ['ping'] }, 'events.0', `Choose from: ${SUBSCRIBABLE_EVENTS.join(', ')}.`],
        [{ ...valid(), events: ['content.published', 'content.published'] }, 'events', 'List each event only once.'],
        [{ ...valid(), envs: [] }, 'envs', 'Choose at least one environment, or leave the list out for all of them.'],
        [{ ...valid(), envs: ['main', 'nope'] }, 'envs.1', 'This project has no environment with that key.'],
        [{ ...valid(), envs: ['main', 'main'] }, 'envs', 'List each environment only once.'],
        [{ ...valid(), active: 'yes' }, 'active', 'Use true or false.'],
      ]
      for (const [body, field, sentence] of cases) {
        const res = await api.create(body).expect(422)
        expect(`${field}: ${res.body.fields[field]}`).toBe(`${field}: ${sentence}`)
        expect(res.body.message).toBe('Could not save the webhook.')
      }
    })

    it('refuses a host that does not resolve, at the form', async () => {
      // `.invalid` is reserved never to resolve; the resolver is asked and says so.
      const { DnsResolver } = await import('../src/webhooks/dns-resolver')
      const spy = jest.spyOn(app.get(DnsResolver), 'lookup').mockImplementation((_h, _o, callback) => {
        callback(Object.assign(new Error('getaddrinfo ENOTFOUND nowhere.invalid'), { code: 'ENOTFOUND' }), [])
      })
      const res = await api.create({ ...valid(), url: 'https://nowhere.invalid/hook' }).expect(422)
      expect(res.body.fields).toEqual({ url: 'This host could not be resolved.' })
      spy.mockRestore()
    })

    it('caps a project at twenty', async () => {
      const list = await api.list().expect(200)
      for (let i = list.body.length; i < 20; i++) await api.create({ ...valid(), name: `Hook ${i}` }).expect(201)
      const res = await api.create({ ...valid(), name: 'One too many' }).expect(422)
      expect(res.body.fields).toEqual({ _form: 'A project may have at most 20 webhooks.' })
    })
  })

  describe('edit and delete', () => {
    let id: string
    beforeAll(async () => {
      // A project of its own, under the cap.
      project = await createProject(app, owner)
      await request(app.getHttpServer()).post(`/api/v1/projects/${project.slug}/environments`).set('Cookie', owner).send({ key: 'staging', name: 'Staging' }).expect(201)
      api = webhooks(app, owner, project.slug)
      id = (await api.create(valid()).expect(201)).body.id
    })

    it('patches any subset, refuses an unknown field, and keeps the secret', async () => {
      const patched = await api.patch(id, { name: 'Renamed', envs: ['staging', 'main'] }).expect(200)
      expect(patched.body).toMatchObject({ name: 'Renamed', envs: ['staging', 'main'], url: receiver.url })
      const unknown = await api.patch(id, { colour: 'blue' }).expect(422)
      expect(unknown.body.fields.colour).toBeDefined()
      const badUrl = await api.patch(id, { url: 'https://user@example.com/x' }).expect(422)
      expect(badUrl.body.fields).toEqual({ url: 'Do not put a username or password in the URL.' })
      // The URL moved and the secret did not: the same secret still verifies a test event.
      const before = (await api.rotate(id).expect(200)).body.secret
      await api.patch(id, { url: `${receiver.origin}/moved` }).expect(200)
      await api.test(id).expect(200)
      const req = receiver.requests.at(-1)!
      const t = Number(String(req.headers['quillet-signature']).split(',')[0].slice(2))
      expect(String(req.headers['quillet-signature'])).toContain(`v1=${signBody(before, t, req.body)}`)
      expect(req.url).toBe('/moved')
    })

    it('turning off cancels what is waiting; turning on clears a pause', async () => {
      const content = docs(app, owner, project.slug, 'main')
      await content.put('landing/a', 'en', { type: 'json', content: {} }).expect(200)
      await content.publish([{ key: 'landing/a' }]).expect(200)
      let page = await api.deliveries(id).expect(200)
      expect(page.body.items[0]).toMatchObject({ event: 'content.published', status: 'pending', env: 'main', attempts: 0, maxAttempts: 6 })

      await api.patch(id, { active: false }).expect(200)
      page = await api.deliveries(id).expect(200)
      expect(page.body.items[0]).toMatchObject({ status: 'failed', lastError: 'Cancelled: the subscription was turned off.' })
      const off = await api.get(id).expect(200)
      expect(off.body).toMatchObject({ active: false, paused: null })

      // A pause, as the worker leaves it; Resume is the same PATCH.
      const { getModelToken } = await import('@nestjs/mongoose')
      const { WebhookSubscription } = await import('../src/webhooks/schemas/webhook-subscription.schema')
      await app.get(getModelToken(WebhookSubscription.name)).updateOne({ _id: id }, { $set: { pausedAt: now, pausedReason: 'Paused after 20 consecutive failed deliveries; the last was: The endpoint answered 503.', consecutiveFailures: 20 } })
      const paused = await api.get(id).expect(200)
      expect(paused.body.paused).toEqual({ at: now.toISOString(), reason: 'Paused after 20 consecutive failed deliveries; the last was: The endpoint answered 503.' })
      const resumed = await api.patch(id, { active: true }).expect(200)
      expect(resumed.body).toMatchObject({ active: true, paused: null, consecutiveFailures: 0 })
    })

    it('deletes hard, cascading to the deliveries, and a second delete is 404', async () => {
      const doomed = (await api.create({ ...valid(), name: 'Doomed' }).expect(201)).body.id
      await api.test(doomed).expect(200)
      expect((await api.deliveries(doomed).expect(200)).body.items).toHaveLength(1)
      await api.del(doomed).expect(204)
      await api.del(doomed).expect(404)
      await api.get(doomed).expect(404)
      await api.deliveries(doomed).expect(404)
    })
  })

  describe('rotate and test', () => {
    let id: string
    let first: string
    beforeAll(async () => {
      const created = await api.create({ ...valid(), name: 'Rotating' }).expect(201)
      id = created.body.id
      first = created.body.secret
    })

    it('rotates: the new secret once, both signing for a day, then only the new', async () => {
      const rotated = await api.rotate(id).expect(200)
      const second = rotated.body.secret
      expect(second).toMatch(/^whsec_/)
      expect(second).not.toBe(first)
      expect(Object.keys(rotated.body).sort()).toEqual([...VIEW_KEYS, 'secret'].sort())

      await api.test(id).expect(200)
      let req = receiver.requests.at(-1)!
      let header = String(req.headers['quillet-signature'])
      let t = Number(header.split(',')[0].slice(2))
      expect(header.split(',')).toHaveLength(3)
      expect(header).toBe(`t=${t},v1=${signBody(second, t, req.body)},v1=${signBody(first, t, req.body)}`)

      advance(24 * 3_600_000 + 1)
      await api.test(id).expect(200)
      req = receiver.requests.at(-1)!
      header = String(req.headers['quillet-signature'])
      t = Number(header.split(',')[0].slice(2))
      expect(header).toBe(`t=${t},v1=${signBody(second, t, req.body)}`)
    })

    it('sends a test event synchronously and answers the finished row', async () => {
      const ok = await api.test(id).expect(200)
      expect(ok.body).toMatchObject({ event: 'ping', env: null, status: 'delivered', attempts: 1, maxAttempts: 1, lastCode: 204, lastError: null, redeliveredFrom: null })
      expect(ok.body.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
      const req = receiver.requests.at(-1)!
      expect(req.headers['quillet-event']).toBe('ping')
      expect(JSON.parse(req.body)).toMatchObject({ type: 'ping', env: null, attempt: 1, data: { subscription: { id, name: 'Rotating' }, message: 'Hello from Quillet.' } })
      const after = await api.get(id).expect(200)
      expect(after.body.lastDelivery).toMatchObject({ status: 'delivered', code: 204 })

      receiver.answer({ status: 503, body: 'down' })
      const failed = await api.test(id).expect(200)
      expect(failed.body).toMatchObject({ status: 'failed', lastCode: 503, lastError: 'The endpoint answered 503.', attempts: 1 })
      const detail = await api.delivery(id, failed.body.id).expect(200)
      expect(detail.body.response).toBe('down')
      // A ping touches lastDelivery and never the pause counter.
      expect((await api.get(id).expect(200)).body).toMatchObject({ lastDelivery: { status: 'failed', code: 503 }, consecutiveFailures: 0, active: true })
    })

    it('refuses a test while the webhook is off, and past ten a minute', async () => {
      await api.patch(id, { active: false }).expect(200)
      const off = await api.test(id).expect(422)
      expect(off.body).toEqual({ error: 'validation_failed', message: 'Could not send the test event.', fields: { _form: 'Turn the webhook on to send a test event.' } })
      await api.patch(id, { active: true }).expect(200)
      const fresh = (await api.create({ ...valid(), name: 'Hammered' }).expect(201)).body.id
      for (let i = 0; i < 10; i++) await api.test(fresh).expect(200)
      const limited = await api.test(fresh).expect(429)
      expect(limited.body.error).toBe('rate_limited')
    })
  })

  describe('deliveries and redeliver', () => {
    let id: string
    beforeAll(async () => {
      id = (await api.create({ ...valid(), name: 'Logged', events: ['content.published'] }).expect(201)).body.id
      const content = docs(app, owner, project.slug, 'main')
      for (const key of ['d/1', 'd/2', 'd/3']) {
        await content.put(key, 'en', { type: 'json', content: {} }).expect(200)
        await content.publish([{ key }]).expect(200)
      }
      await app.get(WebhookWorker).runOnce()
      await api.test(id).expect(200)
    })

    it('pages newest first by cursor, and filters by status', async () => {
      const page1 = await api.deliveries(id, { limit: 2 }).expect(200)
      expect(page1.body.items).toHaveLength(2)
      expect(page1.body.items[0].event).toBe('ping')
      expect(page1.body.nextCursor).toBe(page1.body.items[1].id)
      const page2 = await api.deliveries(id, { limit: 2, cursor: page1.body.nextCursor }).expect(200)
      expect(page2.body.items).toHaveLength(2)
      expect(page2.body.nextCursor).toBeNull()
      const ids = [...page1.body.items, ...page2.body.items].map((d: { id: string }) => d.id)
      expect([...ids].sort().reverse()).toEqual(ids)

      const delivered = await api.deliveries(id, { status: 'delivered' }).expect(200)
      expect(delivered.body.items).toHaveLength(4)
      const pending = await api.deliveries(id, { status: 'pending' }).expect(200)
      expect(pending.body.items).toHaveLength(0)
      expect(Object.keys(delivered.body.items[0]).sort()).toEqual(['attempts', 'completedAt', 'createdAt', 'env', 'event', 'id', 'lastAttemptAt', 'lastCode', 'lastError', 'maxAttempts', 'nextAttemptAt', 'redeliveredFrom', 'status'])
    })

    it('refuses a bad status, limit or cursor', async () => {
      const status = await api.deliveries(id, { status: 'lost' }).expect(422)
      expect(status.body.fields).toEqual({ status: 'Use one of: pending, delivering, delivered, failed.' })
      expect(status.body.message).toBe('Could not list the deliveries.')
      const cursor = await api.deliveries(id, { cursor: 'not-a-ulid' }).expect(422)
      expect(cursor.body.fields).toEqual({ cursor: 'This cursor is not one the API issued.' })
      const limit = await api.deliveries(id, { limit: 101 }).expect(422)
      expect(limit.body.fields).toEqual({ limit: 'Ask for between 1 and 100 deliveries.' })
    })

    it('shows the detail with payload, log and response', async () => {
      const [ping] = (await api.deliveries(id, { limit: 1 }).expect(200)).body.items
      const detail = await api.delivery(id, ping.id).expect(200)
      expect(detail.body).toMatchObject({ id: ping.id, event: 'ping', payload: { data: { message: 'Hello from Quillet.' } }, response: null })
      expect(detail.body.log).toEqual([{ at: now.toISOString(), code: 204, error: null, durationMs: expect.any(Number) }])
      const missing = await api.delivery(id, '01J7QZ3M8T5V9X2K4N6P8R0S2T').expect(404)
      expect(missing.body).toEqual({ error: 'not_found', message: 'No such delivery.' })
      await api.delivery(id, 'nope').expect(404)
    })

    it('redelivers as a new row with redeliveredFrom, and refuses while off', async () => {
      const [original] = (await api.deliveries(id, { status: 'delivered', limit: 1 }).expect(200)).body.items
      const again = await api.redeliver(id, original.id).expect(201)
      expect(again.body).toMatchObject({ event: original.event, env: original.env, status: 'pending', attempts: 0, maxAttempts: original.event === 'ping' ? 1 : 6, redeliveredFrom: original.id })
      expect(again.body.id).not.toBe(original.id)
      expect(again.body.nextAttemptAt).toBe(now.toISOString())
      expect(await app.get(WebhookWorker).runOnce()).toBe(1)
      expect(JSON.parse(receiver.requests.at(-1)!.body)).toMatchObject({ id: again.body.id, attempt: 1 })
      const detail = await api.delivery(id, again.body.id).expect(200)
      expect(detail.body.payload).toEqual((await api.delivery(id, original.id).expect(200)).body.payload)

      await api.patch(id, { active: false }).expect(200)
      const off = await api.redeliver(id, original.id).expect(422)
      expect(off.body).toEqual({ error: 'validation_failed', message: 'Could not redeliver.', fields: { _form: 'Turn the webhook on to redeliver.' } })
    })
  })

  describe('authorisation', () => {
    it('is owners only, session only: an editor gets 403 on every route and a key 403 too', async () => {
      const id = (await api.create({ ...valid(), name: 'Guarded' }).expect(201)).body.id
      const asEditor = webhooks(app, editor, project.slug)
      await asEditor.list().expect(403)
      await asEditor.create(valid()).expect(403)
      await asEditor.get(id).expect(403)
      await asEditor.patch(id, { name: 'x' }).expect(403)
      await asEditor.del(id).expect(403)
      await asEditor.rotate(id).expect(403)
      await asEditor.test(id).expect(403)
      await asEditor.deliveries(id).expect(403)
      await asEditor.delivery(id, '01J7QZ3M8T5V9X2K4N6P8R0S2T').expect(403)
      await asEditor.redeliver(id, '01J7QZ3M8T5V9X2K4N6P8R0S2T').expect(403)
      const { createKey, basicAuth } = await import('./helpers/factory')
      const key = await createKey(app, owner, project.slug, { scopes: ['content:read', 'content:write', 'content:publish'] })
      const asKey = webhooks(app, basicAuth(key.keyId, key.secret), project.slug)
      const refused = await asKey.list().expect(403)
      expect(refused.body.message).toMatch(/owner/i)
      await webhooks(app, [], project.slug).list().expect(401)
    })
  })
})
```

Run: `npm test -w apps/api -- webhooks.e2e`
Expected: FAIL — every route 404 (no controller), `webhooks` is not exported by the factory.

- [ ] **Step 2: Inputs, views and their wire schemas**

`apps/api/src/webhooks/inputs.ts`:
```ts
import { z } from 'zod'
import { isUlid } from '../common/ulid'
import { MAX_URL_LENGTH } from './egress-guard'
import { SUBSCRIBABLE_EVENTS } from './events'
import { DELIVERY_STATUSES } from './schemas/webhook-delivery.schema'
import { MAX_SUBSCRIPTIONS } from './schemas/webhook-subscription.schema'

export const COULD_NOT_SAVE_WEBHOOK = 'Could not save the webhook.'
export const COULD_NOT_LIST_DELIVERIES = 'Could not list the deliveries.'
export const COULD_NOT_SEND_TEST = 'Could not send the test event.'
export const COULD_NOT_REDELIVER = 'Could not redeliver.'
export const NO_SUCH_WEBHOOK = 'No such webhook.'
export const NO_SUCH_DELIVERY = 'No such delivery.'
export const TOO_MANY_WEBHOOKS = `A project may have at most ${MAX_SUBSCRIPTIONS} webhooks.`
export const TURN_ON_TO_TEST = 'Turn the webhook on to send a test event.'
export const TURN_ON_TO_REDELIVER = 'Turn the webhook on to redeliver.'
export const NO_SUCH_ENVIRONMENT = 'This project has no environment with that key.'
export const BAD_CURSOR = 'This cursor is not one the API issued.'
export const CHOOSE_AN_ENVIRONMENT = 'Choose at least one environment, or leave the list out for all of them.'

/** Test events a minute per subscription (§7.3, §9.5). */
export const TEST_EVENTS_PER_MINUTE = 10

const MAX_DELIVERIES = 100
const DEFAULT_DELIVERIES = 50

const distinct = (values: string[]) => new Set(values).size === values.length

/**
 * `POST` and `PATCH` share one shape (§9.2). Strict, so an unknown field is
 * a 422 on that field rather than silently dropped. `active` has no default
 * here — `.partial()` must leave it absent on a `PATCH` — so the service
 * fills `true` on create.
 */
export const webhookBodySchema = z.strictObject({
  name: z.string('Enter a name.').trim().min(1, 'Enter a name.').max(64, 'Use at most 64 characters.'),
  // The scheme, userinfo and address rules run in the service, where the
  // configuration and the resolver are; only the shape is checked here.
  url: z.string('Enter a URL.').trim().min(1, 'Enter a URL.').max(MAX_URL_LENGTH, `Use at most ${MAX_URL_LENGTH} characters.`),
  events: z
    .array(z.enum(SUBSCRIBABLE_EVENTS, `Choose from: ${SUBSCRIBABLE_EVENTS.join(', ')}.`), 'Choose at least one event.')
    .min(1, 'Choose at least one event.')
    .refine(distinct, 'List each event only once.'),
  // The environments' keys, as they appear in URLs — never ids.
  envs: z
    .array(z.string('Enter an environment key.').trim().toLowerCase(), CHOOSE_AN_ENVIRONMENT)
    .min(1, CHOOSE_AN_ENVIRONMENT)
    .refine(distinct, 'List each environment only once.')
    .nullable()
    .optional(),
  active: z.boolean('Use true or false.').optional(),
})
export type WebhookBody = z.infer<typeof webhookBodySchema>

export const createWebhookSchema = webhookBodySchema
export const patchWebhookSchema = webhookBodySchema.partial()
export type WebhookPatch = z.infer<typeof patchWebhookSchema>

export const deliveriesQuerySchema = z.object({
  status: z
    .enum(DELIVERY_STATUSES, `Use one of: ${DELIVERY_STATUSES.join(', ')}.`)
    .optional()
    .meta({ description: 'One status to show. Absent shows every delivery.' }),
  limit: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? DEFAULT_DELIVERIES : Number(value)))
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_DELIVERIES,
      `Ask for between 1 and ${MAX_DELIVERIES} deliveries.`,
    )
    .meta({ description: `How many deliveries to return: 1 to ${MAX_DELIVERIES}. Defaults to ${DEFAULT_DELIVERIES}.` }),
  cursor: z
    .string()
    .refine(isUlid, BAD_CURSOR)
    .optional()
    .meta({ description: 'The last `id` of the previous page. Opaque: send back what you were given.' }),
})
export type DeliveriesQuery = z.infer<typeof deliveriesQuerySchema>
```

`apps/api/src/webhooks/views.ts`:
```ts
import type { SubscribableEvent, WebhookEventType } from './events'
import type { DeliveryLogEntry, DeliveryStatus, WebhookDeliveryDocument } from './schemas/webhook-delivery.schema'
import type { SubscriptionStatus, WebhookSubscriptionDocument } from './schemas/webhook-subscription.schema'
import { VERIFY_SNIPPET } from './verify-snippet'

export type WebhookPause = { at: Date; reason: string }
export type WebhookLastDelivery = { at: Date; status: SubscriptionStatus; code: number | null }

/**
 * Everything a client may see of a subscription, and nothing else (§9.1).
 *
 * Built field by field like `KeyView`: `secretEnc` and its previous are
 * absent by construction, so no future column reaches a response by accident.
 */
export type WebhookView = {
  id: string
  name: string
  url: string
  events: SubscribableEvent[]
  /** Environment keys, or `null` for every environment. */
  envs: string[] | null
  active: boolean
  /** The worker's pause, or `null` — an owner turning it off leaves this null. */
  paused: WebhookPause | null
  /** The most recent attempt on any delivery, or `null` before any. */
  lastDelivery: WebhookLastDelivery | null
  consecutiveFailures: number
  /** The §4.3 text, on every view, so the dashboard shows the one the server tested. */
  verifySnippet: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

/** The `POST` and `rotate-secret` responses: the view, plus the one sight of the secret. */
export type CreatedWebhookView = WebhookView & { secret: string }

export type DeliveryView = {
  id: string
  event: WebhookEventType
  env: string | null
  status: DeliveryStatus
  attempts: number
  maxAttempts: number
  lastCode: number | null
  lastError: string | null
  lastAttemptAt: Date | null
  nextAttemptAt: Date | null
  redeliveredFrom: string | null
  createdAt: Date
  completedAt: Date | null
}

export type DeliveryAttempt = DeliveryLogEntry

/** What the sheet's expanded row reads: the stored payload, every attempt, the excerpt. */
export type DeliveryDetailView = DeliveryView & {
  payload: { occurredAt: Date; data: unknown }
  log: DeliveryAttempt[]
  response: string | null
}

export type DeliveryPage = { items: DeliveryView[]; nextCursor: string | null }

/** `envKeys` maps environment id to key; only the project's own list can name one. */
export function toWebhookView(subscription: WebhookSubscriptionDocument, envKeys: Map<string, string>): WebhookView {
  return {
    id: subscription._id.toString(),
    name: subscription.name,
    url: subscription.url,
    events: subscription.events,
    envs:
      subscription.envIds === null
        ? null
        : subscription.envIds.map((id) => envKeys.get(id.toString())).filter((key): key is string => key !== undefined),
    active: subscription.active,
    paused:
      subscription.pausedAt && subscription.pausedReason
        ? { at: subscription.pausedAt, reason: subscription.pausedReason }
        : null,
    lastDelivery:
      subscription.lastDeliveryAt && subscription.lastStatus
        ? { at: subscription.lastDeliveryAt, status: subscription.lastStatus, code: subscription.lastCode }
        : null,
    consecutiveFailures: subscription.consecutiveFailures,
    verifySnippet: VERIFY_SNIPPET,
    createdBy: subscription.createdBy,
    createdAt: subscription.createdAt,
    updatedAt: subscription.updatedAt,
  }
}

export function toDeliveryView(row: WebhookDeliveryDocument, envKeys: Map<string, string>): DeliveryView {
  return {
    id: row._id,
    event: row.event,
    env: row.envId ? (envKeys.get(row.envId.toString()) ?? null) : null,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    lastCode: row.lastCode,
    lastError: row.lastError,
    lastAttemptAt: row.lastAttemptAt,
    nextAttemptAt: row.nextAttemptAt,
    redeliveredFrom: row.redeliveredFrom,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  }
}

export function toDeliveryDetailView(row: WebhookDeliveryDocument, envKeys: Map<string, string>): DeliveryDetailView {
  return {
    ...toDeliveryView(row, envKeys),
    payload: { occurredAt: row.payload.occurredAt, data: row.payload.data },
    log: row.log.map((entry) => ({ at: entry.at, code: entry.code, error: entry.error, durationMs: entry.durationMs })),
    response: row.response,
  }
}
```

`apps/api/src/webhooks/views.schema.ts`:
```ts
import { z } from 'zod'
import { isoDateTime, nullableIsoDateTime } from '../openapi/wire'
import { SUBSCRIBABLE_EVENTS, WEBHOOK_EVENTS } from './events'
import { DELIVERY_STATUSES } from './schemas/webhook-delivery.schema'
import { SUBSCRIPTION_STATUSES } from './schemas/webhook-subscription.schema'

export const webhookPauseSchema = z
  .strictObject({ at: isoDateTime, reason: z.string() })
  .meta({ description: 'Why the worker turned a webhook off, and when. Resume with `PATCH { "active": true }`.' })

export const webhookLastDeliverySchema = z
  .strictObject({ at: isoDateTime, status: z.enum(SUBSCRIPTION_STATUSES), code: z.number().nullable() })
  .meta({ description: 'The outcome of the most recent attempt on any delivery of the webhook.' })

/**
 * `WebhookView`, as it arrives on the wire. Strict, and without `secretEnc`,
 * for the reasons `keyViewSchema` gives.
 */
export const webhookViewSchema = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    url: z.string(),
    events: z.array(z.enum(SUBSCRIBABLE_EVENTS)),
    /** Environment keys, or null for every environment. */
    envs: z.array(z.string()).nullable(),
    active: z.boolean(),
    paused: webhookPauseSchema.nullable(),
    lastDelivery: webhookLastDeliverySchema.nullable(),
    consecutiveFailures: z.number(),
    /** The verification function, as TypeScript, to paste into a consumer. */
    verifySnippet: z.string(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({ description: 'A webhook subscription, without its secret.' })

export const createdWebhookViewSchema = webhookViewSchema
  .extend({ secret: z.string() })
  .meta({
    description:
      'A freshly created or rotated webhook. The `secret` appears in this response and nowhere ' +
      'else, ever — store it now or rotate the webhook for a new one.',
  })

export const deliveryViewSchema = z
  .strictObject({
    /** A ULID: also the envelope’s `id` and the `Quillet-Delivery` header. */
    id: z.string(),
    event: z.enum(WEBHOOK_EVENTS),
    /** The environment’s key, or null for a project-wide event. */
    env: z.string().nullable(),
    status: z.enum(DELIVERY_STATUSES),
    attempts: z.number(),
    maxAttempts: z.number(),
    lastCode: z.number().nullable(),
    lastError: z.string().nullable(),
    lastAttemptAt: nullableIsoDateTime,
    nextAttemptAt: nullableIsoDateTime,
    redeliveredFrom: z.string().nullable(),
    createdAt: isoDateTime,
    completedAt: nullableIsoDateTime,
  })
  .meta({ description: 'One delivery: the outbox row and its log, as the listing shows it.' })

export const deliveryAttemptSchema = z
  .strictObject({ at: isoDateTime, code: z.number().nullable(), error: z.string().nullable(), durationMs: z.number() })
  .meta({ description: 'One attempt of a delivery.' })

export const deliveryPayloadSchema = z
  .strictObject({ occurredAt: isoDateTime, data: z.unknown() })
  .meta({ description: 'What was sent, as stored: `attempt` is added at send time.' })

export const deliveryDetailViewSchema = deliveryViewSchema
  .extend({
    payload: deliveryPayloadSchema,
    log: z.array(deliveryAttemptSchema),
    /** The first 4 KB of the last response body, or null. Text, never rendered. */
    response: z.string().nullable(),
  })
  .meta({ description: 'A delivery with its payload, every attempt and the response excerpt.' })

export const deliveryPageSchema = z
  .strictObject({ items: z.array(deliveryViewSchema), nextCursor: z.string().nullable() })
  .meta({ description: 'A page of deliveries, newest first; `nextCursor` is the last id, or null.' })
```

- [ ] **Step 3: The service**

`apps/api/src/webhooks/webhooks.service.ts`:
```ts
import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { randomBytes } from 'node:crypto'
import { actorRef, type Actor } from '../auth/actor'
import { FieldValidationException, FORM_FIELD } from '../common/errors/field-error'
import { isUlid, newUlid } from '../common/ulid'
import { ConfigService } from '../config/config.module'
import { EnvironmentsService } from '../environments/environments.service'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { MAX_ATTEMPTS, PING_MAX_ATTEMPTS } from './backoff'
import { Clock } from './clock'
import { checkWebhookUrl } from './egress-guard'
import { PING_EVENT, PING_MESSAGE } from './events'
import { WebhookHttpClient } from './http-client'
import {
  BAD_CURSOR,
  COULD_NOT_REDELIVER,
  COULD_NOT_SAVE_WEBHOOK,
  COULD_NOT_SEND_TEST,
  NO_SUCH_DELIVERY,
  NO_SUCH_ENVIRONMENT,
  NO_SUCH_WEBHOOK,
  TOO_MANY_WEBHOOKS,
  TURN_ON_TO_REDELIVER,
  TURN_ON_TO_TEST,
  type DeliveriesQuery,
  type WebhookBody,
  type WebhookPatch,
} from './inputs'
import { CANCELLED_OFF, CLAIM_LOCK_MS, DeliveryRunner } from './runner'
import { WebhookDelivery, type WebhookDeliveryDocument } from './schemas/webhook-delivery.schema'
import {
  MAX_SUBSCRIPTIONS,
  WebhookSubscription,
  type WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { SecretBox } from './secret-box'
import {
  toDeliveryDetailView,
  toDeliveryView,
  toWebhookView,
  type CreatedWebhookView,
  type DeliveryDetailView,
  type DeliveryPage,
  type DeliveryView,
  type WebhookView,
} from './views'
import { WebhookWakeup } from './wakeup'

/** Who is asking, for which project. Project-level: no environment. */
export type WebhookContext = { project: ProjectDocument; actor: Actor }

/** The `whsec_` prefix is for people and secret scanners, as `qs_` is; 32 bytes like a session token. */
const SECRET_BYTES = 32
const ROTATE_OVERLAP_MS = 24 * 60 * 60 * 1000
const OBJECT_ID = /^[0-9a-f]{24}$/

type Environments = { byId: Map<string, string>; byKey: Map<string, Types.ObjectId> }

@Injectable()
export class WebhooksService {
  constructor(
    @InjectModel(WebhookSubscription.name)
    private readonly subscriptions: Model<WebhookSubscriptionDocument>,
    @InjectModel(WebhookDelivery.name) private readonly deliveries: Model<WebhookDeliveryDocument>,
    private readonly environments: EnvironmentsService,
    private readonly box: SecretBox,
    private readonly http: WebhookHttpClient,
    private readonly runner: DeliveryRunner,
    private readonly wakeup: WebhookWakeup,
    private readonly clock: Clock,
    private readonly config: ConfigService,
  ) {}

  async list(ctx: WebhookContext): Promise<WebhookView[]> {
    const envs = await this.environmentsOf(ctx)
    const rows = await this.subscriptions.find({ projectId: ctx.project._id }).sort({ createdAt: 1 }).exec()
    return rows.map((row) => toWebhookView(row, envs.byId))
  }

  async create(ctx: WebhookContext, input: WebhookBody): Promise<CreatedWebhookView> {
    // Counted, not indexed: two creates racing past nineteen can both land,
    // and twenty-one webhooks is a bound overshot by one, not a corruption.
    const count = await this.subscriptions.countDocuments({ projectId: ctx.project._id }).exec()
    if (count >= MAX_SUBSCRIPTIONS) {
      throw new FieldValidationException({ [FORM_FIELD]: TOO_MANY_WEBHOOKS }, COULD_NOT_SAVE_WEBHOOK)
    }
    const envs = await this.environmentsOf(ctx)
    const envIds = this.resolveEnvs(envs, input.envs)
    const url = await this.checkUrl(input.url)

    // The id first, so the secret can be sealed for exactly this row.
    const id = new Types.ObjectId()
    const secret = newSecret()
    const created = await this.subscriptions.create({
      _id: id,
      projectId: ctx.project._id,
      name: input.name,
      url,
      events: input.events,
      envIds,
      active: input.active ?? true,
      secretEnc: this.box.seal(secret, id.toString()),
      createdBy: actorRef(ctx.actor),
    })
    return { ...toWebhookView(created, envs.byId), secret }
  }

  async get(ctx: WebhookContext, id: string): Promise<WebhookView> {
    const [subscription, envs] = await Promise.all([this.rowOf(ctx, id), this.environmentsOf(ctx)])
    return toWebhookView(subscription, envs.byId)
  }

  async patch(ctx: WebhookContext, id: string, input: WebhookPatch): Promise<WebhookView> {
    const subscription = await this.rowOf(ctx, id)
    const envs = await this.environmentsOf(ctx)
    if (input.name !== undefined) subscription.name = input.name
    // The creation checks again, and nothing else: the secret stays, so a
    // consumer moving hosts does not have to redeploy it (§9.2).
    if (input.url !== undefined) subscription.url = await this.checkUrl(input.url)
    if (input.events !== undefined) subscription.events = input.events
    if (input.envs !== undefined) subscription.envIds = this.resolveEnvs(envs, input.envs)
    // An environment removed since is an id nothing matches; the next PATCH drops it (§3.1).
    else if (subscription.envIds) subscription.envIds = subscription.envIds.filter((envId) => envs.byId.has(envId.toString()))

    let cancel = false
    if (input.active !== undefined && input.active !== subscription.active) {
      subscription.active = input.active
      if (input.active) {
        // Resume: the pause and the counter go, and the owner redelivers what matters from the log.
        subscription.pausedAt = null
        subscription.pausedReason = null
        subscription.consecutiveFailures = 0
      } else {
        cancel = true
      }
    }
    await subscription.save()
    // "Off" means off, not "off after the queue drains" (§6.5).
    if (cancel) await this.cancelWaiting(subscription._id, CANCELLED_OFF)
    return toWebhookView(subscription, envs.byId)
  }

  /** Hard, and cascading: a deleted endpoint's log is nobody's evidence (§3.1). */
  async remove(ctx: WebhookContext, id: string): Promise<void> {
    const subscription = await this.rowOf(ctx, id)
    await this.subscriptions.deleteOne({ _id: subscription._id }).exec()
    await this.deliveries.deleteMany({ subscriptionId: subscription._id }).exec()
  }

  /** The old secret signs alongside the new for 24 hours; a second rotate replaces it at once (§9.4). */
  async rotate(ctx: WebhookContext, id: string): Promise<CreatedWebhookView> {
    const subscription = await this.rowOf(ctx, id)
    const envs = await this.environmentsOf(ctx)
    const now = this.clock.now()
    const secret = newSecret()
    subscription.previousSecretEnc = subscription.secretEnc
    subscription.previousSecretExpiresAt = new Date(now.getTime() + ROTATE_OVERLAP_MS)
    subscription.secretEnc = this.box.seal(secret, subscription._id.toString())
    await subscription.save()
    return { ...toWebhookView(subscription, envs.byId), secret }
  }

  /**
   * A `ping`, delivered synchronously through the same attempt code the
   * worker uses (§9.5): the row is written already claimed, run, and answered
   * as it finished. Not the worker, because an owner is waiting at a button.
   */
  async test(ctx: WebhookContext, id: string): Promise<DeliveryView> {
    const subscription = await this.rowOf(ctx, id)
    if (!subscription.active) throw new FieldValidationException({ [FORM_FIELD]: TURN_ON_TO_TEST }, COULD_NOT_SEND_TEST)
    const envs = await this.environmentsOf(ctx)
    const now = this.clock.now()
    const row = await this.deliveries.create({
      _id: newUlid(now.getTime()),
      projectId: ctx.project._id,
      subscriptionId: subscription._id,
      event: PING_EVENT,
      envId: null,
      payload: {
        occurredAt: now,
        data: { subscription: { id: subscription._id.toString(), name: subscription.name }, message: PING_MESSAGE },
      },
      status: 'delivering',
      attempts: 1,
      maxAttempts: PING_MAX_ATTEMPTS,
      nextAttemptAt: null,
      lockedUntil: new Date(now.getTime() + CLAIM_LOCK_MS),
      lastAttemptAt: now,
      log: [],
      createdAt: now,
    })
    await this.runner.run(row)
    const finished = await this.deliveries.findById(row._id).exec()
    return toDeliveryView(finished ?? row, envs.byId)
  }

  /** Newest first: keyset on `_id` descending, a ULID sorting by time (§9.6). */
  async deliveries(ctx: WebhookContext, id: string, query: DeliveriesQuery): Promise<DeliveryPage> {
    const subscription = await this.rowOf(ctx, id)
    const envs = await this.environmentsOf(ctx)
    const rows = await this.deliveries
      .find({
        subscriptionId: subscription._id,
        ...(query.status ? { status: query.status } : {}),
        ...(query.cursor ? { _id: { $lt: query.cursor } } : {}),
      })
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .exec()
    const page = rows.slice(0, query.limit)
    const last = page.at(-1)
    return {
      items: page.map((row) => toDeliveryView(row, envs.byId)),
      nextCursor: rows.length > query.limit && last ? last._id : null,
    }
  }

  async delivery(ctx: WebhookContext, id: string, deliveryId: string): Promise<DeliveryDetailView> {
    const subscription = await this.rowOf(ctx, id)
    const envs = await this.environmentsOf(ctx)
    return toDeliveryDetailView(await this.deliveryOf(subscription, deliveryId), envs.byId)
  }

  /**
   * A new row with a new id, the original's event, environment and payload
   * (§9.6): the failed row is the record of what happened, and "attempt 7 of
   * 6" is not a sentence. Any status may be redelivered.
   */
  async redeliver(ctx: WebhookContext, id: string, deliveryId: string): Promise<DeliveryView> {
    const subscription = await this.rowOf(ctx, id)
    const original = await this.deliveryOf(subscription, deliveryId)
    if (!subscription.active) throw new FieldValidationException({ [FORM_FIELD]: TURN_ON_TO_REDELIVER }, COULD_NOT_REDELIVER)
    const envs = await this.environmentsOf(ctx)
    const now = this.clock.now()
    const row = await this.deliveries.create({
      _id: newUlid(now.getTime()),
      projectId: original.projectId,
      subscriptionId: original.subscriptionId,
      event: original.event,
      envId: original.envId,
      payload: original.payload,
      status: 'pending',
      attempts: 0,
      maxAttempts: original.event === PING_EVENT ? PING_MAX_ATTEMPTS : MAX_ATTEMPTS,
      nextAttemptAt: now,
      redeliveredFrom: original._id,
      log: [],
      createdAt: now,
    })
    this.wakeup.wake()
    return toDeliveryView(row, envs.byId)
  }

  /** The row, or a 404 that says nothing about whether the id exists elsewhere. */
  private async rowOf(ctx: WebhookContext, id: string): Promise<WebhookSubscriptionDocument> {
    const found = OBJECT_ID.test(id)
      ? await this.subscriptions.findOne({ _id: new Types.ObjectId(id), projectId: ctx.project._id }).exec()
      : null
    if (!found) throw new NotFoundException(NO_SUCH_WEBHOOK)
    return found
  }

  /** Addressed through its subscription, so the grammar and the ownership are one query. */
  private async deliveryOf(subscription: WebhookSubscriptionDocument, deliveryId: string): Promise<WebhookDeliveryDocument> {
    const found = isUlid(deliveryId)
      ? await this.deliveries.findOne({ _id: deliveryId, subscriptionId: subscription._id }).exec()
      : null
    if (!found) throw new NotFoundException(NO_SUCH_DELIVERY)
    return found
  }

  private async environmentsOf(ctx: WebhookContext): Promise<Environments> {
    const list = await this.environments.list(ctx.project._id.toString())
    return {
      byId: new Map(list.map((environment) => [environment._id.toString(), environment.key])),
      byKey: new Map(list.map((environment) => [environment.key, environment._id])),
    }
  }

  /** Keys to ids; an unknown key is a 422 on its own entry, as the keys route does. */
  private resolveEnvs(envs: Environments, keys: string[] | null | undefined): Types.ObjectId[] | null {
    if (keys === undefined || keys === null) return null
    const fields: Record<string, string> = {}
    const ids: Types.ObjectId[] = []
    keys.forEach((key, index) => {
      const id = envs.byKey.get(key)
      if (id) ids.push(id)
      else fields[`envs.${index}`] = NO_SUCH_ENVIRONMENT
    })
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_SAVE_WEBHOOK)
    return ids
  }

  /** §7.2 at the form: the parser, then the same guarded lookup the socket uses, once. */
  private async checkUrl(raw: string): Promise<string> {
    const { allowHttp, allowPrivateNetworks } = this.config.get().webhooks
    const check = checkWebhookUrl(raw, { allowHttp, allowPrivateNetworks })
    if (!check.ok) throw new FieldValidationException({ url: check.sentence }, COULD_NOT_SAVE_WEBHOOK)
    const sentence = await this.http.resolveForSave(check.host)
    if (sentence) throw new FieldValidationException({ url: sentence }, COULD_NOT_SAVE_WEBHOOK)
    return raw.trim()
  }

  private async cancelWaiting(subscriptionId: Types.ObjectId, sentence: string): Promise<void> {
    const now = this.clock.now()
    await this.deliveries
      .updateMany(
        { subscriptionId, status: { $in: ['pending', 'delivering'] } },
        { $set: { status: 'failed', lastError: sentence, nextAttemptAt: null, lockedUntil: null, completedAt: now } },
      )
      .exec()
  }
}

/** `whsec_` + 32 random bytes, base64url, as `qs_` is minted. Shown once. */
function newSecret(): string {
  return 'whsec_' + randomBytes(SECRET_BYTES).toString('base64url')
}
```
(`BAD_CURSOR` is imported for the query schema's sake only if the linter wants it used here — drop the import if not.)

- [ ] **Step 4: The controller, the guard, the module, the OpenAPI vocabulary**

`apps/api/src/webhooks/test-rate-limit.guard.ts`:
```ts
import type { Request } from 'express'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { TEST_EVENTS_PER_MINUTE } from './inputs'

/**
 * Ten test events a minute per subscription (§7.3), so a stuck "Send test
 * event" button cannot be a way to hammer somebody else's server. Counted
 * against the path's id: an id that is not a webhook is refused by the
 * handler either way, and a counter on it costs nothing.
 */
export const WebhookTestRateLimitGuard = RateLimitGuard.with({
  keyOf: (req: Request) => `webhook-test:${String(req.params.id)}`,
  limit: () => TEST_EVENTS_PER_MINUTE,
  windowMs: () => 60_000,
})
```

`apps/api/src/webhooks/webhooks.controller.ts`:
```ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import {
  COULD_NOT_LIST_DELIVERIES,
  COULD_NOT_SAVE_WEBHOOK,
  createWebhookSchema,
  deliveriesQuerySchema,
  patchWebhookSchema,
} from './inputs'
import { WebhookTestRateLimitGuard } from './test-rate-limit.guard'
import type { CreatedWebhookView, DeliveryDetailView, DeliveryPage, DeliveryView, WebhookView } from './views'
import { WebhooksService, type WebhookContext } from './webhooks.service'

function contextOf(req: Request): WebhookContext {
  if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  return { project: projectOf(req), actor: req.actor }
}

/** The path's `id` as one string; Express 5 types a param as `string | string[]`. */
function paramOf(req: Request, name: string): string {
  const value: unknown = req.params[name]
  return typeof value === 'string' ? value : ''
}

const OWNERS_ONLY =
  'Owners only, and never an API key: a subscription hands the shape of the project’s ' +
  'activity to an outside URL, and the list of where a project’s events go is a map of its integrations.'

/**
 * Subscriptions, and what happened to their deliveries (§9).
 *
 * Owner-only, all of it, on the same reasoning as keys: `@RequireRole('owner')`
 * is one no scope satisfies, so an API key is refused as on the keys routes.
 */
@Controller('api/v1/projects/:project/webhooks')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.list',
    summary: 'List a project’s webhooks',
    description: `${OWNERS_ONLY} Every subscription of the project, oldest first — at most 20, so no paging.`,
    auth: [SESSION_AUTH],
    params: ['project'],
    status: 200,
    response: viewArray('WebhookView'),
    responseDescription: 'Every webhook of the project, without secrets.',
    errors: ['forbidden', 'notFound'],
  })
  list(@Req() req: Request): Promise<WebhookView[]> {
    return this.webhooks.list(contextOf(req))
  }

  @Post()
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.create',
    summary: 'Create a webhook',
    description:
      `${OWNERS_ONLY} The only response, with rotate-secret, that carries the secret. The URL must be ` +
      'https:// (http:// only where the deployment allows it), carry no username or password, and ' +
      'resolve to a public address — a private one is refused here and again at delivery. ' +
      '`envs` names environments by key; leave it out, or send null, for all of them. At most 20 per project.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: createWebhookSchema,
    status: 201,
    response: view('CreatedWebhookView'),
    responseDescription: 'The new webhook, with its secret. Store it now — it is never shown again.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<CreatedWebhookView> {
    const parsed = createWebhookSchema.safeParse(body)
    if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE_WEBHOOK)
    return this.webhooks.create(contextOf(req), parsed.data)
  }

  @Get(':id')
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.get',
    summary: 'Read a webhook',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    status: 200,
    response: view('WebhookView'),
    responseDescription: 'The webhook, without its secret.',
    errors: ['forbidden', 'notFound'],
  })
  get(@Req() req: Request, @Param('id') id: string): Promise<WebhookView> {
    return this.webhooks.get(contextOf(req), id)
  }

  @Patch(':id')
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.update',
    summary: 'Edit a webhook',
    description:
      'Every field optional; an unknown field is a 422 on that field. A new `url` is checked as on ' +
      'creation and the secret stays. `active: false` cancels the deliveries still waiting; ' +
      '`active: true` on a paused webhook clears the pause and the failure count — redeliver what ' +
      'it missed from its deliveries.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    body: patchWebhookSchema,
    status: 200,
    response: view('WebhookView'),
    responseDescription: 'The webhook as it is now.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async update(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<WebhookView> {
    const parsed = patchWebhookSchema.safeParse(body)
    if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_SAVE_WEBHOOK)
    return this.webhooks.patch(contextOf(req), id, parsed.data)
  }

  @Delete(':id')
  @RequireRole('owner')
  @HttpCode(204)
  @ApiRoute({
    id: 'webhooks.delete',
    summary: 'Delete a webhook',
    description: 'Hard, and cascading: its deliveries go with it. A second delete is 404 — unlike a key’s revoke, a webhook is gone.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    status: 204,
    responseDescription: 'The webhook and its log are gone.',
    errors: ['forbidden', 'notFound'],
  })
  async remove(@Req() req: Request, @Param('id') id: string): Promise<void> {
    await this.webhooks.remove(contextOf(req), id)
  }

  @Post(':id/rotate-secret')
  @RequireRole('owner')
  @HttpCode(200)
  @ApiRoute({
    id: 'webhooks.rotateSecret',
    summary: 'Rotate a webhook’s secret',
    description:
      'A new secret, shown once. The old one signs alongside it for 24 hours as a second `v1` in ' +
      '`Quillet-Signature`, then is dropped; rotating again within that time replaces the old one at once.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    status: 200,
    response: view('CreatedWebhookView'),
    responseDescription: 'The webhook with its new secret. Store it now — it is never shown again.',
    errors: ['forbidden', 'notFound'],
  })
  rotate(@Req() req: Request, @Param('id') id: string): Promise<CreatedWebhookView> {
    return this.webhooks.rotate(contextOf(req), id)
  }

  @Post(':id/test')
  @RequireRole('owner')
  @HttpCode(200)
  @UseGuards(WebhookTestRateLimitGuard)
  @ApiRoute({
    id: 'webhooks.test',
    summary: 'Send a test event',
    description:
      'Writes a `ping` delivery and sends it now, through the same code every delivery uses, ' +
      'answering the finished row — `delivered` with the code, or `failed` with the sentence. Takes ' +
      'as long as the attempt, up to the timeout. Refused while the webhook is off, and past ten a ' +
      'minute per webhook. A ping updates the last delivery and never the failure count.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    status: 200,
    response: view('DeliveryView'),
    responseDescription: 'The ping, as it finished.',
    errors: ['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  test(@Req() req: Request, @Param('id') id: string): Promise<DeliveryView> {
    return this.webhooks.test(contextOf(req), id)
  }

  @Get(':id/deliveries')
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.listDeliveries',
    summary: 'List a webhook’s deliveries',
    description: 'The last 30 days, newest first, keyset on the delivery id. One `status` at a time, or none.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook'],
    query: deliveriesQuerySchema,
    status: 200,
    response: view('DeliveryPage'),
    responseDescription: 'A page of deliveries and where to resume.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  listDeliveries(@Req() req: Request, @Param('id') id: string, @Query() query: unknown): Promise<DeliveryPage> {
    const parsed = deliveriesQuerySchema.safeParse(query)
    if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_LIST_DELIVERIES)
    return this.webhooks.deliveries(contextOf(req), id, parsed.data)
  }

  @Get(':id/deliveries/:deliveryId')
  @RequireRole('owner')
  @ApiRoute({
    id: 'webhooks.getDelivery',
    summary: 'Read a delivery',
    description: 'With its stored payload, every attempt, and the first 4 KB of the last response — text, never rendered.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook', 'deliveryId'],
    status: 200,
    response: view('DeliveryDetailView'),
    responseDescription: 'The delivery in full.',
    errors: ['forbidden', 'notFound'],
  })
  getDelivery(@Req() req: Request, @Param('id') id: string, @Param('deliveryId') deliveryId: string): Promise<DeliveryDetailView> {
    return this.webhooks.delivery(contextOf(req), id, deliveryId)
  }

  @Post(':id/deliveries/:deliveryId/redeliver')
  @RequireRole('owner')
  @HttpCode(201)
  @ApiRoute({
    id: 'webhooks.redeliver',
    summary: 'Send a delivery again',
    description:
      'A new delivery with a new id and the original’s payload, `redeliveredFrom` naming it — any ' +
      'status may be redelivered. Refused while the webhook is off; 404 for a delivery the 30-day retention has removed.',
    auth: [SESSION_AUTH],
    params: ['project', 'webhook', 'deliveryId'],
    status: 201,
    response: view('DeliveryView'),
    responseDescription: 'The new delivery, queued.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  redeliver(@Req() req: Request, @Param('id') id: string, @Param('deliveryId') deliveryId: string): Promise<DeliveryView> {
    return this.webhooks.redeliver(contextOf(req), id, deliveryId)
  }
}
```
(`paramOf` is there for the guard file to share if the linter prefers; delete it if unused.)

`apps/api/src/webhooks/webhooks.module.ts`:
```ts
import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { WebhookTestRateLimitGuard } from './test-rate-limit.guard'
import { WebhooksController } from './webhooks.controller'
import { WebhooksCoreModule } from './webhooks-core.module'
import { WebhooksService } from './webhooks.service'

/**
 * The management routes. `AuthModule` and `KeysModule` because Nest resolves
 * a guard's dependencies in the module that declares the controller and
 * `ActorGuard` is built from both; `ProjectsModule` for `ProjectRoleGuard`
 * and the environment list; the core module for everything that delivers.
 * Exports nothing: nobody calls the management API from inside.
 */
@Module({
  imports: [AuthModule, KeysModule, ProjectsModule, WebhooksCoreModule],
  controllers: [WebhooksController],
  providers: [WebhooksService, WebhookTestRateLimitGuard],
})
export class WebhooksModule {}
```
`apps/api/src/app.module.ts` — `WebhooksModule` after `WebhooksCoreModule`, before `DashboardModule`.

`apps/api/src/openapi/parameters.ts` gains:
```ts
  /** The key is `webhook`; the wire name is `id`, as the path spells it. */
  webhook: {
    name: 'id',
    required: true,
    description: 'The webhook’s id, as the list reports it.',
    schema: { type: 'string', pattern: '^[0-9a-f]{24}$', example: '66f1c0b8a1b2c3d4e5f60718' },
  },
  deliveryId: {
    name: 'deliveryId',
    required: true,
    description: 'The delivery’s id — a ULID, the same one the envelope and `Quillet-Delivery` carry.',
    schema: { type: 'string', pattern: '^[0-9A-HJKMNP-TV-Z]{26}$', example: '01J7QZ3M8T5V9X2K4N6P8R0S2T' },
  },
```
`apps/api/src/openapi/tags.ts` gains, after `delivery` (and after the file-storage plan's `assets` wherever it sits): `{ name: 'webhooks', description: 'Telling another system when content changed: subscriptions, their secrets, and what happened to each delivery.' }`.
`apps/api/src/openapi/components.ts` gains, in `RESPONSE_VIEWS`: `CreatedWebhookView: createdWebhookViewSchema, DeliveryAttempt: deliveryAttemptSchema, DeliveryDetailView: deliveryDetailViewSchema, DeliveryPage: deliveryPageSchema, DeliveryPayload: deliveryPayloadSchema, DeliveryView: deliveryViewSchema, WebhookLastDelivery: webhookLastDeliverySchema, WebhookPause: webhookPauseSchema, WebhookView: webhookViewSchema` (keys in alphabetical position; imported from `../webhooks/views.schema`).

`apps/api/test/openapi.spec.ts` — `ROUTES` gains, keeping the list sorted (after `/api/v1/projects/{project}/members/{userId}` and any `…/projects/{project}/assets…` entries the file-storage plan added, which sort before `members`):
```ts
  '/api/v1/projects/{project}/webhooks',
  '/api/v1/projects/{project}/webhooks/{id}',
  '/api/v1/projects/{project}/webhooks/{id}/deliveries',
  '/api/v1/projects/{project}/webhooks/{id}/deliveries/{deliveryId}',
  '/api/v1/projects/{project}/webhooks/{id}/deliveries/{deliveryId}/redeliver',
  '/api/v1/projects/{project}/webhooks/{id}/rotate-secret',
  '/api/v1/projects/{project}/webhooks/{id}/test',
```
`apps/api/test/views.e2e-spec.ts` gains one case (imports: the four view schemas from `../src/webhooks/views.schema`, `webhooks` from the factory):
```ts
  it('answers webhook routes as `WebhookView`, `CreatedWebhookView`, `DeliveryView` and `DeliveryDetailView` describe', async () => {
    const api = webhooks(app, owner.cookie, project.slug)
    const created = await api.create({ name: 'Views', url: 'http://127.0.0.1:9/never', events: ['content.published'], envs: ['main'] })
    expect(created.status).toBe(201)
    expectMatches(createdWebhookViewSchema, created.body)
    const listed = await api.list()
    expect(listed.status).toBe(200)
    expectMatches(z.array(webhookViewSchema), listed.body)
    // A row the publish above wrote, pending: no receiver is needed for the shapes.
    const publish = await content.publish([{ key: 'docs/guides/intro', locale: 'en' }])
    expect(publish.status).toBe(200)
    const page = await api.deliveries(created.body.id)
    expect(page.status).toBe(200)
    expectMatches(deliveryPageSchema, page.body)
    expect(page.body.items.length).toBeGreaterThan(0)
    const detail = await api.delivery(created.body.id, page.body.items[0].id)
    expect(detail.status).toBe(200)
    expectMatches(deliveryDetailViewSchema, detail.body)
    const again = await api.redeliver(created.body.id, page.body.items[0].id)
    expect(again.status).toBe(201)
    expectMatches(deliveryViewSchema, again.body)
  })
```
(Placed after the publishing case, which leaves `docs/guides/intro` unpublished, so the publish here changes something and writes a row.)

- [ ] **Step 5: Regenerate, run, lint, commit**

```bash
npm run openapi && npm test -w apps/api && npm run lint
```
Expected: green — `webhooks.e2e-spec` 15 cases; `openapi.spec` with the seven new routes and ten new operation ids matching `^[a-z]+\.[a-zA-Z]+$`; `views.e2e-spec` strict on the four shapes.

```bash
git add apps/api openapi.json
git commit -m "feat(api): the webhooks management API

Owners only and session only, as keys are. A webhook is created with its
secret shown once, edited with the same checks a creation runs, turned off
with its waiting deliveries cancelled, resumed with its pause cleared,
rotated with the old secret signing for a day, and deleted with its log;
a test event is delivered synchronously through the worker's own attempt
code; deliveries page newest first on the ULID and a redelivery is a new
row that names the one it repeats."
```

---

### Task 6: Security — the SSRF matrix at the form and at the socket, https enforcement, secrets in no log line

**Files:**
- Create: `apps/api/test/{webhook-egress.e2e-spec.ts, webhook-security.e2e-spec.ts}`
- Test: the two new suites (nothing in `src` changes; a failing case here is a bug in Tasks 3–5)

**Interfaces:**
- Consumes: `DnsResolver`, `WebhookWorker.runOnce`, `JsonLogger` (`common/logging/logger.ts`, with a capturing stream as `logger.spec.ts` does), `withTestApp({ env, logger })`, `seedWebhook`, `seedDelivery`, `webhooks()`, `startReceiver`.
- Produces: nothing new — evidence.

- [ ] **Step 1: The egress suite — booted without `WEBHOOK_ALLOW_PRIVATE_NETWORKS`**

`apps/api/test/webhook-egress.e2e-spec.ts`:
```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import type { LookupAddress } from 'node:dns'
import type { Model } from 'mongoose'
import { DnsResolver } from '../src/webhooks/dns-resolver'
import { WebhookDelivery, type WebhookDeliveryDocument } from '../src/webhooks/schemas/webhook-delivery.schema'
import { WebhookWorker } from '../src/webhooks/worker'
import { createProject, registerAndLogin, seedDelivery, webhooks, type TestProject, type WebhooksClient } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

const PRIVATE = 'This host resolves to a private address, which webhooks cannot reach.'

/** A resolver that answers from a table, so no name in this suite touches DNS. */
function answering(table: Record<string, LookupAddress[]>) {
  return (hostname: string, _options: unknown, callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => {
    const found = table[hostname]
    if (found) callback(null, found)
    else callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }), [])
  }
}

/**
 * The third, small suite of §11: `WEBHOOK_ALLOW_PRIVATE_NETWORKS` unset, so
 * the address rule is in force. No receiver — nothing here is meant to
 * connect, and the one delivery attempted is refused before a socket opens.
 */
describe('webhook egress, private networks refused', () => {
  let harness: TestApp
  let app: INestApplication
  let api: WebhooksClient
  let project: TestProject
  let resolver: DnsResolver

  beforeAll(async () => {
    harness = await withTestApp({ env: { WEBHOOK_ALLOW_PRIVATE_NETWORKS: '0' } })
    app = harness.app
    resolver = app.get(DnsResolver)
    const owner = await registerAndLogin(app)
    project = await createProject(app, owner.cookie)
    api = webhooks(app, owner.cookie, project.slug)
  })
  afterAll(async () => {
    jest.restoreAllMocks()
    await harness?.close()
  })
  afterEach(() => jest.restoreAllMocks())

  const body = (url: string) => ({ name: 'Probe', url, events: ['content.published'] })

  it('refuses every private, loopback, link-local and localhost literal at the form, without a lookup', async () => {
    const lookup = jest.spyOn(resolver, 'lookup')
    for (const url of [
      'http://10.0.0.1/hook',
      'http://127.0.0.1:4000/hook',
      'http://169.254.169.254/latest/meta-data',
      'http://172.16.5.5/hook',
      'http://192.168.1.10/hook',
      'http://100.64.1.1/hook',
      'http://[::1]/hook',
      'http://[::ffff:127.0.0.1]/hook',
      'http://[64:ff9b::10.0.0.1]/hook',
      'http://[fe80::1]/hook',
      'http://localhost:4000/hook',
      'http://api.localhost/hook',
    ]) {
      const res = await api.create(body(url)).expect(422)
      expect(`${url}: ${res.body.fields.url}`).toBe(`${url}: ${PRIVATE}`)
    }
    expect(lookup).not.toHaveBeenCalled()
  })

  it('refuses a name that resolves to a private address, or to a mix, and accepts a public one', async () => {
    jest.spyOn(resolver, 'lookup').mockImplementation(
      answering({
        'private.example.test': [{ address: '10.0.0.1', family: 4 }],
        'mixed.example.test': [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }],
        'v6private.example.test': [{ address: 'fd00::1', family: 6 }],
        'public.example.test': [{ address: '93.184.216.34', family: 4 }],
      }),
    )
    for (const host of ['private.example.test', 'mixed.example.test', 'v6private.example.test']) {
      const res = await api.create(body(`https://${host}/hook`)).expect(422)
      expect(`${host}: ${res.body.fields.url}`).toBe(`${host}: ${PRIVATE}`)
    }
    const unresolved = await api.create(body('https://nowhere.example.test/hook')).expect(422)
    expect(unresolved.body.fields).toEqual({ url: 'This host could not be resolved.' })
    await api.create(body('https://public.example.test/hook')).expect(201)
  })

  it('refuses at the socket a name that moved to a private address since it was saved', async () => {
    // At the form: public. At delivery: private. The lookup inside undici's
    // connect is the one that decides, and it refuses before any socket opens.
    const lookup = jest.spyOn(resolver, 'lookup').mockImplementation(answering({ 'moving.example.test': [{ address: '93.184.216.34', family: 4 }] }))
    const created = await api.create(body('https://moving.example.test/hook')).expect(201)
    lookup.mockImplementation(answering({ 'moving.example.test': [{ address: '10.0.0.1', family: 4 }] }))

    const deliveries = app.get<Model<WebhookDeliveryDocument>>(getModelToken(WebhookDelivery.name))
    const id = await seedDelivery(app, { subscriptionId: created.body.id, projectId: project.id })
    expect(await app.get(WebhookWorker).runOnce()).toBe(1)
    const row = await deliveries.findById(id).lean().exec()
    expect(row).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastCode: null,
      lastError: 'The host resolves to a private address, which webhooks cannot reach.',
    })
    // The delivery route's own lookup: `all: true, order: 'verbatim'`, so every address is seen.
    expect(lookup).toHaveBeenLastCalledWith('moving.example.test', expect.objectContaining({ all: true, order: 'verbatim' }), expect.any(Function))
  })

  it('refuses a name under .localhost at the socket without asking the resolver', async () => {
    // Saved past the form check by hand, as a row from before a rule change would be.
    const { seedWebhook } = await import('./helpers/factory')
    const hook = await seedWebhook(app, { projectId: project.id, events: ['content.published'], url: 'https://evil.localhost/hook' })
    const lookup = jest.spyOn(resolver, 'lookup')
    const id = await seedDelivery(app, { subscriptionId: hook.id, projectId: project.id })
    await app.get(WebhookWorker).runOnce()
    const row = await app.get<Model<WebhookDeliveryDocument>>(getModelToken(WebhookDelivery.name)).findById(id).lean().exec()
    expect(row?.lastError).toBe('The host resolves to a private address, which webhooks cannot reach.')
    expect(lookup).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 2: The https suite and the log audit**

`apps/api/test/webhook-security.e2e-spec.ts`:
```ts
import type { INestApplication } from '@nestjs/common'
import { JsonLogger } from '../src/common/logging/logger'
import { WebhookWorker } from '../src/webhooks/worker'
import { createProject, docs, registerAndLogin, webhooks, type TestProject, type WebhooksClient } from './helpers/factory'
import { startReceiver, type Receiver } from './helpers/webhook-receiver'
import { withTestApp, type TestApp } from './setup'

describe('webhook URLs, https only', () => {
  let harness: TestApp
  let api: WebhooksClient

  beforeAll(async () => {
    harness = await withTestApp({ env: { WEBHOOK_ALLOW_HTTP: '0' } })
    const owner = await registerAndLogin(harness.app)
    const project = await createProject(harness.app, owner.cookie)
    api = webhooks(harness.app, owner.cookie, project.slug)
  })
  afterAll(async () => {
    await harness?.close()
  })

  it('refuses http:// with the https sentence, and lifting the address rule does not lift this one', async () => {
    // The harness still allows private networks here; the scheme is a separate switch.
    const res = await api.create({ name: 'Plain', url: 'http://127.0.0.1:4000/hook', events: ['content.published'] }).expect(422)
    expect(res.body.fields).toEqual({ url: 'Use an https:// URL.' })
    const ftp = await api.create({ name: 'Plain', url: 'ftp://example.com/hook', events: ['content.published'] }).expect(422)
    expect(ftp.body.fields).toEqual({ url: 'Use an https:// URL.' })
  })
})

describe('what the log says about a delivery', () => {
  let harness: TestApp
  let app: INestApplication
  let receiver: Receiver
  let api: WebhooksClient
  let project: TestProject
  let owner: string[]
  const lines: string[] = []

  beforeAll(async () => {
    harness = await withTestApp({
      logger: new JsonLogger({ level: 'debug', stream: { write: (chunk: string) => lines.push(chunk) } }),
    })
    app = harness.app
    receiver = await startReceiver()
    owner = (await registerAndLogin(app)).cookie
    project = await createProject(app, owner)
    api = webhooks(app, owner, project.slug)
  })
  afterAll(async () => {
    await receiver.close()
    await harness?.close()
  })

  it('names the delivery, the subscription, the event, the attempt, the outcome and the duration — and nothing secret', async () => {
    const token = 'QUERY-TOKEN-MUST-NOT-BE-LOGGED'
    const created = await api.create({ name: 'Audited', url: `${receiver.url}?token=${token}`, events: ['content.published'], envs: ['main'] }).expect(201)
    const secret: string = created.body.secret

    receiver.answer({ status: 503, body: 'RESPONSE-BODY-MUST-NOT-BE-LOGGED' })
    const ping = await api.test(created.body.id).expect(200)
    const content = docs(app, owner, project.slug, 'main')
    await content.put('audit/page', 'en', { type: 'json', content: { title: 'CONTENT-NEVER-LEAVES' } }).expect(200)
    await content.publish([{ key: 'audit/page' }]).expect(200)
    await app.get(WebhookWorker).runOnce()
    const [, published] = receiver.requests
    const signature = String(published.headers['quillet-signature'])

    const everything = lines.join('')
    for (const forbidden of [secret, token, 'RESPONSE-BODY-MUST-NOT-BE-LOGGED', 'CONTENT-NEVER-LEAVES', signature.split(',')[1], published.body]) {
      expect(everything).not.toContain(forbidden)
    }
    expect(everything).not.toContain('whsec_')

    const about = lines.filter((line) => line.includes(ping.body.id))
    expect(about.length).toBeGreaterThan(0)
    const record = JSON.parse(about[0]) as { level: string; message: string; context: string }
    expect(record).toMatchObject({ level: 'warn', context: 'DeliveryRunner' })
    expect(record.message).toContain(`Delivery ${ping.body.id} (ping) for subscription ${created.body.id} attempt 1/1: failed Http503 in `)
    expect(record.message).toMatch(/ in \d+ms/)
    // The URL itself is not in any line either: not its host, not its path.
    expect(everything).not.toContain(receiver.origin)
  })

  it('never puts the secret in an error, a list or a detail', async () => {
    const created = await api.create({ name: 'Quiet', url: receiver.url, events: ['content.published'] }).expect(201)
    const secret: string = created.body.secret
    const bodies = [
      (await api.list().expect(200)).body,
      (await api.get(created.body.id).expect(200)).body,
      (await api.patch(created.body.id, { colour: 'x' }).expect(422)).body,
      (await api.deliveries(created.body.id).expect(200)).body,
      (await api.test(created.body.id).expect(200)).body,
    ]
    expect(JSON.stringify(bodies)).not.toContain(secret)
    expect(JSON.stringify(bodies)).not.toContain('secretEnc')
  })
})
```

- [ ] **Step 3: Run, commit**

Run: `npm test -w apps/api -- webhook-egress webhook-security && npm run lint`
Expected: PASS — egress 4, security 1 + 2. A failure here is fixed in the task that owns the code (the guard in 3, the runner's log line in 4, the service in 5), not by loosening the assertion.

```bash
git add apps/api/test
git commit -m "test(api): the webhook egress matrix, https enforcement and a log audit

Every private class is refused at the form without a lookup, a name that
resolves privately or to a mix is refused there too, and a name that moves
after it was saved is refused inside undici's connect with no socket
opened. The log lines of a delivery are read back through the JSON logger
and hold the ids, the outcome and the duration — never the URL, the
query string, the body, the signature, the response or the secret."
```

---

### Task 7: Docs, chart, deployment notes, spec confirmations, the dashboard's types

**Files:**
- Modify: `README.md`, `charts/quillet/{values.yaml, values.schema.json, README.md}`, `charts/quillet/templates/{_helpers.tpl, NOTES.txt}`, `scripts/{chart-check.sh, image-smoke.sh}`, `apps/dashboard/e2e/api.env`, `docs/superpowers/specs/2026-09-12-quillet-webhooks-design.md` (§15 confirmations, the version line), `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` (§13 slice pointer), `apps/api/test/signature.spec.ts` (the README-verbatim case), `apps/dashboard/src/api/schema.d.ts` (regenerated), `openapi.json` (no drift)
- Test: `npm test -w apps/api`, `npm run lint`, `npm run openapi` (no drift), `npm run api:types`, `./scripts/chart-check.sh`, `./scripts/image-smoke.sh`

- [ ] **Step 1: The README-verbatim test, failing first**

Add to `apps/api/test/signature.spec.ts`, inside `describe('the verification snippet')`:
```ts
  it('is quoted in the README exactly, so the three copies cannot drift', () => {
    const readme = readFileSync(join(apiDirectory(), '..', '..', 'README.md'), 'utf8')
    expect(readme).toContain(VERIFY_SNIPPET.trimEnd())
  })
```
(imports: `readFileSync` from `node:fs`, `join` from `node:path`, `apiDirectory` from `../src/openapi/workspace`.)

Run: `npm test -w apps/api -- signature`
Expected: FAIL — the README has no such section yet.

- [ ] **Step 2: README**

After "Files and images" (the file-storage plan's section), a section **"Webhooks"** in the transcript style of the sections above it (the same `handbook` project and `$API`; the owner's cookie as the sections that mint keys use), then the consumer half of §12:

1. `curl -X POST "$API/projects/handbook/webhooks" -b "$COOKIE" -H 'content-type: application/json' -d '{"name":"Marketing site","url":"https://www.example.com/api/quillet","events":["content.published","content.unpublished","content.deleted"],"envs":["main"]}'` and the `CreatedWebhookView` with `"secret":"whsec_…"` — "shown here and never again; rotate for a new one".
2. `POST …/webhooks/<id>/test` and its `DeliveryView` (`"event":"ping","status":"delivered","lastCode":204`).
3. A publish of `guides/intro`, then `GET …/webhooks/<id>/deliveries` showing the `content.published` row, and `GET …/deliveries/<deliveryId>` with `payload` `{ "items": [{ "key": "guides/intro", "locale": "en", "version": 2 }] }`.
4. What the endpoint receives — the five headers of §4.3 and the §4.1 envelope, verbatim from the spec.
5. The verification function: a fenced `ts` block holding `VERIFY_SNIPPET` **character for character** (copy it from `apps/api/src/webhooks/verify-snippet.ts`; the test above holds the README to it), introduced by: "Verify every request before acting on it, and refuse a `t` more than five minutes from your own clock — the replay window. In Node this is the whole of it:".
6. `POST …/rotate-secret` — "the old secret signs alongside the new for 24 hours as a second `v1`; rotating again within that day replaces the old one at once".
7. What is retried and when: "six attempts at 1 m, 5 m, 30 m, 2 h and 12 h after each failure; a 3xx is a failure that names where it pointed and is never followed; twenty consecutive failed attempts pause the webhook with the reason on its view, and `PATCH { "active": true }` resumes it — redeliver what it missed from the log, which keeps thirty days."
8. Then **"Consumer cache invalidation"** — the two §12 snippets (`lib/quillet.ts` and `app/api/quillet/route.ts`) verbatim, followed by the §12 prose: revalidate the *key's* tag for content events because every locale of it may have changed and the tag carries no locale; revalidate the environment-wide tag for a schema or asset change, because a page that inlines a changed component or a re-captioned image is cached under the page's key; a 401 on a bad signature and a 204 on success; anything else and Quillet retries, which is what a consumer wants when its own deploy was mid-flight.
9. A short list of what is *not* there: inbound webhooks, per-event payload templating, delivery to queues or email, an SDK helper (the SDK is deferred; the snippet is plain `fetch` and `crypto`), the CLI's `quillet push --webhooks` (§13).

The **Configuration** table gains six rows, in this order after `DASHBOARD_DIST` (and the file-storage rows):

| Variable | Default | What it does |
|---|---|---|
| `WEBHOOK_SECRET_KEY` | — | **Required.** 32 bytes, base64 (`openssl rand -base64 32`). Encrypts webhook secrets at rest. Losing it means every webhook has to be rotated. |
| `WEBHOOK_ALLOW_HTTP` | `0` | `1` accepts `http://` webhook URLs. Local development and the test suites; never in production. |
| `WEBHOOK_ALLOW_PRIVATE_NETWORKS` | `0` | `1` lets a webhook reach private, loopback and link-local addresses — a consumer in the same cluster, and the suites. |
| `WEBHOOK_TIMEOUT_MS` | `10000` | How long one delivery attempt waits for the whole response. |
| `WEBHOOK_RATE_LIMIT` | `60` | Deliveries per minute per webhook; the rest wait for the next minute. |
| `WEBHOOK_WORKER` | `1` | `0` keeps this process from running the delivery loop. |

**Deployment notes** gains, after the CORS paragraph:

"**Webhooks.** `WEBHOOK_SECRET_KEY` is new and **required**: an upgrade has to add it — `openssl rand -base64 32` into the Secret — or the pod fails at boot with the variable named, which is how every missing variable fails. Losing the key later leaves every webhook unable to sign; the fix is a rotate per webhook. The API pods now open outbound connections to whatever owners configure: a cluster with a default-deny egress policy needs to allow TCP 443 from the API pods, and the chart adds no `NetworkPolicy` because it never has. Every replica runs the delivery loop and a Redis lease (`q:wh:leader`, 30 s, renewed every 10 s) makes one of them the poller; a rollout hands it over at once because the shutdown hook releases it, and within 30 s if a leader dies. Eight deliveries are in flight per process, each reading at most 1 MB, so nothing moves the chart's memory limit; a dead endpoint costs one slot for ten seconds per attempt, six times over sixteen hours, and is paused after twenty consecutive failed attempts. `npm run migrate` builds the four indexes of `webhook_deliveries` — the 30-day TTL included — and the one of `webhook_subscriptions` before new pods take traffic; nothing is backfilled. Consumers refuse a signature timestamp more than five minutes off, so the pods need NTP-correct time, which every cluster has — said here so nobody debugs a 401 for an hour."

The Docker section's sentence about what is baked in gains `WEBHOOK_SECRET_KEY` in the list of variables with no default (`MONGO_URI`, `REDIS_URL`, `SESSION_SECRET`, `BASE_URL` and `WEBHOOK_SECRET_KEY` "have no defaults and the process refuses to start without them"), and the Helm minimal values comment becomes `existingSecret: quillet-secrets # MONGO_URI, REDIS_URL, SESSION_SECRET, WEBHOOK_SECRET_KEY`.

**"What changed for clients"** gains, under "Additive, and safe to ignore until you want them": "`/projects/{project}/webhooks` — owner-only subscriptions with a signed outbound delivery on publish, unpublish, delete, schema publish, environment creation and asset changes; `WebhookView`, `CreatedWebhookView`, `DeliveryView`, `DeliveryDetailView`, `DeliveryPage` in the contract." And under "Refused, or answered differently": "`DELETE …/documents/{key}` now runs in a transaction (its webhook row commits with it); the answer is unchanged."

- [ ] **Step 3: The chart, the checks, the two env files**

`charts/quillet/values.yaml` — under `config`, after `shutdownGraceMs`:
```yaml
  # Webhooks. The API pods deliver to whatever owners configure, so a cluster
  # with a default-deny egress policy needs to allow TCP 443 from them; the
  # chart adds no NetworkPolicy because it never has.
  webhookAllowHttp: false
  webhookAllowPrivateNetworks: false
  webhookTimeoutMs: 10000
  webhookRateLimit: 60
  # The API pods deliver. A future worker deployment would set this false here.
  webhookWorker: true
```
The `existingSecret` comment becomes "An existing Secret holding MONGO_URI, REDIS_URL, SESSION_SECRET and WEBHOOK_SECRET_KEY." and `secret` gains:
```yaml
  # Required when existingSecret is empty: openssl rand -base64 32. Encrypts
  # webhook secrets at rest; losing it means every webhook has to be rotated.
  webhookSecretKey: ''
```
`charts/quillet/values.schema.json` — `config.properties` gains `"webhookTimeoutMs": { "type": "integer", "minimum": 1 }`, `"webhookRateLimit": { "type": "integer", "minimum": 1 }`, `"webhookAllowHttp": { "type": "boolean" }`, `"webhookAllowPrivateNetworks": { "type": "boolean" }`, `"webhookWorker": { "type": "boolean" }`.

`charts/quillet/templates/_helpers.tpl` — `quillet.configData` gains (booleans rendered as the `"1"`/`"0"` the app reads):
```
WEBHOOK_ALLOW_HTTP: {{ ternary "1" "0" .Values.config.webhookAllowHttp | quote }}
WEBHOOK_ALLOW_PRIVATE_NETWORKS: {{ ternary "1" "0" .Values.config.webhookAllowPrivateNetworks | quote }}
WEBHOOK_TIMEOUT_MS: {{ .Values.config.webhookTimeoutMs | quote }}
WEBHOOK_RATE_LIMIT: {{ .Values.config.webhookRateLimit | quote }}
WEBHOOK_WORKER: {{ ternary "1" "0" .Values.config.webhookWorker | quote }}
```
`quillet.secretData` gains `WEBHOOK_SECRET_KEY: {{ .Values.secret.webhookSecretKey | required "quillet: set existingSecret or secret.webhookSecretKey (openssl rand -base64 32)" | quote }}`; its docblock says "The four secret values". `quillet.env`'s range becomes `list "MONGO_URI" "REDIS_URL" "SESSION_SECRET" "WEBHOOK_SECRET_KEY"` and its docblock "the four secret keys"; the `quillet.secretName` docblock names the fourth key. The migrate hook needs nothing more: it shares `quillet.env`, and the variable is validated at boot.

`charts/quillet/templates/NOTES.txt` — a third item under "Two things to check" (make it "Three"):
```
  3. The Secret must hold WEBHOOK_SECRET_KEY as well as MONGO_URI, REDIS_URL
     and SESSION_SECRET — 32 bytes, base64 — or the pods refuse to start. The
     chart cannot look inside an existingSecret to check.
```
`charts/quillet/README.md` — the `kubectl create secret` example gains `--from-literal=WEBHOOK_SECRET_KEY="$(openssl rand -base64 32)"` and the sentence "`WEBHOOK_SECRET_KEY` encrypts webhook secrets at rest; losing it means every webhook has to be rotated."; the values table gains the five `config.webhook*` rows and `secret.webhookSecretKey` ("Always required unless `existingSecret` is set."), and the `existingSecret` row names the fourth key.

`scripts/chart-check.sh`:
- the minimal render (`existingSecret`) gains `has 'WEBHOOK_WORKER: "1"' "$OUT"; has 'WEBHOOK_ALLOW_HTTP: "0"' "$OUT"; has 'WEBHOOK_ALLOW_PRIVATE_NETWORKS: "0"' "$OUT"; has 'WEBHOOK_TIMEOUT_MS: "10000"' "$OUT"; has 'WEBHOOK_RATE_LIMIT: "60"' "$OUT"; has 'key: WEBHOOK_SECRET_KEY' "$OUT"; lacks 'WEBHOOK_SECRET_KEY: ' "$OUT"` (the key is mounted from the Secret and never in a ConfigMap);
- the inline-secrets render gains `--set secret.webhookSecretKey=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=` and `has 'WEBHOOK_SECRET_KEY: ' "$OUT"`;
- a new failing render: `OUT=$(mustfail --set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef); has 'secret.webhookSecretKey' "$OUT"` — three secrets are no longer enough;
- the evaluation render gains the same `--set secret.webhookSecretKey=…`;
- one boolean check: `OUT=$(render --set existingSecret=s --set config.webhookWorker=false --set config.webhookAllowPrivateNetworks=true); has 'WEBHOOK_WORKER: "0"' "$OUT"; has 'WEBHOOK_ALLOW_PRIVATE_NETWORKS: "1"' "$OUT"`.

`scripts/image-smoke.sh` — the `docker run` gains `-e WEBHOOK_SECRET_KEY="$(head -c 32 /dev/zero | base64)"` beside `SESSION_SECRET` (thirty-two zero bytes, and obviously not a secret), and after the delivery read one probe that the routes exist and refuse a private URL: `curl -sf -X POST "http://localhost:$PORT/api/v1/projects/$SLUG/webhooks" -H "cookie: $COOKIE" -H 'content-type: application/json' -d '{"name":"smoke","url":"https://10.0.0.1/hook","events":["content.published"]}' -o /tmp/wh.json -w '%{http_code}' | grep -q 422 && grep -q 'private address' /tmp/wh.json || { echo "webhook egress guard missing"; exit 1; }`.

`apps/dashboard/e2e/api.env` — three entries, so the dashboard's browser suite keeps booting the API after this merges (the dashboard plan's own `webhooks.spec.ts` reads them too):
```
# Encrypts webhook secrets at rest. Not a secret: thirty-two zero bytes, and
# nothing sealed under it outlives the e2e database. The API refuses to start
# without one.
WEBHOOK_SECRET_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=

# The browser suite's receiver is http:// on 127.0.0.1, which production
# refuses twice over.
WEBHOOK_ALLOW_HTTP=1
WEBHOOK_ALLOW_PRIVATE_NETWORKS=1
```

- [ ] **Step 4: Spec confirmations**

`docs/superpowers/specs/2026-09-12-quillet-webhooks-design.md` — §15 gains a closing paragraph "Confirmed at implementation, with the rulings made on the way:", one line each:
- `RedisModule` closes its client in `onApplicationShutdown` (it closed in `onModuleDestroy`), so the worker's `onModuleDestroy` releases the lease and finishes in flight against a live connection (§6.1).
- `DocumentsService.remove` gained the transaction it never had, so its row commits with the delete (§5); `removeInSession` answers `{ deleted, wasPublished, at }`.
- The `asset.*` rows: `upload` step 7, `patch` and `remove` each run in a session of their own; an `asset.updated` with nothing moved raises nothing (§4.2).
- A revive raises its row from `writeInSession`, so a `sync/bulk` push that revives three documents writes three single-item rows (§4.2).
- `content.unpublished` items carry `version: null` when the pointer named a version that had gone — corruption the unpublish still clears (§4.2).
- The nudge is `WebhooksOutbox.wake()`, which is `WebhookWakeup.wake()` shared with the worker: producers inject one provider (§5).
- Two modules, `WebhooksCoreModule` (models, outbox, worker) and `WebhooksModule` (routes), so `ProjectsModule` raises `environment.created` without a cycle (§6.1).
- `localhost` and `.localhost` are part of the address rule: refused without a lookup, and lifted with it by `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1` (§7.2).
- A ninth sentence, `The connection failed.`, for a thrown error none of the eight names (a reset, a broken pipe) (§6.4); the timeout sentence says `1 second` under a one-second timeout.
- A `ping` is exempt from the per-subscription cap; its own route's ten a minute bounds it (§7.3, §9.5). A row deferred by the cap has its window hit counted once already.
- A row whose environment is gone is cancelled with `Cancelled: the environment was deleted.` (§6.3).
- The listing's 422s carry `Could not list the deliveries.`; the `events`/`envs` catalogue sentences land on `events.N`/`envs.N` as the keys route's `scopes.N` does (§9.2, §9.6).
- The 20-subscription cap is a count, not an index: two creates racing past nineteen can both land (§9.2).
- The OpenAPI path parameter `{id}` is `PATH_PARAMETERS.webhook`; `{deliveryId}` is its own entry (§9).
- Four e2e files rather than two and a third: the outbox's producers have a suite of their own (§11); every suite boots with the four `WEBHOOK_*` harness defaults because `WEBHOOK_SECRET_KEY` is required.
- `apps/dashboard/e2e/api.env` gained its three entries here rather than in the dashboard plan, because the API stops booting without the key the moment this merges (§11).
The version line records the `undici` version actually installed. `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §13's webhooks slice (row 5) gains "— **Server half implemented.** Designed in `2026-09-12-quillet-webhooks-design.md`; built to `plans/2026-09-12-quillet-webhooks-api.md`, with the dashboard plan still to run".

- [ ] **Step 5: The dashboard's types, and everything green**

```bash
npm run openapi && git diff --exit-code openapi.json   # no drift
npm run api:types                                        # apps/dashboard/src/api/schema.d.ts
npm test -w apps/api && npm run lint
./scripts/chart-check.sh && ./scripts/image-smoke.sh
npm test -w apps/dashboard                               # additive paths only; still green
```

- [ ] **Step 6: Commit**

```bash
git add README.md charts scripts apps/dashboard/e2e/api.env apps/dashboard/src/api/schema.d.ts apps/api/test/signature.spec.ts docs/superpowers/specs openapi.json
git commit -m "docs: webhooks — README walkthrough and consumer section, chart, deployment notes, spec confirmations

The README shows the loop as a transcript and quotes the verification
snippet the suite holds it to, then the Next.js route handler that
revalidates by tag; the chart carries the five settings and the required
key, and says an existingSecret now needs four; the deployment notes say
what an upgrade has to add, what egress the pods now need and why the
clocks matter; the spec records the rulings the code made."
```

---

## Self-review

**Spec coverage.** §1 what this adds → T1–T5; out-of-scope items listed below. §2 concepts: project scope + env filter → T1 (`envIds`), T2 (`matchingSubscriptions`); one envelope → T2 (`serialiseEnvelope`), T4 (runner builds it); nothing in the payload is content → T2 (`WebhookEventData`, producers pass identifiers only), T6 (log audit); outbox not fire-and-forget → T2; signed with the standard library → T3; at-least-once and unordered → T4 (claim, lock expiry, `id` the same across attempts); secret recoverable by design → T1 (`SecretBox`). §3.1 row, indexes, cap, cascade → T1 (schema, index), T5 (`MAX_SUBSCRIPTIONS`, `remove` cascade, `envIds` dropped on PATCH); §3.2 row, ULID, indexes, TTL → T1 (`ulid.ts`, schema, `migrate.spec`); §3.3 → nothing to build. §4.1 envelope → T2, T4 (e2e asserts the body byte for byte); §4.2 catalogue → T2 (every producer, `environment.deleted` reserved in the enum), T5 (`ping`); §4.3 headers, two `v1`, `<version>`, the snippet in three places → T3 (signing, `VERIFY_SNIPPET`, transpiled test), T4 (previous secret window), T5 (`verifySnippet` on the view), T7 (README verbatim test). §5 the rule, every producer, wake after commit → T2. §6.1 loop, hooks, `WEBHOOK_WORKER=0`, concurrency 8 → T4 (worker, `CONNECTIONS` in T3's agent); §6.2 lease and claim → T4 (`lease.spec`, the race test); §6.3 the seven steps → T4 (`runner.ts`); §6.4 schedule and sentences → T2 (`backoff.ts`), T3 (deliverer), T4 (e2e walks every delay); §6.5 pause and manual off → T4 (`pause.spec`), T5 (`PATCH active:false` cancels; `active:true` clears). §7.1 secrets → T1 (box), T5 (`whsec_`, shown twice only), T6 (never in a response); §7.2 egress: scheme, userinfo, classes, mapped/NAT64, localhost, both switches, pinned lookup, no redirects, form-time check, response handling → T3 (`egress-guard.ts`, `http-client.ts`, `deliverer.ts`), T5 (`checkUrl` on create and PATCH), T6 (the matrix at the form and at the socket); §7.3 bounds and the shared counter → T4 (`rate-limit.counter.ts`, deferral test), T5 (test route guard); §7.4 authorisation → T5 (`@RequireRole('owner')`, the editor/key 403 test); §7.5 logging → T4 (`report`), T6 (audit). §8 configuration, `.env.example`, `turbo.json`, chart values → T1, T7. §9 routes, 404s → T5; §9.1 views → T5; §9.2 create/edit sentences, cap, PATCH semantics → T5; §9.3 list/get → T5; §9.4 rotate → T5 (+ T4 mechanics); §9.5 test → T5 (synchronous, 422 off, 429); §9.6 deliveries paging/filter, detail, redeliver → T5. §11 API unit (`ulid`, `signature`, `secret-box`, `egress-guard`, `backoff`, `outbox`, `pause`, `truncate`) → T1, T3, T2, T4; API e2e scenarios → T2 (`webhook-outbox`), T4 (`webhook-delivery`, `lease`), T5 (`webhooks`), T6 (`webhook-egress`, `webhook-security`), T1 (`migrate.spec` TTL); OpenAPI + `views.e2e` → T5. §12 README consumer section → T7. §14 deployment notes → T7 (README, chart, `NOTES.txt`). §15 confirmations → T7. §16 success criteria 2–5 are the e2e in T2, T4, T5, T6; 1, 6, 7 are the dashboard plan's and the README's.

**Not in this plan (deliberate):**
- §10 Dashboard — the Webhooks tab, dialog, `SecretReveal` generalisation, rotate/test/deliveries/turn-off gestures, the msw double (§10.8) and hooks — and §11's dashboard unit and Playwright suites (`webhooks.spec.ts`, `component-states.spec.ts`, `a11y.spec.ts` additions) and the README browser-verification row: the sibling dashboard plan. This plan hands it the four views, `DeliveryPage`, `verifySnippet` on every view, the 422/404/429 shapes, the regenerated `schema.d.ts` — and the three `apps/dashboard/e2e/api.env` entries, added here because the API refuses to boot without the key once this merges.
- §13 the CLI's `quillet push --webhooks` and `quillet webhooks test` — deferred by the user; `PATCH` accepts the whole shape, so nothing forecloses them.
- `environment.deleted` being *raised* — reserved; in the enum, subscribable, raised by slice 6 when a route deletes an environment.
- A key-rotation tool for `WEBHOOK_SECRET_KEY` (re-encrypting rows under `v2`) — the `v1.` prefix is what makes it a script later; not this slice.
- A dedicated worker deployment, a `NetworkPolicy`, a second Redis connection or pub/sub for the wake-up — §6.3/§14 record the shape; the loop runs in the API pods.
- The SDK's verification helper — the SDK is deferred; the README snippet is plain `fetch`/`crypto`.
- Inbound webhooks, per-event payload templating, delivery to queues or email — out of scope by §1.
- Configurable retention, retry schedule or pause threshold — constants by design (§3.2, §6.4, §6.5).

**Placeholder scan.** Every step carries its code or its exact test. The two places a later task completes a file defined earlier are named: `events.ts` (T1 minimal, T2 complete) and `webhooks-core.module.ts` (providers added in T2, T3, T4). The one file this plan edits without having its text — `assets.service.ts` from the file-storage plan — is pinned by T2 Step 10's `grep` before the edit, and the edit is written against that plan's own Task 3 code. Rulings that amend the spec are made where they are made (T2 unpublished `version: null` and the bulk revive; T3 `CONNECTION_FAILED` and localhost under the flag; T4 the Redis hook and the ping cap exemption; T5 the listing message, `events.N`, the counted cap, `PATH_PARAMETERS.webhook`) and gathered in T7.

**Name and type consistency.** `newUlid`/`isUlid`/`ULID_PATTERN` (T1) are what T2's outbox writes, T4's factory seeds, T5's cursor and `deliveryOf` check and the OpenAPI `deliveryId` pattern spells; `SecretBox.seal/open` (T1) with the subscription id as AAD is what T2's `seedWebhook`, T4's runner and T5's create/rotate call; `SUBSCRIBABLE_EVENTS`/`PING_EVENT`/`WEBHOOK_EVENTS` (T1/T2) gate the schemas, T5's body schema and views; `WebhooksOutbox.enqueue(session, { projectId, envId, type, occurredAt, data })` and `wake()` (T2) are called with exactly that shape by every producer; `serialiseEnvelope` (T2) is what T3's signature vector and T4's runner serialise with; `signatureHeader(secrets, t, body)`/`signBody`/`unixSeconds` (T3) are what T4 sends and T4/T5/T6's e2e verify with; `checkWebhookUrl` + `WebhookHttpClient.resolveForSave` (T3) are T5's `checkUrl`; `guardedLookup` over `DnsResolver.lookup` (T3) is what T6 spies on with the `{ all: true, order: 'verbatim' }` it asserts; `AttemptResult.{outcome, code, error, response, durationMs, failure, detail}` (T3) is what T4's runner writes to the row, the subscription and the log line T6 reads; `nextAttemptAt(attemptsMade, maxAttempts, failedAt)` (T2) with `MAX_ATTEMPTS`/`PING_MAX_ATTEMPTS` is what T4 schedules and T5's test/redeliver rows carry; `DeliveryRunner.run` and `CLAIM_LOCK_MS`/`CANCELLED_OFF` (T4) are what T5's test route and `cancelWaiting` use; `Clock.now()` (T2) is spied on in T4 and T5; `WebhookWorker.runOnce()` (T4) is what T4, T5 and T6 drive; `toWebhookView`/`toDeliveryView`/`toDeliveryDetailView` (T5) and their zod twins are what `views.e2e` holds strictly and `components.ts` registers; the factory's `seedWebhook` (T2), `seedDelivery` (T4) and `webhooks()` (T5) are the fixtures every later suite names.

## Definition of done

- `npm test -w apps/api` green with every new suite; `npm run lint`; `openapi.json` current; `schema.d.ts` regenerated; `./scripts/chart-check.sh` and `./scripts/image-smoke.sh` pass locally; README, chart README, `.env.example`, `turbo.json`, `apps/dashboard/e2e/api.env` and both specs amended; branch `feat/webhooks-api` merged locally when the final review is clean. The dashboard plan follows.
