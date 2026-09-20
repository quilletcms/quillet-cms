# Quillet — Webhooks (slice 5) design

Status: drafted 2026-09-12 from the recommended options, every one of which is taken below as decided; the user asked for recommended options to be taken during development. Extends `2026-09-09-quillet-cms-design.md` (the v1 spec), `2026-09-11-quillet-components-design.md` (slice 2) and `2026-09-12-quillet-file-storage-design.md` (slice 3); where this document is silent, those apply. The epic's brief is one line — "Webhooks — outbound on publish, signed, retried; consumer cache invalidation" — and this is that line written out.

Versions verified against the registry on 2026-09-12 (`npm view <pkg> version`): `undici` 8.10.2 — installed and pinned at that version by `package-lock.json`; the one dependency this slice adds, for an `Agent` whose `connect.lookup` pins the private-address check to the socket that is actually opened (§7.2); Node's global `fetch` is undici underneath but exposes no `Agent`, so the package's own `fetch` is used with it. `msw` 2.15.0 is already in the dashboard. Considered and not adopted: `ulid` 3.0.2 and `ulidx` 2.4.1 — a ULID is a 48-bit timestamp and 80 random bits in Crockford base32, which is thirty lines over `node:crypto` (§3.2); nothing else — signing, encryption and the receiver in the test suite are `node:crypto` and `node:http`.

## 1. What this adds

A **webhook** is a project-scoped subscription: a name, an HTTPS URL, the events it wants, optionally the environments it wants them for, and a secret. When something the subscription cares about happens — a publish batch commits, a document is deleted, a schema goes live, an asset changes, an environment is created — one **delivery** row is written for it in the same Mongo transaction as the change, and an in-process worker POSTs a small signed JSON envelope to the URL, retrying on a fixed backoff and pausing the subscription if the endpoint stays dead. The envelope names *what* changed (`project`, `env`, `key`, `locale`, `version`) and never carries content: a consumer reacts by forgetting what it cached and reading again through delivery, which is the documented use — a Next.js site revalidating the tags it fetched under. The dashboard gains a **Webhooks** tab under Settings, owner-only, with the subscription list, a create/edit dialog, the secret shown once with a verification snippet, rotate, a test event, a deliveries log with redeliver, and delete.

Out of scope here: inbound webhooks; per-event payload customisation or templating; delivery to anything but HTTP(S) (no queues, no email); a dedicated worker deployment (the loop runs inside the API, §6.3 records the shape a split would take); the SDK helper for verification (the SDK is deferred; the README snippet is plain `fetch`/`crypto`); the CLI (§13).

## 2. Concepts

- **Project-scoped, environment-filtered.** A subscription belongs to a project, like an API key, and may name the environments it wants (`envs`) or leave that out for all of them. A production site subscribes to `main`; a preview site subscribes to nothing in particular and filters on `env` itself. Events that are about no environment — assets, which are project-wide (slice 3 §2) — reach every subscription that lists them, whatever its filter.
- **One envelope, many events.** Every delivery is the same shape (§4.1); only `type` and `data` vary. A consumer that handles the envelope handles every event, and one that handles none of them still verifies the signature and answers 2xx.
- **Nothing in the payload is content.** `data` carries identifiers — keys, locales, version numbers, asset ids — and nothing a schema or a body could put there. A delivery is therefore small (a full 200-document publish batch is under 20 KB), safe to log, and safe to send to an endpoint the owner typed in: the worst a wrong URL leaks is that a key called `landing/hero` was published to `main`. Content is read through delivery, with a delivery key, as it always is.
- **Outbox, not fire-and-forget.** The delivery row is written *inside* the transaction that makes the change (§5), so a committed publish has its deliveries and an aborted one has none. The in-process events (`PUBLISH_CHANGED` and friends) stay exactly as they are — they are the cache's wake-up call and still go out after the commit — and the worker is simply nudged alongside them. A crash between commit and nudge loses nothing: the row is there and the next poll finds it.
- **Signed, and verifiable with the standard library.** `Quillet-Signature: t=<unix seconds>,v1=<hex>` over `<t>.<raw body>` with HMAC-SHA256 (§4.3). A consumer needs `crypto.createHmac` and `timingSafeEqual` and nothing from us.
- **At-least-once, in order of nothing.** A delivery is retried until it is acknowledged or gives up, so a consumer may see one twice (a 2xx that was lost on the wire is retried); the envelope `id` is what it deduplicates on. Deliveries to one endpoint are not ordered — two publishes a second apart may arrive reversed — and `data.items[].version` is what a consumer that cares compares.
- **The secret is recoverable by the server, deliberately.** An API key's secret is hashed because the server only ever *verifies* it; a webhook secret is what the server *signs with*, so it has to be readable on every delivery. It is therefore encrypted at rest under a deployment key (§3.1, §7.1) rather than hashed, and it is still shown to the owner exactly once — at creation and on rotate.

## 3. Data model

### 3.1 `webhook_subscriptions`

```
_id, projectId, name, url, events[], envIds[] | null, active,
pausedAt, pausedReason,
secretEnc, previousSecretEnc, previousSecretExpiresAt,
consecutiveFailures, lastDeliveryAt, lastStatus, lastCode,
createdBy, createdAt, updatedAt
```

- `name` — what the owner calls it: "Marketing site", "Docs revalidation". 1–64 characters.
- `url` — as validated in §7.2, at most 2048 characters, stored as typed (no normalisation beyond what `new URL` does).
- `events[]` — a non-empty, distinct subset of the catalogue in §4.2. `ping` is not an event a subscription can hold: it is only ever sent by the test route.
- `envIds[]` — environment ids, or `null` for every environment in the project. Stored as ids, shown as keys (`envs` on the wire), exactly as an API key's `envId` is. An environment removed later — no route removes one today (§4.2) — is simply an id nothing matches: the row delivers nothing for it, the view omits it from `envs`, and the subscription's next `PATCH` drops it from the stored list.
- `active` — `false` stops new deliveries from being written. Set by the owner through `PATCH`, and by the worker when it pauses the subscription (§6.5). `pausedAt`/`pausedReason` are non-null only for the worker's pause; an owner turning the subscription off leaves them `null`, and turning it back on clears both and resets `consecutiveFailures`. The dashboard tells the two apart (§10.1).
- `secretEnc` — the current secret, encrypted (§7.1). `previousSecretEnc`/`previousSecretExpiresAt` hold the one before a rotate for 24 hours (§4.3), then are cleared by the next delivery that notices the expiry.
- `consecutiveFailures` — failed attempts since the last 2xx, across deliveries. Reset to 0 on any 2xx; at 20, the pause (§6.5).
- `lastDeliveryAt`, `lastStatus` (`delivered` | `failed` | `null`), `lastCode` (`number | null`) — the outcome of the most recent *attempt* on any delivery of the subscription, written by the worker so the list (§10.1) needs no join. `null` until something has been attempted. A test event updates them too: it is a real attempt at a real endpoint.
- `createdBy` — `user:<userId>`, as `Document.createdBy`. Always a user: the routes are session-only (§9).

Indexes: `(projectId, createdAt)` — the listing. At most **20** subscriptions per project (§9.2): fan-out is bounded by it, and a project that wants more has a consumer that should be one endpoint.

Deletion is hard, and cascades: the subscription's rows in `webhook_deliveries` are deleted with it. There is nothing to restore a subscription to, and a deleted endpoint's log is nobody's evidence — the owner who deleted it is the only one who could have read it.

### 3.2 `webhook_deliveries`

The outbox and the log, one collection: a row is written pending and stays as the record of what happened to it.

```
_id (ulid), projectId, subscriptionId, event, envId | null,
payload: { occurredAt, data },
status: pending | delivering | delivered | failed,
attempts, maxAttempts, nextAttemptAt, lockedUntil,
lastCode, lastError, lastAttemptAt, response,
log: [{ at, code, error, durationMs }],
redeliveredFrom, createdAt, completedAt
```

- `_id` is the **delivery id** and the envelope's `id`: a ULID (`^[0-9A-HJKMNP-TV-Z]{26}$`), generated by `common/ulid.ts` — a 48-bit millisecond timestamp and 80 random bytes from `randomBytes`, Crockford base32, upper-case. Time-ordered so the listing's keyset is the id alone and so a consumer's log sorts the way ours does; random enough (80 bits) that an id says nothing about any other. Not monotonic within a millisecond — two deliveries written in one transaction may sort either way — and nothing depends on that.
- `event` — the `type` of §4.2, including `ping`.
- `payload` — `occurredAt` and `data` exactly as they will be sent; `attempt` is added at send time (§4.1). Stored once so a redelivery sends what the original said, not what the world looks like now.
- `status` — `pending` (due at `nextAttemptAt`), `delivering` (claimed by a worker until `lockedUntil`), `delivered` (a 2xx), `failed` (out of attempts, or cancelled — `lastError` says which).
- `attempts` — how many have been *claimed*, so a worker that crashes mid-attempt has spent one. `maxAttempts` — 6 for every event but `ping`, which gets 1.
- `nextAttemptAt` — when the worker may next claim it; `null` once terminal. `lockedUntil` — set on claim to `now + 60 s`, well past the 10 s request timeout; a `delivering` row whose lock has expired is a crashed worker's, and is claimed again like a pending one (§6.2).
- `lastCode` — the HTTP status of the last attempt, or `null` when none was received. `lastError` — one sentence for a person (§6.4). `response` — the first 4 KB of the last response body, UTF-8 decoded with invalid sequences replaced, or `null`.
- `log[]` — one entry per attempt, at most `maxAttempts`, so the sheet (§10.6) can show every attempt without a second collection.
- `redeliveredFrom` — the id of the delivery this one re-sends (§9.6), or `null`.

Indexes: `(status, nextAttemptAt)` — the worker's claim; `(subscriptionId, _id)` — the listing's keyset, newest first by walking the ULID descending; `(subscriptionId, status, _id)` — the filtered listing; `(createdAt)` with `expireAfterSeconds: 2592000` — **30 days**, after which Mongo removes the row on its own. A pending row cannot reach 30 days: the whole retry schedule (§6.4) is under 16 hours, so the TTL only ever removes finished rows. The retention is a constant rather than a variable: `syncIndexes` would rebuild the index on a change of `expireAfterSeconds`, but a per-deployment retention is not a knob anyone has asked for.

The `payload` of a `content.published` batch is bounded by the publish route's 200-document limit (`MAX_DOCUMENTS` in `publishing.controller.ts`) and `sync/bulk`'s 500, so a row is at most a few tens of kilobytes; nothing here approaches a document's 16 MB.

### 3.3 One additive field elsewhere

`ProjectView` is unchanged: whether the caller may manage webhooks is the existing `role`, and the tab is offered on it exactly as Keys is.

## 4. Events

### 4.1 Envelope

Every delivery is one JSON object:

```json
{
  "id": "01J7QZ3M8T5V9X2K4N6P8R0S2T",
  "type": "content.published",
  "project": "acme",
  "env": "main",
  "occurredAt": "2026-09-12T09:14:05.000Z",
  "attempt": 1,
  "data": { "items": [{ "key": "landing/hero", "locale": "en", "version": 7 }] }
}
```

`data` is the per-type object of §4.2; the example is a `content.published`.

- `id` — the delivery id (§3.2), also sent as `Quillet-Delivery`. The same across every attempt of one delivery, so a consumer deduplicates on it; a redelivery (§9.6) is a new id, because it is a new request to send again.
- `type` — one of §4.2, also sent as `Quillet-Event`.
- `project` — the project's slug. `env` — the environment's key, or `null` for a project-wide event. Keys rather than ids on every field, as the rest of the API: a consumer builds its delivery URLs from these and never sees an ObjectId.
- `occurredAt` — the transaction's `now` (the one instant a publish batch shares, v1 §4.6), so every item in a batch has the same timestamp and it is the one `?at=` would use.
- `attempt` — 1-based, the only field that differs between attempts. In the body rather than only a header so a consumer that logs the body logs it.
- `data` — the per-type object below. Never a body, a title, a tag or a setting: identifiers only.

The body is serialised once per attempt with `JSON.stringify` (no whitespace), signed as those exact bytes (§4.3), and sent as `Content-Type: application/json; charset=utf-8`.

### 4.2 Catalogue

| `type` | `env` | `data` | Raised by |
|---|---|---|---|
| `content.published` | key | `{ items: [{ key, locale, version }] }` — the documents of the batch whose live version changed, in the order the request named them; `version` is the number now served. A document the batch named that was already serving that version is not an item, and a batch that changed nothing raises no event at all | `PublishingService.publish` — one delivery per batch, not per document; a revive that restores a published pointer (`DocumentsService`, the `outcome.revived` branch) raises one too — a single-document `PUT` with one item, and a `sync/bulk` push with one item per key it revived, one delivery for the push |
| `content.unpublished` | key | `{ items: [{ key, locale, version }] }` — `version` is the number that *was* served | `PublishingService.unpublish` — one per batch |
| `content.deleted` | key | `{ items: [{ key, locale, wasPublished }] }` — `wasPublished` is whether delivery was serving it, so a consumer can skip a draft that was never live | `DocumentsService.remove` (one item) and `sync/bulk` deletions (one delivery per push, every deletion in it) |
| `schema.published` | key | `{ items: [{ name, version }] }` — schemas published or unpublished in the batch; an unpublished one has `version: null` | The same `PublishingService.apply` pass that raises `SCHEMA_CHANGED` for a publish; a schema *save* raises nothing — drafts are not a consumer's concern |
| `asset.created` | `null` | `{ asset: { id, mime, size } }` | Slice 3's upload, step 7 (a dedup hit that answers an existing record raises nothing) |
| `asset.updated` | `null` | `{ asset: { id }, changed: ["alt"] }` — which of `name`, `alt`, `visibility` moved | Slice 3's `PATCH` |
| `asset.deleted` | `null` | `{ asset: { id } }` | Slice 3's `DELETE` |
| `environment.created` | key | `{ environment: { key, name } }` | `EnvironmentsService.create` |
| `environment.deleted` | key | `{ environment: { key } }` | `EnvironmentDeletionService.remove` — inside the transaction that removes the environment, its documents and versions and revokes its keys, so a refused delete (the default environment) leaves no row. The same transaction first cancels every `pending`/`delivering` row addressed to that environment, with `lastError` `Cancelled: the environment was deleted.` (§6.5); this row is written after that cancellation, so it is not caught by it |
| `ping` | `null` | `{ subscription: { id, name }, message: "Hello from Quillet." }` | The test route only (§9.5); not subscribable |

The three `asset.*` rows are written where slice 3's write paths make their metadata change: inside the same session as the `insertOne`/`updateOne`/`deleteOne`, which ran one statement at a time and gained a session for this. `asset.updated` names `name`, `alt` and `visibility`; a patch that moves only `folderId` raises nothing — a folder is an authoring concept and a move re-resolves to a byte-identical payload (§5).

`content.published` is one delivery for the batch on purpose. A release publishing forty pages is one event to a consumer, and one `revalidateTag` loop, rather than forty deliveries racing each other to the same endpoint; and `occurredAt` is honest — the batch went live at one instant. What a subscription's `envs` filter is applied to is the row's `envId`; a `null` env matches every subscription that lists the type.

### 4.3 Signing

Headers on every request:

```
Content-Type: application/json; charset=utf-8
User-Agent: quillet/<version>
Quillet-Event: content.published
Quillet-Delivery: 01J7QZ3M8T5V9X2K4N6P8R0S2T
Quillet-Signature: t=1757668445,v1=5257a869e7ecebeda32affa62cdca0fa51cad7e1f6f4e7a0c9b7f3b2d1e0a9f8
```

- `t` is the unix time in seconds at which the request was signed — the attempt's time, not `occurredAt`. `v1` is `HMAC-SHA256(secret, "<t>." + rawBody)` in lower-case hex, where `secret` is the UTF-8 bytes of the `whsec_…` string the owner was shown and `rawBody` is exactly the bytes on the wire.
- For 24 hours after a rotate (§9.4) the header carries **two** `v1` entries — the new secret's first, the old one's second — so a consumer that has not deployed the new secret yet keeps verifying, and one that has ignores the second. A consumer accepts the header if *any* `v1` matches.
- `<version>` is `apps/api/package.json`'s `version`, read once at boot. It is `0.0.0` until releases are tagged, and that is what a consumer will see until then.

A consumer verifies by recomputing the HMAC over `t` and the raw body, comparing with `timingSafeEqual`, and refusing a `t` more than **5 minutes** from its own clock — the replay window. In Node, which is the whole snippet the dashboard shows (§10.3) and the README publishes (§12):

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyQuilletSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]))
  const t = Number(parts.t)
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) return false
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest()
  return header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex')
      return given.length === expected.length && timingSafeEqual(given, expected)
    })
}
```

The snippet is the same text in three places — `apps/api/src/webhooks/verify-snippet.ts` exports it as a string, the dashboard shows that string (fetched with the subscription, never hard-coded twice), and the README quotes it — and a unit test signs a body with the server's signer and runs it through the snippet's function, so the two cannot drift.

## 5. Writing the outbox

The rule is one sentence: **a delivery row is inserted in the transaction that makes the change, after the last write of that transaction, for every active subscription of the project whose `events` include the type and whose `envIds` is `null`, or contains the row's `envId`, or the row's `envId` is `null`.**

`WebhooksOutbox.enqueue(session, { projectId, envId, type, occurredAt, data })` is the one function every producer calls. It reads the project's active subscriptions in the session (at most 20, one indexed query), filters, and `insertMany`s the matching rows with `status: pending`, `nextAttemptAt: occurredAt`, `attempts: 0`. No match, no write — a project without webhooks pays one small read per publish and nothing else. The producer does not know whether anything was written and does not care.

Where each producer calls it:

- `PublishingService.apply` — at the end of the `withTransaction` callback, once per batch, from the `changed` list it already collects; `publish` and `unpublish` pass their type; the schema names it also collects become one `schema.published` row when non-empty. Inside the callback, so a `withTransaction` retry re-runs the insert with the rest (the callback already resets its own lists for that reason).
- `DocumentsService.remove` and the `sync/bulk` delete path — where `removeInSession` runs, with the session it runs in; `wasPublished` is read from the row before the pointer is cleared.
- `DocumentsService` on a revive — in the write's session, when `outcome.revived` and the revived row still has a `publishedVersionId`. `writeInSession` answers the item rather than writing the row, so the caller decides whose row it is: a single `PUT` writes one delivery with one item, and `sync/bulk` collects every revive of the push into one.
- `EnvironmentsService.create` — gains a session around its `create` so the environment and its row commit together.
- The asset writes — the upload's record, the `PATCH` and the `DELETE` — each in the session their metadata write now runs in, as §4.2 says.
- `EnvironmentDeletionService.remove` — in the transaction that takes the environment and everything addressed to it, after the environment row is gone.

Two paths that look like producers and are not. `ImportCommitService` raises nothing: a restore reproduces a state that was already published once, and replaying a project's history at an endpoint as if it had just happened is worse than silence — an import is an operator moving data, not an editorial change. And deleting a schema document raises `content.deleted` like any other document and never `schema.published`, because the producer is `DocumentsService.remove` and not the publish pass; a consumer keyed on schema events should also watch `content.deleted` for keys under `_schemas/`.

After the commit, beside the existing `emitAsync` calls, the producer calls `worker.wake()` — an in-process nudge that makes the loop poll now rather than at its next tick (§6.1). It is not an event on the emitter: there is exactly one consumer and it is in the same module.

## 6. Delivery

### 6.1 The worker

`WebhookWorker` is a provider of `WebhooksCoreModule`, started in `onApplicationBootstrap` and stopped in `onModuleDestroy` — the first hook `app.close()` runs, so the loop has released its lease and finished or abandoned its in-flight attempts before the Mongoose and Redis modules close their connections in `onApplicationShutdown`. `app.close()` itself is only called after the HTTP drain the lifecycle service already sequences, so a publish that was mid-request has committed and written its rows by then. It is a loop, not a cron: sleep until the earlier of the poll interval (**1 second**) or a `wake()`, try to become the leader (§6.2), and while leader, claim and deliver until nothing is due. `WEBHOOK_WORKER=0` leaves the loop unstarted in that process — what the e2e suite sets so it can drive delivery by hand (§11), and what a future dedicated worker deployment would set on the API pods.

Concurrency is **8** in-flight deliveries per process, over one `undici.Agent` (§7.2) with `connections: 8`. Past that, due rows wait for the next claim. Deliveries to different subscriptions interleave; nothing serialises deliveries to one endpoint, and a consumer that needs order sorts by `occurredAt` or compares versions.

### 6.2 Lease and claim

Two locks, answering two questions.

**Which replica polls** is a Redis lease: `SET wh:leader <instanceId> NX PX 30000`, renewed every 10 seconds by the holder with a `GET`-compare-`PEXPIRE` (a Lua script, so a replica that lost the lease during a GC pause cannot renew someone else's), released with the same compare-and-`DEL` on shutdown. Every replica tries on every tick; one wins and polls Mongo; the rest sleep. A leader that dies stops renewing and the lease lapses within 30 seconds, during which nothing is delivered — a bound worth stating and well inside any retry. This exists so ten replicas are not ten pollers of one collection, not for correctness.

**Which worker owns a row** is a Mongo claim, and it *is* the correctness: `findOneAndUpdate({ $or: [{ status: 'pending', nextAttemptAt: { $lte: now } }, { status: 'delivering', lockedUntil: { $lt: now } }] }, { $set: { status: 'delivering', lockedUntil: now + 60 s, lastAttemptAt: now }, $inc: { attempts: 1 } }, { sort: { nextAttemptAt: 1 }, returnDocument: 'after' })`, repeated until it returns nothing or the concurrency is full. An atomic claim per row means that even two leaders — a lease that lapsed and was re-won while the old holder was mid-tick — cannot both send the same attempt. The lease keeps it cheap; the claim keeps it right.

A row claimed and then abandoned (the process died) is `delivering` with an expired lock, and the query above picks it up again; its attempt was counted at claim time, so a crash spends one of six. The worker never trusts `lockedUntil` for anything but that.

### 6.3 One attempt

1. Load the subscription. Gone (deleted since), or `active: false`: mark the row `failed` with `lastError` `Cancelled: the subscription was deleted.` / `…turned off.` / `…paused.` and stop. (The cascade in §3.1 and the cancellation in §6.5 make this rare; it is the race between them.)
2. Per-subscription rate cap (§7.3). Over it: push `nextAttemptAt` to the end of the window, put the row back to `pending`, un-count the attempt (`$inc: { attempts: -1 }`), stop. Not a failure, not logged.
3. Build the body: the stored `payload` plus `id`, `type`, `project`, `env`, `attempt`. Sign it with the current secret, and with the previous one while it is inside its 24 hours.
4. `fetch(url, { method: 'POST', headers, body, dispatcher, redirect: 'manual', signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS) })` through the guarded agent (§7.2).
5. Read the response body up to **1 MB**, then abort the rest: the status decides the outcome and the body is only kept for the log, so nothing past that is worth the memory. Keep the first 4 KB as `response`.
6. Outcome, in order: a thrown error (blocked address, DNS failure, connection refused, TLS failure, timeout) — failed, `lastError` from §6.4; a 3xx — failed, `Redirects are not followed (301 to https://…).`, the `Location` truncated to 200 characters; a 2xx — delivered; anything else — failed, `The endpoint answered 503.`
7. Write the row: `log` gains an entry; on success `status: delivered`, `completedAt`, `nextAttemptAt: null`; on failure and `attempts < maxAttempts`, `status: pending` and `nextAttemptAt` from the schedule; on failure at the last attempt, `status: failed`, `completedAt`. Write the subscription: `lastDeliveryAt`, `lastStatus`, `lastCode`, and `consecutiveFailures` reset to 0 or incremented — then §6.5 if it reached 20. `previousSecretEnc` is cleared here when its expiry has passed.

Nothing in an attempt throws past the worker: a Mongo error writing the outcome is logged with the delivery id and the row is left `delivering` for its lock to expire, which re-runs the attempt; that is a duplicate a consumer's `id` dedup absorbs, and it beats a row nobody ever finishes.

### 6.4 Retries

Six attempts, at fixed delays after the previous failure: **1 m, 5 m, 30 m, 2 h, 12 h** — 14 h 36 m end to end — then `failed`. Fixed rather than jittered because the fan-out is small and the schedule is something an owner can read in the sheet; and constants rather than configuration because nothing in the README should invite a deployment to retry for a week. A `ping` gets one attempt and no schedule.

`lastError` is one sentence a person can act on, chosen from what the failure was: `The host could not be resolved.`; `The host resolves to a private address, which webhooks cannot reach.`; `The connection was refused.`; `The TLS handshake failed: <reason>.`; `The endpoint did not answer within 10 seconds.` (`within 1 second.` under a one-second timeout — the count is rounded to seconds and the noun agrees with it); `The endpoint answered 503.`; `Redirects are not followed (301 to …).`; `The response could not be read.`; and `The connection failed.` for a thrown error none of the eight names — a reset, a broken pipe. One more sentence is not a failure of the request but a refusal to make it: a subscription whose `secretEnc` will not open under this deployment's `WEBHOOK_SECRET_KEY` is cancelled outright — `status: failed`, `completedAt`, `lastError` `Cancelled: the webhook's secret could not be read.` and one log entry carrying that sentence with no code and no response, because nothing was sent. Retrying an unreadable ciphertext six times changes nothing and signing with nothing at all is worse than not delivering; the warn line names the delivery and the subscription and no more, and the owner's fix is to rotate the secret. A connect that ran out of time is the timeout sentence rather than that fallback, since a connection that never opened is still an endpoint that did not answer. The underlying error's message is neither stored nor logged: a connect failure carries the address it was dialling (`connect ECONNREFUSED 10.0.0.1:443`), which is the endpoint's URL by another route, and §7.5 does not allow that line to name it. The failure's *class* — the error code, or the status — is what the `warn` line carries beside the delivery id, the subscription id, the event, the attempt and the duration.

### 6.5 Pause

When a failed attempt takes `consecutiveFailures` to **20**, the subscription is paused in one update: `active: false`, `pausedAt: now`, `pausedReason: "Paused after 20 consecutive failed deliveries; the last was: The endpoint answered 503."` Every other `pending`/`delivering` row of the subscription is then marked `failed` with `lastError` `Cancelled: the subscription was paused.` — a paused endpoint is a dead one, and a queue of retries against it would keep the dashboard's status moving for a subscription that is off. The owner turns it back on with `PATCH { active: true }` (the dashboard's "Resume", §10.1), which clears the pause and the counter, and redelivers what matters from the log.

Twenty *attempts*, not twenty deliveries: with six attempts each that is just over three deliveries lost end to end. On a project that publishes once a day that is about two days of an endpoint being down before the owner has to intervene; on one that publishes every few minutes it is under an hour, because the attempts of many deliveries run side by side. Either way a single bad deploy fixed within the hour costs nothing, and a dead endpoint is not hammered for weeks. A `ping` never counts: it is the owner testing, not the world failing.

Turning a subscription off by hand cancels its pending rows the same way, with `Cancelled: the subscription was turned off.`, so "off" means off and not "off after the queue drains". Deleting an environment does the same to every row addressed to it, with `Cancelled: the environment was deleted.`, inside the deletion's own transaction (§4.2): §6.3 step 1 would cancel each of them anyway on the attempt that found the environment gone, but only when the row next came due, which can be twelve hours of a retry schedule away and shows as a queue against an environment that no longer exists. An environment that is gone raises no more events about itself, so there is nothing left to wait for.

## 7. Security

### 7.1 Secrets

- A secret is `whsec_` + 32 random bytes base64url (`randomBytes`, as `qs_`), shown in the `POST` response and the rotate response and nowhere else — not in the list, not in `GET`, not in a log line, not in an error.
- At rest it is AES-256-GCM under `WEBHOOK_SECRET_KEY`: a random 12-byte IV, the ciphertext, the 16-byte tag, stored as `v1.<base64(iv || ciphertext || tag)>` with the subscription id as additional authenticated data, so a ciphertext copied between rows fails to open. The `v1.` prefix is a key version, for a later key rotation that re-encrypts rows under `v2` — that tool is not in this slice, and the prefix is what makes it a script rather than a migration.
- `WEBHOOK_SECRET_KEY` is 32 bytes, base64 (`openssl rand -base64 32`), validated in `config.schema.ts` to decode to exactly 32 bytes, **required**: the v1 §12.3 rule is that missing configuration fails at boot, and a deployment that could mint subscriptions it cannot sign for is worse than one that refuses to start. §12 says what an upgrade has to add.
- The decrypted secret lives in memory for the length of an attempt. `WebhookView` is built field by field like `KeyView`, and `views.schema.ts` is strict, so no future column reaches a response by accident.

### 7.2 Egress

A webhook is a URL an owner typed into a server that sits inside a cluster, so the guard is on what the server will *connect to*, not on what the string looked like when it was saved.

- **Scheme.** `https:` only; `http:` when `WEBHOOK_ALLOW_HTTP=1` (local development, the test suites). Never anything else. No userinfo in the URL (`https://user:pass@…` is refused: a secret in a URL is a secret in every log line that names it). Any port.
- **Address classes refused**, on every literal and every resolved address: `0.0.0.0/8`, `10/8`, `100.64/10` (carrier NAT), `127/8`, `169.254/16` (link-local, and the cloud metadata address), `172.16/12`, `192.0.0/24`, `192.168/16`, `198.18/15`, `224/4`, `240/4`; `::/128`, `::1`, `fc00::/7`, `fe80::/10`; every form that carries an IPv4 address inside an IPv6 one is checked as the IPv4 it embeds — IPv4-mapped (`::ffff:a.b.c.d`), NAT64 (`64:ff9b::/96`), IPv4-compatible (`::a.b.c.d`, so `::7f00:1` is `127.0.0.1`), IPv4-translated (`::ffff:0:a.b.c.d`) and 6to4 (`2002::/16`, whose embedded address is the 32 bits after the prefix, so `2002:7f00:1::` is `127.0.0.1` again) — because each of them is a way of spelling a blocked address that a check on the v6 prefix alone would wave through. `localhost` and any name ending `.localhost` are refused without a lookup. `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1` lifts the address rule — for a consumer that lives in the same cluster as the API, which is a real deployment, and for the suites, whose receiver is on `127.0.0.1`. It does not lift the scheme rule; the two are separate variables because they are separate decisions.
- **Pinned to the socket.** The check runs inside the connection: `new Agent({ connect: { lookup: guardedLookup }, connections: 8 })`, where `guardedLookup` calls the resolver with `{ all: true, order: 'verbatim' }`, refuses if *any* returned address is in a blocked class (a name that resolves to one public and one private address is a rebinding attempt, not a mixed host), and hands the first remaining address to undici's connector. The resolver is an injected provider (`DnsResolver`, a class with one `lookup` method over `node:dns`) so the suite can make a name move (§11); nothing else about the guard is configurable. A host that is *already* an address is checked in `WebhookHttpClient.send`, immediately before the request, because Node performs no lookup for a literal and `connect.lookup` would never see it. There is no window between "checked" and "connected" for a DNS answer to change in, which is the reason the package is adopted at all — Node's global `fetch` takes no `dispatcher` anyone can build without it, and resolving first and connecting second is the textbook TOCTOU.
- **No redirects.** `redirect: 'manual'`: a 3xx is a failure that names where it pointed. A redirect is a second URL nobody validated.
- **On creation and edit** the same parser and the same `guardedLookup` run once, so an owner is told at the form (`url`: `This host resolves to a private address, which webhooks cannot reach.` / `This host could not be resolved.`) rather than in the log. The two sentences are distinguishable on purpose, and that makes the form a small DNS oracle — "does this name resolve, and is it internal?" — which is accepted: the route is owner-only on a project the person already administers, and an owner who can point a webhook at any address on the internet is trusted with that much. Collapsing them into one sentence would cost every honest owner the difference between a typo and a misconfiguration to tell an attacker nothing they could not learn by watching a delivery fail. A host that passes at creation and moves to a private address later is refused at delivery, which is the check that matters.
- **Response handling.** 10 s total timeout, 1 MB read cap, 4 KB stored, decoded as UTF-8 with replacement; the stored excerpt is shown in the dashboard as text in a `<pre>`, never rendered.

### 7.3 Bounds

- 20 subscriptions per project; 8 in-flight deliveries per process; 6 attempts; 10 s per attempt; 1 MB read; 30 days of log.
- **Per-subscription rate cap:** `WEBHOOK_RATE_LIMIT` deliveries per minute per subscription, default **60**, counted in Redis with the same `INCR` + `PEXPIRE NX` window `RateLimitGuard` uses. That counter is lifted out of the guard into `common/rate-limit.counter.ts` so the guard and the worker share one fail-closed implementation; for the worker, failing closed means the delivery is deferred five seconds, not sent uncounted. A deferred delivery is not an attempt (§6.3 step 2). The cap is per subscription rather than per project because it protects the *endpoint* — a `sync/bulk` push of five hundred deletions is one delivery, but a script publishing one document at a time in a loop is five hundred, and sixty a minute is what a revalidation endpoint should have to absorb.
- **Test route:** 10 per minute per subscription (§9.5), with the HTTP guard, so a stuck "Send test event" button cannot be a way to hammer someone else's server.
- Payloads carry no content (§2), so no schema, body, title or setting can reach a third party through a webhook.

### 7.4 Authorisation

Owner-only, all of it, on the same reasoning as keys: a subscription hands the shape of the project's activity to an outside URL, and the list of where a project's events go is a map of its integrations. `@RequireRole('owner')`; no scope satisfies it, so an API key is refused as on the keys routes. The e2e suite proves an editor gets 403 on every route in §9.

### 7.5 Logging

A log line about a delivery names the delivery id, the subscription id, the event, the attempt, the status code or the error class, and the duration. It never carries the URL (which may hold a token in its path or query — an owner's choice, not ours to print), the body, the secret, the signature, or the response.

## 8. Configuration

Every variable is validated in `config.schema.ts`, added to `.env.example`, to `turbo.json`'s `globalPassThroughEnv` and to the README's table; `env-example.spec.ts` keeps them in step.

| Variable | Default | What it does |
|---|---|---|
| `WEBHOOK_SECRET_KEY` | — | **Required.** 32 bytes, base64. Encrypts subscription secrets at rest. Losing it means every subscription has to be rotated. |
| `WEBHOOK_ALLOW_HTTP` | `0` | `1` accepts `http://` URLs. For local development and the test suites; never in production. |
| `WEBHOOK_ALLOW_PRIVATE_NETWORKS` | `0` | `1` lets a webhook reach private, loopback and link-local addresses. For a consumer in the same cluster, and the suites. |
| `WEBHOOK_TIMEOUT_MS` | `10000` | How long one attempt waits for the whole response. |
| `WEBHOOK_RATE_LIMIT` | `60` | Deliveries per minute per subscription; the rest wait for the next minute. |
| `WEBHOOK_WORKER` | `1` | `0` keeps this process from running the delivery loop. |

Chart values:

```yaml
config:
  webhookAllowHttp: false
  webhookAllowPrivateNetworks: false
  webhookTimeoutMs: 10000
  webhookRateLimit: 60
  # The API pods deliver. A future worker deployment would set this false here.
  webhookWorker: true
secret:
  # Required when existingSecret is empty: openssl rand -base64 32.
  webhookSecretKey: ''
```

`quillet.configData` gains the five non-secret variables (booleans rendered as `"1"`/`"0"`); `quillet.secretData` gains `WEBHOOK_SECRET_KEY` with a `required`, and `quillet.env` mounts it from the Secret alongside the three it already mounts — an `existingSecret` must therefore hold four keys, and `NOTES.txt` says so, since `values.schema.json` cannot look inside a Secret. The migrate hook gets the same environment as today (the variable is validated at boot, so the hook needs it too). A `NetworkPolicy` is not added: the chart ships none, and a cluster that restricts egress needs to allow the API pods TCP 443 outbound — noted in `values.yaml` beside `webhookWorker`.

## 9. Management API

All under `/api/v1/projects/:project/webhooks`, owners only, session only (§7.4). Every 422 is `{ error: "validation_failed", message, fields }` (v1 §9.3) with the message `Could not save the webhook.` unless stated. Every route is documented through `@ApiRoute` with strict view schemas, and the OpenAPI drift test covers them.

```
GET    /projects/:project/webhooks                                        → WebhookView[]
POST   /projects/:project/webhooks                                        → 201 CreatedWebhookView
GET    /projects/:project/webhooks/:id                                    → WebhookView
PATCH  /projects/:project/webhooks/:id                                    → WebhookView
DELETE /projects/:project/webhooks/:id                                    → 204
POST   /projects/:project/webhooks/:id/rotate-secret                      → 200 CreatedWebhookView
POST   /projects/:project/webhooks/:id/test                               → 200 DeliveryView
GET    /projects/:project/webhooks/:id/deliveries?status=&limit=&cursor=  → { items: DeliveryView[], nextCursor }
GET    /projects/:project/webhooks/:id/deliveries/:deliveryId             → DeliveryDetailView
POST   /projects/:project/webhooks/:id/deliveries/:deliveryId/redeliver   → 201 DeliveryView
```

`:id` is an ObjectId and `:deliveryId` a ULID; either failing its grammar or belonging to another project is 404 `{ "error": "not_found", "message": "No such webhook." }` / `"No such delivery."` — a delivery is addressed through its subscription so the two checks are one query.

### 9.1 Views

```json
{
  "id": "66f1…",
  "name": "Marketing site",
  "url": "https://www.example.com/api/quillet",
  "events": ["content.published", "content.unpublished", "content.deleted"],
  "envs": ["main"],
  "active": true,
  "paused": null,
  "lastDelivery": { "at": "2026-09-12T09:14:06.143Z", "status": "delivered", "code": 204 },
  "consecutiveFailures": 0,
  "verifySnippet": "import { createHmac, timingSafeEqual } from 'node:crypto'\n…",
  "createdBy": "user:66f1…",
  "createdAt": "2026-09-12T09:00:00.000Z",
  "updatedAt": "2026-09-12T09:00:00.000Z"
}
```

- `envs` is `null` for every environment. `paused` is `{ at, reason }` or `null`. `lastDelivery` is `null` until anything has been attempted.
- `verifySnippet` is the §4.3 text, on every view, so the dashboard shows the one the server tested.
- `CreatedWebhookView` is `WebhookView & { secret }` — the `POST` and `rotate-secret` responses, and the only two that carry it. Its OpenAPI description says so in the words `MintedKeyView` uses.

```json
{
  "id": "01J7QZ3M8T5V9X2K4N6P8R0S2T",
  "event": "content.published",
  "env": "main",
  "status": "pending",
  "attempts": 2,
  "maxAttempts": 6,
  "lastCode": 503,
  "lastError": "The endpoint answered 503.",
  "lastAttemptAt": "2026-09-12T09:15:06.000Z",
  "nextAttemptAt": "2026-09-12T09:20:06.000Z",
  "redeliveredFrom": null,
  "createdAt": "2026-09-12T09:14:05.000Z",
  "completedAt": null
}
```

`DeliveryDetailView` adds `payload` (the stored `{ occurredAt, data }`), `log` (`[{ at, code, error, durationMs }]`) and `response` (the 4 KB excerpt or `null`).

### 9.2 Create and edit

`POST` body and `PATCH` body share one schema; on `PATCH` every field is optional and an unknown field is 422 on that field.

| Field | Rule | Sentence |
|---|---|---|
| `name` | trimmed, 1–64 | `Enter a name.` / `Use at most 64 characters.` |
| `url` | §7.2 | `Enter a URL.` / `Use an https:// URL.` (or `Use an http:// or https:// URL.` when `WEBHOOK_ALLOW_HTTP=1`) / `Do not put a username or password in the URL.` / `Use at most 2048 characters.` / `This host resolves to a private address, which webhooks cannot reach.` / `This host could not be resolved.` |
| `events` | non-empty, distinct, from the catalogue minus `ping` | `Choose at least one event.` / `Choose from: content.published, content.unpublished, content.deleted, schema.published, asset.created, asset.updated, asset.deleted, environment.created, environment.deleted.` / `List each event only once.` |
| `envs` | absent or `null` for all; else non-empty, distinct environment keys of the project | `Choose at least one environment, or leave the list out for all of them.` / `This project has no environment with that key.` (on `envs.N`) / `List each environment only once.` |
| `active` | boolean, default `true` | `Use true or false.` |

Past 20 subscriptions, `POST` is 422 `_form`: `A project may have at most 20 webhooks.` `POST` answers 201 with the secret. A `PATCH` that sets `active: true` on a paused subscription clears `paused` and `consecutiveFailures`; one that sets `active: false` cancels pending deliveries (§6.5). A `PATCH` of `url` re-runs the creation checks and resets nothing else — the secret stays, so a consumer moving hosts does not have to redeploy it.

`DELETE` is 204 and cascades to its deliveries. A second delete is 404 — unlike a key's revoke, which keeps its row and succeeds twice, a subscription is gone.

### 9.3 List and get

`GET …/webhooks` is every subscription of the project, oldest first, as `WebhookView[]` — at most 20, so no paging. `GET …/webhooks/:id` is one.

### 9.4 Rotate

`POST …/:id/rotate-secret` → 200 `CreatedWebhookView` with the new secret. The old one signs alongside the new for 24 hours (§4.3), then is dropped. There is no body and no confirmation field: the dashboard's dialog is the confirmation. Idempotent in effect only — rotating twice within the window keeps the *latest* previous secret, so a consumer holding the first one stops verifying at the second rotate; the dialog's copy says so (§10.4).

### 9.5 Test

`POST …/:id/test` → 200 `DeliveryView`. It writes a `ping` row with `maxAttempts: 1`, delivers it **synchronously** through the same attempt code (§6.3 — guard, sign, timeout, excerpt), and returns the finished row: `delivered` with the code, or `failed` with the sentence. The HTTP request therefore takes as long as the attempt, up to the timeout plus a little, and the dashboard's button says "Sending…" for that long. A `ping` does not touch `consecutiveFailures` and cannot pause, but does update `lastDelivery` — it is the truth about the endpoint. Refused with 422 `_form`: `Turn the webhook on to send a test event.` (message `Could not send the test event.`) while `active` is `false`, and with 429 `rate_limited` past 10 a minute per subscription (§7.3). Not the worker: a test is an owner waiting at a button, and "queued, check the log" is not an answer to "does this work?".

### 9.6 Deliveries and redeliver

`GET …/:id/deliveries?status=&limit=&cursor=` → `{ items: DeliveryView[], nextCursor: string | null }`, newest first: keyset on `_id` descending (a ULID sorts by time), `limit` 1–100 default 50, `cursor` the last id seen, opaque to the client and refused with 422 `cursor`: `This cursor is not one the API issued.` if it is not a ULID. `status` is one of the four or absent; anything else is 422 `status`: `Use one of: pending, delivering, delivered, failed.` — one value, not a list, because the sheet has one filter select.

`GET …/deliveries/:deliveryId` → `DeliveryDetailView`, what the sheet's expanded row reads.

`POST …/deliveries/:deliveryId/redeliver` → 201 `DeliveryView`: a **new** row with a new id, the original's `event`, `envId` and `payload`, `redeliveredFrom` set, `attempts: 0`, `maxAttempts: 6` (a `ping` is 1), `nextAttemptAt: now`, and the worker woken. New rather than reset because the failed row is the record of what happened, and "attempt 7 of 6" is not a sentence. Any status may be redelivered — a consumer that lost a delivered event asks for it again. Refused with 422 `_form`: `Turn the webhook on to redeliver.` (message `Could not redeliver.`) while the subscription is off, and 404 for a delivery the TTL has removed.

## 10. Dashboard

Under Settings, so it takes the layout, the tab strip (`SettingsLayout`'s `<nav>`) and the role rule Keys already has: the **Webhooks** link is offered when `canManage` and absent otherwise, the page is still reachable by address, and a known non-owner is answered on the page before the listing is asked for. Every screen below has its four states, is keyboard-reachable, and is axe-clean (`wcag2a`, `wcag2aa`); every sentence in quotation marks is the copy. Two spellings the copy below states once rather than repeating: prose written for a reader takes the typographic apostrophe (“the webhook’s secret”), as `environment-fields.ts` and `visibility-confirm.tsx` already do; and “Retry”, wherever it is asked for here, is the shared `ErrorState`, whose button has read **“Try again”** since v1 §9.2 — the word in this section names the gesture, and the component names the button.

### 10.1 Webhooks tab — `/p/:project/settings/webhooks`

- **Role state.** For a known non-owner, an `EmptyState`: "You can't manage webhooks" / "You need the owner role to manage webhooks." — the Keys pattern, word for word in shape.
- **Header.** "Webhooks" as the section heading, under it "Tell another system when content here changes. Every request is signed with the webhook’s secret." and a "New webhook" button.
- **Populated.** A table: Name; URL (in mono, `overflow-wrap: anywhere`, the full URL in `title`); Events as chips (`content.published` drawn as "Published", `content.unpublished` "Unpublished", `content.deleted` "Deleted", `schema.published` "Schema published", `asset.*` "Asset created/updated/deleted", `environment.*` "Environment created/deleted"; past four, "+N more" with the full list in a tooltip and in the row's accessible description); Environments ("All" or the keys as chips); Status; Last delivery. Status is a `Badge` with text and an icon, never colour alone: "On", "Off", "Paused". Last delivery is "Delivered · 204 · 3 minutes ago" or "Failed · 503 · 3 minutes ago" as relative time with the ISO instant in `title`, or "Never" before any attempt. A paused row carries its `paused.reason` in full and a "Resume" button in a second `<tr>` of its own, spanning the table directly under the row and drawn as part of it (no rule between the two): inside the Status cell the sentence set that column’s width and pushed "Last delivery" and the row menu off a 1280 px window.
- **Row actions.** A `DropdownMenu` per row, named "Actions for Marketing site": "Edit", "Send test event", "View deliveries", "Rotate secret", "Turn off"/"Turn on", "Delete". Each is a §10.2–10.7 gesture. The row's name is also a button opening the deliveries sheet, so the most-read thing is one click.
- **Loading.** A `LoadingState` table skeleton of three rows, `aria-busy`.
- **Empty.** `EmptyState`: "No webhooks yet" / "A webhook tells a site or a build server that something was published, so it can refresh what it cached. Add one for each system that needs to know." / "New webhook".
- **Error.** `ErrorState` with the API's sentence and its "Try again".

### 10.2 Create and edit dialog

One `Dialog`, titled "New webhook" or "Edit webhook", a form on the `Form` primitive (label → help → control → error, v1 §9.2), 422s placed under their field by `fields`, `_form` as a `Banner` inside the dialog.

- "Name" — text, required. Help: "How this webhook appears in the list."
- "URL" — text, required, `inputmode="url"`, `spellcheck="false"`. Help: "An https:// address that accepts a POST." The dashboard does not know whether the deployment allows `http://`; on one that does, the API accepts the URL and the help text is merely conservative, and on one that does not, the API's 422 is the sentence under the field.
- "Events" — a `group` of checkboxes, one per subscribable type, each labelled with the chip text and described by one line: "Published" — "A publish batch went live."; "Unpublished" — "Documents were taken out of delivery."; "Deleted" — "Documents were deleted."; "Schema published" — "A schema was published or unpublished."; "Asset created/updated/deleted" — "A file was uploaded / its name or alt text changed / it was removed."; "Environment created/deleted" — "An environment was added / removed." Under the group, the `events` error. The "Environment deleted" checkbox carries "Not sent yet" as its description's second sentence while §4.2 reserves it, so an owner is not promised a signal nobody raises.
- "Environments" — a `group` of checkboxes, one per environment key, under the header checkbox "All environments" (checked by default; checking it clears and disables the rest). Help: "Only deliveries about these environments. Project-wide events, such as files, are sent regardless."
- "Active" — a checkbox "Send deliveries", checked by default. Help, on edit only: "Turning this off cancels deliveries that are still waiting."
- Footer: "Cancel" and "Create webhook" / "Save changes"; the submit is disabled while the form is not dirty on edit. On create success the dialog does not close — it becomes §10.3.

### 10.3 Secret reveal

The `SecretReveal` component generalised from `MintedKeyView` to `{ secret: string }` plus the sentence it shows, so keys and webhooks are one component. What it shows:

- `Banner` (`info`): "Copy this secret now. It is shown once and cannot be retrieved again — rotate the webhook for a new one if you lose it." (the `copy.secretShownOnce` shape, with "rotate the webhook" where keys say "revoke the key").
- The secret in a read-only `Input` with "Copy" (announces "Copied" in the live region), exactly as keys.
- Under it, a `<details>` "How to verify a delivery", open by default on creation, holding the `verifySnippet` from the view in a `<pre>` with a "Copy snippet" button, and one line above it: "Verify every request before acting on it, and reject any whose timestamp is more than five minutes old."
- One button, the only way out; `onOpenChange` is ignored while it is up, as keys do. Its label is "I have copied the secret" — the label `SecretReveal` has carried since v1, kept because one component serves keys and webhooks and because a label that says what leaving means is the v1 §9.2 rule this paragraph is citing.

### 10.4 Rotate secret

A `ConfirmDialog` from the row menu — `title` "Rotate the secret for “Marketing site”?", `description` "The current secret keeps working for 24 hours, then only the new one does. Rotating again within that time replaces the old one at once.", `confirmLabel` "Rotate secret", `target` the subscription's name, not destructive. On success the dialog becomes §10.3 with the new secret; a failure is shown inside the dialog as the API's sentence.

### 10.5 Send test event

From the row menu. The button in the menu becomes a `Banner` for that row's result (`role="status"`), rendered directly after the header and above the table — so that a screen reader meets the answer to the button it just pressed without walking the table to reach it, which is the placement the screenshots settled: "Sending a test event to Marketing site…" while pending (the menu item is disabled and reads "Sending…"), then either `success` "Delivered — Marketing site answered 204 in 143 ms." or `error` "Failed — The endpoint answered 503." with a "View deliveries" action that opens §10.6 on the ping row. A 422 (`Turn the webhook on to send a test event.`) and a 429 are shown the same way with the API's sentence. One banner at a time; a new send replaces the last.

### 10.6 Deliveries sheet

A `Sheet` opened from the row's name or "View deliveries", titled "Deliveries · Marketing site", description "The last 30 days. Newest first." A "Status" select above the list — "All", "Waiting" (`pending`), "Sending" (`delivering`), "Delivered", "Failed" — drives `?status=`.

- **Populated.** One row per delivery: the event chip; a status `Badge` — "Delivered", "Failed", "Waiting", "Sending" — with the code beside it when there is one ("Failed · 503"); "Attempt 2 of 6"; the relative time of `lastAttemptAt` (or `createdAt` before any) with the ISO instant in `title`; and, for a `pending` row, "Next attempt in 5 minutes". `lastError` is drawn in full under the row for a failed or waiting row. Each row is a `<details>` whose summary is the row and whose body, loaded from `…/deliveries/:id` when opened, shows "Payload" (`<pre>` of `payload`, JSON pretty-printed), "Attempts" (a small table of `log`: time, code, error, duration) and "Response" (`<pre>` of the excerpt or "No response body."). Under the body a "Redeliver" button; on success the new row appears at the top and the live region says "Queued a new delivery." A "Load more" button at the end while `nextCursor` is set.
- **Loading.** Three skeleton rows, `aria-busy`. A row's detail loading is "Loading…" inside the `<details>`.
- **Empty.** "No deliveries yet" / "Deliveries appear here as events happen. Send a test event to see one now." with a "Send test event" button that runs §10.5 and refreshes the list. Empty *under a filter*: "No deliveries match" / "Nothing here has that status." with "Show all".
- **Error.** `ErrorState` with the API's sentence and its "Try again"; a row's detail failing is the sentence inside the `<details>` with its own "Retry", which is written here rather than taken from the shared component.

### 10.7 Turn off, turn on, resume, delete

- "Turn off" is a `ConfirmDialog`: "Turn off “Marketing site”?" / "No new deliveries will be sent, and any still waiting are cancelled. You can turn it on again at any time." / "Turn off". "Turn on" and "Resume" need no confirmation: both are `PATCH { active: true }`, and both say something in the row's live region after the row has changed. Resume — a subscription the worker paused — says "Resumed. Redeliver anything it missed from its deliveries." once the paused reason has disappeared, because its log is full of deliveries that were given up on. "Turn on" of a subscription somebody merely switched off says "Turned on. New events will be delivered.": the outbox writes nothing for an inactive subscription, so there is nothing in its log to send again and pointing at one would point at an empty page.
- "Delete" is a destructive `ConfirmDialog` naming the subscription: "Delete “Marketing site”?" / "Its endpoint stops receiving events and its delivery log is removed. This cannot be undone." / "Delete webhook". A failure is shown inside the dialog.

### 10.8 The msw double and hooks

`test/msw/state.ts` gains `webhooks: WebhookView[]` and `deliveries: Map<string, DeliveryDetailView[]>`; `handlers.ts` gains every route of §9 with the same refusals (the field sentences, the 20 cap, the role 403, the test route answering `delivered` for a URL containing `ok` and `failed` for one containing `down`). `api/hooks/webhooks.ts` holds `useWebhooks`, `useWebhook`, `useCreateWebhook`, `useUpdateWebhook`, `useDeleteWebhook`, `useRotateSecret`, `useTestWebhook`, `useDeliveries` (infinite query on `nextCursor`), `useDelivery`, `useRedeliver`, each invalidating what it changes.

## 11. Testing

- **API unit.** `ulid.spec.ts` — grammar, time ordering across milliseconds, 26 characters, upper-case. `signature.spec.ts` — a fixed secret, body and `t` produce a known hex (a vector recorded in the test); the §4.3 snippet's function accepts what `sign()` produces, refuses a changed byte, a wrong secret, a `t` six minutes old, and accepts the second of two `v1` entries. `secret-box.spec.ts` — round trip, a tampered ciphertext and a wrong AAD both throw, a wrong key throws, the `v1.` prefix. `egress-guard.spec.ts` — every class in §7.2 for v4 and v6 literals, mapped and NAT64 forms, `localhost` and `.localhost`, a mixed public/private answer refused, the two allow variables, userinfo, schemes, length. `backoff.spec.ts` — the five delays and the terminal state. `outbox.spec.ts` — matching: `envIds: null`, a listed env, an unlisted env, a `null`-env event against a filtered subscription, an inactive subscription, an event not listed, the 20-subscription fan-out. `pause.spec.ts` — 19 failures then a success resets; 20 pauses and cancels; a `ping` never counts. `truncate.spec.ts` — 4 KB cut on a multi-byte boundary decodes without a broken character.
- **API e2e** (`webhooks.e2e-spec.ts`, `webhook-delivery.e2e-spec.ts`), each booting the app with `env: { WEBHOOK_SECRET_KEY, WEBHOOK_ALLOW_HTTP: '1', WEBHOOK_ALLOW_PRIVATE_NETWORKS: '1', WEBHOOK_WORKER: '0' }` and starting a **receiver** in the test — `node:http` on `127.0.0.1` and an ephemeral port, recording every request (headers, raw body) and answering whatever the test has queued: 204, 503, a 302, a 20 s stall (against a 1 s `WEBHOOK_TIMEOUT_MS` for that suite), a 2 MB body. The worker is driven **deterministically**: `WebhookWorker` takes a `Clock` provider (`now(): Date`) and exposes `runOnce(): Promise<number>` — one leader-free pass of claim-and-deliver, returning how many rows it finished — and the test advances a fake `Clock` past each backoff step and calls `runOnce()` rather than sleeping or faking Node's timers (which would fight the Mongo driver's own). Scenarios: every §9 route's shape and every 422 sentence; an editor gets 403 on every route; the 20 cap; the secret only on create and rotate; a publish of three documents writes exactly one row per matching subscription with `items` in request order and none for a subscription filtered to another environment; a delete, a `sync/bulk` deletion batch, an unpublish, a schema publish and an environment creation each write their row; an aborted publish (a 422 in the batch) writes none; `runOnce` delivers with the four headers, `Quillet-Signature` verifying under the snippet against the created secret, `User-Agent` `quillet/0.0.0`, `attempt: 1`; a 503 schedules attempt 2 at +1 m and the row reads `pending` with the sentence; six failures end `failed`; a 302 fails with its `Location` in the sentence and the receiver sees no second request; the stall fails with the timeout sentence; the 2 MB body is delivered with a 4 KB `response`; 20 consecutive failures pause the subscription, cancel its pending rows and record the reason; `PATCH { active: true }` clears it; rotate signs with two `v1`s and the old secret verifies until the fake clock passes 24 h; the test route returns `delivered` synchronously and `failed` with the sentence, and 429 past ten; a redeliver is a new row with `redeliveredFrom`; the deliveries listing pages by cursor newest first and filters by status; a URL pointing at `10.0.0.1` is refused at creation with the private-address sentence when `WEBHOOK_ALLOW_PRIVATE_NETWORKS` is unset (a third, small suite booted without it) and at delivery when a hostname the test resolves through a stub `lookup` moves to one; the Redis lease — two `WebhookWorker` instances against one Redis, `tryLead()` true for exactly one, the other after the first's `release()`; the claim — two concurrent `runOnce()` calls over one due row produce one request at the receiver; the TTL index exists with `expireAfterSeconds` 2592000 (`migrate.spec.ts`).
- **OpenAPI** regenerated and drift-tested as today; `views.e2e-spec.ts` covers `WebhookView`, `CreatedWebhookView`, `DeliveryView`, `DeliveryDetailView` strictly.
- **Dashboard unit** (Vitest + Testing Library, the §10.8 double): the tab in four states and the role state; the dialog's error placement (`aria-describedby`) for every field, the `All environments` checkbox behaviour, the reserved-event description; the reveal (no Escape, Copy announces, the snippet is the view's string); rotate and delete naming the subscription; the test banner's three outcomes; the sheet in four states, filter-empty copy, an expanded row's detail, Redeliver prepending a row; Resume clearing the reason.
- **Dashboard e2e** (Playwright against the real stack): `e2e/api.env` gains `WEBHOOK_SECRET_KEY` (a fixed, committed, test-only key — the file holds no secrets that reach anything real), `WEBHOOK_ALLOW_HTTP=1` and `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1`. `webhooks.spec.ts` — the test process starts a `node:http` receiver, an owner creates a webhook pointing at it, copies the secret, sends a test event and sees "Delivered — … 204", publishes a document from the editor and, within ten seconds, sees a `content.published` row in the sheet and the receiver's recorded request verifying under the secret with the snippet; then turns the receiver to 503, redelivers, and sees "Failed · 503" with the sentence. `component-states.spec.ts` gains the tab (four states and the role state), the dialog (empty, with refusals), the reveal, the sheet (four states, an expanded row) at both widths, screenshots named as today, no horizontal scrollbar at 1024 px, axe-clean in every state but the wait; `a11y.spec.ts` gains the tab and the sheet, and the "exactly one settings section is current" test gains the fifth link.
- **Browser verification.** The README's table gains `webhooks.spec.ts`, and the screenshot run is what a reviewer looks at for §10.

## 12. Consumer cache invalidation

The README gains a section, "Webhooks", whose second half is the reason the slice exists: a Next.js (App Router) site that fetches through delivery under tags and revalidates them when Quillet says so. The snippet is plain `fetch` and `node:crypto`; the SDK is deferred and will wrap exactly this.

Fetching, tagged by what the envelope will name:

```ts
// lib/quillet.ts — QUILLET_DELIVERY_KEY holds the delivery key as `keyId:secret`,
// the two halves the dashboard showed when it was minted.
export async function getContent(key: string, locale = 'en') {
  const res = await fetch(
    `${process.env.QUILLET_URL}/d/v1/acme/main/content/${key}?locale=${locale}`,
    {
      headers: { Authorization: `Basic ${Buffer.from(process.env.QUILLET_DELIVERY_KEY!).toString('base64')}` },
      next: { tags: [`quillet:acme:main:${key}`, 'quillet:acme:main'] },
    },
  )
  if (!res.ok) throw new Error(`Quillet answered ${res.status}`)
  return res.json()
}
```

Receiving, verifying, revalidating:

```ts
// app/api/quillet/route.ts
import { revalidateTag } from 'next/cache'
import { verifyQuilletSignature } from '@/lib/verify-quillet' // the §4.3 function, pasted from the dashboard

export async function POST(req: Request) {
  const raw = await req.text()
  const header = req.headers.get('quillet-signature') ?? ''
  if (!verifyQuilletSignature(raw, header, process.env.QUILLET_WEBHOOK_SECRET!)) {
    return new Response('Invalid signature.', { status: 401 })
  }
  const event = JSON.parse(raw)
  switch (event.type) {
    case 'content.published':
    case 'content.unpublished':
    case 'content.deleted':
      for (const item of event.data.items) revalidateTag(`quillet:${event.project}:${event.env}:${item.key}`)
      break
    case 'schema.published':
    case 'asset.updated':
    case 'asset.deleted':
      revalidateTag(`quillet:${event.project}:${event.env ?? 'main'}`)
      break
  }
  return new Response(null, { status: 204 })
}
```

Two things the section says in prose: revalidate the *key's* tag for content events, because every locale of it may have changed (fallback, v1 §4.9) and the tag carries no locale; and revalidate the environment-wide tag for a schema or asset change, because a page that inlines a changed component or a re-captioned image is cached under the page's key, not the component's — the same reason the server's own cache follows referrers (v1 §6). A 401 on a bad signature and a 204 on success; anything else and Quillet retries, which is what a consumer wants when its own deploy was mid-flight.

## 13. Sync and the CLI

Out of scope: the user deferred the CLI. The shape it will take, so nothing here forecloses it: a repository declares its webhooks in `quillet.config.ts` beside `sync` (`webhooks: [{ name, url, events, envs }]`) and `quillet push --webhooks` reconciles them by name through §9 — create, update, delete — with the secret printed once on creation and never stored in the repository. That needs nothing this design does not provide, except that `PATCH` would want to accept the whole shape at once, which it does. `quillet webhooks test <name>` is `POST …/test`. A `pull` never writes secrets to disk, which is why a reconcile is by name and not by a lock file.

## 14. Deployment notes

- **`WEBHOOK_SECRET_KEY` is new and required.** An upgrade has to add it — `openssl rand -base64 32` into the Secret — or the pod fails at boot with the variable named, which is the v1 §12.3 behaviour and the reason it is not optional. Losing the key later leaves every subscription unable to sign; the fix is a rotate per subscription, and the README says so under the variable.
- **Egress.** The API pods now open outbound connections to whatever owners configure. A cluster with a default-deny egress policy needs to allow TCP 443 from the API pods; the chart adds no `NetworkPolicy` because it never has, and `values.yaml` says so beside `webhookWorker`. Nothing else in the deployment changes: no extra container, no queue, no CronJob.
- **Replicas.** Every replica runs the loop; the Redis lease makes one of them the poller (§6.2). A rollout hands the lease over within 30 seconds of the old leader stopping — the shutdown hook releases it explicitly, so in practice at once.
- **Migration.** `npm run migrate` builds the four indexes of §3.2 and the one of §3.1 before new pods take traffic, TTL included. Nothing is backfilled: there are no subscriptions before this slice.
- **Memory and time.** Eight in-flight requests of at most 1 MB read each; nothing that moves the chart's limits. A 10 s timeout means one dead endpoint costs one worker slot for ten seconds per attempt, six times across the 14 h 36 m the schedule spans (§6.4) — the pause bounds it.
- **Clock.** Consumers refuse a `t` more than five minutes off; the API pods need NTP-correct time, which every cluster has, and it is stated so nobody debugs a 401 for an hour.

## 15. Open questions resolved

| Question | Taken |
|---|---|
| Scope of a subscription | Project, with an optional environment filter and an event filter (§2, §3.1). |
| Secret storage | AES-256-GCM under `WEBHOOK_SECRET_KEY`, since the server must sign with it; shown once on create and rotate (§7.1). Argon2id is right for keys and impossible here. |
| Server key required or optional | Required; boot fails without it (§7.1, §14). |
| Rotation | New secret returned once; the old signs alongside for 24 hours as a second `v1` (§4.3, §9.4). |
| Envelope id | The delivery id, a ULID generated in-house, the same in the body and `Quillet-Delivery`; a redelivery is a new id (§3.2, §4.1). |
| Granularity of content events | One delivery per publish/unpublish/delete batch with `items[]` (§4.2). |
| What `env` means for project-wide events | `null`, and such events bypass the environment filter (§4.2, §5). |
| `environment.deleted` | Raised by `EnvironmentDeletionService.remove`, in that deletion's own transaction — the route the catalogue was written before (§4.2). |
| `asset.*` | Raised by slice 3's write paths, each in the session its metadata write runs in (§4.2). |
| Where the outbox row is written | Inside the change's transaction, after its last write; the worker is nudged after the commit (§5). |
| Fan-out | At write time, one row per matching subscription; no row when nothing matches (§5). |
| Worker placement | In-process on every replica; a Redis lease picks the poller, a Mongo `findOneAndUpdate` claim owns each row (§6.1, §6.2). `WEBHOOK_WORKER=0` for tests and a future split. |
| Wake-up | 1 s poll plus an in-process `wake()` after commit; no pub/sub, no second Redis connection (§5, §6.1). |
| HTTP client | `undici` 8.10.2's `fetch` with an `Agent` whose `connect.lookup` enforces the address rule at connect time (§7.2). |
| Retries | 1 m, 5 m, 30 m, 2 h, 12 h; six attempts; constants, not configuration (§6.4). |
| Pause | 20 consecutive failed attempts; pending rows cancelled; `PATCH { active: true }` resumes (§6.5). |
| Manual off | Cancels pending rows too (§6.5). |
| Redirects | Never followed; a 3xx fails naming the target (§6.3). |
| Private addresses | Refused at creation and at connect; `WEBHOOK_ALLOW_PRIVATE_NETWORKS=1` lifts it for in-cluster consumers and the suites; `WEBHOOK_ALLOW_HTTP=1` is a separate switch (§7.2). |
| Response handling | 10 s, 1 MB read, 4 KB stored, shown as text (§6.3, §7.2). |
| Rate cap | 60 deliveries per minute per subscription, deferred not failed; the counter shared with `RateLimitGuard` (§7.3). |
| Subscription cap | 20 per project (§3.1, §9.2). |
| Test event | Synchronous, one attempt, `ping`, not counted toward the pause, 10 a minute (§9.5). |
| Redeliver | A new row with `redeliveredFrom`; any status (§9.6). |
| Log retention | 30 days by TTL index, a constant (§3.2). |
| Delete semantics | Hard, cascading to deliveries; a second delete is 404 (§3.1, §9.2). |
| Authorisation | Owner-only, session-only, as keys (§7.4). |
| Verification snippet | One string, served on the view, shown in the dashboard, quoted in the README, tested against the signer (§4.3). |
| Consumer story | Next.js route handler with `revalidateTag`, tags built from `project:env:key` (§12). |
| Test determinism | An injected `Clock` and `runOnce()`, a `node:http` receiver in the test; no timer mocking (§11). |
| CLI | Deferred; reconcile-by-name shape recorded (§13). |

Confirmed at implementation, with the rulings made on the way:

- `RedisModule` closes its client in `onApplicationShutdown` (it closed in `onModuleDestroy`), so the worker's `onModuleDestroy` releases the lease and finishes what is in flight against a live connection (§6.1).
- `DocumentsService.remove` gained the transaction it never had, so its row commits with the delete (§5); `removeInSession` answers `{ deleted, wasPublished, at }`.
- The `asset.*` rows: `upload` step 7, `patch` and `remove` each run in a session of their own; an `asset.updated` with nothing moved raises nothing (§4.2).
- A revive raises a `content.published` row, but not from `writeInSession`: that answers the item and the caller owning the transaction writes the row, so a single-document `PUT` writes one row with one item and a `sync/bulk` push that revives three documents writes one row for the push carrying all three (§4.2).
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
- Five e2e files rather than two and a third: the outbox's producers have a suite of their own, and §7's address matrix and the log audit have theirs (§11); every suite boots with the four `WEBHOOK_*` harness defaults because `WEBHOOK_SECRET_KEY` is required.
- `apps/dashboard/e2e/api.env` gained its three entries here rather than in the dashboard plan, because the API stops booting without the key the moment this merges (§11).

## 16. Success criteria

1. An owner creates a webhook in the dashboard, is shown its secret once with the verification snippet, sends a test event to a local receiver and sees "Delivered — … 204"; an editor does not see the tab and gets 403 by address.
2. Publishing three documents in one batch produces one `content.published` delivery per matching subscription, with `items` naming each `key`, `locale` and `version`, four `Quillet-*`/`User-Agent` headers, and a `Quillet-Signature` the README snippet verifies; a subscription filtered to another environment receives nothing.
3. An endpoint answering 503 is retried at 1 m, 5 m, 30 m, 2 h and 12 h and then marked failed with the sentence; after 20 consecutive failed attempts the subscription is paused with its reason shown in the dashboard, and Resume plus Redeliver bring it back.
4. A URL at a private address is refused at the form, and a hostname that later resolves to one is refused at delivery; a 3xx is never followed; a stalled endpoint fails at the timeout; secrets appear in no list, log line or error.
5. Two replicas against one Redis and one Mongo deliver every row exactly once per attempt.
6. A Next.js page fetched under a `quillet:acme:main:<key>` tag is stale before a publish and fresh after the route handler revalidates it, following the README section as written.
7. Every new screen — the tab, the dialog, the reveal, the sheet — renders its four states at 1280 and 1024 px with no horizontal scrollbar and zero axe violations, and every 422 sits under the field it is about.
