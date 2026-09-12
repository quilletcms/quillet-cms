# Quillet Environment Promotion — API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything server-side in the environment promotion design: a read-only **compare** of one environment against another under a `sync/diff` scope (keyset-paged rows with a status, both heads, `metadataDiffers`, `targetType` and `missingRefs`, a first-page `summary`, a 20 000-document bound); a **promote** that applies up to 500 chosen entries to the target in one transaction — the source's current head copied as a new draft version carrying `origin`, deletions guarded by `in_use`, every write measured in the target's effective schema, `baseHash`/`sourceHash` guards, optional `publish` in the same transaction through an extracted `PublishingService.publishInSession`, a per-entry result and a `promotions` audit record, post-commit events and cache purge exactly as `sync/bulk` and `publish` raise them; a **clone** (`POST …/environments` with `cloneFrom`/`includeDrafts`) that copies heads in 500-document transactions under a pre-minted id, inserts the environment row last and rolls back on failure; the audit **listing** and one-record route; `VersionView.promotedFrom`; one per-actor rate limit across the three; the README, `.env.example`, chart and spec confirmations — all in `apps/api` (plus `.env.example`, `turbo.json`, `charts/quillet`, `README.md`). The dashboard half (spec §9) is a separate plan; this one hands it `CompareResponse`, `PromoteResponse`, `PromotionSummaryView`, `PromotionView`, `PromotionPage`, `VersionView.promotedFrom`, the two optional fields on `environments.create`, the 409/403/422/429 shapes and the regenerated `schema.d.ts`.

**Architecture:** A new `promotions` module owns the `Promotion` model, the compare (`CompareService` over a widened `SyncQueryService`: `scopeFilter`, `headsUnder`, `countUnder`), the promotion (`PromoteService`: the stages of `SyncService.bulk` in the same order, with the source read inside the transaction and the writes hoisted `_index` → `_schemas/` → rest, default locale first), the audit reads and the rate-limit guard. Nothing in it writes content on its own: every version goes through `DocumentsService.writeInSession` (which learns `origin` and `metadataChanged`), every deletion through `removeInSession`/`assertDeletableAll`, every base check through a `DocumentsService.staleBases` lifted out of `SyncService`, every publish through `PublishingService.publishInSession` lifted out of `apply`, and every announcement through an `announceBatch` lifted out of `SyncService.announce` — so the push, the publish and the promotion cannot disagree about what a write, a base, a publish or an event is. The clone lives beside the environments code (`environments/clone.service.ts`, provided by `ProjectsModule` with the three content models registered there) because it is a copy, not a save: it reads rows and versions and inserts rows and versions, chunked, and never calls the write path. The migrate script gains the orphan warning the clone's failure mode needs.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, ioredis 6, zod 4, ajv 8, Jest 30 + supertest (existing harness: `test/helpers/factory.ts`, `withTestApp`, one shared mongod, Redis db per worker on 6381), Node 26, TypeScript 6.0.3. **No new API dependency** — the spec's one addition (`@codemirror/merge`) is the dashboard plan's.

**Spec:** `docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md` (binding; §1–§8, §10–§15 are this plan's, §9 is the dashboard plan's) over `2026-09-12-quillet-file-storage-design.md` (slice 3), `2026-09-11-quillet-components-design.md` (slice 2) and `2026-09-09-quillet-cms-design.md` (v1). Rulings from earlier plans in `docs/superpowers/plans/*-rulings.md` apply — in particular: `documentFilter`/`identityOf`/`SLUG_PATTERN`/`CONTENT_HASH_PATTERN` have single homes; 422 `fields` use dotted request paths and `_form` for the body as a whole; `PUBLISH_CHANGED`/`SCHEMA_CHANGED`/`FOLDER_SETTINGS_CHANGED` are raised post-commit with `emitAsync`; `in_use`, `base_mismatch` and `batch_forbidden` are one code and one shape each; every response carries `x-request-id`. **This plan runs after `2026-09-12-quillet-locales-environments.md` has merged**: that plan adds `DELETE …/envs/{env}` (`ENVIRONMENT_DELETED`, a sweep of an environment's rows by `envId`) and the locale catalogue. Where this plan touches them it says "as introduced by the locales-environments plan" and pins the contract with an assertion (Task 4, Step 1) rather than naming a file that may be spelled differently; the executor reads that plan's rulings first and substitutes the real names.

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/promotion-api` from `main` (after `plan/locales-environments` has been executed and merged). Never push. Merge locally when the final review is clean (standing authorisation).
- **Node 26** (`source ~/.nvm/nvm.sh && nvm use 26`); **TypeScript 6.0.3** across the workspace (root `devDependencies` and the `openapi-typescript` override both pin it) — do not raise it; `docker compose up -d` first (Mongo replica set on 27017, Redis on **6381**).
- **No new API dependency.** Before adding *any* dependency run `npm view <name> version` and use what it prints — this plan adds none, and a task that turns out to need one says so in the commit body after verifying.
- **Suites:** `npm test -w apps/api` (Jest; the count the first run prints is the base — it stays green and grows, and no case is removed to make another pass), `npm run lint` at the root (eslint per package **and** `prettier --check`), `npm run openapi` regenerating `openapi.json` **committed with every contract change** (the drift test in `test/openapi.spec.ts` is byte-for-byte), `npm run api:types` for `apps/dashboard/src/api/schema.d.ts` in the last task. **Never two Jest runs at once** — each worker owns a Redis database and a parallel run would flush another's.
- **OpenAPI descriptions are part of the behaviour.** A task that changes what a route does amends that route's `description` in the same commit; `test/openapi.spec.ts`'s `ROUTES` list is written out by hand and gains each new path in the task that adds it.
- **Transactions:** a promotion is one `withTransaction` per attempt over at most 500 writes and their publish, with the lost-race loop `sync/bulk` has (`MAX_ATTEMPTS`, `isLostRace`); a clone is one transaction per 500-document chunk plus one for the environment row and its record. Events and cache purges go out **after** the commit, awaited with `emitAsync`, exactly as `SyncService.bulk` and `PublishingService.apply` do — never from inside a callback `withTransaction` may run twice.
- **Error envelopes:** 422 `validation_failed` with `fields` keyed by dotted request path (`from`, `scope.N.prefix`, `scope.N.locales`, `limit`, `cursor`, `entries`, `entries.N.key`, `entries.N.locale`, `entries.N.type`, `entries.N.schema`, `entries.N.content.<path>`, `cloneFrom`, `includeDrafts`, `key`, `_form`) under the headings `Could not compare the environments.` / `Could not promote.` / `Could not create the environment.` / `Could not list the promotions.`; 409 `base_mismatch` `{ message, conflicts[] }`, 409 `in_use` `{ message, usedBy[] }`, 409 `conflict` `{ message }`; 403 `batch_forbidden` `{ message, fields }` and 403 `forbidden` `{ message }`; 404 `not_found` `No such promotion.`; 413 `payload_too_large`; 429 `rate_limited`; 503 `rate_limit_unavailable`. Every sentence quoted in the spec is the copy.
- **Grammar and copy pinned by the spec:** `entries` 1–500 (`MAX_BATCH_ENTRIES`); compare `limit` 1–500, default 200; the listing `limit` 1–50, default 10; `scope` 1–50 entries of ≤ 64 locales; `message` ≤ 500 characters, defaulting to `Promoted from <from>`; a clone's version message `Cloned from <from>`; 20 000 documents per side for a compare and per source for a clone; 500 documents per clone chunk; `PROMOTION_RATE_LIMIT` 60 per `PROMOTION_RATE_LIMIT_WINDOW_MS` 60 000; numbers in sentences written with a space as the thousands separator (`20 000`, `23 410`).
- **The source is read, never written:** `PromoteService` and `CompareService` hold the source environment in a context (`withEnvironment(ctx, source)`) that is only ever passed to reads; no `writeInSession`, `removeInSession` or `insertMany` is ever called with it. The e2e suite proves the source byte-identical before and after a promotion.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`; comment voice matches the surrounding code (short "why" docblocks).
- **Commits:** conventional prefix, imperative subject, a why-body; **no AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.** Spec paragraphs amended in the same commit as the code they describe.

---

## File Structure

```
apps/api/src/promotions/
  promotions.module.ts            Promotion model (forFeature) + init(); CompareService, PromoteService,
                                  PromotionsQueryService, PromotionRateLimitGuard, EnvironmentParamGuard; PromotionsController
  schemas/promotion.schema.ts     Promotion row (§3.1), PROMOTION_KINDS, PromotionCounts, PromotionEntry; indexes (toEnvId,_id), (projectId,_id)
  inputs.ts                       compareSchema, promoteSchema, promotionsQuerySchema, the cursor codecs, every sentence, withThousands()
  classify.ts                     compareStatus(), missingRefsOf(), mergePage(), HeadPair — pure
  source.ts                       withEnvironment(), resolveSource() — the shared `from` handling and the env-bound-key refusal
  compare.service.ts              CompareService.compare(ctx, input) → CompareResponse
  promote.service.ts              PromoteService.promote(ctx, input) → PromoteResponse; orderWrites(), countsOf() — pure
  promotions-query.service.ts     PromotionsQueryService.list(ctx, query) → PromotionPage, byId(ctx, id) → PromotionView
  promotion-rate-limit.guard.ts   PromotionRateLimitGuard = RateLimitGuard.with(per actor across compare, promote, clone)
  views.ts / views.schema.ts      CompareItem, CompareSummary, CompareResponse, PromoteResult, PromoteResponse,
                                  PromotionSummaryView, PromotionView, PromotionPage (+ toPromotionSummaryView/toPromotionView)
  promotions.controller.ts        POST compare, POST promote, GET promotions, GET promotions/:id under api/v1/projects/:project/envs/:env
apps/api/src/environments/
  clone.service.ts                CloneService.clone(project, actor, input); planClone() pure; CLONE_CHUNK, MAX_CLONE_DOCUMENTS, sentences
  environments.controller.ts      cloneFrom/includeDrafts on create; PromotionRateLimitGuard on the handler
  environments.service.ts         ENVIRONMENT_KEY_TAKEN exported
apps/api/src/documents/
  metadata.ts                     DocumentMetadata, metadataOf(), sameMetadata() — one comparison for compare and write
  schemas/document-version.schema.ts   VersionOrigin subdocument, DocumentVersion.origin
  documents.service.ts            UpsertInput.origin; WriteOutcome.metadataChanged; BaseClaim + staleBases() (lifted from SyncService)
  publishing.service.ts           PublishTargetRef, PublishedBatch, publishInSession(); apply() becomes a caller of it
  views.ts / views.schema.ts      DocumentVersionView.promotedFrom
apps/api/src/sync/
  classify.ts                     BULK_STATUSES / BulkStatus move here (re-exported from sync.service.ts)
  announce.ts                     announceBatch() — lifted from SyncService.announce
  inputs.ts                       scopeArray, hashSchema, baseHashSchema, fieldsOf exported
  sync-query.service.ts           scopeFilter(); remoteUnder(ctx, scope, { locales? }); headsUnder(); countUnder(); HeadRow, HeadsSlice
  sync.service.ts                 uses staleBases, announceBatch, BatchForbiddenException from common
  sync.module.ts                  exports SyncQueryService
apps/api/src/common/errors/
  batch-forbidden.ts              BatchForbiddenException + BATCH_REFUSED (moved out of sync.service.ts)
  base-mismatch.ts                constructor(conflicts, message = BASE_MISMATCH)
apps/api/src/auth/rate-limit.ts   PROMOTION_RATE_LIMIT_DEFAULT, PROMOTION_RATE_LIMIT_WINDOW_MS_DEFAULT
apps/api/src/config/config.schema.ts   PROMOTION_RATE_LIMIT, PROMOTION_RATE_LIMIT_WINDOW_MS; AppConfig.promotionRateLimit(WindowMs)
apps/api/src/openapi/{components.ts, parameters.ts, tags.ts}   the seven views, the `id` parameter, the `promotions` tag
apps/api/src/projects/projects.module.ts   Document/DocumentVersion/Promotion models (forFeature), CloneService, PromotionRateLimitGuard
apps/api/src/app.module.ts        PromotionsModule
apps/api/scripts/migrate.ts       findOrphanedEnvironments() + the `environment.orphaned` line
apps/api/test/helpers/factory.ts  contentContext(), createEnvironment(), postEnvironment(), promotions() client, TestEnvironment, PromotionsClient
apps/api/test/setup.ts            HARNESS_ENV + PROMOTION_RATE_LIMIT defaults
apps/api/test/promotion.e2e-spec.ts, clone.e2e-spec.ts, promotion-classify.spec.ts, clone-plan.spec.ts   NEW
apps/api/test/{migrate.spec.ts, config.spec.ts, env-example.spec.ts, openapi.spec.ts, views.e2e-spec.ts, documents.e2e-spec.ts, publishing.e2e-spec.ts}   cases
.env.example, turbo.json, README.md, charts/quillet/{values.yaml, templates/_helpers.tpl, README.md}
openapi.json, apps/dashboard/src/api/schema.d.ts
docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md   §14 confirmations
```

---

### Task 1: Data model — `promotions`, `origin`, `metadataChanged`, `staleBases`, `publishInSession`

Nothing here changes what any route answers. Five internal moves with the existing suites as the guard, plus three focused tests for the two primitives a promotion will call directly.

**Files:**
- Create: `apps/api/src/promotions/promotions.module.ts`, `apps/api/src/promotions/schemas/promotion.schema.ts`, `apps/api/src/documents/metadata.ts`, `apps/api/src/sync/announce.ts`, `apps/api/src/common/errors/batch-forbidden.ts`
- Modify: `apps/api/src/documents/schemas/document-version.schema.ts`, `apps/api/src/documents/documents.service.ts` (`UpsertInput`, `WriteOutcome`, `writeInSession`, `applyMetadata`, new `staleBases`), `apps/api/src/documents/publishing.service.ts`, `apps/api/src/sync/sync.service.ts`, `apps/api/src/sync/classify.ts`, `apps/api/src/sync/views.schema.ts`, `apps/api/src/common/errors/base-mismatch.ts`, `apps/api/src/app.module.ts`, `apps/api/test/helpers/factory.ts`
- Test: `apps/api/test/migrate.spec.ts`, `apps/api/test/documents.e2e-spec.ts`, `apps/api/test/publishing.e2e-spec.ts`

**Interfaces:**
- Produces: `Promotion` model (`collection: 'promotions'`), `PromotionDocument`, `PROMOTION_KINDS = ['promote', 'clone']`, `PromotionKind`, `PromotionCounts { created; updated; unchanged; deleted; notFound; published }`, `PromotionEntry { key; locale; status: BulkStatus; version: number | null; published: boolean }`; `VersionOrigin { kind: 'promote' | 'clone'; fromEnvKey: string; fromVersion: number; promotionId: Types.ObjectId }`, `DocumentVersion.origin: VersionOrigin | null`; `UpsertInput.origin?: VersionOrigin`; `WriteOutcome.metadataChanged: boolean`; `BaseClaim { key; locale; base: string | null | undefined }`, `DocumentsService.staleBases(session, ctx, claims): Promise<BaseConflict[]>`; `DocumentMetadata`, `metadataOf(row)`, `sameMetadata(a, b)`; `PublishTargetRef { parsed: ParsedKey; locale: string; at: string }`, `PublishedBatch { results: PublishResult[]; changed: PublishChangedEvent[]; schemas: SchemaChangedEvent[] }`, `PublishingService.publishInSession(session, ctx, targets: PublishTargetRef[], now: Date, message?): Promise<PublishedBatch>`; `announceBatch(events, ctx, results: { key; locale; status: BulkStatus }[], revived: Set<string>)`; `BatchForbiddenException`, `BATCH_REFUSED`; `BaseMismatchException(conflicts, message = BASE_MISMATCH)`; `BULK_STATUSES`/`BulkStatus` from `sync/classify.ts`; test helper `contentContext(app, { projectId, envKey, userId, role? }): Promise<ContentContext>`.
- Consumes: nothing from other tasks.

- [ ] **Step 1: Write the failing tests**

`apps/api/test/helpers/factory.ts` — add the imports and the helper (test support, added with the tests that need it):

```ts
import type { ContentContext } from '../../src/documents/context'
import { EnvironmentsService } from '../../src/environments/environments.service'
import type { Role } from '../../src/projects/roles'
import {
  Project as ProjectSchemaClass,
  type ProjectDocument,
} from '../../src/projects/schemas/project.schema'

export type ContentContextOptions = {
  projectId: string
  envKey: string
  userId: string
  /** The role the context carries; an owner unless the suite says otherwise. */
  role?: Role
}

/**
 * The context a content service takes, built the way the guards build it.
 *
 * For a suite that has to call a primitive — `writeInSession`,
 * `publishInSession` — in a session of its own rather than through a route:
 * the primitives are what a promotion reuses, and the promise they make to it
 * (nothing announced, nothing committed) is not visible from any route.
 */
export async function contentContext(
  app: INestApplication,
  { projectId, envKey, userId, role = 'owner' }: ContentContextOptions,
): Promise<ContentContext> {
  const projects = app.get<Model<ProjectDocument>>(getModelToken(ProjectSchemaClass.name))
  const project = await projects.findById(projectId).exec()
  if (!project) throw new Error(`contentContext: no project ${projectId}`)
  const environment = await app.get(EnvironmentsService).byKey(projectId, envKey)
  return { project, environment, actor: { kind: 'user', userId }, role }
}
```

`apps/api/test/migrate.spec.ts` — `EXPECTED` gains the audit collection (the two keyset indexes the listing and the deletion sweep read):

```ts
  promotions: [
    { toEnvId: 1, _id: 1 },
    { projectId: 1, _id: 1 },
  ],
```

`apps/api/test/documents.e2e-spec.ts` — add to the imports `getConnectionToken` from `@nestjs/mongoose`, `type Connection` from `mongoose`, `DocumentsService, prepareWrite, type UpsertInput, type WriteOutcome` from `../src/documents/documents.service`, and `contentContext` from `./helpers/factory` (merge with the lines already there), and a `describe` at the end of the top-level block:

```ts
  describe('what a write reports about metadata', () => {
    it('says whether the metadata moved, separately from the body', async () => {
      const { cookie, user } = await registerAndLogin(app)
      const project = await createProject(app, cookie, { defaultLocale: 'en-US', locales: ['en-US'] })
      const ctx = await contentContext(app, { projectId: project.id, envKey: 'main', userId: user.id })
      const service = app.get(DocumentsService)
      const connection = app.get<Connection>(getConnectionToken())

      const write = async (input: UpsertInput): Promise<WriteOutcome> => {
        const session = await connection.startSession()
        try {
          let outcome: WriteOutcome | undefined
          await session.withTransaction(async () => {
            outcome = await service.writeInSession(session, ctx, prepareWrite(ctx, input))
          })
          if (!outcome) throw new Error('the write committed nothing')
          return outcome
        } finally {
          await session.endSession()
        }
      }

      const first = await write({
        key: 'meta/page',
        type: 'json',
        content: { v: 1 },
        title: 'One',
        tags: ['a'],
      })
      expect(first).toMatchObject({ created: true, appended: true })

      // The same body and the same metadata, sent again: nothing moved.
      const same = await write({
        key: 'meta/page',
        type: 'json',
        content: { v: 1 },
        title: 'One',
        tags: ['a'],
      })
      expect(same).toMatchObject({ created: false, appended: false, metadataChanged: false })

      // The same body under a new title: no version, but the row moved.
      const retitled = await write({ key: 'meta/page', type: 'json', content: { v: 1 }, title: 'Two' })
      expect(retitled).toMatchObject({ appended: false, metadataChanged: true })
      expect(retitled.view.title).toBe('Two')

      // Absent metadata is "leave it", not "clear it" — and so not a change.
      const bodyOnly = await write({ key: 'meta/page', type: 'json', content: { v: 2 } })
      expect(bodyOnly).toMatchObject({ appended: true, metadataChanged: false })
    })
  })
```

`apps/api/test/publishing.e2e-spec.ts` — add to the imports `getConnectionToken` from `@nestjs/mongoose`, `type Connection` from `mongoose`, `FieldValidationException` from `../src/common/errors/field-error`, `parseKey` from `../src/documents/key.util`, `PublishingService, type PublishedBatch` from `../src/documents/publishing.service`, and `contentContext, docs` from `./helpers/factory` (merge with what is there — `docs`, `EventEmitter2`, `PUBLISH_CHANGED` and `PublishChangedEvent` are already imported), and a `describe` at the end of the top-level block:

```ts
  describe('publishInSession, the half a promotion reuses', () => {
    it('decides and writes in the caller’s session, and hands the events back rather than raising them', async () => {
      const { cookie, user } = await registerAndLogin(app)
      const project = await createProject(app, cookie, { defaultLocale: 'en-US', locales: ['en-US'] })
      const api = docs(app, cookie, project.slug, 'main')
      await api.put('landing/hero', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      const ctx = await contentContext(app, { projectId: project.id, envKey: 'main', userId: user.id })

      const seen: PublishChangedEvent[] = []
      const listener = (event: PublishChangedEvent) => seen.push(event)
      app.get(EventEmitter2).on(PUBLISH_CHANGED, listener)
      const connection = app.get<Connection>(getConnectionToken())
      const session = await connection.startSession()
      let batch: PublishedBatch | undefined
      try {
        session.startTransaction()
        batch = await app
          .get(PublishingService)
          .publishInSession(
            session,
            ctx,
            [{ parsed: parseKey('landing/hero'), locale: 'en-US', at: 'entries.0' }],
            new Date(),
          )
        // Abandoned on purpose: the caller owns the transaction, and a publish
        // it never commits must leave nothing behind and announce nothing.
        await session.abortTransaction()
      } finally {
        await session.endSession()
        app.get(EventEmitter2).off(PUBLISH_CHANGED, listener)
      }

      expect(batch?.results).toEqual([
        expect.objectContaining({ key: 'landing/hero', locale: 'en-US', version: 1, status: 'published' }),
      ])
      expect(batch?.changed).toEqual([
        { projectId: project.id, envId: ctx.environment._id.toString(), key: 'landing/hero', locale: 'en-US' },
      ])
      expect(batch?.schemas).toEqual([])
      expect(seen).toEqual([])
      const read = await api.get('landing/hero', 'en-US').expect(200)
      expect(read.body.publishedVersion).toBeNull()
    })

    it('keys a refusal under the prefix the caller named', async () => {
      const { cookie, user } = await registerAndLogin(app)
      const project = await createProject(app, cookie, { defaultLocale: 'en-US', locales: ['en-US'] })
      const api = docs(app, cookie, project.slug, 'main')
      // A schema still in draft, and a page bound to it: the save accepts the
      // page against the draft, and the publish refuses it against nothing.
      await api
        .put('_schemas/hero', 'en-US', {
          type: 'json',
          content: { type: 'object', properties: { title: { type: 'string' } } },
        })
        .expect(200)
      await api
        .put('landing/page', 'en-US', { type: 'json', content: { title: 'x' }, schema: 'hero' })
        .expect(200)
      const ctx = await contentContext(app, { projectId: project.id, envKey: 'main', userId: user.id })

      const connection = app.get<Connection>(getConnectionToken())
      const session = await connection.startSession()
      let refused: unknown
      try {
        session.startTransaction()
        await app
          .get(PublishingService)
          .publishInSession(
            session,
            ctx,
            [{ parsed: parseKey('landing/page'), locale: 'en-US', at: 'entries.4' }],
            new Date(),
            'Could not promote.',
          )
      } catch (err) {
        refused = err
      } finally {
        if (session.inTransaction()) await session.abortTransaction()
        await session.endSession()
      }
      expect(refused).toBeInstanceOf(FieldValidationException)
      expect((refused as FieldValidationException).getResponse()).toEqual({
        error: 'validation_failed',
        message: 'Could not promote.',
        fields: { 'entries.4.schema': 'Publish the schema "hero" first.' },
      })
    })
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d && npm test -w apps/api -- migrate.spec documents.e2e publishing.e2e`
Expected: FAIL — `promotions` is not a collection the connection knows; `metadataChanged` is `undefined`; `publishInSession is not a function`; the `contentContext` import compiles once Step 1's helper is in.

- [ ] **Step 3: The `promotions` collection and `origin`**

Create `apps/api/src/promotions/schemas/promotion.schema.ts`:

```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import type { BulkStatus } from '../../sync/classify'
import type { SyncScope } from '../../sync/inputs'

/** The two things that leave a record: a promotion, and a clone. */
export const PROMOTION_KINDS = ['promote', 'clone'] as const

export type PromotionKind = (typeof PROMOTION_KINDS)[number]

/** The totals a listing shows without reading `entries`. */
export type PromotionCounts = {
  created: number
  updated: number
  unchanged: number
  deleted: number
  notFound: number
  /** How many entries this call made live; `0` when `publish` was false. */
  published: number
}

/** One entry of the request, in request order, with what the write did to it. */
export type PromotionEntry = {
  key: string
  locale: string
  status: BulkStatus
  /** The version the target holds now, or `null` after a deletion. */
  version: number | null
  /** Whether this call made it live. */
  published: boolean
}

/**
 * The record of every promotion and clone that committed.
 *
 * A refused call — 409, 422, 403 — writes nothing, because nothing was applied
 * and there is nothing to record. Inserted in the same transaction as the
 * change it describes, so a committed promotion has its record and an aborted
 * one has none.
 *
 * The environment *keys* are stored beside the ids: keys are immutable, an
 * environment may be deleted, and a record that named only an id would show
 * "(unknown)" the day after a `staging` was retired and recreated. `toEnvId`
 * is what the listing is indexed on; the keys are what it shows.
 *
 * No TTL: this is the audit trail, and it is small — `entries` is at most 500
 * rows, and a clone's is empty.
 */
@Schema({ collection: 'promotions', timestamps: false })
export class Promotion {
  @Prop({ type: Types.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ required: true, enum: [...PROMOTION_KINDS] })
  kind!: PromotionKind

  @Prop({ type: Types.ObjectId, required: true })
  fromEnvId!: Types.ObjectId

  @Prop({ required: true })
  fromKey!: string

  @Prop({ type: Types.ObjectId, required: true })
  toEnvId!: Types.ObjectId

  @Prop({ required: true })
  toKey!: string

  /** `user:<userId>` or `key:<keyId>`, as `Document.createdBy`. */
  @Prop({ required: true })
  actor!: string

  /**
   * The transaction's `now`: for a `publish: true` promotion it is the instant
   * every published version's `publishedAt` carries, so the record and the
   * timeline agree.
   */
  @Prop({ type: Date, required: true })
  at!: Date

  /** The compare scope the call was made under, or `null` when it named none. */
  @Prop({ type: SchemaTypes.Mixed, default: null })
  scope!: SyncScope[] | null

  @Prop({ required: true })
  publish!: boolean

  /** The version message that was written, defaulted. */
  @Prop({ required: true })
  message!: string

  @Prop({ type: SchemaTypes.Mixed, required: true })
  counts!: PromotionCounts

  /** Empty for a clone: twenty thousand rows saying "created" would be a copy of the environment. */
  @Prop({ type: SchemaTypes.Mixed, default: [] })
  entries!: PromotionEntry[]
}

export type PromotionDocument = HydratedDocument<Promotion>
export const PromotionSchema = SchemaFactory.createForClass(Promotion)

// The listing's keyset: the promotions *into* one environment, newest first by
// walking the ObjectId descending.
PromotionSchema.index({ toEnvId: 1, _id: 1 })
// A project-wide sweep — what the environment-deletion route uses to drop the
// records of an environment it removes.
PromotionSchema.index({ projectId: 1, _id: 1 })
```

Create `apps/api/src/promotions/promotions.module.ts` (the model only for now; Task 2 fills it in):

```ts
import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { Promotion, PromotionSchema, type PromotionDocument } from './schemas/promotion.schema'

/**
 * Comparing environments and promoting content between them.
 *
 * A module of its own for the reason `SyncModule` is one: a separate consumer
 * with a separate audience, importing the content core and exporting nothing
 * back — `DocumentsModule` has no idea a promotion exists, and the write
 * ordering it owns is reused here as a primitive rather than copied.
 */
@Module({
  imports: [MongooseModule.forFeature([{ name: Promotion.name, schema: PromotionSchema }])],
  exports: [MongooseModule],
})
export class PromotionsModule implements OnApplicationBootstrap {
  constructor(@InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>) {}

  async onApplicationBootstrap() {
    // Neither index is a constraint, but building them before the first
    // listing is what keeps `autoIndex: false` in production honest: the
    // migrate job builds them there, and a test boot builds them here.
    await this.promotions.init()
  }
}
```

`apps/api/src/app.module.ts` — add `import { PromotionsModule } from './promotions/promotions.module'` and list it after `SyncModule` in `imports` (before `DashboardModule`, which stays last).

`apps/api/src/documents/schemas/document-version.schema.ts` — add above the `DocumentVersion` class:

```ts
/** The two things that write a version somebody else's environment already held. */
export const ORIGIN_KINDS = ['promote', 'clone'] as const

export type OriginKind = (typeof ORIGIN_KINDS)[number]

/**
 * Where a promoted or cloned version came from.
 *
 * Set only by a promotion or a clone, `null` for every version a save writes,
 * and immutable like the rest of the row. `fromEnvKey` is the source's key as
 * a string, for the reason `promotions.fromKey` is one: the environment may be
 * gone by the time history is read. No index — it is read with the version,
 * never searched.
 */
@Schema({ _id: false })
export class VersionOrigin {
  @Prop({ required: true, enum: [...ORIGIN_KINDS] })
  kind!: OriginKind

  @Prop({ required: true })
  fromEnvKey!: string

  /** The source's version number at the moment of the copy. */
  @Prop({ required: true })
  fromVersion!: number

  @Prop({ type: Types.ObjectId, required: true })
  promotionId!: Types.ObjectId
}

const VersionOriginSchema = SchemaFactory.createForClass(VersionOrigin)
```

and, after `unpublishedAt` in the class:

```ts
  @Prop({ type: VersionOriginSchema, default: null })
  origin!: VersionOrigin | null
```

- [ ] **Step 4: `metadataChanged`, `origin` on a write, and `staleBases`**

Create `apps/api/src/documents/metadata.ts`:

```ts
/**
 * The five fields of a document row a request may set beside the body.
 *
 * Named once because two surfaces have to agree about what "the metadata
 * changed" means: a compare reports `metadataDiffers` between two heads, and a
 * promotion of that pair answers `updated` only if the write finds the same
 * difference. Two comparisons written apart would one day disagree about the
 * order of `tags`, and the report would promise a change the write denied.
 */
export type DocumentMetadata = {
  title: string | null
  order: number
  tags: string[]
  searchable: boolean | null
  schemaName: string | null
}

/**
 * A plain copy of the metadata on a row, so a later change to the row cannot
 * move it. `?? null` because a row written before a field existed carries no
 * value at all, and `undefined` must compare equal to the `null` a view serves.
 */
export function metadataOf(row: DocumentMetadata): DocumentMetadata {
  return {
    title: row.title ?? null,
    order: row.order,
    tags: [...row.tags],
    searchable: row.searchable ?? null,
    schemaName: row.schemaName ?? null,
  }
}

/** Whether two rows carry the same metadata, field by field; `tags` in order. */
export function sameMetadata(a: DocumentMetadata, b: DocumentMetadata): boolean {
  return (
    a.title === b.title &&
    a.order === b.order &&
    a.searchable === b.searchable &&
    a.schemaName === b.schemaName &&
    a.tags.length === b.tags.length &&
    a.tags.every((tag, index) => tag === b.tags[index])
  )
}
```

`apps/api/src/documents/documents.service.ts`:

Add to the imports: `import type { BaseConflict } from '../common/errors/base-mismatch'`, `import { metadataOf, sameMetadata } from './metadata'`, and `type VersionOrigin` to the import from `./schemas/document-version.schema`.

`UpsertInput` gains, after `ifMatch`:

```ts
  /**
   * Where this version came from, when a promotion or a clone is writing it.
   *
   * Never from the wire: `documentBodySchema` does not name it and every route
   * spreads a parsed body, so a client cannot set it. A save leaves it out and
   * the version stores `null`.
   */
  origin?: VersionOrigin
```

`WriteOutcome` gains, after `revived`:

```ts
  /**
   * Whether the title, order, tags, searchable flag or schema binding moved.
   * Separate from `appended` because a promotion has to say `updated` for a
   * write whose only effect was a title, while a push keeps saying `unchanged`
   * for the same case — a lock file records bodies, and `updated` there would
   * make a push look like it rewrote a file it did not.
   */
  metadataChanged: boolean
```

Add `BaseClaim` beside `PreparedWrite`:

```ts
/**
 * The head an entry claims it is changing, as `staleBases` reads it: a hash to
 * match, `null` for "nothing must be here", `undefined` for "do not check".
 */
export type BaseClaim = { key: string; locale: string; base: string | null | undefined }
```

In `writeInSession`, the version `create` gains `origin: input.origin ?? null` after `createdBy`, the `applyMetadata(document, input)` line becomes

```ts
    const metadataChanged = applyMetadata(document, input)
```

and the returned object gains `metadataChanged,` after `revived,`.

`applyMetadata` answers whether anything moved — compared explicitly rather than through `document.isModified()`, because `refs` and `deletedAt` are assigned on the same document a moment later and the answer would depend on exactly where it was read:

```ts
/**
 * Copies the metadata a request actually named onto the row, and says whether
 * any of it changed.
 *
 * Absent is "leave it", not "clear it": a CLI pushing bodies and a dashboard
 * editing a title are both partial statements about a document, and a `PUT`
 * that reset `order` and `tags` because it did not mention them would lose an
 * editor's arrangement every time the content was synced.
 */
function applyMetadata(document: DocumentDocument, input: UpsertInput): boolean {
  const before = metadataOf(document)
  if (input.title !== undefined) document.title = input.title
  if (input.order !== undefined) document.order = input.order
  if (input.tags !== undefined) document.tags = input.tags
  if (input.searchable !== undefined) document.searchable = input.searchable
  // `schemaName` on the row, `schema` on the wire — see `Document.schemaName`.
  if (input.schema !== undefined) document.schemaName = input.schema
  return !sameMetadata(before, metadataOf(document))
}
```

Add `staleBases` to the class, directly above `headsOf` (its docblock is `SyncService.assertBases`'s, moved with it):

```ts
  /**
   * Every claim that named a base, checked against the head it will be applied
   * to — inside the transaction, so the check and the write see one snapshot.
   *
   * Answers the conflicts rather than throwing, because the two callers refuse
   * with different sentences: a push says "pull and retry", a promotion says
   * "compare again" — and a promotion adds the source's own conflicts to the
   * list before it refuses. Every claim is checked before any is answered, so a
   * checkout that has fallen behind on six files learns about six in one pull.
   *
   * A claim with no base made no statement about the server — `--force`, or a
   * client with no lock file — and there is nothing to be stale about, so those
   * are not even read.
   */
  async staleBases(
    session: ClientSession,
    ctx: ContentContext,
    claims: BaseClaim[],
  ): Promise<BaseConflict[]> {
    const named = claims.filter((claim) => claim.base !== undefined)
    if (named.length === 0) return []

    const heads = await this.headsOf(session, ctx, named)
    const conflicts: BaseConflict[] = []
    for (const claim of named) {
      const head = heads.get(identityOf(claim.key, claim.locale)) ?? null
      const matches = claim.base === null ? head === null : head?.hash === claim.base
      if (matches) continue
      conflicts.push({
        key: claim.key,
        locale: claim.locale,
        remoteVersion: head?.version ?? null,
        remoteHash: head?.hash ?? null,
      })
    }
    return conflicts
  }
```

`apps/api/src/common/errors/base-mismatch.ts` — the constructor takes the sentence:

```ts
export class BaseMismatchException extends HttpException {
  constructor(conflicts: BaseConflict[], message: string = BASE_MISMATCH) {
    const body: BaseMismatchBody = { error: 'base_mismatch', message, conflicts }
    super(body, HttpStatus.CONFLICT)
  }
}
```

(and its docblock gains one sentence: "The sentence is the caller's because the fix differs: a push pulls, a promotion compares again.")

- [ ] **Step 5: Lift `BatchForbiddenException`, `announce` and `BULK_STATUSES` out of `SyncService`**

Create `apps/api/src/common/errors/batch-forbidden.ts` (the class and heading moved verbatim from `sync.service.ts`, exported):

```ts
import { HttpException, HttpStatus } from '@nestjs/common'
import type { FieldErrors } from './field-error'

/** The heading a batch's 403 carries, above the per-key reasons. */
export const BATCH_REFUSED = 'Some of these documents are in folders this actor may not change.'

/**
 * A 403 that names every entry it refused.
 *
 * `ForbiddenException` carries one message, which is the right shape for one
 * document and the wrong shape for a batch: a CLI told about the first of six
 * folders it may not write would need six pushes to learn what its checkout is
 * actually blocked on. The body is the `fields` map the dashboard already
 * renders, keyed by document key rather than by form field. A promotion
 * refuses the same way, for the same reason.
 */
export class BatchForbiddenException extends HttpException {
  constructor(fields: FieldErrors, message: string = BATCH_REFUSED) {
    // `batch_forbidden`, not `forbidden`: two different answers share 403 here
    // — a guard turning the actor away outright, and this one refusing named
    // documents — and a client that has to tell them apart cannot do it by
    // status. One code per envelope is the whole contract.
    super({ error: 'batch_forbidden', message, fields }, HttpStatus.FORBIDDEN)
  }
}
```

`apps/api/src/sync/classify.ts` — move `BULK_STATUSES` and `BulkStatus` here (verbatim, with their docblock) from `sync.service.ts`; `sync.service.ts` keeps them importable with one line: `export { BULK_STATUSES, type BulkStatus } from './classify'` (and imports `type BulkStatus` from `./classify` for `BulkResult`). `views.schema.ts` is unchanged.

Create `apps/api/src/sync/announce.ts` — `SyncService.announce` and `emitPublishChanged`, as one exported function:

```ts
import type { EventEmitter2 } from '@nestjs/event-emitter'
import type { ContentContext } from '../documents/context'
import { announceSchema, announceSettings } from '../documents/documents.service'
import { identityOf } from '../documents/key.util'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../documents/publishing.events'
import type { BulkStatus } from './classify'

/** What one applied entry has to say for itself: which key, and what became of it. */
export type AnnouncedResult = { key: string; locale: string; status: BulkStatus }

/**
 * What a committed batch tells the rest of the process, which is: the
 * deletions, and nothing else.
 *
 * A push produces *drafts* — no write in it changes what is published, so a
 * write raises nothing and a cache has nothing to forget. A deletion is the
 * opposite: it takes a document out of delivery whether or not it was live,
 * exactly as an unpublish does, and is the one thing here a reader can see.
 *
 * The three exceptions are a revive, a folder's `_index` and a schema
 * document. A write to a deleted key puts a published document back into
 * delivery without publishing anything, so it announces itself the way the
 * delete did. The `_index`'s `defaultSchema` is read from the draft on every
 * surface (design §3.1), so pushing one does change what a delivery listing
 * reports even though nothing was published; a schema written or deleted here
 * is a rule every compiled validator in this process was built from.
 *
 * Called after the transaction has committed — a listener invalidating a cache
 * for an aborted batch would cause a re-read of content that never changed,
 * and one that *wrote* would be acting on a fact the database rejected.
 * Awaited one at a time, like a publish, so the 200 is already a promise that
 * the cache has forgotten them. Shared by the push and the promotion, so the
 * two cannot disagree about what a draft write is allowed to say.
 */
export async function announceBatch(
  events: EventEmitter2,
  ctx: ContentContext,
  results: AnnouncedResult[],
  revived: Set<string>,
): Promise<void> {
  for (const result of results) {
    if (result.status === 'created' || result.status === 'updated') {
      await announceSchema(events, ctx, result.key)
      await announceSettings(events, ctx, result.key, true)
      // The third exception, and the one a status cannot express: a write to
      // a key somebody had deleted leaves `publishedVersionId` alone, so the
      // document is live again the moment this commits — a publish as far as
      // a reader is concerned. `created` and `updated` cannot raise it
      // unconditionally: an ordinary draft write changes nothing a reader
      // can see, and retiring every listing of the environment for each one
      // would make a push of five hundred drafts five hundred invalidations.
      if (revived.has(identityOf(result.key, result.locale))) {
        await emitPublishChanged(events, ctx, result)
      }
      continue
    }
    if (result.status !== 'deleted') continue
    // A deleted schema is a rule the environment no longer has, exactly as a
    // written one is a rule it has just gained.
    await announceSchema(events, ctx, result.key)
    await emitPublishChanged(events, ctx, result)
  }
}

/** The event that says what this environment serves for a key has moved. */
async function emitPublishChanged(
  events: EventEmitter2,
  ctx: ContentContext,
  result: AnnouncedResult,
): Promise<void> {
  const event: PublishChangedEvent = {
    projectId: ctx.project._id.toString(),
    envId: ctx.environment._id.toString(),
    key: result.key,
    locale: result.locale,
  }
  await events.emitAsync(PUBLISH_CHANGED, event)
}
```

`apps/api/src/sync/sync.service.ts`:
- Delete the `BatchForbiddenException` class and `REFUSED`; import `{ BatchForbiddenException, BATCH_REFUSED }` from `../common/errors/batch-forbidden` and use `BATCH_REFUSED` where `REFUSED` was.
- Delete `announce` and `emitPublishChanged`; `bulk` calls `await announceBatch(this.events, ctx, results, revived)` (import from `./announce`).
- `assertBases` becomes a caller of the lifted primitive (docblock reduced to the first paragraph plus "One mismatch refuses the whole batch: a push is one change to the working copy, and half of it landing is the state the lock file can least describe."):

```ts
  private async assertBases(
    session: ClientSession,
    ctx: ContentContext,
    writes: BatchWrite[],
    deletions: PreparedDeletion[],
  ): Promise<void> {
    const conflicts = await this.documents.staleBases(session, ctx, [
      ...writes.map((write) => ({ key: write.parsed.key, locale: write.locale, base: write.base })),
      ...deletions.map((del) => ({ key: del.parsed.key, locale: del.locale, base: del.base })),
    ])
    // Not a lost race, so the retry loop rethrows it untouched and
    // `withTransaction` aborts: nothing the batch had written survives.
    if (conflicts.length > 0) throw new BaseMismatchException(conflicts)
  }
```

- Remove the imports that are now unused (`HttpException`, `HttpStatus`, `BaseConflict`, `announceSchema`, `announceSettings`, `PUBLISH_CHANGED`, `PublishChangedEvent`); `npm run lint` names any left behind.

- [ ] **Step 6: `publishInSession`**

`apps/api/src/documents/publishing.service.ts` — `ResolvedTarget` becomes the exported `PublishTargetRef`, the transaction body becomes `transition`, and `publish`/`unpublish`/`apply` become callers:

Replace the `ResolvedTarget` type with:

```ts
/** One target of a batch, resolved, and where in the request it came from. */
export type PublishTargetRef = {
  parsed: ParsedKey
  locale: string
  /**
   * The field prefix a refusal about this target is keyed under —
   * `documents.3` for a publish, `entries.3` for a promotion. Carried rather
   * than derived from the position, because `resolveTargets` deduplicates: a
   * batch that names the same document twice is one target and two entries,
   * and every field path a failure reports has to point at an entry the
   * caller actually sent. A promotion's list is not the request's list at all.
   */
  at: string
}

/**
 * What a batch did inside its transaction: the answers, and the events the
 * caller raises once — and only once — it has committed.
 */
export type PublishedBatch = {
  results: PublishResult[]
  changed: PublishChangedEvent[]
  schemas: SchemaChangedEvent[]
}
```

Replace `publish`, `unpublish` and `apply` with:

```ts
  /**
   * Makes each document's current version the one delivery serves.
   *
   * One `now` for the whole batch, so a release publishing ten documents
   * produces one instant rather than ten a reader could fall between: the
   * previous version's interval closes at exactly the moment the new one's
   * opens, and "what was live at T" has one answer for the whole set.
   */
  async publish(ctx: ContentContext, targets: PublishTarget[]): Promise<PublishResult[]> {
    return this.apply(ctx, targets, COULD_NOT_PUBLISH, (session, resolved, now) =>
      this.publishInSession(session, ctx, resolved, now, COULD_NOT_PUBLISH),
    )
  }

  /**
   * The publish itself, in the caller's session: load, check, decide, write.
   *
   * Exported as a primitive for the reason `writeInSession` is: a promotion
   * publishes the heads it has just written in the *same* transaction, so a
   * release is one instant on the target's timeline — and a second copy of the
   * checks here would be the first place the two surfaces disagreed about what
   * may go live. Nothing is announced: the events come back in the answer, and
   * whoever owns the transaction raises them once it has committed. `message`
   * heads any 422, and `at` on each target keys it, so a promotion's refusal
   * reads `entries.3.schema` rather than `documents.0.schema`.
   */
  async publishInSession(
    session: ClientSession,
    ctx: ContentContext,
    targets: PublishTargetRef[],
    now: Date,
    message: string = COULD_NOT_PUBLISH,
  ): Promise<PublishedBatch> {
    return this.transition(
      session,
      ctx,
      targets,
      now,
      message,
      this.publishDecision(ctx),
      // The one thing a publish checks that an unpublish does not: content
      // about to be served has to match the schema that will be serving it.
      (documents, resolved, inSession) =>
        this.assertPublishable(ctx, documents, resolved, inSession, message),
    )
  }

  /**
   * Takes each document out of delivery, leaving its history intact.
   *
   * The version keeps its `publishedAt` and gains an `unpublishedAt`, so a read
   * at a past instant still finds what was live then — unpublishing is a
   * statement about now, not a claim that the content was never served.
   *
   * Nothing is measured on the way down, which is the same accepted limitation
   * as the publish check being one-directional: taking a default locale out of
   * delivery can leave translations live over nothing, and they will serve a
   * hole where the fallback was. Checking it would mean reading every locale of
   * every key of the batch to refuse an action whose whole purpose is to take
   * content down — so the route description says so instead.
   */
  async unpublish(ctx: ContentContext, targets: PublishTarget[]): Promise<PublishResult[]> {
    return this.apply(ctx, targets, COULD_NOT_UNPUBLISH, (session, resolved, now) =>
      this.transition(session, ctx, resolved, now, COULD_NOT_UNPUBLISH, unpublishDecision),
    )
  }

  /** How a publish decides one document; a closure because a dangling pointer names the environment. */
  private publishDecision(ctx: ContentContext): (state: TransitionState) => Transition {
    return (state) => {
      const { document, now, session } = state
      const current = document.currentVersionId
      // A document exists before its first version only if a write failed
      // halfway; publishing nothing would clear what is live, so it answers.
      if (!current) {
        throw new FieldValidationException({ [document.key]: NOTHING_TO_PUBLISH }, state.message)
      }

      const version = state.versionOf(current)
      // A pointer at nothing is corruption rather than a request to fix: it
      // used to publish, moving the live pointer onto a version that is not
      // there and answering 200 with `version: null`.
      if (!version) this.refuseDangling(ctx, document, current)

      if (document.publishedVersionId?.equals(current)) {
        return {
          result: stateOf(document, version.number, version.publishedAt, 'unchanged'),
          changed: false,
        }
      }

      return {
        result: stateOf(document, version.number, now, 'published'),
        changed: true,
        write: async () => {
          if (document.publishedVersionId) {
            await this.versions
              .updateOne({ _id: document.publishedVersionId }, { unpublishedAt: now }, { session })
              .exec()
          }
          // A version published, unpublished and published again reopens here:
          // the marks describe the interval that is current, not every interval
          // there has ever been.
          await this.versions
            .updateOne({ _id: current }, { publishedAt: now, unpublishedAt: null }, { session })
            .exec()
          await this.documents
            .updateOne({ _id: document._id }, { publishedVersionId: current }, { session })
            .exec()
        },
      }
    }
  }

  /**
   * The shape both directions share: settle the input, check the policy, open
   * a session, run the batch in it, commit, then announce.
   *
   * The batch is one transaction because a release is one decision — a
   * promotion that published four pages of five and reported an error would
   * leave a site half-updated with no way to say which half. The events go out
   * only after the commit: a listener invalidating a cache on an aborted
   * transaction would cause a re-read of content that never changed, and a
   * listener that *wrote* would be acting on a fact the database rejected.
   */
  private async apply(
    ctx: ContentContext,
    targets: PublishTarget[],
    message: string,
    run: (session: ClientSession, resolved: PublishTargetRef[], now: Date) => Promise<PublishedBatch>,
  ): Promise<PublishResult[]> {
    const resolved = resolveTargets(ctx, targets, message)
    await assertMayWriteAll(
      this.folders,
      ctx,
      resolved.map((target) => target.parsed),
    )

    const now = new Date()
    const session = await this.connection.startSession()
    let batch: PublishedBatch | undefined
    try {
      await session.withTransaction(async () => {
        // Assigned whole rather than appended to: `withTransaction` runs the
        // callback again on a transient error, and a second run must not
        // report the first one's results twice.
        batch = await run(session, resolved, now)
      })
    } finally {
      await session.endSession()
    }
    // Unreachable: `withTransaction` propagates whatever the callback threw.
    if (!batch) throw new Error('The publish transaction committed nothing.')

    // Awaited, one document at a time: the response is the caller's evidence
    // that the change is live, and `emit` would let it beat the cache
    // invalidation to the wire — a window in which a reader who saw the 200
    // could still be served the old copy. `emitAsync` closes it. Nothing here
    // can fail the publish: `@nestjs/event-emitter` wraps every `@OnEvent`
    // listener in a try/catch, so a broken subscriber logs and is skipped
    // rather than rejecting a transaction that has already committed.
    for (const event of batch.changed) await this.events.emitAsync(PUBLISH_CHANGED, event)
    // Alongside, and after the commit for the same reason: what a schema means
    // in `published` mode has just changed, and every validator compiled from
    // it — or from something that `$ref`s it — is a rule this environment no
    // longer has.
    for (const event of batch.schemas) await this.events.emitAsync(SCHEMA_CHANGED, event)
    return batch.results
  }

  /**
   * One batch inside one transaction: load everything, check the whole set,
   * decide document by document, and say what to announce.
   *
   * `load` builds `documents` in target order and refuses the batch if any of
   * them is missing, so the two lists line up entry for entry. `check` runs
   * before the first write, so a release is refused entire rather than applied
   * up to the first problem.
   */
  private async transition(
    session: ClientSession,
    ctx: ContentContext,
    targets: PublishTargetRef[],
    now: Date,
    message: string,
    decide: (state: TransitionState) => Transition,
    check?: (
      documents: DocumentDocument[],
      resolved: PublishTargetRef[],
      session: ClientSession,
    ) => Promise<void>,
  ): Promise<PublishedBatch> {
    const batch: PublishedBatch = { results: [], changed: [], schemas: [] }
    const { documents, versionOf } = await this.load(ctx, targets, message, session)
    await check?.(documents, targets, session)
    for (const document of documents) {
      const transition = decide({
        document,
        now,
        session,
        versionOf,
        message,
        documents: this.documents,
        versions: this.versions,
      })
      await transition.write?.()
      batch.results.push(transition.result)
      if (!transition.changed) continue
      batch.changed.push({
        projectId: ctx.project._id.toString(),
        envId: ctx.environment._id.toString(),
        key: document.key,
        locale: document.locale,
      })
      const name = schemaNameOf(document.key)
      if (name !== null) {
        batch.schemas.push({
          projectId: ctx.project._id.toString(),
          envId: ctx.environment._id.toString(),
          name,
        })
      }
    }
    return batch
  }
```

Add the unpublish decision as a module-level function after `resolveTargets`:

```ts
/** How an unpublish decides one document. Needs nothing but the state. */
function unpublishDecision(state: TransitionState): Transition {
  const { document, now, session } = state
  const published = document.publishedVersionId
  if (!published) {
    return { result: stateOf(document, null, null, 'unchanged'), changed: false }
  }
  return {
    result: stateOf(document, null, null, 'unpublished'),
    changed: true,
    write: async () => {
      await state.versions.updateOne({ _id: published }, { unpublishedAt: now }, { session }).exec()
      await state.documents
        .updateOne({ _id: document._id }, { publishedVersionId: null }, { session })
        .exec()
    },
  }
}
```

For that to compile, `TransitionState` gains the two models and `stateOf` becomes a module-level function:

```ts
type TransitionState = {
  document: DocumentDocument
  now: Date
  session: ClientSession
  versionOf: VersionLookup
  /** The heading a 422 raised mid-batch carries. */
  message: string
  documents: Model<DocumentDocument>
  versions: Model<DocumentVersionDocument>
}

/** One `PublishResult`, so both directions describe a document the same way. */
function stateOf(
  document: DocumentDocument,
  version: number | null,
  publishedAt: Date | null,
  status: PublishStatus,
): PublishResult {
  return { key: document.key, locale: document.locale, version, publishedAt, status }
}
```

— delete the `stateOf` method from the class (`publishDecision` above already calls the function); `transition` above already passes `documents: this.documents, versions: this.versions` in the state it builds.

`resolveTargets` pushes `{ parsed, locale, at: \`documents.${index}\` }` and is typed `PublishTargetRef[]`; `load` takes `targets: PublishTargetRef[]`; `assertPublishable` takes `resolved: PublishTargetRef[]` and its `at` line becomes:

```ts
      // The entry of the *request*, not the position after deduplication.
      const at = resolved[index]?.at ?? `documents.${index}`
```

- [ ] **Step 7: Run the tests to verify they pass, and the whole suite stays green**

Run: `npm test -w apps/api -- migrate.spec documents.e2e publishing.e2e sync.e2e` then `npm test -w apps/api` and `npm run lint`.
Expected: PASS; the suite count grows by three; lint clean. No contract changed, so `openapi.json` is untouched (confirm with `npm run openapi && git status --short openapi.json` printing nothing).

- [ ] **Step 8: Commit**

```bash
git add apps/api/src apps/api/test
git commit -m "feat(api): the data model and primitives a promotion is built from

A promotions collection and a version origin, both additive; writeInSession
says whether metadata moved; the base check, the batch announcement and the
batch 403 leave SyncService for homes a second caller can reach; the publish
transaction body becomes publishInSession so a promotion can publish the heads
it wrote in the same transaction. No route answers differently."
```

---

### Task 2: Compare — `POST …/envs/{env}/compare`

**Files:**
- Create: `apps/api/src/promotions/{inputs.ts, classify.ts, source.ts, compare.service.ts, views.ts, views.schema.ts, promotions.controller.ts}`, `apps/api/test/promotion.e2e-spec.ts`, `apps/api/test/promotion-classify.spec.ts`
- Modify: `apps/api/src/promotions/promotions.module.ts`, `apps/api/src/sync/inputs.ts` (exports), `apps/api/src/sync/sync-query.service.ts`, `apps/api/src/sync/sync.module.ts` (export `SyncQueryService`), `apps/api/src/openapi/{components.ts, tags.ts}`, `apps/api/test/helpers/factory.ts`, `apps/api/test/openapi.spec.ts`, `apps/api/test/views.e2e-spec.ts`
- Regenerate: `openapi.json`

**Interfaces:**
- Produces: `COULD_NOT_COMPARE`, `COULD_NOT_PROMOTE`, `COULD_NOT_LIST_PROMOTIONS`, `NO_SUCH_ENVIRONMENT`, `SAME_ENVIRONMENT`, `NO_SUCH_PROMOTION`, `MAX_COMPARE_DOCUMENTS = 20_000`, `scopeTooLarge(env)`, `boundKeyCannotRead(own, other)`, `missingSchemaInTarget(name, target)`, `typeConflict(targetType, target, sourceType, source)`, `promotedFrom(from)`, `PROMOTION_RACE_LOST`, `PROMOTION_BASE_MISMATCH`, `DUPLICATE_PROMOTION_ENTRY`, `withThousands(n)`, `compareSchema`/`CompareInput`, `promoteSchema`/`PromoteInput`, `promotionsQuerySchema`, `encodeCompareCursor`, `decodeCompareCursor(raw)`, `encodePromotionCursor(id)`, `decodePromotionCursor(raw)`, `isRecordId(raw)`, `BAD_CURSOR`; `COMPARE_STATUSES`, `CompareStatus`, `HeadPair`, `compareStatus(source, target)`, `missingRefsOf(refs, liveInTarget, scope)`, `mergePage(source, target, limit)`; `withEnvironment(ctx, environment)`, `resolveSource(environments, ctx, from, message)`; `CompareService.compare(ctx, input): Promise<CompareResponse>`; `CompareItem`, `CompareSummary`, `CompareResponse`, `PromoteResult`, `PromotePublishStatus`, `PromoteResponse`, `PromotionSummaryView`, `PromotionView`, `PromotionPage`, `PromotionRow`, `toPromotionSummaryView`, `toPromotionView` and the zod twins; `parse(schema, body, message)` exported from the controller file; `scopeFilter(ctx, scope)`, `SyncQueryService.remoteUnder(ctx, scope, { locales? })`, `.headsUnder(ctx, scope, { after, limit }): Promise<HeadsSlice>`, `.countUnder(ctx, scope)`, `HeadRow`, `HeadsSlice`; `scopeArray`, `hashSchema`, `baseHashSchema`, `fieldsOf` exported from `sync/inputs.ts`; test helpers `createEnvironment`, `postEnvironment`, `promotions()`, `TestEnvironment`, `PromotionsClient`, `CompareBody`, `PromoteBody`.
- Consumes: `DocumentMetadata`, `metadataOf`, `sameMetadata`, `BULK_STATUSES`/`BulkStatus` from `sync/classify.ts`, `Promotion` model (Task 1); `ListCursor`, `encodeCursor`, `decodeCursor` (`documents/inputs.ts`); `parseScope`, `underAnyPrefix`, `SyncScope`, `MAX_BATCH_ENTRIES`; `EnvironmentParamGuard`, `contextOf`, `EnvironmentsService.byKey`.

- [ ] **Step 1: Write the failing tests**

`apps/api/test/helpers/factory.ts` — the environment and promotion clients:

```ts
export type TestEnvironment = {
  id: string
  key: string
  name: string
  isDefault: boolean
  createdAt: string
}

/** What `POST /environments` accepts. Loose, so a suite can send what it has to refuse. */
export type CreateEnvironmentBody = {
  key?: unknown
  name?: unknown
  cloneFrom?: unknown
  includeDrafts?: unknown
}

/** The create request in flight, so the caller states the status it expects. */
export function postEnvironment(
  app: INestApplication,
  cookie: string[],
  projectSlug: string,
  body: CreateEnvironmentBody,
): request.Test {
  return request(app.getHttpServer())
    .post(`/api/v1/projects/${projectSlug}/environments`)
    .set('Cookie', cookie)
    .send(body)
}

/** A second environment, through HTTP, as the fixtures above are. */
export async function createEnvironment(
  app: INestApplication,
  cookie: string[],
  projectSlug: string,
  body: { key: string; name: string; cloneFrom?: string; includeDrafts?: boolean },
): Promise<TestEnvironment> {
  const created = await postEnvironment(app, cookie, projectSlug, body)
  if (created.status !== 201) {
    throw new Error(`createEnvironment: expected 201, got ${describeResponse(created)}`)
  }
  return created.body as TestEnvironment
}

/** What a compare body may carry. Loose, like `SyncDiffBody`, for the same reason. */
export type CompareBody = { from?: unknown; scope?: unknown; limit?: unknown; cursor?: unknown }

/** The same for a promotion. */
export type PromoteBody = {
  from?: unknown
  scope?: unknown
  entries?: unknown
  publish?: unknown
  message?: unknown
}

/** The promotion routes of one *target* environment, bound to one set of credentials. */
export type PromotionsClient = {
  compare: (body: CompareBody) => request.Test
  promote: (body: PromoteBody) => request.Test
  list: (params?: { limit?: number | string; cursor?: string }) => request.Test
  get: (id: string) => request.Test
}

/**
 * A client for one environment's promotion routes, as one actor. The
 * environment is the target — the one the report is about and a promotion
 * writes into; the source travels in the body.
 */
export function promotions(
  app: INestApplication,
  auth: TestAuth,
  projectSlug: string,
  envKey: string,
): PromotionsClient {
  const base = `/api/v1/projects/${projectSlug}/envs/${envKey}`
  const post = (path: string, body: unknown) =>
    authorize(request(app.getHttpServer()).post(path), auth).send(body)
  const get = (path: string) => authorize(request(app.getHttpServer()).get(path), auth)

  return {
    compare: (body) => post(`${base}/compare`, body),
    promote: (body) => post(`${base}/promote`, body),
    list: (params = {}) => get(`${base}/promotions${query({ ...params })}`),
    get: (id) => get(`${base}/promotions/${id}`),
  }
}
```

`apps/api/test/promotion-classify.spec.ts` (pure, no database):

```ts
import { encodeCursor } from '../src/documents/inputs'
import { sameMetadata } from '../src/documents/metadata'
import { compareStatus, mergePage, missingRefsOf } from '../src/promotions/classify'
import { BAD_CURSOR, decodeCompareCursor, withThousands } from '../src/promotions/inputs'
import type { HeadRow } from '../src/sync/sync-query.service'

/** A head with everything a compare needs and nothing a test has to spell out. */
function head(key: string, locale: string, hash: string, extra: Partial<HeadRow> = {}): HeadRow {
  return {
    key,
    locale,
    type: 'json',
    title: null,
    order: 0,
    tags: [],
    searchable: null,
    schemaName: null,
    refs: [],
    version: 1,
    hash,
    ...extra,
  }
}

describe('compareStatus', () => {
  it('follows the table in §4.3', () => {
    expect(compareStatus({ hash: 'a' }, null)).toBe('added')
    expect(compareStatus({ hash: 'a' }, { hash: 'b' })).toBe('changed')
    expect(compareStatus({ hash: 'a' }, { hash: 'a' })).toBe('unchanged')
    expect(compareStatus(null, { hash: 'a' })).toBe('removed')
  })

  it('has no answer for a row neither side holds', () => {
    expect(() => compareStatus(null, null)).toThrow(/nothing to compare/)
  })
})

describe('sameMetadata', () => {
  const base = { title: 'T', order: 1, tags: ['a', 'b'], searchable: null, schemaName: 'hero' }

  it('is field by field, with tags in order', () => {
    expect(sameMetadata(base, { ...base })).toBe(true)
    expect(sameMetadata(base, { ...base, title: 'U' })).toBe(false)
    expect(sameMetadata(base, { ...base, tags: ['b', 'a'] })).toBe(false)
    expect(sameMetadata(base, { ...base, searchable: false })).toBe(false)
    expect(sameMetadata(base, { ...base, schemaName: null })).toBe(false)
  })
})

describe('missingRefsOf', () => {
  it('names what is neither live in the target nor under the scope', () => {
    const refs = ['components/hero', 'components/cta', 'blocks/footer']
    const live = new Set(['components/cta'])
    expect(missingRefsOf(refs, live, [{ prefix: 'blocks/' }])).toEqual(['components/hero'])
    expect(missingRefsOf(refs, live, [{ prefix: '' }])).toEqual([])
    expect(missingRefsOf([], live, [{ prefix: 'pages/' }])).toEqual([])
  })
})

describe('mergePage', () => {
  it('merges the two sides in key and locale order and pairs the same identity', () => {
    const { page, more } = mergePage(
      { heads: [head('a', 'de-DE', '1'), head('b', 'en-US', '2')], frontier: null },
      { heads: [head('a', 'en-US', '3'), head('b', 'en-US', '4')], frontier: null },
      10,
    )
    expect(page.map((pair) => `${pair.key}@${pair.locale}`)).toEqual(['a@de-DE', 'a@en-US', 'b@en-US'])
    expect(page[2]).toMatchObject({ source: { hash: '2' }, target: { hash: '4' } })
    expect(more).toBe(false)
  })

  it('stops at the earliest frontier, because rows past it are incomplete', () => {
    // The source has more past `c`; the target's `d` and `e` cannot be judged
    // yet, since the source may hold rows between `c` and `d`.
    const { page, more } = mergePage(
      { heads: [head('a', 'en-US', '1'), head('c', 'en-US', '1')], frontier: { key: 'c', locale: 'fr-FR' } },
      { heads: [head('d', 'en-US', '1'), head('e', 'en-US', '1')], frontier: null },
      2,
    )
    expect(page.map((pair) => pair.key)).toEqual(['a', 'c'])
    expect(more).toBe(true)
  })

  it('reports more when the merge alone overflows the limit', () => {
    const { page, more } = mergePage(
      { heads: [head('a', 'en-US', '1'), head('b', 'en-US', '1')], frontier: null },
      { heads: [head('c', 'en-US', '1'), head('d', 'en-US', '1')], frontier: null },
      3,
    )
    expect(page.map((pair) => pair.key)).toEqual(['a', 'b', 'c'])
    expect(more).toBe(true)
  })
})

describe('the compare cursor', () => {
  it('round-trips a key and a locale', () => {
    const cursor = encodeCursor({ key: 'landing/hero', locale: 'de-DE' })
    expect(decodeCompareCursor(cursor)).toEqual({ key: 'landing/hero', locale: 'de-DE' })
    expect(decodeCompareCursor(null)).toBeNull()
    expect(decodeCompareCursor(undefined)).toBeNull()
  })

  it('refuses a cursor this API did not issue, with the sentence the form shows', () => {
    expect(() => decodeCompareCursor('not-ours')).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ fields: { cursor: BAD_CURSOR } }),
      }),
    )
  })
})

describe('withThousands', () => {
  it('writes a count the way every sentence here does', () => {
    expect(withThousands(999)).toBe('999')
    expect(withThousands(20_000)).toBe('20 000')
    expect(withThousands(23_410)).toBe('23 410')
    expect(withThousands(1_234_567)).toBe('1 234 567')
  })
})
```

`apps/api/test/promotion.e2e-spec.ts` — the suite every later task adds to. The fixture, the helpers and the compare block:

```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import { EnvironmentsService } from '../src/environments/environments.service'
import { MAX_COMPARE_DOCUMENTS, scopeTooLarge } from '../src/promotions/inputs'
import {
  basicAuth,
  createEnvironment,
  createKey,
  createProject,
  docs,
  promotions,
  registerAndLogin,
  type DocumentsClient,
  type PromotionsClient,
  type PutDocumentBody,
  type TestAuth,
  type TestUser,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

/** One row of a compare response. */
type CompareItem = {
  key: string
  locale: string
  status: string
  type: string
  targetType: string | null
  title: string | null
  sourceVersion: number | null
  sourceHash: string | null
  targetVersion: number | null
  targetHash: string | null
  metadataDiffers: boolean
  missingRefs: string[]
}

/** What one side holds for a document, as a save answered it. */
type Remote = { version: number; hash: string }

/** A component schema: the thing a page points at. */
const HERO = {
  type: 'object',
  properties: { title: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

/** Everything one test's project needs: two environments, and a client for each. */
type Fixture = {
  cookie: string[]
  user: TestUser
  slug: string
  projectId: string
  mainId: string
  stagingId: string
  /** The owner's document clients, one per environment. */
  main: DocumentsClient
  staging: DocumentsClient
  /** The promotion routes with `main` as the target, as the owner. */
  api: PromotionsClient
  /** The same routes as some other actor. */
  as: (auth: TestAuth) => PromotionsClient
  /** A CLI key with the scopes given, ready to hand to `as`. */
  key: (...scopes: string[]) => Promise<string>
  /** Saves in one environment and answers with the version and hash it now has. */
  write: (
    env: 'main' | 'staging',
    key: string,
    content: unknown,
    locale?: string,
    extra?: PutDocumentBody,
  ) => Promise<Remote>
}

/** The result for one key in one locale, so a table-shaped assertion reads as one. */
function byKey(items: CompareItem[], key: string, locale = 'en-US'): CompareItem | undefined {
  return items.find((item) => item.key === key && item.locale === locale)
}

describe('environment promotion', () => {
  let harness: TestApp
  let app: INestApplication
  let documents: Model<DocumentDocument>
  let versions: Model<DocumentVersionDocument>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    documents = app.get<Model<DocumentDocument>>(getModelToken(Document.name))
    versions = app.get<Model<DocumentVersionDocument>>(getModelToken(DocumentVersion.name))
  })
  afterAll(async () => {
    await harness?.close()
  })

  /** A fresh owner, a project with `main` and `staging`, and clients for both. */
  async function fixture(locales: string[] = ['en-US', 'de-DE']): Promise<Fixture> {
    const { cookie, user } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { defaultLocale: locales[0], locales })
    const staging = await createEnvironment(app, cookie, project.slug, {
      key: 'staging',
      name: 'Staging',
    })
    const mainId = (await app.get(EnvironmentsService).byKey(project.id, 'main'))._id.toString()
    const clients = {
      main: docs(app, cookie, project.slug, 'main'),
      staging: docs(app, cookie, project.slug, 'staging'),
    }

    return {
      cookie,
      user,
      slug: project.slug,
      projectId: project.id,
      mainId,
      stagingId: staging.id,
      ...clients,
      api: promotions(app, cookie, project.slug, 'main'),
      as: (auth) => promotions(app, auth, project.slug, 'main'),
      key: async (...scopes) => {
        const minted = await createKey(app, cookie, project.slug, { name: 'CLI', scopes })
        return basicAuth(minted.keyId, minted.secret)
      },
      write: async (env, key, content, locale = locales[0], extra = {}) => {
        const type = typeof content === 'string' ? 'md' : 'json'
        const res = await clients[env].put(key, locale, { type, content, ...extra }).expect(200)
        return { version: res.body.version as number, hash: res.body.contentHash as string }
      },
    }
  }

  /**
   * Every row and every version of an environment, as plain objects in a fixed
   * order — what "byte-identical before and after" is measured on.
   */
  async function snapshot(envId: string): Promise<unknown> {
    const id = new Types.ObjectId(envId)
    return {
      documents: await documents.find({ envId: id }).sort({ key: 1, locale: 1 }).lean().exec(),
      versions: await versions.find({ envId: id }).sort({ documentId: 1, number: 1 }).lean().exec(),
    }
  }

  describe('compare', () => {
    let fx: Fixture
    let heroMain: Remote
    let heroStaging: Remote
    let ctaStaging: Remote
    let oldMain: Remote

    beforeAll(async () => {
      fx = await fixture()
      // In both, differing: changed.
      heroMain = await fx.write('main', 'landing/hero', { v: 1 })
      heroStaging = await fx.write('staging', 'landing/hero', { v: 2 })
      // Only in staging: added.
      ctaStaging = await fx.write('staging', 'landing/cta', { v: 1 })
      // Only in main: removed.
      oldMain = await fx.write('main', 'landing/old', { v: 1 })
      // The same body typed in a different key order: unchanged.
      await fx.write('main', 'landing/same', { a: 1, b: 2 })
      await fx.write('staging', 'landing/same', { b: 2, a: 1 })
      // The same body under a different title: unchanged, and the metadata differs.
      await fx.write('main', 'landing/titled', { v: 1 }, 'en-US', { title: 'Old' })
      await fx.write('staging', 'landing/titled', { v: 1 }, 'en-US', { title: 'New' })
      // Deleted in staging: absent on that side, so removed.
      await fx.write('staging', 'landing/gone', { v: 1 })
      await fx.staging.del('landing/gone', 'en-US').expect(204)
      await fx.write('main', 'landing/gone', { v: 1 })
      // A translation, in staging only.
      await fx.write('staging', 'landing/hero', { v: 2 }, 'de-DE')
      // Outside the scope on both sides.
      await fx.write('staging', 'blog/post', { v: 1 })
      // Folder settings and a schema, in staging only.
      await fx.write('staging', 'landing/_index', { title: 'Landing' })
      await fx.write('staging', '_schemas/hero', HERO)
    })

    it('classifies every key and locale under the scope, sorted as a tree', async () => {
      const res = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
        .expect(200)
      expect(res.body).toMatchObject({ from: 'staging', to: 'main', nextCursor: null })
      const items = res.body.items as CompareItem[]

      expect(byKey(items, 'landing/hero')).toMatchObject({
        status: 'changed',
        type: 'json',
        targetType: 'json',
        sourceVersion: heroStaging.version,
        sourceHash: heroStaging.hash,
        targetVersion: heroMain.version,
        targetHash: heroMain.hash,
        metadataDiffers: false,
      })
      expect(byKey(items, 'landing/hero', 'de-DE')).toMatchObject({ status: 'added' })
      expect(byKey(items, 'landing/cta')).toMatchObject({
        status: 'added',
        sourceVersion: 1,
        sourceHash: ctaStaging.hash,
        targetVersion: null,
        targetHash: null,
        targetType: null,
      })
      expect(byKey(items, 'landing/old')).toMatchObject({
        status: 'removed',
        type: 'json',
        sourceVersion: null,
        sourceHash: null,
        targetVersion: 1,
        targetHash: oldMain.hash,
        missingRefs: [],
      })
      expect(byKey(items, 'landing/same')).toMatchObject({
        status: 'unchanged',
        metadataDiffers: false,
      })
      expect(byKey(items, 'landing/titled')).toMatchObject({
        status: 'unchanged',
        metadataDiffers: true,
        title: 'New',
      })
      expect(byKey(items, 'landing/gone')).toMatchObject({ status: 'removed' })
      expect(byKey(items, 'landing/_index')).toMatchObject({ status: 'added' })
      expect(items.some((item) => item.key.startsWith('blog/'))).toBe(false)

      const identities = items.map((item) => `${item.key}@${item.locale}`)
      expect(identities).toEqual([...identities].sort())
    })

    it('includes schema documents under a scope that covers them', async () => {
      const res = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: '_schemas/' }] })
        .expect(200)
      expect((res.body.items as CompareItem[]).map((item) => item.key)).toEqual(['_schemas/hero'])
    })

    it('counts the whole scope on the first page only, and pages by key and locale', async () => {
      const scope = [{ prefix: 'landing/' }]
      const first = await fx.api.compare({ from: 'staging', scope, limit: 2 }).expect(200)
      expect(first.body.summary).toEqual({ added: 3, changed: 1, removed: 2, unchanged: 2 })
      expect(first.body.items).toHaveLength(2)
      expect(first.body.nextCursor).toEqual(expect.any(String))

      const seen: CompareItem[] = [...(first.body.items as CompareItem[])]
      let cursor: string | null = first.body.nextCursor as string
      while (cursor) {
        const page = await fx.api.compare({ from: 'staging', scope, limit: 2, cursor }).expect(200)
        expect(page.body.summary).toBeNull()
        seen.push(...(page.body.items as CompareItem[]))
        cursor = page.body.nextCursor as string | null
      }

      const whole = await fx.api.compare({ from: 'staging', scope }).expect(200)
      expect(seen).toEqual(whole.body.items)
      expect(whole.body.summary).toEqual(first.body.summary)
    })

    it('names the references a source head makes outside the scope and outside the target', async () => {
      await fx.write('staging', 'components/hero-a', { title: 'A' })
      await fx.write('staging', 'pages/home', { hero: { $ref: 'components/hero-a' } })

      const narrow = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'pages/' }] })
        .expect(200)
      expect(byKey(narrow.body.items as CompareItem[], 'pages/home')?.missingRefs).toEqual([
        'components/hero-a',
      ])

      const wide = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'pages/' }, { prefix: 'components/' }] })
        .expect(200)
      expect(byKey(wide.body.items as CompareItem[], 'pages/home')?.missingRefs).toEqual([])

      await fx.write('main', 'components/hero-a', { title: 'A' })
      const live = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'pages/' }] })
        .expect(200)
      expect(byKey(live.body.items as CompareItem[], 'pages/home')?.missingRefs).toEqual([])
    })

    it('narrows by locale, and never reports a locale outside the scope', async () => {
      const res = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'landing/', locales: ['de-DE'] }] })
        .expect(200)
      const items = res.body.items as CompareItem[]
      expect(items.map((item) => `${item.key}@${item.locale}`)).toEqual(['landing/hero@de-DE'])
    })

    it('writes nothing at all', async () => {
      const before = await snapshot(fx.mainId)
      const source = await snapshot(fx.stagingId)
      await fx.api.compare({ from: 'staging', scope: [{ prefix: '' }] }).expect(200)
      expect(await snapshot(fx.mainId)).toEqual(before)
      expect(await snapshot(fx.stagingId)).toEqual(source)
    })

    it('refuses what it cannot compare, field by field', async () => {
      const unknown = await fx.api.compare({ from: 'nope', scope: [{ prefix: '' }] }).expect(422)
      expect(unknown.body).toMatchObject({
        message: 'Could not compare the environments.',
        fields: { from: 'No such environment.' },
      })

      const same = await fx.api.compare({ from: 'main', scope: [{ prefix: '' }] }).expect(422)
      expect(same.body.fields).toEqual({ from: 'Choose a different environment to compare with.' })

      const cursor = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: '' }], cursor: 'not-ours' })
        .expect(422)
      expect(cursor.body.fields).toEqual({ cursor: 'Start again from the first page.' })

      const locale = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'landing/', locales: ['fr-FR'] }] })
        .expect(422)
      expect(locale.body.fields).toEqual({
        'scope.0.locales': 'This project does not have a fr-FR locale.',
      })

      const prefix = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'landing' }] })
        .expect(422)
      expect(prefix.body.fields['scope.0.prefix']).toBeDefined()

      const limit = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: '' }], limit: 0 })
        .expect(422)
      expect(limit.body.fields.limit).toBeDefined()

      const noScope = await fx.api.compare({ from: 'staging' }).expect(422)
      expect(noScope.body.fields.scope).toBeDefined()
    })

    it('needs only content:read, and refuses a key bound to the target', async () => {
      const reader = await fx.key('content:read')
      await fx.as(reader).compare({ from: 'staging', scope: [{ prefix: '' }] }).expect(200)

      const bound = await createKey(app, fx.cookie, fx.slug, {
        name: 'main only',
        scopes: ['content:read', 'content:write'],
        env: 'main',
      })
      const res = await fx
        .as(basicAuth(bound.keyId, bound.secret))
        .compare({ from: 'staging', scope: [{ prefix: '' }] })
        .expect(403)
      expect(res.body).toEqual({
        error: 'forbidden',
        message: 'This key is bound to main and cannot read staging.',
      })
    })

    it('refuses a scope past the bound, naming the environment that is over it', async () => {
      const large = await fixture()
      // The bound is a `countDocuments`, so the rows need no versions: one
      // insert of minimal rows straight into `documents` is a second's work.
      const rows = Array.from({ length: MAX_COMPARE_DOCUMENTS + 1 }, (_, index) => ({
        projectId: new Types.ObjectId(large.projectId),
        envId: new Types.ObjectId(large.stagingId),
        key: `bulk/${index}`,
        locale: 'en-US',
        type: 'json',
        createdBy: 'user:000000000000000000000000',
      }))
      await documents.insertMany(rows, { ordered: false })

      const res = await large.api.compare({ from: 'staging', scope: [{ prefix: '' }] }).expect(422)
      expect(res.body.fields).toEqual({ scope: scopeTooLarge('staging') })
      expect(scopeTooLarge('staging')).toBe(
        'This scope covers more than 20 000 documents in staging; narrow it.',
      )
      // A narrower scope on the same environment is still answered.
      await large.api.compare({ from: 'staging', scope: [{ prefix: 'landing/' }] }).expect(200)
    }, 30_000)
  })
})
```

(`versions` is read by `snapshot` here and by Task 3's assertions.)

`apps/api/test/views.e2e-spec.ts` — import `compareResponseSchema` from `../src/promotions/views.schema` and `createEnvironment, promotions` from the factory; in `beforeAll`, after the project is created: `await createEnvironment(app, owner.cookie, project.slug, { key: 'staging', name: 'Staging' })`; add a case:

```ts
  it('answers the compare route as `CompareResponse` describes', async () => {
    const compared = await promotions(app, owner.cookie, project.slug, 'main').compare({
      from: 'staging',
      scope: [{ prefix: 'docs/' }],
    })
    expect(compared.status).toBe(200)
    expectMatches(compareResponseSchema, compared.body)
  })
```

`apps/api/test/openapi.spec.ts` — `ROUTES` gains `'/api/v1/projects/{project}/envs/{env}/compare'` immediately before `'/api/v1/projects/{project}/envs/{env}/documents'` (the list is sorted by UTF-16 code units, as `normalise` sorts the document).

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- promotion-classify promotion.e2e views.e2e openapi.spec`
Expected: FAIL — the modules under `src/promotions/` do not exist; the compare route answers 404; the OpenAPI route list differs.

- [ ] **Step 3: The query side — `scopeFilter`, `headsUnder`, `countUnder`**

`apps/api/src/sync/inputs.ts` — export what the promotion inputs reuse: `export const hashSchema = …`, `export const baseHashSchema = …`, `export const scopeArray = …`, `export function fieldsOf(…)`. Nothing else changes.

`apps/api/src/sync/sync.module.ts` — `exports: [SyncQueryService]`, with the comment "`PromotionsModule` reads through the same query service, so a compare and a `quillet status` cannot disagree about which rows a scope covers."

`apps/api/src/sync/sync-query.service.ts` — add the imports `import { metadataOf, type DocumentMetadata } from '../documents/metadata'` and `import type { ListCursor } from '../documents/inputs'`, `Types` joins the `mongoose` import (`import { Types, type Model, type QueryFilter } from 'mongoose'`), and:

```ts
/** One live document's current head, with everything a compare reports about it. */
export type HeadRow = DocumentMetadata & {
  key: string
  locale: string
  type: string
  /** The keys the head's body points at — what `missingRefs` is made of. */
  refs: string[]
  version: number
  hash: string
}

/**
 * One page of heads, and where the scope continues past it.
 *
 * `frontier` is the identity of the first row *after* the page — the one the
 * query fetched and did not return — or `null` when the scope is exhausted. A
 * compare merges two of these, and can only trust the merge up to the earlier
 * frontier: a row past it on one side may have neighbours on the other side
 * the page did not reach. Taken from the raw rows rather than from `heads`,
 * so a row skipped for having no version cannot make a page look final.
 */
export type HeadsSlice = { heads: HeadRow[]; frontier: ListCursor | null }

/** Where a page of heads resumes, and how many it may hold. */
export type HeadsPage = { after: ListCursor | null; limit: number }

/** The projection every head read shares: a document row with its pointer. */
type HeadDocumentRow = DocumentMetadata & {
  key: string
  locale: string
  type: string
  refs?: string[]
  currentVersionId?: Types.ObjectId | null
}

/**
 * Every live document a scope covers: this project, this environment, not
 * deleted, and one `$or` branch per scope entry — the key range of its prefix
 * (none for `''`, which is every key) narrowed by its locales (none when
 * unnamed). A branch with neither is the whole environment, and then the `$or`
 * is dropped rather than written as a tautology Mongo would scan for.
 *
 * Exported because the compare's bound, page and summary are three questions
 * about one set of rows, and three copies of the filter would be three ways
 * for the summary to count rows the page never shows.
 */
export function scopeFilter(ctx: ContentContext, scope: SyncScope[]): QueryFilter<DocumentDocument> {
  const filter: QueryFilter<DocumentDocument> = {
    projectId: ctx.project._id,
    envId: ctx.environment._id,
    deletedAt: null,
  }
  const branches = scope.map((entry) => {
    const branch: QueryFilter<DocumentDocument> = {}
    if (entry.prefix !== '')
      branch.key = { $gte: entry.prefix, $lt: entry.prefix + ABOVE_EVERY_KEY }
    if (entry.locales) branch.locale = { $in: entry.locales }
    return branch
  })
  if (!branches.some((branch) => Object.keys(branch).length === 0)) filter.$or = branches
  return filter
}
```

`remoteUnder` gains an options parameter and uses the shared filter — its signature becomes `remoteUnder(ctx, scope, options: { locales?: string[] } = {})`, its filter block becomes:

```ts
    const filter = scopeFilter(ctx, scope)
    // A compare's summary is about the locales the project declares (§4.4); a
    // CLI's compare is about every row it could pull. Same rows, one filter.
    if (options.locales) filter.locale = { $in: options.locales }
```

and its docblock gains: "`locales` narrows to the project's catalogue when a caller asks — the compare does, a `quillet status` does not."

Add the two new reads after `remoteUnder`:

```ts
  /**
   * One page of current heads under a scope, in `(key, locale)` order, with
   * the metadata and references a compare reports.
   *
   * Two queries for a page whatever it holds — the rows in one range scan and
   * their current versions in one `$in` — as `remoteUnder` reads. The rows
   * fetched are `limit + 1`: the extra one is never returned, it is the
   * `frontier` that says whether the scope continues. Only the project's
   * locales are read (§4.4): a row in a locale the project has since removed
   * is one `resolveLocale` would refuse to write, and a row nobody can act on
   * is noise in a table.
   *
   * A row with no version — only reachable if a write failed halfway — is
   * left out of `heads`, as `remoteUnder` leaves it out, but still counts
   * towards the page it was read in, so the frontier stays honest.
   */
  async headsUnder(ctx: ContentContext, scope: SyncScope[], page: HeadsPage): Promise<HeadsSlice> {
    const clauses: QueryFilter<DocumentDocument>[] = [
      scopeFilter(ctx, scope),
      { locale: { $in: ctx.project.locales } },
    ]
    if (page.after) {
      // Strictly after the cursor: the cursor names the last row of the
      // previous page, and resuming at it would repeat it.
      clauses.push({
        $or: [
          { key: { $gt: page.after.key } },
          { key: page.after.key, locale: { $gt: page.after.locale } },
        ],
      })
    }

    const rows = await this.documents
      .find({ $and: clauses })
      .select({
        key: 1,
        locale: 1,
        type: 1,
        title: 1,
        order: 1,
        tags: 1,
        searchable: 1,
        schemaName: 1,
        refs: 1,
        currentVersionId: 1,
      })
      .sort({ key: 1, locale: 1 })
      .limit(page.limit + 1)
      .lean<HeadDocumentRow[]>()
      .exec()

    const past = rows.length > page.limit ? rows[page.limit] : null
    const within = rows.slice(0, page.limit)
    const versionIds = within
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = versionIds.length
      ? await this.versions
          .find({ _id: { $in: versionIds } })
          .select({ number: 1, contentHash: 1 })
          .lean()
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))

    const heads: HeadRow[] = []
    for (const row of within) {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      if (!version) continue
      heads.push({
        key: row.key,
        locale: row.locale,
        type: row.type,
        ...metadataOf(row),
        refs: row.refs ?? [],
        version: version.number,
        hash: version.contentHash,
      })
    }
    return { heads, frontier: past ? { key: past.key, locale: past.locale } : null }
  }

  /**
   * How many live documents a scope covers, in the project's locales.
   *
   * The compare's bound (§4.5): a `countDocuments` on the same filter the
   * page reads, so the answer is immediate and about exactly the rows a page
   * would walk.
   */
  async countUnder(ctx: ContentContext, scope: SyncScope[]): Promise<number> {
    return this.documents
      .countDocuments({ $and: [scopeFilter(ctx, scope), { locale: { $in: ctx.project.locales } }] })
      .exec()
  }
```

- [ ] **Step 4: The promotion inputs, the pure classification and the `from` handling**

Create `apps/api/src/promotions/inputs.ts`:

```ts
import { z } from 'zod'
import { FieldValidationException } from '../common/errors/field-error'
import { decodeCursor, encodeCursor, type ListCursor } from '../documents/inputs'
import { baseHashSchema, hashSchema, MAX_BATCH_ENTRIES, scopeArray } from '../sync/inputs'

/** The heading on every 422 the compare route raises. */
export const COULD_NOT_COMPARE = 'Could not compare the environments.'

/** The heading on every 422 the promote route raises. */
export const COULD_NOT_PROMOTE = 'Could not promote.'

/** The heading on every 422 the listing raises. */
export const COULD_NOT_LIST_PROMOTIONS = 'Could not list the promotions.'

/** What `from` is told when the project has no environment by that key. */
export const NO_SUCH_ENVIRONMENT = 'No such environment.'

/** What `from` is told when it names the target. */
export const SAME_ENVIRONMENT = 'Choose a different environment to compare with.'

/** What a cursor this API did not issue is told, on both routes that page. */
export const BAD_CURSOR = 'Start again from the first page.'

/** What the second entry naming a document already in the call is told. */
export const DUPLICATE_PROMOTION_ENTRY = 'This document is already in this promotion; send it once.'

/** What a promotion that lost the race every time it tried is told. */
export const PROMOTION_RACE_LOST = 'Another writer changed these documents; retry the promotion.'

/** The `base_mismatch` sentence here: the fix is a compare, not a pull. */
export const PROMOTION_BASE_MISMATCH =
  'Another writer changed these documents; compare again and retry.'

/** What the one-record route answers for an id this environment does not hold. */
export const NO_SUCH_PROMOTION = 'No such promotion.'

/**
 * How many documents a compare may cover on one side.
 *
 * The size at which a dashboard table and a summary walk stop being a page and
 * start being a migration: past it, the answer is to narrow the scope — or,
 * for a clone, which shares the bound, to create the environment empty and
 * promote it in scopes.
 */
export const MAX_COMPARE_DOCUMENTS = 20_000

/** How many rows one compare page may carry, and how many it carries unasked. */
export const MAX_COMPARE_LIMIT = 500
export const DEFAULT_COMPARE_LIMIT = 200

/** How many records one listing page may carry, and how many it carries unasked. */
export const MAX_PROMOTIONS_LIMIT = 50
export const DEFAULT_PROMOTIONS_LIMIT = 10

/** `20000` as `20 000`: a space between the thousands, as every sentence here writes a count. */
export function withThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

/** What a scope past the bound is told, naming the side that is over it. */
export const scopeTooLarge = (env: string): string =>
  `This scope covers more than ${withThousands(MAX_COMPARE_DOCUMENTS)} documents in ${env}; narrow it.`

/** What a key bound to the target is told about the source it may not read. */
export const boundKeyCannotRead = (own: string, other: string): string =>
  `This key is bound to ${own} and cannot read ${other}.`

/** What a promoted document whose schema the target lacks is told (§8.3). */
export const missingSchemaInTarget = (name: string, target: string): string =>
  `No schema "${name}" in ${target}; promote _schemas/${name} with it.`

/** What a key that is one type here and another there is told (§8.6). */
export const typeConflict = (
  targetType: string,
  target: string,
  sourceType: string,
  source: string,
): string =>
  `This document is ${targetType} in ${target} and ${sourceType} in ${source}. Delete it in ${target} first.`

/** The version message a promotion writes when the caller names none. */
export const promotedFrom = (from: string): string => `Promoted from ${from}`

/** The source environment's key, as the body names it — lowercased like every environment key. */
const environmentKey = z
  .string('Name the environment to compare with.')
  .trim()
  .toLowerCase()
  .min(1, 'Name the environment to compare with.')

export const compareSchema = z.object({
  from: environmentKey,
  scope: scopeArray.min(1, 'Name at least one folder, or "" for the whole environment.'),
  limit: z
    .number('Enter a whole number.')
    .int('Enter a whole number.')
    .min(1, `Ask for between 1 and ${MAX_COMPARE_LIMIT} rows.`)
    .max(MAX_COMPARE_LIMIT, `Ask for between 1 and ${MAX_COMPARE_LIMIT} rows.`)
    .optional()
    .default(DEFAULT_COMPARE_LIMIT),
  /** From a previous page's `nextCursor`; absent or `null` for the first page. */
  cursor: z.string().nullable().optional(),
})

/** A compare, as the body says it. Scope and cursor settled in the service. */
export type CompareInput = z.infer<typeof compareSchema>

/**
 * One entry of a promotion: a key and a locale, and what the caller last saw.
 *
 * An entry says nothing about what to do — that is read from the source. Two
 * optional claims: `baseHash` is the target head the caller last saw, with the
 * three states `sync/bulk` gives it; `sourceHash` is the source head the caller
 * compared, for a caller that must copy exactly what it compared (§8.7).
 */
const promoteEntrySchema = z.object({
  key: z.string('Name the document.'),
  locale: z.string().optional(),
  baseHash: baseHashSchema,
  sourceHash: hashSchema.optional(),
})

export const promoteSchema = z.object({
  from: environmentKey,
  scope: scopeArray.min(1, 'Name at least one folder, or leave the scope out.').optional(),
  entries: z
    .array(promoteEntrySchema, 'Name the documents to promote.')
    .min(1, 'Name at least one document.')
    .max(MAX_BATCH_ENTRIES, `Send at most ${MAX_BATCH_ENTRIES} entries in one call.`),
  publish: z.boolean('Choose yes or no.').optional().default(false),
  message: z.string().trim().max(500, 'Use at most 500 characters.').optional(),
})

/** A promotion, as the body says it. */
export type PromoteInput = z.infer<typeof promoteSchema>

export const promotionsQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((value) =>
      value === undefined || value === '' ? DEFAULT_PROMOTIONS_LIMIT : Number(value),
    )
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_PROMOTIONS_LIMIT,
      `Ask for between 1 and ${MAX_PROMOTIONS_LIMIT} promotions.`,
    )
    .meta({
      description: `How many records to return: 1 to ${MAX_PROMOTIONS_LIMIT}. Defaults to ${DEFAULT_PROMOTIONS_LIMIT}.`,
    }),
  cursor: z
    .string()
    .optional()
    .meta({ description: 'The `nextCursor` of the previous page. Opaque.' }),
})

/** The compare cursor is the listing cursor's encoding: a key and a locale. */
export const encodeCompareCursor = encodeCursor

/**
 * The inverse, with the compare's own sentence.
 *
 * The same encoding `GET /documents` pages with, and the same refusal of
 * anything this API did not hand out — re-worded, because the person reading
 * it is looking at a report rather than a listing, and "start again" is what
 * a report that has lost its place has to do.
 */
export function decodeCompareCursor(raw: string | null | undefined): ListCursor | null {
  if (raw === null || raw === undefined || raw === '') return null
  try {
    return decodeCursor(raw, COULD_NOT_COMPARE)
  } catch (err) {
    if (!(err instanceof FieldValidationException)) throw err
    throw new FieldValidationException({ cursor: BAD_CURSOR }, COULD_NOT_COMPARE)
  }
}

/** The one spelling a promotion record id has on the wire: 24 lowercase hex characters. */
const RECORD_ID = /^[0-9a-f]{24}$/

/** The listing's keyset: the last record's id, base64url for the query string. */
export function encodePromotionCursor(id: { toHexString(): string }): string {
  return Buffer.from(id.toHexString()).toString('base64url')
}

/** The inverse, refusing anything this API did not hand out. */
export function decodePromotionCursor(raw: string | undefined): string | null {
  if (raw === undefined || raw === '') return null
  const decoded = Buffer.from(raw, 'base64url').toString('utf8')
  if (RECORD_ID.test(decoded)) return decoded
  throw new FieldValidationException({ cursor: BAD_CURSOR }, COULD_NOT_LIST_PROMOTIONS)
}

/** Whether a path segment could be a record id at all; anything else is a 404 without a read. */
export function isRecordId(raw: string): boolean {
  return RECORD_ID.test(raw)
}
```

Create `apps/api/src/promotions/classify.ts`:

```ts
import { underAnyPrefix, type SyncScope } from '../sync/inputs'
import type { HeadRow, HeadsSlice } from '../sync/sync-query.service'

/** The complete set of answers a compare can give for one key and locale. */
export const COMPARE_STATUSES = ['added', 'changed', 'removed', 'unchanged'] as const

export type CompareStatus = (typeof COMPARE_STATUSES)[number]

/** One key and locale, with whichever heads the two sides hold for it. */
export type HeadPair = {
  key: string
  locale: string
  source: HeadRow | null
  target: HeadRow | null
}

/**
 * The table in §4.3, and nothing else.
 *
 * "Present" is the current head on both sides — a draft on the source is what
 * a promotion would copy, and a draft on the target is what it would overwrite
 * — and the hash is `contentHash`, canonical over the body, so two
 * environments holding the same body under different key orders compare
 * `unchanged`. Pure and dependency-free for the reason `sync/classify.ts` is:
 * it is the one rule that decides what a promotion overwrites.
 */
export function compareStatus(
  source: Pick<HeadRow, 'hash'> | null,
  target: Pick<HeadRow, 'hash'> | null,
): CompareStatus {
  if (source && !target) return 'added'
  if (!source && target) return 'removed'
  if (source && target) return source.hash === target.hash ? 'unchanged' : 'changed'
  throw new Error('compareStatus: nothing to compare — neither side holds the document')
}

/**
 * The keys a source head references that a promotion of it alone would leave
 * dangling: neither live in the target nor under any prefix of the scope.
 *
 * Under any prefix in *any* locale, because a reference carries no locale of
 * its own (§4.1): a component the scope covers in `en` is one the promotion
 * can carry, whichever locale the page is in.
 */
export function missingRefsOf(
  refs: string[],
  liveInTarget: Set<string>,
  scope: SyncScope[],
): string[] {
  return refs.filter((key) => !liveInTarget.has(key) && !underAnyPrefix(scope, key))
}

/** `(key, locale)` order: the order both sides were read in. */
function compareIdentity(
  a: { key: string; locale: string },
  b: { key: string; locale: string },
): number {
  if (a.key !== b.key) return a.key < b.key ? -1 : 1
  if (a.locale !== b.locale) return a.locale < b.locale ? -1 : 1
  return 0
}

/**
 * One page of the report out of one page from each side.
 *
 * The two slices are merged in `(key, locale)` order and rows with the same
 * identity are paired. The merge can only be trusted up to the *earlier* of
 * the two frontiers: a row past it on one side may have neighbours on the
 * other side that its page did not reach, so everything from there on is
 * left for the next page. Below the earlier frontier the merge is complete —
 * the side that owns it returned every row it holds up to there, and the
 * other side returned every row it holds up to its own, later, frontier.
 *
 * `more` is true when a frontier exists at all (the frontier row itself is
 * unreported) or when the complete rows overflow the limit.
 */
export function mergePage(
  source: HeadsSlice,
  target: HeadsSlice,
  limit: number,
): { page: HeadPair[]; more: boolean } {
  const merged: HeadPair[] = []
  let s = 0
  let t = 0
  while (s < source.heads.length || t < target.heads.length) {
    const a = source.heads[s]
    const b = target.heads[t]
    const order = a && b ? compareIdentity(a, b) : a ? -1 : 1
    if (order === 0 && a && b) {
      merged.push({ key: a.key, locale: a.locale, source: a, target: b })
      s++
      t++
    } else if (order < 0 && a) {
      merged.push({ key: a.key, locale: a.locale, source: a, target: null })
      s++
    } else if (b) {
      merged.push({ key: b.key, locale: b.locale, source: null, target: b })
      t++
    }
  }

  const frontiers = [source.frontier, target.frontier].filter(
    (frontier): frontier is NonNullable<typeof frontier> => frontier !== null,
  )
  const cut = frontiers.length
    ? frontiers.reduce((earliest, next) => (compareIdentity(next, earliest) < 0 ? next : earliest))
    : null
  const complete = cut ? merged.filter((pair) => compareIdentity(pair, cut) < 0) : merged
  return { page: complete.slice(0, limit), more: cut !== null || complete.length > limit }
}
```

Create `apps/api/src/promotions/source.ts`:

```ts
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { FieldValidationException } from '../common/errors/field-error'
import type { ContentContext } from '../documents/context'
import { EnvironmentsService } from '../environments/environments.service'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import { boundKeyCannotRead, NO_SUCH_ENVIRONMENT, SAME_ENVIRONMENT } from './inputs'

/**
 * The same request, addressed to another environment of the same project.
 *
 * How the source is read: the guards resolved the *target* into `ctx`, and
 * every read of the source goes through a context that differs in exactly one
 * field. Nothing that writes is ever handed one of these — that is the whole
 * of §10's "the source is read, never written", and it is checkable by
 * searching for the calls.
 */
export function withEnvironment(
  ctx: ContentContext,
  environment: EnvironmentDocument,
): ContentContext {
  return { ...ctx, environment }
}

/**
 * The environment `from` names, or the refusal that says why not.
 *
 * A body field rather than a path segment, so an unknown source is a field
 * error the form can place rather than a 404 about the route. Three answers
 * before anything is read: a key bound to one environment may not read
 * another — `EnvironmentParamGuard` has already refused it on any target but
 * its own, so any bound key reaching here is bound to the target and is
 * refused for the source with the sentence that names both (§10); a key the
 * project has no environment for is a 422 on `from`; the target itself is a
 * 422 on `from` too, because comparing an environment with itself is a report
 * of nothing.
 */
export async function resolveSource(
  environments: EnvironmentsService,
  ctx: ContentContext,
  from: string,
  message: string,
): Promise<EnvironmentDocument> {
  const actor = ctx.actor
  if (actor.kind === 'key' && actor.envId !== null) {
    throw new ForbiddenException(boundKeyCannotRead(ctx.environment.key, from))
  }
  let source: EnvironmentDocument
  try {
    source = await environments.byKey(ctx.project._id.toString(), from)
  } catch (err) {
    if (err instanceof NotFoundException) {
      throw new FieldValidationException({ from: NO_SUCH_ENVIRONMENT }, message)
    }
    throw err
  }
  if (source._id.equals(ctx.environment._id)) {
    throw new FieldValidationException({ from: SAME_ENVIRONMENT }, message)
  }
  return source
}
```

- [ ] **Step 5: The views**

Create `apps/api/src/promotions/views.ts`:

```ts
import type { Types } from 'mongoose'
import type { BulkStatus } from '../sync/classify'
import type { SyncScope } from '../sync/inputs'
import type { CompareStatus } from './classify'
import type {
  Promotion,
  PromotionCounts,
  PromotionEntry,
  PromotionKind,
} from './schemas/promotion.schema'

/** One row of a compare: how one key and locale stands between the two environments. */
export type CompareItem = {
  key: string
  locale: string
  status: CompareStatus
  /** The source document's type, or the target's for a `removed` entry. */
  type: string
  /** The target's type, or `null` when it has none. Differs from `type` only for a pair a promotion refuses. */
  targetType: string | null
  /** The source's title (the target's for `removed`), so a table can show a name beside the key. */
  title: string | null
  sourceVersion: number | null
  sourceHash: string | null
  targetVersion: number | null
  /** What a promotion sends back as `baseHash`. */
  targetHash: string | null
  /** True when the bodies hash the same but the metadata does not. */
  metadataDiffers: boolean
  /** Keys the source head references that are neither live in the target nor under the scope. */
  missingRefs: string[]
}

/** The counts over the whole scope, on the first page only. */
export type CompareSummary = { added: number; changed: number; removed: number; unchanged: number }

/** What `POST …/compare` answers. */
export type CompareResponse = {
  from: string
  to: string
  summary: CompareSummary | null
  items: CompareItem[]
  nextCursor: string | null
}

/** Whether, and how, a `publish: true` promotion made one entry live. */
export const PROMOTE_PUBLISH_STATUSES = ['published', 'unchanged'] as const

export type PromotePublishStatus = (typeof PROMOTE_PUBLISH_STATUSES)[number]

/** What a promotion did to one entry. */
export type PromoteResult = {
  key: string
  locale: string
  status: BulkStatus
  /** The version the target holds now; `null` after a deletion. */
  version: number | null
  /** `null` when `publish` was false, and always on a deletion. */
  publishStatus: PromotePublishStatus | null
}

/** What `POST …/promote` answers. */
export type PromoteResponse = {
  /** The record's id, for `GET …/promotions/{id}`. */
  promotion: string
  results: PromoteResult[]
}

/** One record as the listing shows it: everything but `entries`. */
export type PromotionSummaryView = {
  id: string
  kind: PromotionKind
  from: string
  to: string
  actor: string
  at: Date
  scope: SyncScope[] | null
  publish: boolean
  message: string
  counts: PromotionCounts
}

/** One record in full. */
export type PromotionView = PromotionSummaryView & { entries: PromotionEntry[] }

/** One page of records, newest first, and where to resume. */
export type PromotionPage = { items: PromotionSummaryView[]; nextCursor: string | null }

/** A record as a lean read hands it back. */
export type PromotionRow = Promotion & { _id: Types.ObjectId }

/** Field by field, so no internal id can reach a response — the environment ids stay behind. */
export function toPromotionSummaryView(row: PromotionRow): PromotionSummaryView {
  return {
    id: row._id.toString(),
    kind: row.kind,
    from: row.fromKey,
    to: row.toKey,
    actor: row.actor,
    at: row.at,
    scope: row.scope ?? null,
    publish: row.publish,
    message: row.message,
    counts: {
      created: row.counts.created,
      updated: row.counts.updated,
      unchanged: row.counts.unchanged,
      deleted: row.counts.deleted,
      notFound: row.counts.notFound,
      published: row.counts.published,
    },
  }
}

export function toPromotionView(row: PromotionRow): PromotionView {
  return {
    ...toPromotionSummaryView(row),
    entries: (row.entries ?? []).map((entry) => ({
      key: entry.key,
      locale: entry.locale,
      status: entry.status,
      version: entry.version,
      published: entry.published,
    })),
  }
}
```

Create `apps/api/src/promotions/views.schema.ts`:

```ts
import { z } from 'zod'
import { DOCUMENT_TYPES } from '../documents/folder-settings'
import { isoDateTime } from '../openapi/wire'
import { BULK_STATUSES } from '../sync/classify'
import { COMPARE_STATUSES } from './classify'
import { PROMOTION_KINDS } from './schemas/promotion.schema'
import { PROMOTE_PUBLISH_STATUSES } from './views'

/** `CompareItem`: one key and locale between two environments. */
export const compareItemSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    status: z.enum(COMPARE_STATUSES),
    /** The source’s type, or the target’s for a `removed` row. */
    type: z.enum(DOCUMENT_TYPES),
    /** The target’s type; null when it holds nothing. A pair whose types differ cannot be promoted. */
    targetType: z.enum(DOCUMENT_TYPES).nullable(),
    title: z.string().nullable(),
    sourceVersion: z.number().nullable(),
    sourceHash: z.string().nullable(),
    targetVersion: z.number().nullable(),
    /** Send this back as `baseHash` to promote against exactly this head. */
    targetHash: z.string().nullable(),
    /** True when the bodies hash the same but title, order, tags, searchable or schema differ. */
    metadataDiffers: z.boolean(),
    /** Keys the source head references that are neither live in the target nor under the scope. */
    missingRefs: z.array(z.string()),
  })
  .meta({
    description:
      'One key and locale, and how it stands between the source and the target: ' +
      '`added` (source only), `changed` (both, bodies differ), `unchanged` (both, same ' +
      'body — `metadataDiffers` says whether the metadata does) or `removed` (target only). ' +
      'Both heads are the *current* drafts; what either side has published is not the question.',
  })

/** `CompareSummary`: the counts over the whole scope. */
export const compareSummarySchema = z
  .strictObject({
    added: z.number(),
    changed: z.number(),
    removed: z.number(),
    unchanged: z.number(),
  })
  .meta({ description: 'How many rows of each status the whole scope holds, not just this page.' })

/** What `POST …/compare` answers. */
export const compareResponseSchema = z
  .strictObject({
    from: z.string(),
    to: z.string(),
    /** Present on the first page only; null on every later one. */
    summary: compareSummarySchema.nullable(),
    items: z.array(compareItemSchema),
    /** Opaque, and null when this page was the last one. */
    nextCursor: z.string().nullable(),
  })
  .meta({
    description:
      'One page of the report, sorted by key then locale so it reads as a tree. The ' +
      'summary costs a walk of both sides and is answered once, on the first page.',
  })

/** `PromoteResult`: what a promotion did to one entry. */
export const promoteResultSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    status: z.enum(BULK_STATUSES),
    /** The version the target holds now; null after a deletion. */
    version: z.number().nullable(),
    /** null when `publish` was false, and always on a deletion. */
    publishStatus: z.enum(PROMOTE_PUBLISH_STATUSES).nullable(),
  })
  .meta({
    description:
      'What the promotion did to one entry. `created` for a key the target had no live ' +
      'document at, `updated` for a version appended, a deleted key revived, or metadata ' +
      'alone moved, `unchanged` for the same body and the same metadata, `deleted` and ' +
      '`not-found` for an entry the source no longer holds.',
  })

/** What `POST …/promote` answers. */
export const promoteResponseSchema = z
  .strictObject({
    /** The record’s id, for `GET …/promotions/{id}`. */
    promotion: z.string(),
    results: z.array(promoteResultSchema),
  })
  .meta({ description: 'The promotion, entry by entry, in request order, and the record it left.' })

/** A scope as a record stores it: the compare scope the call was made under. */
const promotionScopeSchema = z.array(
  z.strictObject({ prefix: z.string(), locales: z.array(z.string()).optional() }),
)

/** `PromotionCounts`: the totals a listing shows without reading `entries`. */
const promotionCountsSchema = z.strictObject({
  created: z.number(),
  updated: z.number(),
  unchanged: z.number(),
  deleted: z.number(),
  notFound: z.number(),
  /** How many entries the call made live; 0 when `publish` was false. */
  published: z.number(),
})

/** `PromotionSummaryView`: one record without its entries. */
export const promotionSummaryViewSchema = z
  .strictObject({
    id: z.string(),
    kind: z.enum(PROMOTION_KINDS),
    /** The environment keys as strings, so a record still reads once an environment is gone. */
    from: z.string(),
    to: z.string(),
    /** `user:<userId>` or `key:<keyId>`. */
    actor: z.string(),
    /** The transaction’s instant; every version a `publish: true` promotion made live carries it as `publishedAt`. */
    at: isoDateTime,
    scope: promotionScopeSchema.nullable(),
    publish: z.boolean(),
    message: z.string(),
    counts: promotionCountsSchema,
  })
  .meta({
    description:
      'One promotion or clone that committed. Refused calls leave no record. A clone’s ' +
      '`counts.created` is how many documents it wrote.',
  })

/** `PromotionEntry`: one entry of the request, and what became of it. */
export const promotionEntrySchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    status: z.enum(BULK_STATUSES),
    version: z.number().nullable(),
    published: z.boolean(),
  })
  .meta({ description: 'One entry of a promotion, in request order.' })

/** `PromotionView`: one record in full. */
export const promotionViewSchema = promotionSummaryViewSchema
  .extend({
    /** At most 500; empty for a clone. */
    entries: z.array(promotionEntrySchema),
  })
  .meta({ description: 'One record with its entries. A clone’s `entries` is empty.' })

/** `PromotionPage`: one page of records into an environment, newest first. */
export const promotionPageSchema = z
  .strictObject({
    items: z.array(promotionSummaryViewSchema),
    /** Opaque, and null when this page was the last one. */
    nextCursor: z.string().nullable(),
  })
  .meta({ description: 'The promotions into one environment, newest first.' })
```

`apps/api/src/openapi/components.ts` — import the nine from `../promotions/views.schema` and add to `RESPONSE_VIEWS`, each in alphabetical position: `CompareItem: compareItemSchema`, `CompareResponse: compareResponseSchema`, `CompareSummary: compareSummarySchema`, `PromoteResponse: promoteResponseSchema`, `PromoteResult: promoteResultSchema`, `PromotionEntry: promotionEntrySchema`, `PromotionPage: promotionPageSchema`, `PromotionSummaryView: promotionSummaryViewSchema`, `PromotionView: promotionViewSchema`. (All nine registered now, so later tasks' routes only add operations; the components are stable from here.)

`apps/api/src/openapi/tags.ts` — after the `sync` entry:

```ts
  {
    name: 'promotions',
    description: 'Comparing one environment with another, and promoting content between them.',
  },
```

- [ ] **Step 6: The service, the controller and the module**

Create `apps/api/src/promotions/compare.service.ts`:

```ts
import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import type { ContentContext } from '../documents/context'
import { identityOf } from '../documents/key.util'
import { sameMetadata } from '../documents/metadata'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { EnvironmentsService } from '../environments/environments.service'
import { parseScope, type SyncScope } from '../sync/inputs'
import { SyncQueryService } from '../sync/sync-query.service'
import { compareStatus, mergePage, missingRefsOf, type HeadPair } from './classify'
import {
  COULD_NOT_COMPARE,
  decodeCompareCursor,
  encodeCompareCursor,
  MAX_COMPARE_DOCUMENTS,
  scopeTooLarge,
  type CompareInput,
} from './inputs'
import { resolveSource, withEnvironment } from './source'
import type { CompareItem, CompareResponse, CompareSummary } from './views'

/**
 * A read-only report of how one environment's content stands against
 * another's, folder by folder and locale by locale, in the vocabulary the
 * CLI's `sync/diff` already uses.
 *
 * It changes nothing, needs only `content:read`, and running it twice answers
 * the same report: it is what the dashboard shows and what a promotion is
 * later measured against. The scope is the statement of what the source
 * manages (§2) — "absent in the source" is `removed` only inside it.
 */
@Injectable()
export class CompareService {
  constructor(
    private readonly queries: SyncQueryService,
    private readonly environments: EnvironmentsService,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
  ) {}

  /**
   * One page of the report, and — on the first page — the counts over the
   * whole scope.
   *
   * A page is two range scans (one per environment) and two `$in`s on
   * versions, merged in key order; the summary is `remoteUnder` run once per
   * side. Paying the summary once per compare is right; paying it per page
   * would make draining a report cost the report's size squared.
   */
  async compare(ctx: ContentContext, input: CompareInput): Promise<CompareResponse> {
    const scope = parseScope(ctx.project, input.scope, COULD_NOT_COMPARE)
    const after = decodeCompareCursor(input.cursor)
    const source = await resolveSource(this.environments, ctx, input.from, COULD_NOT_COMPARE)
    const sourceCtx = withEnvironment(ctx, source)
    await this.assertWithinBound(sourceCtx, scope)
    await this.assertWithinBound(ctx, scope)

    const [sourceSlice, targetSlice] = await Promise.all([
      this.queries.headsUnder(sourceCtx, scope, { after, limit: input.limit }),
      this.queries.headsUnder(ctx, scope, { after, limit: input.limit }),
    ])
    const { page, more } = mergePage(sourceSlice, targetSlice, input.limit)

    // One query for every reference on the page, in the target: the keys the
    // dashboard turns into "Add to scope" are the ones that are neither live
    // there nor covered here.
    const referenced = new Set<string>()
    for (const pair of page) for (const key of pair.source?.refs ?? []) referenced.add(key)
    const liveInTarget = await this.liveKeys(ctx, [...referenced])

    const items = page.map((pair) => toCompareItem(pair, scope, liveInTarget))
    const last = page[page.length - 1]
    return {
      from: source.key,
      to: ctx.environment.key,
      summary: after === null ? await this.summary(sourceCtx, ctx, scope) : null,
      items,
      nextCursor: more && last ? encodeCompareCursor({ key: last.key, locale: last.locale }) : null,
    }
  }

  /**
   * Refuses a scope past the bound before either side is walked.
   *
   * A `countDocuments` per side, so the answer is immediate and about the
   * environment that is over it — the sentence names it, because narrowing is
   * something the person does knowing which side is large.
   */
  private async assertWithinBound(ctx: ContentContext, scope: SyncScope[]): Promise<void> {
    if ((await this.queries.countUnder(ctx, scope)) <= MAX_COMPARE_DOCUMENTS) return
    throw new FieldValidationException(
      { scope: scopeTooLarge(ctx.environment.key) },
      COULD_NOT_COMPARE,
    )
  }

  /** The counts over the whole scope, from the hash-only projection both sides share. */
  private async summary(
    sourceCtx: ContentContext,
    targetCtx: ContentContext,
    scope: SyncScope[],
  ): Promise<CompareSummary> {
    const locales = targetCtx.project.locales
    const [source, target] = await Promise.all([
      this.queries.remoteUnder(sourceCtx, scope, { locales }),
      this.queries.remoteUnder(targetCtx, scope, { locales }),
    ])
    const targetByIdentity = new Map(
      target.map((entry) => [identityOf(entry.key, entry.locale), entry] as const),
    )
    const counts: CompareSummary = { added: 0, changed: 0, removed: 0, unchanged: 0 }
    for (const entry of source) {
      const identity = identityOf(entry.key, entry.locale)
      const found = targetByIdentity.get(identity) ?? null
      counts[compareStatus(entry, found)]++
      targetByIdentity.delete(identity)
    }
    // Whatever is left on the target side, the source does not hold.
    counts.removed += targetByIdentity.size
    return counts
  }

  /** Which of `keys` are live in the target — one `distinct` for the whole page. */
  private async liveKeys(ctx: ContentContext, keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set()
    const live = await this.documents.distinct('key', {
      projectId: ctx.project._id,
      envId: ctx.environment._id,
      deletedAt: null,
      key: { $in: keys },
    })
    return new Set(live)
  }
}

/** One row of the report out of one pair of heads. */
function toCompareItem(pair: HeadPair, scope: SyncScope[], liveInTarget: Set<string>): CompareItem {
  const { source, target } = pair
  // `compareStatus` needs at least one side; `mergePage` never pairs two nulls.
  const head = source ?? target
  if (!head) throw new Error('toCompareItem: a pair with neither side')
  return {
    key: pair.key,
    locale: pair.locale,
    status: compareStatus(source, target),
    type: head.type,
    targetType: target?.type ?? null,
    title: head.title,
    sourceVersion: source?.version ?? null,
    sourceHash: source?.hash ?? null,
    targetVersion: target?.version ?? null,
    targetHash: target?.hash ?? null,
    // The body hash decides the status; this is the one thing it cannot see,
    // and it is only a question when the bodies agree.
    metadataDiffers:
      source !== null && target !== null && source.hash === target.hash
        ? !sameMetadata(source, target)
        : false,
    // Empty for a `removed` entry and for anything that is not a json document:
    // `refs[]` is empty for those already, and `missingRefsOf` keeps it so.
    missingRefs:
      source && source.type === 'json' ? missingRefsOf(source.refs, liveInTarget, scope) : [],
  }
}
```

Create `apps/api/src/promotions/promotions.controller.ts` (the compare route now; Tasks 3 and 5 add the other three):

```ts
import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import type { ZodType } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { contextOf } from '../documents/context'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { CompareService } from './compare.service'
import { compareSchema, COULD_NOT_COMPARE } from './inputs'
import type { CompareResponse } from './views'

/**
 * Comparing one environment with another, and promoting content between them.
 *
 * Addressed to the *target*: `{env}` is the environment the report is about and
 * the one a promotion writes into, and the source is a body field. This way
 * round the route sits where the promotion's does and the existing guards
 * apply unchanged — `EnvironmentParamGuard` resolves the target, and a key
 * bound to another environment is already refused on it.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard)
@ApiResource('promotions')
export class PromotionsController {
  constructor(private readonly comparing: CompareService) {}

  @Post('compare')
  // 200 rather than Nest's default 201: nothing was created, and nothing could
  // have been — this route only reads.
  @HttpCode(200)
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'promotions.compare',
    summary: 'Compare an environment with another',
    description:
      '`{env}` is the target — the environment the report is about, and the one a ' +
      'promotion later writes into; `from` names the source. Under a `scope` of folders, ' +
      'each optionally narrowed to some locales, every key and locale either side holds ' +
      'as a live document is answered with `added`, `changed`, `removed` or `unchanged`, ' +
      'decided on the *current* heads by content hash — so the same body in a different ' +
      'key order is `unchanged`, and what either side has published is not the question. ' +
      'Folder `_index` documents and `_schemas/` documents are included under a scope ' +
      'that covers them; assets are project-wide and have no environment to differ ' +
      'between. Sorted by key then locale and paged with an opaque `cursor`; `summary` ' +
      'counts the whole scope and is present on the first page only. A scope covering ' +
      'more than 20 000 documents on either side is refused with 422 on `scope`. ' +
      'Read-only, so it needs only `content:read`. A key bound to the target may not ' +
      'read the source and is refused with 403 before anything is read.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: compareSchema,
    status: 200,
    response: view('CompareResponse'),
    responseDescription: 'One page of the report, and the summary on the first page.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async compare(@Req() req: Request, @Body() body: unknown): Promise<CompareResponse> {
    return this.comparing.compare(contextOf(req), parse(compareSchema, body, COULD_NOT_COMPARE))
  }
}

/** The body as the schema says it is, or a 422 under the route's heading. */
export function parse<T>(schema: ZodType<T>, body: unknown, message: string): T {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new FieldValidationException(zodToFields(parsed.error), message)
  return parsed.data
}
```

`apps/api/src/promotions/promotions.module.ts` becomes:

```ts
import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AuthModule } from '../auth/auth.module'
import { DocumentsModule } from '../documents/documents.module'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { SyncModule } from '../sync/sync.module'
import { CompareService } from './compare.service'
import { PromotionsController } from './promotions.controller'
import { Promotion, PromotionSchema, type PromotionDocument } from './schemas/promotion.schema'

/**
 * Comparing environments and promoting content between them.
 *
 * A module of its own for the reason `SyncModule` is one: a separate consumer
 * with a separate audience, importing the content core and exporting nothing
 * back — `DocumentsModule` has no idea a promotion exists, and the write
 * ordering it owns is reused here as a primitive rather than copied.
 * `SyncModule` is imported for its query service, so a compare and a `quillet
 * status` cannot disagree about which rows a scope covers.
 *
 * `AuthModule` and `KeysModule` are here because Nest resolves a guard's
 * dependencies in the module that declares the controller, and `ActorGuard` is
 * built from both halves. `EnvironmentParamGuard` is a provider rather than an
 * import because `DocumentsModule` keeps it to itself.
 */
@Module({
  imports: [
    AuthModule,
    KeysModule,
    ProjectsModule,
    DocumentsModule,
    SyncModule,
    MongooseModule.forFeature([{ name: Promotion.name, schema: PromotionSchema }]),
  ],
  controllers: [PromotionsController],
  providers: [CompareService, EnvironmentParamGuard],
  exports: [MongooseModule],
})
export class PromotionsModule implements OnApplicationBootstrap {
  constructor(@InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>) {}

  async onApplicationBootstrap() {
    // Neither index is a constraint, but building them before the first
    // listing is what keeps `autoIndex: false` in production honest: the
    // migrate job builds them there, and a test boot builds them here.
    await this.promotions.init()
  }
}
```

- [ ] **Step 7: Regenerate the contract, run the tests, lint**

Run: `npm run openapi && npm test -w apps/api -- promotion-classify promotion.e2e views.e2e openapi.spec sync.e2e` then `npm test -w apps/api && npm run lint`.
Expected: PASS everywhere; `openapi.json` now carries `POST /api/v1/projects/{project}/envs/{env}/compare`, the `promotions` tag and the nine components. Confirm in the generated request body that `limit` is `"type": "integer"` (it is a JSON number in the body, and `z.number().int()` emits `integer`) and that `summary` is `nullable` — the dashboard drains pages on exactly those two facts.

- [ ] **Step 8: Commit**

```bash
git add apps/api/src apps/api/test openapi.json
git commit -m "feat(api): compare one environment with another

POST …/envs/{env}/compare answers, under a sync/diff scope, how every key
and locale stands between a source and the target: a status decided on the
current heads by content hash, both heads, whether the metadata differs, the
target's type, and the references a promotion of the row alone would leave
dangling. Keyset paged, with the whole-scope summary on the first page and a
20 000-document bound per side. Read-only, content:read, and refused to a key
bound to the target before anything is read."
```

---

### Task 3: Promote — `POST …/envs/{env}/promote`

**Files:**
- Create: `apps/api/src/promotions/promote.service.ts`
- Modify: `apps/api/src/promotions/promotions.controller.ts`, `apps/api/src/promotions/promotions.module.ts`, `apps/api/test/promotion.e2e-spec.ts` (fixture + a `promote` block), `apps/api/test/promotion-classify.spec.ts`, `apps/api/test/views.e2e-spec.ts`, `apps/api/test/openapi.spec.ts`
- Regenerate: `openapi.json`

**Interfaces:**
- Produces: `PromoteService.promote(ctx, input: PromoteInput): Promise<PromoteResponse>`; `orderWrites(writes, defaultLocale): { indexes; schemaDocuments; rest }` and `countsOf(results): PromotionCounts` (pure, exported from `promote.service.ts`); the `promotions.promote` operation; test fixture `Fixture.delivery(): Promise<DeliveryClient>`.
- Consumes: `prepareWrite`, `DocumentsService.{writeInSession, removeInSession, assertDeletableAll, currentBases, staleBases}`, `WriteOutcome.metadataChanged`, `UpsertInput.origin`, `PublishingService.publishInSession`, `PublishedBatch`, `announceBatch`, `BatchForbiddenException`, `BaseMismatchException(conflicts, message)`, `Promotion` model (Task 1); `resolveSource`, `withEnvironment`, `promoteSchema`, the sentences, `parse` (Task 2); `checkMayWriteAll`, `FoldersService.effectiveSettingsFor(…, session)`, `FOLDER_DEFAULTS`, `isLostRace`, `MAX_ATTEMPTS`, `WriteConflictException`, `collectFields`, `reindexed`, `fieldsOf`, `inScope`, `underAnyPrefix`, `OUTSIDE_PREFIXES`, `OUTSIDE_LOCALES`, `parseScope`, `noSuchSchema`, `isSchemaKey`, `newSchemaBatchCache`, `actorRef`, `PUBLISH_CHANGED`, `SCHEMA_CHANGED`.

- [ ] **Step 1: Write the failing tests**

`apps/api/test/promotion-classify.spec.ts` — add the imports `import { parseKey } from '../src/documents/key.util'` and `import { countsOf, orderWrites } from '../src/promotions/promote.service'`, and:

```ts
describe('orderWrites', () => {
  const write = (key: string, locale: string) => ({ parsed: parseKey(key), locale })

  it('hoists folder settings, then schemas, then the rest — default locale first in each', () => {
    const ordered = orderWrites(
      [
        write('landing/hero', 'de-DE'),
        write('_schemas/hero', 'en-US'),
        write('landing/_index', 'de-DE'),
        write('landing/hero', 'en-US'),
        write('landing/_index', 'en-US'),
        write('_schemas/_index', 'en-US'),
      ],
      'en-US',
    )
    const keys = (group: { parsed: { key: string }; locale: string }[]) =>
      group.map((entry) => `${entry.parsed.key}@${entry.locale}`)
    expect(keys(ordered.indexes)).toEqual(['landing/_index@en-US', '_schemas/_index@en-US', 'landing/_index@de-DE'])
    expect(keys(ordered.schemaDocuments)).toEqual(['_schemas/hero@en-US'])
    expect(keys(ordered.rest)).toEqual(['landing/hero@en-US', 'landing/hero@de-DE'])
  })
})

describe('countsOf', () => {
  it('totals the statuses, and counts what went live', () => {
    expect(
      countsOf([
        { key: 'a', locale: 'en-US', status: 'created', version: 1, publishStatus: 'published' },
        { key: 'b', locale: 'en-US', status: 'updated', version: 4, publishStatus: 'published' },
        { key: 'c', locale: 'en-US', status: 'unchanged', version: 2, publishStatus: 'unchanged' },
        { key: 'd', locale: 'en-US', status: 'deleted', version: null, publishStatus: null },
        { key: 'e', locale: 'en-US', status: 'not-found', version: null, publishStatus: null },
      ]),
    ).toEqual({ created: 1, updated: 1, unchanged: 1, deleted: 1, notFound: 1, published: 2 })
  })
})
```

`apps/api/test/promotion.e2e-spec.ts` — the fixture gains a delivery client (add `delivery, type DeliveryClient` to the factory import, and `delivery: () => Promise<DeliveryClient>` to the `Fixture` type with the docblock "A delivery key bound to `main`, minted on first use, for reading what a promotion made live."):

```ts
      delivery: async () => {
        const minted = await createKey(app, cookie, project.slug, {
          name: 'Site',
          kind: 'delivery',
          scopes: ['content:read'],
          env: 'main',
        })
        return delivery(app, project.slug, 'main', basicAuth(minted.keyId, minted.secret))
      },
```

Add to the imports: `EventEmitter2` from `@nestjs/event-emitter`, `PUBLISH_CHANGED, type PublishChangedEvent` from `../src/documents/publishing.events`, `Promotion, type PromotionDocument` from `../src/promotions/schemas/promotion.schema`, `MAX_BATCH_ENTRIES` from `../src/sync/inputs`. Add a `let records: Model<PromotionDocument>` beside `versions`, set in `beforeAll` with `app.get<Model<PromotionDocument>>(getModelToken(Promotion.name))`. Then the block, after `describe('compare', …)`:

```ts
  /** One entry of a promote response. */
  type PromoteResult = {
    key: string
    locale: string
    status: string
    version: number | null
    publishStatus: string | null
  }

  describe('promote', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('creates, updates, leaves alone, deletes and reports not-found in one call, in request order', async () => {
      await fx.write('main', 'landing/hero', { v: 1 })
      const heroStaging = await fx.write('staging', 'landing/hero', { v: 2 })
      await fx.write('staging', 'landing/cta', { v: 1 })
      await fx.write('main', 'landing/same', { v: 1 })
      await fx.write('staging', 'landing/same', { v: 1 })
      await fx.write('main', 'landing/old', { v: 1 })
      const source = await snapshot(fx.stagingId)

      const res = await fx.api
        .promote({
          from: 'staging',
          entries: [
            { key: 'landing/hero', locale: 'en-US' },
            { key: 'landing/cta' },
            { key: 'landing/same' },
            { key: 'landing/old' },
            { key: 'landing/never' },
          ],
        })
        .expect(200)
      expect(res.body.promotion).toMatch(/^[0-9a-f]{24}$/)
      expect(res.body.results).toEqual([
        { key: 'landing/hero', locale: 'en-US', status: 'updated', version: 2, publishStatus: null },
        { key: 'landing/cta', locale: 'en-US', status: 'created', version: 1, publishStatus: null },
        { key: 'landing/same', locale: 'en-US', status: 'unchanged', version: 1, publishStatus: null },
        { key: 'landing/old', locale: 'en-US', status: 'deleted', version: null, publishStatus: null },
        { key: 'landing/never', locale: 'en-US', status: 'not-found', version: null, publishStatus: null },
      ])

      // The target's own next number, a draft, the defaulted message, and
      // where it came from.
      const hero = await fx.main.get('landing/hero', 'en-US').expect(200)
      expect(hero.body).toMatchObject({
        version: 2,
        content: { v: 2 },
        contentHash: heroStaging.hash,
        publishedVersion: null,
      })
      const history = await fx.main.versions('landing/hero', 'en-US').expect(200)
      expect(history.body.items[0]).toMatchObject({ number: 2, message: 'Promoted from staging' })
      const promoted = await versions
        .findOne({ envId: new Types.ObjectId(fx.mainId), contentHash: heroStaging.hash })
        .lean()
        .exec()
      expect(promoted?.origin).toMatchObject({
        kind: 'promote',
        fromEnvKey: 'staging',
        fromVersion: heroStaging.version,
      })
      expect(String(promoted?.origin?.promotionId)).toBe(res.body.promotion)
      await fx.main.get('landing/old', 'en-US').expect(404)

      // A record with the counts, in the same transaction.
      const record = await records.findById(res.body.promotion).lean().exec()
      expect(record).toMatchObject({
        kind: 'promote',
        fromKey: 'staging',
        toKey: 'main',
        actor: `user:${fx.user.id}`,
        scope: null,
        publish: false,
        message: 'Promoted from staging',
        counts: { created: 1, updated: 1, unchanged: 1, deleted: 1, notFound: 1, published: 0 },
      })
      expect(record?.entries).toHaveLength(5)
      expect(record?.entries[3]).toEqual({
        key: 'landing/old',
        locale: 'en-US',
        status: 'deleted',
        version: null,
        published: false,
      })

      // The source is untouched, byte for byte.
      expect(await snapshot(fx.stagingId)).toEqual(source)
    })

    it('copies the metadata, and says updated when only the metadata moved', async () => {
      await fx.write('main', 'landing/titled', { v: 1 }, 'en-US', { title: 'Old', tags: ['a'] })
      await fx.write('staging', 'landing/titled', { v: 1 }, 'en-US', {
        title: 'New',
        tags: ['b'],
        order: 7,
        searchable: false,
      })
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/titled' }], message: 'Titles' })
        .expect(200)
      expect(res.body.results[0]).toMatchObject({ status: 'updated', version: 1 })
      const read = await fx.main.get('landing/titled', 'en-US').expect(200)
      expect(read.body).toMatchObject({
        title: 'New',
        tags: ['b'],
        order: 7,
        searchable: false,
        version: 1,
      })
      // No version was appended for a body that did not move, so the message
      // had nowhere to go — as a PUT discards it.
      const history = await fx.main.versions('landing/titled', 'en-US').expect(200)
      expect(history.body.items).toHaveLength(1)

      const again = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/titled' }] })
        .expect(200)
      expect(again.body.results[0]).toMatchObject({ status: 'unchanged', version: 1 })
    })

    it('revives a deleted target, and announces it as live again', async () => {
      await fx.write('main', 'landing/back', { v: 1 })
      await fx.main.publish([{ key: 'landing/back', locale: 'en-US' }]).expect(200)
      await fx.main.del('landing/back', 'en-US').expect(204)
      await fx.write('staging', 'landing/back', { v: 1 })

      const seen: PublishChangedEvent[] = []
      const listener = (event: PublishChangedEvent) => seen.push(event)
      app.get(EventEmitter2).on(PUBLISH_CHANGED, listener)
      try {
        const res = await fx.api
          .promote({ from: 'staging', entries: [{ key: 'landing/back' }] })
          .expect(200)
        expect(res.body.results[0]).toMatchObject({ status: 'updated', version: 1 })
      } finally {
        app.get(EventEmitter2).off(PUBLISH_CHANGED, listener)
      }
      expect(seen).toEqual([
        { projectId: fx.projectId, envId: fx.mainId, key: 'landing/back', locale: 'en-US' },
      ])
      const read = await fx.main.get('landing/back', 'en-US').expect(200)
      expect(read.body.publishedVersion).toBe(1)
    })

    it('refuses the whole call on one stale base, naming every conflict, and appends nothing', async () => {
      await fx.write('main', 'landing/a', { v: 1 })
      await fx.write('main', 'landing/b', { v: 1 })
      await fx.write('staging', 'landing/a', { v: 2 })
      await fx.write('staging', 'landing/b', { v: 2 })
      await fx.write('staging', 'landing/c', { v: 1 })
      const compared = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
        .expect(200)
      const items = compared.body.items as CompareItem[]
      const baseOf = (key: string) => byKey(items, key)?.targetHash ?? null

      // Both move on the target between the compare and the promotion.
      const movedA = await fx.write('main', 'landing/a', { v: 3 })
      const movedB = await fx.write('main', 'landing/b', { v: 3 })
      const before = await snapshot(fx.mainId)
      const recordsBefore = await records.countDocuments({ toEnvId: new Types.ObjectId(fx.mainId) })

      const res = await fx.api
        .promote({
          from: 'staging',
          scope: [{ prefix: 'landing/' }],
          entries: [
            { key: 'landing/a', baseHash: baseOf('landing/a') },
            { key: 'landing/b', baseHash: baseOf('landing/b') },
            { key: 'landing/c', baseHash: null },
          ],
        })
        .expect(409)
      expect(res.body).toEqual({
        error: 'base_mismatch',
        message: 'Another writer changed these documents; compare again and retry.',
        conflicts: [
          { key: 'landing/a', locale: 'en-US', remoteVersion: 3, remoteHash: movedA.hash },
          { key: 'landing/b', locale: 'en-US', remoteVersion: 3, remoteHash: movedB.hash },
        ],
      })
      expect(await snapshot(fx.mainId)).toEqual(before)
      // A refused call leaves no record: nothing was applied, so there is
      // nothing to record.
      expect(await records.countDocuments({ toEnvId: new Types.ObjectId(fx.mainId) })).toBe(
        recordsBefore,
      )
      await fx.main.get('landing/c', 'en-US').expect(404)
    })

    it('a null base against an existing head is a conflict, and no base at all is a force', async () => {
      await fx.write('main', 'landing/forced', { v: 1 })
      await fx.write('staging', 'landing/forced', { v: 2 })
      await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/forced', baseHash: null }] })
        .expect(409)
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/forced' }] })
        .expect(200)
      expect(res.body.results[0]).toMatchObject({ status: 'updated', version: 2 })
    })

    it('a sourceHash the source has moved past is a conflict that names the source’s head', async () => {
      const first = await fx.write('staging', 'landing/moving', { v: 1 })
      const second = await fx.write('staging', 'landing/moving', { v: 2 })
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/moving', sourceHash: first.hash }] })
        .expect(409)
      expect(res.body.conflicts).toEqual([
        { key: 'landing/moving', locale: 'en-US', remoteVersion: 2, remoteHash: second.hash },
      ])
      await fx.main.get('landing/moving', 'en-US').expect(404)
      await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/moving', sourceHash: second.hash }] })
        .expect(200)
    })

    it('refuses a key that is one type here and another there, with the fix named', async () => {
      await fx.write('main', 'landing/typed', '# md here')
      await fx.write('staging', 'landing/typed', { json: 'there' })
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/typed' }] })
        .expect(422)
      expect(res.body.fields).toEqual({
        'entries.0.type': 'This document is md in main and json in staging. Delete it in main first.',
      })
    })

    it('promotes a schema, its folder settings and the documents bound to them in one call', async () => {
      await fx.write('staging', '_schemas/hero', HERO)
      await fx.write('staging', 'heroes/_index', { defaultSchema: 'hero' })
      await fx.write('staging', 'heroes/one', { title: 'One' })
      await fx.write('staging', 'heroes/one', {}, 'de-DE')

      // Sent in the worst order on purpose: the write order is the service's.
      const res = await fx.api
        .promote({
          from: 'staging',
          entries: [
            { key: 'heroes/one', locale: 'de-DE' },
            { key: 'heroes/one' },
            { key: 'heroes/_index' },
            { key: '_schemas/hero' },
          ],
        })
        .expect(200)
      expect((res.body.results as PromoteResult[]).map((result) => result.status)).toEqual([
        'created',
        'created',
        'created',
        'created',
      ])
      const one = await fx.main.get('heroes/one', 'en-US').expect(200)
      expect(one.body).toMatchObject({ effectiveSchema: 'hero', schemaSource: 'folder' })
    })

    it('reports every input mistake together, and applies nothing', async () => {
      const res = await fx.api
        .promote({
          from: 'staging',
          scope: [{ prefix: 'landing/', locales: ['en-US'] }],
          entries: [
            { key: 'landing/hero' },
            { key: 'landing/hero' },
            { key: 'blog/post' },
            { key: 'landing/hero', locale: 'de-DE' },
            { key: '../escape' },
            { key: 'landing/x', locale: 'fr-FR' },
          ],
        })
        .expect(422)
      expect(res.body.message).toBe('Could not promote.')
      expect(res.body.fields).toEqual({
        'entries.1.key': 'This document is already in this promotion; send it once.',
        'entries.2.key': 'This document is outside the folders you named.',
        'entries.3.locale': 'This locale is outside the scope you named.',
        'entries.4.key': expect.stringContaining('not a valid path segment'),
        'entries.5.locale': 'This project does not have a fr-FR locale.',
      })

      const over = await fx.api
        .promote({
          from: 'staging',
          entries: Array.from({ length: MAX_BATCH_ENTRIES + 1 }, (_, i) => ({ key: `many/${i}` })),
        })
        .expect(422)
      expect(over.body.fields).toEqual({ entries: 'Send at most 500 entries in one call.' })

      const unknown = await fx.api.promote({ from: 'nope', entries: [{ key: 'landing/hero' }] }).expect(422)
      expect(unknown.body.fields).toEqual({ from: 'No such environment.' })
    })

    describe('with publish', () => {
      let px: Fixture
      beforeAll(async () => {
        px = await fixture()
      })

      it('makes every written entry live at one instant, and delivery serves it', async () => {
        await px.write('main', 'landing/hero', { v: 1 })
        await px.main.publish([{ key: 'landing/hero', locale: 'en-US' }]).expect(200)
        const site = await px.delivery()
        // A cached answer for the old head, which the promotion has to retire.
        await site.content('landing/hero', { locale: 'en-US' }).expect(200)
        const cached = `q:c:${px.projectId}:${px.mainId}:landing/hero:en-US:3`
        expect(await harness.redis.exists(cached)).toBe(1)

        await px.write('staging', 'landing/hero', { v: 2 })
        await px.write('staging', 'landing/cta', { v: 1 })
        const res = await px.api
          .promote({
            from: 'staging',
            entries: [{ key: 'landing/hero' }, { key: 'landing/cta' }],
            publish: true,
          })
          .expect(200)
        expect(res.body.results).toEqual([
          { key: 'landing/hero', locale: 'en-US', status: 'updated', version: 2, publishStatus: 'published' },
          { key: 'landing/cta', locale: 'en-US', status: 'created', version: 1, publishStatus: 'published' },
        ])

        const hero = await px.main.versions('landing/hero', 'en-US').expect(200)
        const cta = await px.main.versions('landing/cta', 'en-US').expect(200)
        expect(hero.body.items[0].publishedAt).toBe(cta.body.items[0].publishedAt)
        expect(hero.body.items[1].unpublishedAt).toBe(hero.body.items[0].publishedAt)
        const record = await records.findById(res.body.promotion).lean().exec()
        expect(record?.at.toISOString()).toBe(hero.body.items[0].publishedAt)
        expect(record?.counts.published).toBe(2)

        expect(await harness.redis.exists(cached)).toBe(0)
        const served = await site.content('landing/hero', { locale: 'en-US' }).expect(200)
        expect(served.body.content).toEqual({ v: 2 })
        // One millisecond before the promotion, the old version was live.
        const before = new Date(new Date(hero.body.items[0].publishedAt).getTime() - 1)
        const then = await site
          .content('landing/hero', { locale: 'en-US', at: before.toISOString() })
          .expect(200)
        expect(then.body.content).toEqual({ v: 1 })
      })

      it('answers unchanged for a head that is live already', async () => {
        const res = await px.api
          .promote({ from: 'staging', entries: [{ key: 'landing/hero' }], publish: true })
          .expect(200)
        expect(res.body.results[0]).toMatchObject({ status: 'unchanged', publishStatus: 'unchanged' })
      })

      it('is refused entire by a publish-time schema failure, with no draft written', async () => {
        // The schema is a draft in main and published nowhere: the write
        // accepts the page against the draft, the publish refuses it.
        await px.write('main', '_schemas/hero', HERO)
        await px.write('staging', 'heroes/_index', { defaultSchema: 'hero' })
        await px.write('staging', 'heroes/one', { title: 'One' })
        const res = await px.api
          .promote({
            from: 'staging',
            entries: [{ key: 'heroes/_index' }, { key: 'heroes/one' }],
            publish: true,
          })
          .expect(422)
        expect(res.body.fields).toEqual({ 'entries.1.schema': 'Publish the schema "hero" first.' })
        await px.main.get('heroes/one', 'en-US').expect(404)
        await px.main.get('heroes/_index', 'en-US').expect(404)
      })

      it('a draft promotion leaves the delivery cache alone', async () => {
        const site = await px.delivery()
        await site.content('landing/cta', { locale: 'en-US' }).expect(200)
        const cached = `q:c:${px.projectId}:${px.mainId}:landing/cta:en-US:3`
        expect(await harness.redis.exists(cached)).toBe(1)
        await px.write('staging', 'landing/cta', { v: 2 })
        await px.api.promote({ from: 'staging', entries: [{ key: 'landing/cta' }] }).expect(200)
        expect(await harness.redis.exists(cached)).toBe(1)
        const served = await site.content('landing/cta', { locale: 'en-US' }).expect(200)
        expect(served.body.content).toEqual({ v: 1 })
      })
    })
  })
```

(The `q:c:…:3` key is the delivery route's default inline depth, as `delivery.e2e-spec.ts` spells it; if that suite's default has moved, use its constant.)

`apps/api/test/views.e2e-spec.ts` — import `promoteResponseSchema` and add:

```ts
  it('answers the promote route as `PromoteResponse` describes', async () => {
    const staged = docs(app, owner.cookie, project.slug, 'staging')
    expect((await staged.put('docs/guides/promoted', 'en-US', { type: 'md', content: '# P' })).status).toBe(200)
    const promoted = await promotions(app, owner.cookie, project.slug, 'main').promote({
      from: 'staging',
      entries: [{ key: 'docs/guides/promoted', locale: 'en-US' }],
    })
    expect(promoted.status).toBe(200)
    expectMatches(promoteResponseSchema, promoted.body)
  })
```

`apps/api/test/openapi.spec.ts` — `ROUTES` gains `'/api/v1/projects/{project}/envs/{env}/promote'` between `…/documents/{key}` and `…/publish`.

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- promotion-classify promotion.e2e views.e2e openapi.spec`
Expected: FAIL — `promote.service` does not exist; the promote route answers 404.

- [ ] **Step 3: The service**

Create `apps/api/src/promotions/promote.service.ts`:

```ts
import { ForbiddenException, Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import { actorRef } from '../auth/actor'
import { BaseMismatchException, type BaseConflict } from '../common/errors/base-mismatch'
import { BatchForbiddenException } from '../common/errors/batch-forbidden'
import { FieldValidationException, type FieldErrors } from '../common/errors/field-error'
import { WriteConflictException } from '../common/errors/write-conflict'
import type { ContentContext } from '../documents/context'
import {
  DocumentsService,
  isLostRace,
  MAX_ATTEMPTS,
  prepareWrite,
  type LocaleBases,
  type PreparedWrite,
} from '../documents/documents.service'
import {
  FoldersService,
  FOLDER_DEFAULTS,
  type EffectiveFolderSettings,
} from '../documents/folders.service'
import { parseRequestKey, resolveLocale } from '../documents/inputs'
import { identityOf, type ParsedKey } from '../documents/key.util'
import type { DocumentMetadata } from '../documents/metadata'
import { PUBLISH_CHANGED } from '../documents/publishing.events'
import { PublishingService, type PublishedBatch } from '../documents/publishing.service'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { checkMayWriteAll } from '../documents/sync-source'
import { EnvironmentsService } from '../environments/environments.service'
import { Environment, type EnvironmentDocument } from '../environments/schemas/environment.schema'
import { isSchemaKey, noSuchSchema } from '../schemas/schema-key'
import { SCHEMA_CHANGED } from '../schemas/schemas.events'
import { newSchemaBatchCache, type SchemaBatchCache } from '../schemas/schemas.service'
import { announceBatch } from '../sync/announce'
import {
  collectFields,
  fieldsOf,
  inScope,
  OUTSIDE_LOCALES,
  OUTSIDE_PREFIXES,
  parseScope,
  reindexed,
  underAnyPrefix,
  type SyncScope,
} from '../sync/inputs'
import {
  COULD_NOT_PROMOTE,
  DUPLICATE_PROMOTION_ENTRY,
  missingSchemaInTarget,
  NO_SUCH_ENVIRONMENT,
  PROMOTION_BASE_MISMATCH,
  PROMOTION_RACE_LOST,
  promotedFrom,
  typeConflict,
  type PromoteInput,
} from './inputs'
import {
  Promotion,
  type PromotionCounts,
  type PromotionDocument,
} from './schemas/promotion.schema'
import { resolveSource, withEnvironment } from './source'
import type { PromoteResponse, PromoteResult } from './views'

/** The head an entry claims, as `staleBases` reads it. */
type Base = string | null | undefined

/** One entry of the request, settled: key parsed, locale resolved, claims and position kept. */
type Entry = {
  parsed: ParsedKey
  locale: string
  base: Base
  sourceHash: string | undefined
  index: number
}

/** A source row as the promotion reads it, in the session. */
type SourceRow = DocumentMetadata & {
  key: string
  locale: string
  type: string
  currentVersionId?: Types.ObjectId | null
}

/** A source head's version: the body that is about to be copied. */
type SourceVersion = { _id: Types.ObjectId; number: number; content: unknown; contentHash: string }

/** What the source holds for one entry. */
type SourceHead = { row: SourceRow; version: SourceVersion }

/** One write of a promotion: a prepared write, the base its entry named, and where it came from. */
type PromotionWrite = PreparedWrite & { base: Base; index: number }

/** One deletion: an entry whose source holds nothing. */
type PromotionDeletion = { parsed: ParsedKey; locale: string; base: Base; index: number }

/** The folder settings of a whole batch, read once before it is applied. */
type FolderSettingsByKey = Map<string, EffectiveFolderSettings>

/** What one attempt applied, once its transaction committed. */
type Applied = {
  promotionId: Types.ObjectId
  results: PromoteResult[]
  /** Identities brought back from deletion — live again the moment this commits. */
  revived: Set<string>
  /** The publish half's answer and events, when `publish` was asked for. */
  published: PublishedBatch | null
}

/** What a key holding `content:write` alone is told when it asks to publish. */
const NEEDS_PUBLISH_SCOPE = 'This needs the content:publish scope.'

/**
 * Applies a chosen subset of a compare to the target, in one transaction or
 * none of it.
 *
 * The stages of `SyncService.bulk`, in the same order and for the same
 * reasons, with the source read inside the transaction: every entry is
 * validated and every failure reported together; folder policy is settled for
 * the whole set before the transaction opens; the source heads are read in the
 * session and each entry becomes a write or a deletion; bases are checked over
 * all of them; the writes are applied `_index` first, then `_schemas/`, then
 * the rest, default locale first in each; the deletions are guarded together
 * and applied; the promoted heads are published in the same transaction when
 * asked; the record is inserted; and after the commit, everything is
 * announced. Nothing here writes to the source: it is held in a context that
 * only ever reaches reads.
 */
@Injectable()
export class PromoteService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Document.name) private readonly rows: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(Environment.name) private readonly environmentRows: Model<EnvironmentDocument>,
    @InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>,
    private readonly documents: DocumentsService,
    private readonly publishing: PublishingService,
    private readonly folders: FoldersService,
    private readonly environments: EnvironmentsService,
    private readonly events: EventEmitter2,
  ) {}

  async promote(ctx: ContentContext, input: PromoteInput): Promise<PromoteResponse> {
    // `content:publish` on a key, before anything is read (§5.5): the role
    // guard admitted `content:write`, and a key holding that alone may not make
    // anything live. A person is an editor already, which is what
    // `SCOPE_MIN_ROLE['content:publish']` asks for.
    if (
      input.publish &&
      ctx.actor.kind === 'key' &&
      !ctx.actor.scopes.includes('content:publish')
    ) {
      throw new ForbiddenException(NEEDS_PUBLISH_SCOPE)
    }
    const scope = input.scope ? parseScope(ctx.project, input.scope, COULD_NOT_PROMOTE) : null
    const source = await resolveSource(this.environments, ctx, input.from, COULD_NOT_PROMOTE)
    const entries = this.prepareEntries(ctx, input, scope)

    // Folder policy of the whole set, before the transaction opens (§5.2
    // step 3). A key is a key whether or not the source holds it, so what an
    // entry turns out to be — a write or a deletion — does not change whether
    // this actor may touch it; every refusal is reported together.
    const { settings, refused } = await checkMayWriteAll(
      this.folders,
      ctx,
      entries.map((entry) => entry.parsed),
    )
    if (Object.keys(refused).length > 0) throw new BatchForbiddenException(refused)

    // An empty message is one nobody wrote: it gets the default too.
    const message = input.message || promotedFrom(source.key)
    // The lost-race loop is the push's: a fresh session and a fresh schema
    // cache per attempt, because a retry re-runs the whole transaction against
    // a tree somebody else has moved.
    for (let attempt = 1; ; attempt++) {
      try {
        const applied = await this.applyOnce(
          ctx,
          source,
          entries,
          scope,
          settings,
          message,
          input.publish,
          newSchemaBatchCache(),
        )
        await this.announce(ctx, applied)
        return { promotion: applied.promotionId.toString(), results: applied.results }
      } catch (err) {
        if (!isLostRace(err)) throw err
        if (attempt < MAX_ATTEMPTS) continue
        throw new WriteConflictException(PROMOTION_RACE_LOST)
      }
    }
  }

  /**
   * Every entry of the request, validated, with all the failures in one 422:
   * key grammar, locale, the scope in both dimensions, and duplicates — the
   * mistakes a caller fixes in the request, reported together.
   */
  private prepareEntries(ctx: ContentContext, input: PromoteInput, scope: SyncScope[] | null): Entry[] {
    const fields: FieldErrors = {}
    const entries: Entry[] = []
    const seen = new Set<string>()
    input.entries.forEach((entry, index) => {
      const at = `entries.${index}`
      const prepared = collectFields(fields, at, () => ({
        parsed: parseRequestKey(entry.key, COULD_NOT_PROMOTE),
        locale: resolveLocale(ctx.project, entry.locale, COULD_NOT_PROMOTE),
      }))
      if (!prepared) return
      if (scope) {
        if (!underAnyPrefix(scope, prepared.parsed.key)) {
          fields[`${at}.key`] = OUTSIDE_PREFIXES
          return
        }
        if (!inScope(scope, prepared.parsed.key, prepared.locale)) {
          fields[`${at}.locale`] = OUTSIDE_LOCALES
          return
        }
      }
      // Two entries for one document are two answers to one question, and
      // which of them wins is not something a client should have to know.
      const identity = identityOf(prepared.parsed.key, prepared.locale)
      if (seen.has(identity)) {
        fields[`${at}.key`] ??= DUPLICATE_PROMOTION_ENTRY
        return
      }
      seen.add(identity)
      entries.push({ ...prepared, base: entry.baseHash, sourceHash: entry.sourceHash, index })
    })
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_PROMOTE)
    return entries
  }

  /** One attempt: a fresh session, one transaction, all of it. */
  private async applyOnce(
    ctx: ContentContext,
    source: EnvironmentDocument,
    entries: Entry[],
    scope: SyncScope[] | null,
    settings: FolderSettingsByKey,
    message: string,
    publish: boolean,
    schemas: SchemaBatchCache,
  ): Promise<Applied> {
    const session = await this.connection.startSession()
    let applied: Applied | undefined
    try {
      await session.withTransaction(async () => {
        // Assigned whole: `withTransaction` runs the callback again on a
        // transient error, and a second run must not keep the first's results.
        applied = await this.applyInSession(
          session,
          ctx,
          source,
          entries,
          scope,
          settings,
          message,
          publish,
          schemas,
        )
      })
    } finally {
      await session.endSession()
    }
    // Unreachable: `withTransaction` propagates whatever the callback threw.
    if (!applied) throw new Error('The promotion transaction committed nothing.')
    return applied
  }

  /** Steps 2 to 8 of §5.2, inside the transaction. */
  private async applyInSession(
    session: ClientSession,
    ctx: ContentContext,
    source: EnvironmentDocument,
    entries: Entry[],
    scope: SyncScope[] | null,
    settings: FolderSettingsByKey,
    message: string,
    publish: boolean,
    schemas: SchemaBatchCache,
  ): Promise<Applied> {
    const now = new Date()
    const promotionId = new Types.ObjectId()

    // §8.8: the source may have been deleted between the guard and here. Read
    // in the session, so a source that is gone reads as gone rather than as an
    // environment holding nothing — which would turn every entry into a
    // deletion.
    const stillThere = await this.environmentRows
      .findById(source._id)
      .select({ _id: 1 })
      .session(session)
      .lean()
      .exec()
    if (!stillThere) throw new FieldValidationException({ from: NO_SUCH_ENVIRONMENT }, COULD_NOT_PROMOTE)

    const heads = await this.sourceHeads(session, withEnvironment(ctx, source), entries)
    const { writes, deletions, conflicts } = this.plan(ctx, source, entries, heads, message, promotionId)

    // Bases over writes and deletions alike, before anything is written; the
    // source's own conflicts join the target's in one refusal.
    const stale = await this.documents.staleBases(session, ctx, [
      ...writes.map((write) => ({ key: write.parsed.key, locale: write.locale, base: write.base })),
      ...deletions.map((del) => ({ key: del.parsed.key, locale: del.locale, base: del.base })),
    ])
    if (conflicts.length + stale.length > 0) {
      throw new BaseMismatchException([...conflicts, ...stale], PROMOTION_BASE_MISMATCH)
    }

    await this.assertTypesAgree(session, ctx, source, writes)

    // The push's hoist, and one more: a schema and the documents bound to it
    // are promoted in one call, and a document has to be measured against the
    // schema this call is establishing (§5.2 step 5).
    const { indexes, schemaDocuments, rest } = orderWrites(writes, ctx.project.defaultLocale)
    const bases = await this.documents.currentBases(
      session,
      ctx,
      [...indexes, ...schemaDocuments, ...rest]
        .filter((write) => write.locale !== ctx.project.defaultLocale)
        .map((write) => write.parsed.key),
    )

    // Filled by request index, so applying them out of order does not reorder
    // what the caller is told.
    const results = new Array<PromoteResult>(entries.length)
    const revived = new Set<string>()
    const applyGroup = async (group: PromotionWrite[], binding: FolderSettingsByKey) => {
      for (const write of group) {
        const applied = await this.applyWrite(session, ctx, write, binding, schemas, bases)
        results[write.index] = applied.result
        if (applied.revived) revived.add(identityOf(write.parsed.key, write.locale))
      }
    }
    await applyGroup(indexes, settings)
    // Re-read in the session once this call's `_index` entries have landed, as
    // a push re-reads it: `settings` answered the policy question before the
    // transaction opened and is a version behind for the binding one.
    const binding =
      indexes.length > 0
        ? await this.bindingSettings(session, ctx, [
            ...schemaDocuments.map((write) => write.parsed.key),
            ...rest.map((write) => write.parsed.key),
            ...deletions.map((deletion) => deletion.parsed.key),
          ])
        : settings
    await applyGroup(schemaDocuments, binding)
    await applyGroup(rest, binding)

    // Every deletion, guarded together after the writes and reading in the
    // session: a page and the component it stops using are promoted in one
    // call, and the guard has to look at the writes above.
    await this.documents.assertDeletableAll(
      session,
      ctx,
      deletions.map((deletion) => ({ key: deletion.parsed.key, locale: deletion.locale })),
    )
    for (const deletion of deletions) {
      const deleted = await this.documents.removeInSession(
        session,
        ctx,
        deletion.parsed,
        deletion.locale,
        binding.get(deletion.parsed.key) ?? FOLDER_DEFAULTS,
      )
      results[deletion.index] = {
        key: deletion.parsed.key,
        locale: deletion.locale,
        // The ordinary second run of an idempotent promotion answers not-found.
        status: deleted ? 'deleted' : 'not-found',
        version: null,
        publishStatus: null,
      }
    }

    // Every written entry — created, updated and unchanged alike — published as
    // one batch, still inside the transaction; deletions have already taken
    // their keys out of delivery.
    let published: PublishedBatch | null = null
    if (publish && writes.length > 0) {
      published = await this.publishing.publishInSession(
        session,
        ctx,
        writes.map((write) => ({ parsed: write.parsed, locale: write.locale, at: `entries.${write.index}` })),
        now,
        COULD_NOT_PROMOTE,
      )
      const byIdentity = new Map(
        writes.map((write) => [identityOf(write.parsed.key, write.locale), write] as const),
      )
      for (const result of published.results) {
        const write = byIdentity.get(identityOf(result.key, result.locale))
        const current = write ? results[write.index] : undefined
        if (!write || !current) continue
        results[write.index] = {
          ...current,
          publishStatus: result.status === 'published' ? 'published' : 'unchanged',
        }
      }
    }

    // The record, in the same transaction: a committed promotion has its
    // record and an aborted one has none.
    await this.promotions.create(
      [
        {
          _id: promotionId,
          projectId: ctx.project._id,
          kind: 'promote',
          fromEnvId: source._id,
          fromKey: source.key,
          toEnvId: ctx.environment._id,
          toKey: ctx.environment.key,
          actor: actorRef(ctx.actor),
          at: now,
          scope,
          publish,
          message,
          counts: countsOf(results),
          entries: results.map((result) => ({
            key: result.key,
            locale: result.locale,
            status: result.status,
            version: result.version,
            published: result.publishStatus === 'published',
          })),
        },
      ],
      { session },
    )

    return { promotionId, results, revived, published }
  }

  /**
   * The source's current head for every entry, in the session: one `$or` for
   * the rows and one `$in` for their versions, bodies included.
   *
   * An entry the map does not answer is absent in the source — no row, a
   * deleted row, or a row with no version, the same three `headsOf` folds into
   * nothing — and becomes a deletion in the target.
   */
  private async sourceHeads(
    session: ClientSession,
    sourceCtx: ContentContext,
    entries: Entry[],
  ): Promise<Map<string, SourceHead>> {
    const rows = await this.rows
      .find({
        projectId: sourceCtx.project._id,
        envId: sourceCtx.environment._id,
        deletedAt: null,
        $or: entries.map((entry) => ({ key: entry.parsed.key, locale: entry.locale })),
      })
      .select({
        key: 1,
        locale: 1,
        type: 1,
        title: 1,
        order: 1,
        tags: 1,
        searchable: 1,
        schemaName: 1,
        currentVersionId: 1,
      })
      .session(session)
      .lean<SourceRow[]>()
      .exec()
    const ids = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const found = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ number: 1, content: 1, contentHash: 1 })
          .session(session)
          .lean<SourceVersion[]>()
          .exec()
      : []
    const versionById = new Map(found.map((version) => [String(version._id), version]))

    const heads = new Map<string, SourceHead>()
    for (const row of rows) {
      const version = row.currentVersionId ? versionById.get(String(row.currentVersionId)) : undefined
      if (!version) continue
      heads.set(identityOf(row.key, row.locale), { row, version })
    }
    return heads
  }

  /**
   * What each entry becomes: a write of the source's head, or a deletion.
   *
   * A write carries the source's `type`, body, `title`, `order`, `tags`,
   * `searchable`, `schema` and the call's `message`, with `origin` set — and
   * goes through `prepareWrite` as a `PUT` would, so a body the source holds
   * that the target's grammar refuses (it cannot happen, the grammar is the
   * project's; it is checked anyway) is named under its entry. A `sourceHash`
   * the source has moved past is a conflict that names the source's head.
   */
  private plan(
    ctx: ContentContext,
    source: EnvironmentDocument,
    entries: Entry[],
    heads: Map<string, SourceHead>,
    message: string,
    promotionId: Types.ObjectId,
  ): { writes: PromotionWrite[]; deletions: PromotionDeletion[]; conflicts: BaseConflict[] } {
    const fields: FieldErrors = {}
    const writes: PromotionWrite[] = []
    const deletions: PromotionDeletion[] = []
    const conflicts: BaseConflict[] = []

    for (const entry of entries) {
      const head = heads.get(identityOf(entry.parsed.key, entry.locale)) ?? null
      if (entry.sourceHash !== undefined && head?.version.contentHash !== entry.sourceHash) {
        conflicts.push({
          key: entry.parsed.key,
          locale: entry.locale,
          remoteVersion: head?.version.number ?? null,
          remoteHash: head?.version.contentHash ?? null,
        })
        continue
      }
      if (!head) {
        deletions.push({ parsed: entry.parsed, locale: entry.locale, base: entry.base, index: entry.index })
        continue
      }
      const prepared = collectFields(fields, `entries.${entry.index}`, () =>
        prepareWrite(ctx, {
          key: head.row.key,
          locale: entry.locale,
          type: head.row.type,
          content: head.version.content,
          title: head.row.title ?? null,
          order: head.row.order,
          tags: head.row.tags,
          searchable: head.row.searchable ?? null,
          schema: head.row.schemaName ?? null,
          message,
          origin: {
            kind: 'promote',
            fromEnvKey: source.key,
            fromVersion: head.version.number,
            promotionId,
          },
        }),
      )
      if (!prepared) continue
      writes.push({ ...prepared, base: entry.base, index: entry.index })
    }
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_PROMOTE)
    return { writes, deletions, conflicts }
  }

  /**
   * Refuses every key that is one type in the target and another in the
   * source, together, before anything is written (§8.6).
   *
   * `writeInSession` would refuse each one itself, one at a time and with the
   * save's sentence; reading the target's types up front costs one query and
   * lets the refusal name every pair and the fix. The row is read without
   * `deletedAt`, as the write reads it: a write revives, and a revived
   * Markdown page cannot become json either.
   */
  private async assertTypesAgree(
    session: ClientSession,
    ctx: ContentContext,
    source: EnvironmentDocument,
    writes: PromotionWrite[],
  ): Promise<void> {
    if (writes.length === 0) return
    const rows = await this.rows
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        $or: writes.map((write) => ({ key: write.parsed.key, locale: write.locale })),
      })
      .select({ key: 1, locale: 1, type: 1 })
      .session(session)
      .lean<{ key: string; locale: string; type: string }[]>()
      .exec()
    const typeOf = new Map(rows.map((row) => [identityOf(row.key, row.locale), row.type]))

    const fields: FieldErrors = {}
    for (const write of writes) {
      const held = typeOf.get(identityOf(write.parsed.key, write.locale))
      if (held === undefined || held === write.input.type) continue
      fields[`entries.${write.index}.type`] = typeConflict(
        held,
        ctx.environment.key,
        write.input.type,
        source.key,
      )
    }
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, COULD_NOT_PROMOTE)
  }

  /**
   * The folder settings the *bindings* of this call are resolved from, read
   * in the session after the `_index` entries have been applied — for the
   * reason `SyncService.bindingSettings` gives.
   */
  private async bindingSettings(
    session: ClientSession,
    ctx: ContentContext,
    keys: string[],
  ): Promise<FolderSettingsByKey> {
    if (keys.length === 0) return new Map()
    return this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      keys,
      ctx.project.defaultLocale,
      'current',
      session,
    )
  }

  /** One document of a promotion, with the entry it came from named in any 422. */
  private async applyWrite(
    session: ClientSession,
    ctx: ContentContext,
    write: PromotionWrite,
    binding: FolderSettingsByKey,
    schemas: SchemaBatchCache,
    bases: LocaleBases,
  ): Promise<{ result: PromoteResult; revived: boolean }> {
    try {
      const outcome = await this.documents.writeInSession(
        session,
        ctx,
        write,
        binding.get(write.parsed.key) ?? FOLDER_DEFAULTS,
        schemas,
        bases,
      )
      return {
        result: {
          key: write.parsed.key,
          locale: write.locale,
          // `updated` for a metadata-only move too (§5.3): a promotion whose
          // only effect was a title has to say so, where a push keeps saying
          // `unchanged` because a lock file records bodies.
          status: outcome.created
            ? 'created'
            : outcome.appended || outcome.revived || outcome.metadataChanged
              ? 'updated'
              : 'unchanged',
          version: outcome.view.version,
          publishStatus: null,
        },
        revived: outcome.revived,
      }
    } catch (err) {
      throw reindexed(this.reworded(err, ctx, write, binding), `entries.${write.index}`, COULD_NOT_PROMOTE)
    }
  }

  /**
   * The save's "no such schema" refusal, re-said with the environment and the
   * fix named (§8.3): here the fix is a second row in the same table, and the
   * sentence says which.
   *
   * Only that one sentence, and only for the schema this write was expected
   * to be measured against — its own `schema`, else the target folder's
   * default as it stands after this call's `_index` entries. Every other
   * refusal travels on as the save worded it.
   */
  private reworded(
    err: unknown,
    ctx: ContentContext,
    write: PromotionWrite,
    binding: FolderSettingsByKey,
  ): unknown {
    const fields = fieldsOf(err)
    if (!fields) return err
    const expected = write.input.schema ?? binding.get(write.parsed.key)?.defaultSchema ?? null
    if (expected === null || fields.schema !== noSuchSchema(expected)) return err
    return new FieldValidationException(
      { ...fields, schema: missingSchemaInTarget(expected, ctx.environment.key) },
      COULD_NOT_PROMOTE,
    )
  }

  /**
   * What a committed promotion tells the rest of the process, after the commit
   * and awaited one at a time: what a push announces for its writes, revives
   * and deletions, plus — with `publish` — what a publish batch announces for
   * every entry it made live.
   */
  private async announce(ctx: ContentContext, applied: Applied): Promise<void> {
    await announceBatch(this.events, ctx, applied.results, applied.revived)
    if (!applied.published) return
    for (const event of applied.published.changed) await this.events.emitAsync(PUBLISH_CHANGED, event)
    for (const event of applied.published.schemas) await this.events.emitAsync(SCHEMA_CHANGED, event)
  }
}

/**
 * The write order of §5.2: every `_index` first, then every `_schemas/`
 * document, then everything else — and within each group the default locale
 * before the locales that fall back to it.
 *
 * The first hoist is the push's own: a folder's `defaultSchema` and the
 * documents under it arrive together. The second is one step further out for
 * the same reason: a schema and the documents bound to it are promoted in one
 * call, and a document has to be measured against the schema this call is
 * establishing. The locale rule is the push's too: a translation is measured
 * against the merge over the default locale, read in the session, so arrival
 * order would otherwise decide which base it merged over. Pure, so the order
 * is testable without a database.
 */
export function orderWrites<W extends { parsed: ParsedKey; locale: string }>(
  writes: W[],
  defaultLocale: string,
): { indexes: W[]; schemaDocuments: W[]; rest: W[] } {
  const defaultFirst = (group: W[]): W[] => [
    ...group.filter((write) => write.locale === defaultLocale),
    ...group.filter((write) => write.locale !== defaultLocale),
  ]
  return {
    indexes: defaultFirst(writes.filter((write) => write.parsed.isIndex)),
    schemaDocuments: defaultFirst(
      writes.filter((write) => !write.parsed.isIndex && isSchemaKey(write.parsed.key)),
    ),
    rest: defaultFirst(
      writes.filter((write) => !write.parsed.isIndex && !isSchemaKey(write.parsed.key)),
    ),
  }
}

/** The totals a record carries, so the listing never reads `entries`. */
export function countsOf(results: PromoteResult[]): PromotionCounts {
  const counts: PromotionCounts = {
    created: 0,
    updated: 0,
    unchanged: 0,
    deleted: 0,
    notFound: 0,
    published: 0,
  }
  for (const result of results) {
    if (result.status === 'not-found') counts.notFound++
    else counts[result.status]++
    if (result.publishStatus === 'published') counts.published++
  }
  return counts
}
```

- [ ] **Step 4: The route and the module**

`apps/api/src/promotions/promotions.controller.ts` — inject `private readonly promoting: PromoteService` beside `comparing`, import `PromoteService` from `./promote.service`, `promoteSchema, COULD_NOT_PROMOTE` from `./inputs` and `type PromoteResponse` from `./views`, and add after `compare`:

```ts
  @Post('promote')
  // 200 rather than 201: some of the batch was created and some updated, and
  // the body says which — a single status code cannot.
  @HttpCode(200)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'promotions.promote',
    summary: 'Promote documents from another environment',
    description:
      'Applies up to 500 entries from `from` to `{env}` in one transaction, or none of ' +
      'them. An entry names a key and a locale and says nothing about what to do: what ' +
      'to do is read from the source. A key the source holds is copied — its current ' +
      'head, body and metadata together — as a new draft version of the target with ' +
      'the target’s next number, the actor, the `message` (default `Promoted from ' +
      '<from>`) and an origin the history shows as `promotedFrom`; a key the source ' +
      'no longer holds is deleted in the target (`not-found` when it holds nothing ' +
      'either). Nothing in the source is touched. Every body is validated in the ' +
      'target — its folder defaults and its schema drafts — with `_index` entries ' +
      'applied first, then `_schemas/`, then the rest, so a schema and the documents ' +
      'bound to it promote in one call; a schema the target lacks and this call is not ' +
      'writing is refused per entry with `No schema "hero" in main; promote ' +
      '_schemas/hero with it.` A typed reference must be live in the target or written ' +
      'earlier in this call. `baseHash` is the target head the caller last saw — the ' +
      'compare’s `targetHash`, `null` for "the target must hold nothing here", absent ' +
      'for "whatever is there" — and one stale base refuses the whole call with 409 ' +
      '`base_mismatch` naming every conflict; an optional `sourceHash` makes a source ' +
      'that has moved since the compare a conflict too. A deletion of a key live content ' +
      'in the target still references, and that content is not itself deleted in this ' +
      'call, refuses the whole call with 409 `in_use`. Folder policy (`syncSource`) is ' +
      'enforced in the target for every entry, refusing with 403 `batch_forbidden` and ' +
      'every key named. An optional `scope` refuses any entry outside it. A key that is ' +
      'one type in the target and another in the source is refused with 422 on ' +
      '`entries.N.type`. With `publish: true` — which needs `content:publish` on a key ' +
      '— every written entry is published in the same transaction, at one instant, ' +
      'against the target’s *published* schemas; a refusal there applies nothing, not ' +
      'even the drafts. Every committed call leaves a record under `promotions`.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: promoteSchema,
    status: 200,
    response: view('PromoteResponse'),
    responseDescription: 'One entry per entry asked for, in request order, and the record’s id.',
    // `baseMismatch` rather than `conflict` or `inUse`: one key per status, and
    // this route's 409 is any of the three envelopes — the key documents all.
    errors: ['forbiddenBatch', 'notFound', 'baseMismatch', 'payloadTooLarge', 'validation'],
  })
  async promote(@Req() req: Request, @Body() body: unknown): Promise<PromoteResponse> {
    return this.promoting.promote(contextOf(req), parse(promoteSchema, body, COULD_NOT_PROMOTE))
  }
```

`apps/api/src/promotions/promotions.module.ts` — `providers: [CompareService, PromoteService, EnvironmentParamGuard]` (import `PromoteService`).

- [ ] **Step 5: Regenerate the contract, run the tests, lint**

Run: `npm run openapi && npm test -w apps/api -- promotion-classify promotion.e2e views.e2e openapi.spec` then `npm test -w apps/api && npm run lint`.
Expected: PASS everywhere; `openapi.json` gains `POST …/promote`.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src apps/api/test openapi.json
git commit -m "feat(api): promote documents from one environment into another

POST …/envs/{env}/promote applies up to 500 entries in one transaction or
none: the source's current head copied as a new draft of the target, with
origin, or a deletion where the source no longer holds the key; bases over
all of them; every body measured in the target with _index, then _schemas/,
then the rest hoisted; deletions guarded by in_use; the promoted heads
published in the same transaction when asked; a record inserted with the
change; and the push's and the publish's announcements after the commit."
```

---

### Task 4: Clone — `cloneFrom` and `includeDrafts` on `POST …/environments`, and the orphan warning

**Files:**
- Create: `apps/api/src/environments/clone.service.ts`, `apps/api/test/clone.e2e-spec.ts`, `apps/api/test/clone-plan.spec.ts`
- Modify: `apps/api/src/environments/environments.controller.ts`, `apps/api/src/environments/environments.service.ts` (`ENVIRONMENT_KEY_TAKEN`), `apps/api/src/projects/projects.module.ts`, `apps/api/scripts/migrate.ts`, `apps/api/test/migrate.spec.ts`
- Regenerate: `openapi.json` (the create body and description change)

**Interfaces:**
- Produces: `CloneService.clone(project: ProjectDocument, actor: Actor, input: CloneInput): Promise<EnvironmentDocument>`, `CloneService.betweenChunks: (() => Promise<void>) | null` (test hook), `CloneInput { key; name; cloneFrom; includeDrafts }`, `CLONE_CHUNK = 500`, `MAX_CLONE_DOCUMENTS = 20_000`, `clonedFrom(from)`, `cloneTooLarge(from, count)`, `CHOOSE_SOURCE_FIRST`, `planClone(row, versionOf, includeDrafts): ClonePlan | null` (pure), `CloneVersion`, `ClonePlan`; `ENVIRONMENT_KEY_TAKEN`; `findOrphanedEnvironments(connection): Promise<OrphanReport[]>`, `OrphanReport { projectId; count }`.
- Consumes: `Promotion` model, `VersionOrigin` (Task 1); `withThousands`, `NO_SUCH_ENVIRONMENT`, `MAX_COMPARE_DOCUMENTS` (Task 2); `collectReferences`, `refKeysOf`, `isSchemaKey`, `isDuplicateKeyOn`, `actorRef`, `EnvironmentsService.byKey`, `ListCursor`; **from the locales-environments plan:** `DELETE /api/v1/projects/{project}/envs/{env}` (pinned in Step 1's last test — read that plan's rulings for the route's exact shape and substitute if it differs).

- [ ] **Step 1: Write the failing tests**

`apps/api/test/clone-plan.spec.ts`:

```ts
import { planClone, type CloneVersion } from '../src/environments/clone.service'

const v1: CloneVersion = { number: 1, content: { v: 1 }, contentHash: 'a'.repeat(64) }
const v2: CloneVersion = { number: 2, content: { v: 2 }, contentHash: 'b'.repeat(64) }
const versionOf = (id: string) => (id === 'one' ? v1 : id === 'two' ? v2 : null)

describe('planClone', () => {
  it('copies a published head as v1 whatever the flag says', () => {
    const row = { currentVersionId: 'one', publishedVersionId: 'one' }
    expect(planClone(row, versionOf, false)).toEqual({ published: v1, draft: null })
    expect(planClone(row, versionOf, true)).toEqual({ published: v1, draft: null })
  })

  it('adds the differing draft as v2 only when asked', () => {
    const row = { currentVersionId: 'two', publishedVersionId: 'one' }
    expect(planClone(row, versionOf, false)).toEqual({ published: v1, draft: null })
    expect(planClone(row, versionOf, true)).toEqual({ published: v1, draft: v2 })
  })

  it('copies an unpublished document only with drafts, as an unpublished v1', () => {
    const row = { currentVersionId: 'two', publishedVersionId: null }
    expect(planClone(row, versionOf, false)).toBeNull()
    expect(planClone(row, versionOf, true)).toEqual({ published: null, draft: v2 })
  })

  it('copies nothing for a row with no current version', () => {
    expect(planClone({ currentVersionId: null, publishedVersionId: null }, versionOf, true)).toBeNull()
    expect(planClone({ currentVersionId: 'gone', publishedVersionId: null }, versionOf, true)).toBeNull()
  })
})
```

`apps/api/test/migrate.spec.ts` — import `findOrphanedEnvironments` beside `syncEveryIndex`, `Types` from `mongoose`, and add inside `describe('the index migration', …)`:

```ts
  it('warns about rows under an environment that is gone, and deletes none of them', async () => {
    const projectId = new Types.ObjectId()
    const orphan = new Types.ObjectId()
    await connection.collection('documents').insertMany([
      { projectId, envId: orphan, key: 'a', locale: 'en-US', type: 'json', createdBy: 'user:0' },
      { projectId, envId: orphan, key: 'b', locale: 'en-US', type: 'json', createdBy: 'user:0' },
    ])
    expect(await findOrphanedEnvironments(connection)).toEqual([
      { projectId: String(projectId), count: 2 },
    ])
    expect(await connection.collection('documents').countDocuments({ envId: orphan })).toBe(2)
  })
```

`apps/api/test/clone.e2e-spec.ts`:

```ts
import type { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import request from 'supertest'
import { contentHash } from '../src/documents/content-hash'
import { Document, type DocumentDocument } from '../src/documents/schemas/document.schema'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../src/documents/schemas/document-version.schema'
import { CloneService, MAX_CLONE_DOCUMENTS, cloneTooLarge } from '../src/environments/clone.service'
import { Promotion, type PromotionDocument } from '../src/promotions/schemas/promotion.schema'
import {
  basicAuth,
  createEnvironment,
  createKey,
  createProject,
  delivery,
  docs,
  postEnvironment,
  registerAndLogin,
  type DocumentsClient,
  type TestProject,
} from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

type Fixture = { cookie: string[]; project: TestProject; main: DocumentsClient; mainId: string }

describe('cloning an environment', () => {
  let harness: TestApp
  let app: INestApplication
  let documents: Model<DocumentDocument>
  let versions: Model<DocumentVersionDocument>
  let records: Model<PromotionDocument>

  beforeAll(async () => {
    harness = await withTestApp()
    app = harness.app
    documents = app.get<Model<DocumentDocument>>(getModelToken(Document.name))
    versions = app.get<Model<DocumentVersionDocument>>(getModelToken(DocumentVersion.name))
    records = app.get<Model<PromotionDocument>>(getModelToken(Promotion.name))
  })
  afterAll(async () => {
    await harness?.close()
  })

  async function fixture(): Promise<Fixture> {
    const { cookie } = await registerAndLogin(app)
    const project = await createProject(app, cookie, { locales: ['en-US', 'de-DE'] })
    const main = docs(app, cookie, project.slug, 'main')
    const mainId = (
      await documents.db.collection('environments').findOne({ key: 'main', projectId: new Types.ObjectId(project.id) })
    )?._id.toString() as string
    return { cookie, project, main, mainId }
  }

  /**
   * `count` published documents straight through the models, each with one
   * version: a clone of more than one chunk needs more rows than a suite
   * should write through HTTP.
   */
  async function seedPublished(projectId: string, envId: string, count: number): Promise<void> {
    const pid = new Types.ObjectId(projectId)
    const eid = new Types.ObjectId(envId)
    const rows = Array.from({ length: count }, (_, index) => {
      const documentId = new Types.ObjectId()
      const versionId = new Types.ObjectId()
      const content = { n: index }
      return {
        document: {
          _id: documentId,
          projectId: pid,
          envId: eid,
          key: `bulk/${String(index).padStart(5, '0')}`,
          locale: 'en-US',
          type: 'json',
          createdBy: 'user:000000000000000000000000',
          currentVersionId: versionId,
          publishedVersionId: versionId,
        },
        version: {
          _id: versionId,
          documentId,
          projectId: pid,
          envId: eid,
          number: 1,
          content,
          contentHash: contentHash(content),
          createdBy: 'user:000000000000000000000000',
          publishedAt: new Date(),
        },
      }
    })
    await documents.insertMany(rows.map((row) => row.document), { ordered: false })
    await versions.insertMany(rows.map((row) => row.version), { ordered: false })
  }

  /** Every version of one document in one environment, oldest first. */
  async function versionsOf(envId: string, key: string) {
    const row = await documents
      .findOne({ envId: new Types.ObjectId(envId), key, locale: 'en-US' })
      .lean()
      .exec()
    if (!row) return []
    return versions.find({ documentId: row._id }).sort({ number: 1 }).lean().exec()
  }

  describe('what is copied', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      // A: published, then edited — a published head and a different draft.
      await fx.main.put('landing/a', 'en-US', { type: 'json', content: { v: 1 }, title: 'A' }).expect(200)
      await fx.main.publish([{ key: 'landing/a', locale: 'en-US' }]).expect(200)
      await fx.main.put('landing/a', 'en-US', { type: 'json', content: { v: 2 } }).expect(200)
      // B: published, current.
      await fx.main.put('landing/b', 'en-US', { type: 'md', content: '# B', tags: ['x'] }).expect(200)
      await fx.main.publish([{ key: 'landing/b', locale: 'en-US' }]).expect(200)
      // C: never published.
      await fx.main.put('landing/c', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      // D: deleted.
      await fx.main.put('landing/d', 'en-US', { type: 'json', content: { v: 1 } }).expect(200)
      await fx.main.del('landing/d', 'en-US').expect(204)
      // A page whose published head points at one component and whose draft at another.
      await fx.main.put('components/hero-a', 'en-US', { type: 'json', content: { t: 'a' } }).expect(200)
      await fx.main.put('components/hero-b', 'en-US', { type: 'json', content: { t: 'b' } }).expect(200)
      await fx.main
        .put('pages/home', 'en-US', { type: 'json', content: { hero: { $ref: 'components/hero-a' } } })
        .expect(200)
      await fx.main.publish([{ key: 'pages/home', locale: 'en-US' }]).expect(200)
      await fx.main
        .put('pages/home', 'en-US', { type: 'json', content: { hero: { $ref: 'components/hero-b' } } })
        .expect(200)
      // Folder settings and a schema.
      await fx.main.put('landing/_index', 'en-US', { type: 'json', content: { title: 'Landing' } }).expect(200)
      await fx.main.publish([{ key: 'landing/_index', locale: 'en-US' }]).expect(200)
      await fx.main
        .put('_schemas/hero', 'en-US', { type: 'json', content: { type: 'object' } })
        .expect(200)
      await fx.main.publish([{ key: '_schemas/hero', locale: 'en-US' }]).expect(200)
    })

    it('copies every published head as v1 and leaves drafts behind', async () => {
      const preview = await createEnvironment(app, fx.cookie, fx.project.slug, {
        key: 'preview',
        name: 'Preview',
        cloneFrom: 'main',
      })
      expect(preview).toMatchObject({ key: 'preview', name: 'Preview', isDefault: false })
      const cloned = docs(app, fx.cookie, fx.project.slug, 'preview')

      const a = await cloned.get('landing/a', 'en-US').expect(200)
      expect(a.body).toMatchObject({
        version: 1,
        publishedVersion: 1,
        content: { v: 1 },
        title: 'A',
      })
      const b = await cloned.get('landing/b', 'en-US').expect(200)
      expect(b.body).toMatchObject({ type: 'md', version: 1, publishedVersion: 1, tags: ['x'] })
      await cloned.get('landing/c', 'en-US').expect(404)
      await cloned.get('landing/d', 'en-US').expect(404)
      expect((await cloned.get('landing/_index', 'en-US').expect(200)).body.publishedVersion).toBe(1)
      expect((await cloned.get('_schemas/hero', 'en-US').expect(200)).body.publishedVersion).toBe(1)

      const history = await versionsOf(preview.id, 'landing/a')
      expect(history).toHaveLength(1)
      expect(history[0]).toMatchObject({
        number: 1,
        message: 'Cloned from main',
        publishedAt: expect.any(Date),
        unpublishedAt: null,
        origin: { kind: 'clone', fromEnvKey: 'main', fromVersion: 1 },
      })

      // `refs[]` follows the head that was copied, not the draft left behind.
      const home = await documents
        .findOne({ envId: new Types.ObjectId(preview.id), key: 'pages/home' })
        .lean()
        .exec()
      expect(home?.refs).toEqual(['components/hero-a'])

      // The record: a clone at the top of the new environment's list.
      const record = await records.findOne({ toEnvId: new Types.ObjectId(preview.id) }).lean().exec()
      expect(record).toMatchObject({
        kind: 'clone',
        fromKey: 'main',
        toKey: 'preview',
        message: 'Cloned from main',
        // a, b, pages/home, landing/_index and _schemas/hero: the five with a
        // published head. The components were never published, c was not, and
        // d is deleted.
        counts: { created: 5, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 },
        entries: [],
      })
      expect(String(history[0].origin?.promotionId)).toBe(String(record?._id))
    })

    it('copies the differing draft as v2, and an unpublished document as v1, with includeDrafts', async () => {
      const preview = await createEnvironment(app, fx.cookie, fx.project.slug, {
        key: 'drafts',
        name: 'With drafts',
        cloneFrom: 'main',
        includeDrafts: true,
      })
      const cloned = docs(app, fx.cookie, fx.project.slug, 'drafts')
      const a = await cloned.get('landing/a', 'en-US').expect(200)
      expect(a.body).toMatchObject({ version: 2, publishedVersion: 1, content: { v: 2 } })
      const history = await versionsOf(preview.id, 'landing/a')
      expect(history.map((version) => [version.number, version.publishedAt !== null])).toEqual([
        [1, true],
        [2, false],
      ])
      expect(history[1].origin).toMatchObject({ kind: 'clone', fromVersion: 2 })
      const c = await cloned.get('landing/c', 'en-US').expect(200)
      expect(c.body).toMatchObject({ version: 1, publishedVersion: null })
      const home = await documents
        .findOne({ envId: new Types.ObjectId(preview.id), key: 'pages/home' })
        .lean()
        .exec()
      expect(home?.refs).toEqual(['components/hero-b'])
    })

    it('serves the clone’s published content through delivery, from an empty cache', async () => {
      const key = await createKey(app, fx.cookie, fx.project.slug, {
        kind: 'delivery',
        scopes: ['content:read'],
        env: 'preview',
      })
      const site = delivery(app, fx.project.slug, 'preview', basicAuth(key.keyId, key.secret))
      const a = await site.content('landing/a', { locale: 'en-US' }).expect(200)
      expect(a.body.content).toEqual({ v: 1 })
      await site.content('landing/c', { locale: 'en-US' }).expect(404)
    })

    it('leaves the source untouched', async () => {
      const a = await fx.main.get('landing/a', 'en-US').expect(200)
      expect(a.body).toMatchObject({ version: 2, publishedVersion: 1 })
      expect(await versionsOf(fx.mainId, 'landing/a')).toHaveLength(2)
    })
  })

  describe('what is refused', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('refuses a source the project does not have, and drafts without a source', async () => {
      const unknown = await postEnvironment(app, fx.cookie, fx.project.slug, {
        key: 'x',
        name: 'X',
        cloneFrom: 'nope',
      }).expect(422)
      expect(unknown.body).toMatchObject({
        message: 'Could not create the environment.',
        fields: { cloneFrom: 'No such environment.' },
      })
      const drafts = await postEnvironment(app, fx.cookie, fx.project.slug, {
        key: 'x',
        name: 'X',
        includeDrafts: true,
      }).expect(422)
      expect(drafts.body.fields).toEqual({ includeDrafts: 'Choose an environment to clone first.' })
      const taken = await postEnvironment(app, fx.cookie, fx.project.slug, {
        key: 'main',
        name: 'Main again',
        cloneFrom: 'main',
      }).expect(422)
      expect(taken.body.fields).toEqual({
        key: 'This project already has an environment with that key.',
      })
    })

    it('still creates an empty environment when no source is named', async () => {
      const created = await createEnvironment(app, fx.cookie, fx.project.slug, { key: 'empty', name: 'Empty' })
      expect(await documents.countDocuments({ envId: new Types.ObjectId(created.id) })).toBe(0)
      expect(await records.countDocuments({ toEnvId: new Types.ObjectId(created.id) })).toBe(0)
    })

    it('refuses a source over the bound with the sentence that names the fix, writing nothing', async () => {
      const large = await fixture()
      const rows = Array.from({ length: MAX_CLONE_DOCUMENTS + 1 }, (_, index) => ({
        projectId: new Types.ObjectId(large.project.id),
        envId: new Types.ObjectId(large.mainId),
        key: `bulk/${index}`,
        locale: 'en-US',
        type: 'json',
        createdBy: 'user:000000000000000000000000',
      }))
      await documents.insertMany(rows, { ordered: false })
      const res = await postEnvironment(app, large.cookie, large.project.slug, {
        key: 'big',
        name: 'Big',
        cloneFrom: 'main',
      }).expect(422)
      expect(res.body.fields).toEqual({ cloneFrom: cloneTooLarge('main', MAX_CLONE_DOCUMENTS + 1) })
      expect(cloneTooLarge('main', 23_410)).toBe(
        'main holds 23 410 documents; a clone copies at most 20 000. Create the environment empty and promote it in scopes.',
      )
      const list = await request(app.getHttpServer())
        .get(`/api/v1/projects/${large.project.slug}/environments`)
        .set('Cookie', large.cookie)
        .expect(200)
      expect((list.body as { key: string }[]).map((env) => env.key)).toEqual(['main'])
    }, 30_000)
  })

  describe('a clone of more than one chunk', () => {
    let fx: Fixture
    const service = () => app.get(CloneService)

    beforeAll(async () => {
      fx = await fixture()
      await seedPublished(fx.project.id, fx.mainId, 1_200)
    })
    afterEach(() => {
      service().betweenChunks = null
    })

    it('is invisible until the last insert, then holds every document', async () => {
      const seen: { listed: string[]; documents: number; probe: number }[] = []
      service().betweenChunks = async () => {
        const list = await request(app.getHttpServer())
          .get(`/api/v1/projects/${fx.project.slug}/environments`)
          .set('Cookie', fx.cookie)
          .expect(200)
        const probe = await docs(app, fx.cookie, fx.project.slug, 'preview').list()
        seen.push({
          listed: (list.body as { key: string }[]).map((env) => env.key),
          documents: await documents.countDocuments({ projectId: new Types.ObjectId(fx.project.id), key: /^bulk\// }),
          probe: probe.status,
        })
      }
      const preview = await createEnvironment(app, fx.cookie, fx.project.slug, {
        key: 'preview',
        name: 'Preview',
        cloneFrom: 'main',
      })
      // Two pauses: after the first chunk and after the second; rows were
      // landing the whole time, and the environment was there for none of it.
      expect(seen).toHaveLength(2)
      for (const state of seen) {
        expect(state.listed).toEqual(['main'])
        expect(state.probe).toBe(404)
        expect(state.documents).toBeGreaterThan(1_200)
      }
      expect(await documents.countDocuments({ envId: new Types.ObjectId(preview.id) })).toBe(1_200)
      expect(await versions.countDocuments({ envId: new Types.ObjectId(preview.id) })).toBe(1_200)
      const record = await records.findOne({ toEnvId: new Types.ObjectId(preview.id) }).lean().exec()
      expect(record?.counts.created).toBe(1_200)
    }, 30_000)

    it('removes every row it wrote when the key is taken by the time it finishes', async () => {
      const before = await documents.countDocuments({ projectId: new Types.ObjectId(fx.project.id) })
      service().betweenChunks = async () => {
        // Somebody creates the key while the copy is running.
        service().betweenChunks = null
        await createEnvironment(app, fx.cookie, fx.project.slug, { key: 'raced', name: 'Raced' })
      }
      const res = await postEnvironment(app, fx.cookie, fx.project.slug, {
        key: 'raced',
        name: 'Raced by a clone',
        cloneFrom: 'main',
      }).expect(422)
      expect(res.body.fields).toEqual({
        key: 'This project already has an environment with that key.',
      })
      // Every row under the provisional id is gone: the count is back to what
      // it was, plus nothing — the empty `raced` holds no documents.
      expect(await documents.countDocuments({ projectId: new Types.ObjectId(fx.project.id) })).toBe(before)
      const known = await documents.db.collection('environments').distinct('_id', { projectId: new Types.ObjectId(fx.project.id) })
      expect(
        await documents.countDocuments({
          projectId: new Types.ObjectId(fx.project.id),
          envId: { $nin: known },
        }),
      ).toBe(0)
    }, 30_000)

    /**
     * Pins the sibling's contract: the environment-deletion route, as
     * introduced by the locales-environments plan, removes a cloned
     * environment's rows *and* its records — a clone is an ordinary
     * environment to it, and the `promotions` rows are indexed on `(projectId,
     * _id)` for exactly this sweep (§3.1).
     */
    it('is deleted like any environment, records included', async () => {
      const preview = await createEnvironment(app, fx.cookie, fx.project.slug, {
        key: 'doomed',
        name: 'Doomed',
        cloneFrom: 'main',
      })
      await request(app.getHttpServer())
        .delete(`/api/v1/projects/${fx.project.slug}/envs/doomed`)
        .set('Cookie', fx.cookie)
        .expect(204)
      const envId = new Types.ObjectId(preview.id)
      expect(await documents.countDocuments({ envId })).toBe(0)
      expect(await versions.countDocuments({ envId })).toBe(0)
      expect(await records.countDocuments({ toEnvId: envId })).toBe(0)
    }, 30_000)
  })
})
```

(`documents.db.collection('environments')` reads the environment row the fixture needs without a second model import; `TestProject` is what `createProject` answers.)

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- clone-plan clone.e2e migrate.spec`
Expected: FAIL — `clone.service` and `findOrphanedEnvironments` do not exist; `cloneFrom` is stripped by the create schema and an empty `preview` is created.

- [ ] **Step 3: The clone service**

`apps/api/src/environments/environments.service.ts` — lift the sentence: `export const ENVIRONMENT_KEY_TAKEN = 'This project already has an environment with that key.'` above the class, and use it in `create`.

Create `apps/api/src/environments/clone.service.ts`:

```ts
import { Injectable, Logger, NotFoundException } from '@nestjs/common'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import { actorRef, type Actor } from '../auth/actor'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import type { ListCursor } from '../documents/inputs'
import type { DocumentMetadata } from '../documents/metadata'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { MAX_COMPARE_DOCUMENTS, NO_SUCH_ENVIRONMENT, withThousands } from '../promotions/inputs'
import { Promotion, type PromotionDocument } from '../promotions/schemas/promotion.schema'
import { collectReferences, refKeysOf } from '../schemas/references'
import { isSchemaKey } from '../schemas/schema-key'
import { ENVIRONMENT_KEY_TAKEN, EnvironmentsService } from './environments.service'
import { Environment, type EnvironmentDocument } from './schemas/environment.schema'

/**
 * How many documents a clone copies per transaction.
 *
 * Five hundred documents and their versions is the size class `sync/bulk` and
 * a promotion already hold open; one transaction over forty thousand rows is
 * past what a replica set will keep.
 */
export const CLONE_CHUNK = 500

/** The most a clone copies — the compare's bound, for the compare's reason. */
export const MAX_CLONE_DOCUMENTS = MAX_COMPARE_DOCUMENTS

const COULD_NOT_CREATE = 'Could not create the environment.'

/** What `includeDrafts` is told when it arrives without a source. */
export const CHOOSE_SOURCE_FIRST = 'Choose an environment to clone first.'

/** The message every cloned version carries. */
export const clonedFrom = (from: string): string => `Cloned from ${from}`

/** What a source past the bound is told, with the fix named. */
export const cloneTooLarge = (from: string, count: number): string =>
  `${from} holds ${withThousands(count)} documents; a clone copies at most ` +
  `${withThousands(MAX_CLONE_DOCUMENTS)}. Create the environment empty and promote it in scopes.`

/** What `POST /environments` asks for when it names a source. */
export type CloneInput = { key: string; name: string; cloneFrom: string; includeDrafts: boolean }

/** A source version, as much of it as a copy needs. */
export type CloneVersion = { number: number; content: unknown; contentHash: string }

/** What one source document becomes: a published v1, a draft after it, both, or nothing. */
export type ClonePlan = { published: CloneVersion | null; draft: CloneVersion | null }

/**
 * The table in §6.1, and nothing else.
 *
 * A published head is always copied, as v1 and live. A current head that
 * differs from it is copied as a draft v2 only with `includeDrafts`; a
 * document that has never been published is copied — as an unpublished v1 —
 * only with `includeDrafts`, because a document nobody could read is not
 * part of what a preview environment starts from. A row with no current
 * version (a write that failed halfway) is nothing to copy. Pure, so the table
 * is testable without a database.
 */
export function planClone(
  row: { currentVersionId: string | null; publishedVersionId: string | null },
  versionOf: (id: string) => CloneVersion | null,
  includeDrafts: boolean,
): ClonePlan | null {
  const current = row.currentVersionId ? versionOf(row.currentVersionId) : null
  if (!current) return null
  const published = row.publishedVersionId ? versionOf(row.publishedVersionId) : null
  if (published) {
    const differs = row.publishedVersionId !== row.currentVersionId
    return { published, draft: includeDrafts && differs ? current : null }
  }
  return includeDrafts ? { published: null, draft: current } : null
}

/** A source row as the copy reads it. */
type SourceRow = DocumentMetadata & {
  _id: Types.ObjectId
  key: string
  locale: string
  type: string
  currentVersionId?: Types.ObjectId | null
  publishedVersionId?: Types.ObjectId | null
}

/** What every row and version of one clone shares. */
type CloneIdentity = {
  envId: Types.ObjectId
  promotionId: Types.ObjectId
  now: Date
  /** `user:<id>`: a clone is owner-only, so it is always a person. */
  by: string
  includeDrafts: boolean
}

/** What one chunk did, and where the next one starts. */
type Chunk = { created: number; last: ListCursor | null }

/**
 * An environment created as a copy of another.
 *
 * A copy, not a save: it reads rows and versions and inserts rows and
 * versions, and never calls the write path — every body was accepted when it
 * was saved on the source, and validating twenty thousand documents would
 * make a clone a validation run. History collapses to one version per
 * document (two with drafts); `origin` says which head each came from.
 *
 * The environment row is inserted *last*, after every chunk has committed,
 * under an id minted at the start: until that insert the environment is not
 * listed, `byKey` answers 404 and delivery has nothing to serve, so a clone in
 * progress is invisible rather than half-visible. Any failure removes every
 * row written under the provisional id; a crash between a chunk and that
 * clean-up leaves rows the migrate job warns about and the deletion sweep
 * removes.
 */
@Injectable()
export class CloneService {
  private readonly logger = new Logger(CloneService.name)

  /**
   * Awaited between chunks when set. A test hook, `null` outside tests: it is
   * the only way a suite can observe a clone mid-way — that the environment
   * is invisible, that a key taken in the meantime is honoured.
   */
  betweenChunks: (() => Promise<void>) | null = null

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>,
    private readonly lookup: EnvironmentsService,
  ) {}

  async clone(
    project: ProjectDocument,
    actor: Actor,
    input: CloneInput,
  ): Promise<EnvironmentDocument> {
    const source = await this.source(project, input.cloneFrom)
    // Up front as well as at the end: a copy that would end in a duplicate
    // key is twenty thousand rows written to be deleted. The final insert
    // still settles the race, as only a unique index can.
    if (await this.environments.exists({ projectId: project._id, key: input.key })) {
      throw new FieldValidationException({ key: ENVIRONMENT_KEY_TAKEN }, COULD_NOT_CREATE)
    }
    const total = await this.documents
      .countDocuments({ projectId: project._id, envId: source._id, deletedAt: null })
      .exec()
    if (total > MAX_CLONE_DOCUMENTS) {
      throw new FieldValidationException(
        { cloneFrom: cloneTooLarge(source.key, total) },
        COULD_NOT_CREATE,
      )
    }

    const clone: CloneIdentity = {
      envId: new Types.ObjectId(),
      promotionId: new Types.ObjectId(),
      now: new Date(),
      by: actorRef(actor),
      includeDrafts: input.includeDrafts,
    }
    try {
      let created = 0
      let after: ListCursor | null = null
      for (;;) {
        const chunk = await this.copyChunk(project, source, clone, after)
        created += chunk.created
        if (!chunk.last) break
        after = chunk.last
        if (this.betweenChunks) await this.betweenChunks()
      }
      return await this.finish(project, source, clone, input, created)
    } catch (err) {
      await this.discard(clone.envId)
      if (isDuplicateKeyOn(err, 'key')) {
        throw new FieldValidationException({ key: ENVIRONMENT_KEY_TAKEN }, COULD_NOT_CREATE)
      }
      throw err
    }
  }

  /**
   * One chunk: up to `CLONE_CHUNK` source rows in key order, their current and
   * published versions in one `$in`, and the copies inserted in one
   * transaction.
   *
   * Keyset on `(key, locale)` rather than `skip`: the source is live content
   * somebody may be editing, and a counted offset would shift under a save.
   */
  private async copyChunk(
    project: ProjectDocument,
    source: EnvironmentDocument,
    clone: CloneIdentity,
    after: ListCursor | null,
  ): Promise<Chunk> {
    const session = await this.connection.startSession()
    let chunk: Chunk = { created: 0, last: null }
    try {
      await session.withTransaction(async () => {
        const rows = await this.documents
          .find({
            projectId: project._id,
            envId: source._id,
            deletedAt: null,
            ...(after
              ? {
                  $or: [
                    { key: { $gt: after.key } },
                    { key: after.key, locale: { $gt: after.locale } },
                  ],
                }
              : {}),
          })
          .select({
            key: 1,
            locale: 1,
            type: 1,
            title: 1,
            order: 1,
            tags: 1,
            searchable: 1,
            schemaName: 1,
            currentVersionId: 1,
            publishedVersionId: 1,
          })
          .sort({ key: 1, locale: 1 })
          .limit(CLONE_CHUNK)
          .session(session)
          .lean<SourceRow[]>()
          .exec()

        const ids = [
          ...new Set(
            rows
              .flatMap((row) => [row.currentVersionId, row.publishedVersionId])
              .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
              .map(String),
          ),
        ]
        const found = ids.length
          ? await this.versions
              .find({ _id: { $in: ids } })
              .select({ number: 1, content: 1, contentHash: 1 })
              .session(session)
              .lean<(CloneVersion & { _id: Types.ObjectId })[]>()
              .exec()
          : []
        const byId = new Map(found.map((version) => [String(version._id), version]))
        const versionOf = (id: string): CloneVersion | null => byId.get(id) ?? null

        const documentRows: Record<string, unknown>[] = []
        const versionRows: Record<string, unknown>[] = []
        for (const row of rows) {
          const plan = planClone(
            {
              currentVersionId: row.currentVersionId ? String(row.currentVersionId) : null,
              publishedVersionId: row.publishedVersionId ? String(row.publishedVersionId) : null,
            },
            versionOf,
            clone.includeDrafts,
          )
          if (!plan) continue

          const documentId = new Types.ObjectId()
          let number = 0
          const write = (copy: CloneVersion, published: boolean): Types.ObjectId => {
            const _id = new Types.ObjectId()
            versionRows.push({
              _id,
              documentId,
              projectId: project._id,
              envId: clone.envId,
              number: ++number,
              content: copy.content,
              contentHash: copy.contentHash,
              message: clonedFrom(source.key),
              createdBy: clone.by,
              createdAt: clone.now,
              publishedAt: published ? clone.now : null,
              unpublishedAt: null,
              origin: {
                kind: 'clone',
                fromEnvKey: source.key,
                fromVersion: copy.number,
                promotionId: clone.promotionId,
              },
            })
            return _id
          }
          let publishedVersionId: Types.ObjectId | null = null
          let currentVersionId: Types.ObjectId | null = null
          if (plan.published) {
            publishedVersionId = write(plan.published, true)
            currentVersionId = publishedVersionId
          }
          if (plan.draft) currentVersionId = write(plan.draft, false)
          // `refs[]` follows the head that becomes current — the draft when it
          // was copied, else the published body — not the source row's, which
          // follows a draft this clone may be leaving behind.
          const head = plan.draft ?? plan.published
          documentRows.push({
            _id: documentId,
            projectId: project._id,
            envId: clone.envId,
            key: row.key,
            locale: row.locale,
            type: row.type,
            title: row.title ?? null,
            order: row.order,
            tags: row.tags,
            searchable: row.searchable ?? null,
            schemaName: row.schemaName ?? null,
            refs: refsOf(row.key, row.type, head?.content),
            currentVersionId,
            publishedVersionId,
            createdBy: clone.by,
            deletedAt: null,
            createdAt: clone.now,
            updatedAt: clone.now,
          })
        }

        if (documentRows.length > 0) {
          await this.documents.insertMany(documentRows, { session })
          await this.versions.insertMany(versionRows, { session })
        }
        const last = rows[rows.length - 1]
        chunk = {
          created: documentRows.length,
          last: rows.length === CLONE_CHUNK && last ? { key: last.key, locale: last.locale } : null,
        }
      })
    } finally {
      await session.endSession()
    }
    return chunk
  }

  /**
   * The environment row and its record, in one transaction, once every chunk
   * has committed. A duplicate key here — somebody created the key while the
   * copy ran — comes back out to `clone`, which discards the rows.
   */
  private async finish(
    project: ProjectDocument,
    source: EnvironmentDocument,
    clone: CloneIdentity,
    input: CloneInput,
    created: number,
  ): Promise<EnvironmentDocument> {
    const session = await this.connection.startSession()
    let environment: EnvironmentDocument | undefined
    try {
      await session.withTransaction(async () => {
        const [row] = await this.environments.create(
          [
            {
              _id: clone.envId,
              projectId: project._id,
              key: input.key,
              name: input.name,
              isDefault: false,
            },
          ],
          { session },
        )
        await this.promotions.create(
          [
            {
              _id: clone.promotionId,
              projectId: project._id,
              kind: 'clone',
              fromEnvId: source._id,
              fromKey: source.key,
              toEnvId: clone.envId,
              toKey: input.key,
              actor: clone.by,
              at: clone.now,
              scope: null,
              publish: false,
              message: clonedFrom(source.key),
              counts: {
                created,
                updated: 0,
                unchanged: 0,
                deleted: 0,
                notFound: 0,
                published: 0,
              },
              entries: [],
            },
          ],
          { session },
        )
        environment = row
      })
    } finally {
      await session.endSession()
    }
    if (!environment) throw new Error('The clone transaction committed nothing.')
    return environment
  }

  /**
   * Removes every row written under the provisional id.
   *
   * Best effort, and logged rather than thrown: the failure being answered is
   * the one worth hearing about, and the rows left behind are exactly what the
   * migrate warning and the deletion sweep exist for.
   */
  private async discard(envId: Types.ObjectId): Promise<void> {
    try {
      await this.versions.deleteMany({ envId }).exec()
      await this.documents.deleteMany({ envId }).exec()
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.logger.error(`Could not remove the rows of an abandoned clone ${String(envId)}: ${reason}`)
    }
  }

  /** The source, or the 422 that says the project has no such environment. */
  private async source(project: ProjectDocument, cloneFrom: string): Promise<EnvironmentDocument> {
    try {
      return await this.lookup.byKey(project._id.toString(), cloneFrom)
    } catch (err) {
      if (err instanceof NotFoundException) {
        throw new FieldValidationException({ cloneFrom: NO_SUCH_ENVIRONMENT }, COULD_NOT_CREATE)
      }
      throw err
    }
  }
}

/** `refs[]` as a save would extract it: distinct sorted keys, none for a schema or a non-json body. */
function refsOf(key: string, type: string, content: unknown): string[] {
  if (type !== 'json' || isSchemaKey(key)) return []
  return refKeysOf(collectReferences(content))
}
```

(When the file-storage plan's `documents.assets[]` is on the branch, the document row also carries `assets: assetIdsOf(collectAssetReferences(head?.content))` beside `refs` — the same recomputation, for the same reason; add it in this task if `apps/api/src/assets/asset-references.ts` exists, otherwise nothing.)

- [ ] **Step 4: The route, the module and the orphan warning**

`apps/api/src/environments/environments.controller.ts`:

```ts
import { Body, Controller, Get, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { z } from 'zod'
import type { Actor } from '../auth/actor'
import { ActorGuard } from '../auth/guards/actor.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { BAD_SLUG, SLUG_PATTERN } from '../common/slug'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view, viewArray } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { CHOOSE_SOURCE_FIRST, CloneService } from './clone.service'
import { EnvironmentsService } from './environments.service'
import { toEnvironmentView, type EnvironmentView } from './views'

const createEnvironmentSchema = z
  .object({
    key: z
      .string('Enter a key.')
      .trim()
      .toLowerCase()
      .min(2, 'Use at least 2 characters.')
      .max(64, 'Use at most 64 characters.')
      .regex(SLUG_PATTERN, BAD_SLUG),
    name: z
      .string('Enter a name.')
      .trim()
      .min(1, 'Enter a name.')
      .max(200, 'Use at most 200 characters.'),
    /** The key of an environment in this project to copy; absent, the environment starts empty. */
    cloneFrom: z
      .string('Name the environment to clone.')
      .trim()
      .toLowerCase()
      .min(1, 'Name the environment to clone.')
      .optional(),
    /** Whether each document's differing draft is copied as a second version. Only with `cloneFrom`. */
    includeDrafts: z.boolean('Choose yes or no.').optional(),
  })
  .superRefine((body, ctx) => {
    // Only meaningful with a source: sent without one it is a form that has
    // lost half its answer, and refusing it says which half.
    if (body.includeDrafts !== undefined && body.cloneFrom === undefined) {
      ctx.addIssue({ code: 'custom', path: ['includeDrafts'], message: CHOOSE_SOURCE_FIRST })
    }
  })
```

The class gains `private readonly cloning: CloneService` in its constructor; `create` becomes:

```ts
  /**
   * Owners only. An environment is part of the project's shape rather than its
   * content, and every one of them is another copy for editors to keep in step.
   *
   * With `cloneFrom`, the copy: there is no second route, because a cloned
   * environment is created the way any environment is and the difference is
   * what it starts with.
   */
  @Post()
  @RequireRole('owner')
  @ApiRoute({
    id: 'environments.create',
    summary: 'Create an environment',
    description:
      'Owners only. An environment is part of the project’s shape rather than its ' +
      'content, and every one of them is another copy for editors to keep in step. ' +
      'Never the default — that is decided when the project is created. With ' +
      '`cloneFrom`, the environment starts as a copy of the one named: every published ' +
      'document becomes version 1, live; with `includeDrafts`, a differing draft becomes ' +
      'version 2 and an unpublished document becomes an unpublished version 1. History ' +
      'is not copied, nothing is validated, assets need no copy (they are project-wide), ' +
      'and each version’s history says which head it came from. A source holding more ' +
      'than 20 000 live documents is refused with 422 on `cloneFrom`; the copy runs in ' +
      'chunks of 500 and the environment appears only once it is complete — a failure ' +
      'part-way leaves nothing. A clone is recorded under the new environment’s ' +
      '`promotions` with `kind: "clone"`.',
    auth: [SESSION_AUTH],
    params: ['project'],
    body: createEnvironmentSchema,
    status: 201,
    response: view('EnvironmentView'),
    responseDescription: 'The environment that was created.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async create(@Req() req: Request, @Body() body: unknown): Promise<EnvironmentView> {
    const parsed = createEnvironmentSchema.safeParse(body)
    if (!parsed.success) {
      throw new FieldValidationException(
        zodToFields(parsed.error),
        'Could not create the environment.',
      )
    }
    const { key, name, cloneFrom, includeDrafts } = parsed.data
    const project = projectOf(req)
    const created =
      cloneFrom === undefined
        ? await this.environments.create(project._id.toString(), key, name)
        : await this.cloning.clone(project, actorOf(req), {
            key,
            name,
            cloneFrom,
            includeDrafts: includeDrafts ?? false,
          })
    return toEnvironmentView(created)
  }
```

and, after the class:

```ts
/** The actor `ActorGuard` left behind; a 401 rather than a crash if a refactor loses the guard. */
function actorOf(req: Request): Actor {
  if (!req.actor) throw new UnauthorizedException(NOT_SIGNED_IN)
  return req.actor
}
```

`apps/api/src/projects/projects.module.ts` — import `CloneService` from `../environments/clone.service`, the `Document`/`DocumentSchema`, `DocumentVersion`/`DocumentVersionSchema` and `Promotion`/`PromotionSchema` pairs, and:

```ts
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Membership.name, schema: MembershipSchema },
      { name: Environment.name, schema: EnvironmentSchema },
      // The three content models `CloneService` copies between, registered
      // here rather than reached through `DocumentsModule` — which imports
      // this module and cannot be imported back. `forFeature` hands back the
      // connection's existing model when one is compiled already, so there is
      // one `Document` model however many modules name it.
      { name: Document.name, schema: DocumentSchema },
      { name: DocumentVersion.name, schema: DocumentVersionSchema },
      { name: Promotion.name, schema: PromotionSchema },
    ]),
```

with `providers: [ProjectsService, MembershipsService, EnvironmentsService, CloneService, ProjectRoleGuard]`.

`apps/api/scripts/migrate.ts` — add `import type { Types } from 'mongoose'` (beside `Connection`) and, after `syncEveryIndex`:

```ts
/** One project whose `documents` name an environment that no longer exists. */
export type OrphanReport = { projectId: string; count: number }

/**
 * Rows under an `envId` no environment has.
 *
 * A clone that crashed between a chunk and its clean-up, or a promotion whose
 * target was deleted mid-transaction, leaves rows nothing can reach (§6.2,
 * §8.8). Reported, never deleted: the environment-deletion route's sweep is
 * the delete, and a migration that removed content on its own initiative
 * would be the one nobody could run twice without reading it first.
 */
export async function findOrphanedEnvironments(connection: Connection): Promise<OrphanReport[]> {
  const documents = connection.collection('documents')
  const envIds = (await documents.distinct('envId')) as Types.ObjectId[]
  if (envIds.length === 0) return []
  const known = new Set(
    (
      await connection
        .collection('environments')
        .find({ _id: { $in: envIds } }, { projection: { _id: 1 } })
        .toArray()
    ).map((row) => String(row._id)),
  )
  const orphans = envIds.filter((id) => !known.has(String(id)))
  if (orphans.length === 0) return []
  const counts = await documents
    .aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { envId: { $in: orphans } } },
      { $group: { _id: '$projectId', count: { $sum: 1 } } },
    ])
    .toArray()
  return counts.map((row) => ({ projectId: String(row._id), count: row.count }))
}
```

and in `migrate()`, after the index lines and before `migrate.complete`:

```ts
    for (const orphan of await findOrphanedEnvironments(connection)) {
      process.stdout.write(`${JSON.stringify({ event: 'environment.orphaned', ...orphan })}\n`)
    }
```

- [ ] **Step 5: Regenerate the contract, run the tests, lint**

Run: `npm run openapi && npm test -w apps/api -- clone-plan clone.e2e migrate.spec openapi.spec projects.e2e views.e2e` then `npm test -w apps/api && npm run lint`.
Expected: PASS; `openapi.json`'s `environments.create` body gains `cloneFrom` and `includeDrafts`.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src apps/api/scripts apps/api/test openapi.json
git commit -m "feat(api): clone an environment on create

POST …/environments with cloneFrom copies the source's heads under an id
minted at the start, 500 documents and their versions per transaction, and
inserts the environment row last so a clone in progress is invisible rather
than half-visible; includeDrafts copies a differing draft as a second
version. A failure removes every row written; the migrate job warns about
rows under an environment that is gone, and deletes none."
```

---

### Task 5: The audit routes, `VersionView.promotedFrom`, the rate limit and the permissions

**Files:**
- Create: `apps/api/src/promotions/promotions-query.service.ts`, `apps/api/src/promotions/promotion-rate-limit.guard.ts`
- Modify: `apps/api/src/promotions/{promotions.controller.ts, promotions.module.ts}`, `apps/api/src/projects/projects.module.ts`, `apps/api/src/environments/environments.controller.ts`, `apps/api/src/documents/{views.ts, views.schema.ts}`, `apps/api/src/auth/rate-limit.ts`, `apps/api/src/config/config.schema.ts`, `apps/api/src/openapi/parameters.ts`, `.env.example`, `turbo.json`, `apps/api/test/setup.ts`, `apps/api/test/{config.spec.ts, openapi.spec.ts, views.e2e-spec.ts, promotion.e2e-spec.ts}`, `docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md` (§3.3)
- Regenerate: `openapi.json`

**Interfaces:**
- Produces: `PromotionsQueryService.list(ctx, { limit, cursor? }): Promise<PromotionPage>`, `.byId(ctx, id): Promise<PromotionView>`; `PromotionRateLimitGuard`; `PROMOTION_RATE_LIMIT_DEFAULT = 60`, `PROMOTION_RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000`; `AppConfig.promotionRateLimit`, `AppConfig.promotionRateLimitWindowMs`; `DocumentVersionView.promotedFrom: { kind: OriginKind; env: string; version: number } | null`; the `id` path parameter; operations `promotions.list`, `promotions.get`.
- Consumes: `Promotion` model, `DocumentVersion.origin` (Task 1); `promotionsQuerySchema`, `decodePromotionCursor`, `encodePromotionCursor`, `isRecordId`, `NO_SUCH_PROMOTION`, `COULD_NOT_LIST_PROMOTIONS`, `toPromotionSummaryView`, `toPromotionView`, `PromotionRow`, `parse` (Task 2); `RateLimitGuard.with`, `actorRef`, `NOT_SIGNED_IN`, `CONFIG_VARIABLES`.

- [ ] **Step 1: Write the failing tests**

`apps/api/test/config.spec.ts` — the two rate-limit tests gain the third budget:

```ts
    expect(config.promotionRateLimit).toBe(60)
    expect(config.promotionRateLimitWindowMs).toBe(60_000)
```

in `trusts no proxy and ships the default…`, and in `reads the proxy hop count and the rate limit from the environment` add `PROMOTION_RATE_LIMIT: '7', PROMOTION_RATE_LIMIT_WINDOW_MS: '2000'` to the input and:

```ts
    expect(config.promotionRateLimit).toBe(7)
    expect(config.promotionRateLimitWindowMs).toBe(2000)
```

(`env-example.spec.ts` needs no new case: it already asserts `.env.example` and `turbo.json` name exactly `CONFIG_VARIABLES`, so it goes red the moment the schema gains a variable and green once Step 4 lists it.)

`apps/api/test/openapi.spec.ts` — `ROUTES` gains, after `…/promote`: `'/api/v1/projects/{project}/envs/{env}/promotions'` and `'/api/v1/projects/{project}/envs/{env}/promotions/{id}'`.

`apps/api/test/views.e2e-spec.ts` — import `promotionPageSchema, promotionViewSchema` and add:

```ts
  it('answers the promotion listing and record as `PromotionPage` and `PromotionView` describe', async () => {
    const client = promotions(app, owner.cookie, project.slug, 'main')
    const listed = await client.list()
    expect(listed.status).toBe(200)
    expectMatches(promotionPageSchema, listed.body)
    expect(listed.body.items.length).toBeGreaterThan(0)
    const record = await client.get(listed.body.items[0].id as string)
    expect(record.status).toBe(200)
    expectMatches(promotionViewSchema, record.body)
  })
```

(the promote case Task 3 added runs before it, so there is a record to read; the history case already runs `versionPageSchema` over a page, which now carries `promotedFrom` and stays strict.)

`apps/api/test/promotion.e2e-spec.ts` — three blocks. The audit and history block after `describe('promote', …)`:

```ts
  describe('the audit trail', () => {
    let fx: Fixture
    let ids: string[]

    beforeAll(async () => {
      fx = await fixture()
      await fx.write('staging', 'landing/one', { v: 1 })
      await fx.write('staging', 'landing/two', { v: 1 })
      await fx.write('staging', 'landing/three', { v: 1 })
      ids = []
      for (const [key, publish] of [
        ['landing/one', false],
        ['landing/two', true],
        ['landing/three', false],
      ] as const) {
        const res = await fx.api
          .promote({ from: 'staging', scope: [{ prefix: 'landing/' }], entries: [{ key }], publish })
          .expect(200)
        ids.push(res.body.promotion as string)
      }
    })

    it('lists the promotions into the environment, newest first, without entries', async () => {
      const res = await fx.api.list().expect(200)
      expect(res.body.nextCursor).toBeNull()
      expect((res.body.items as { id: string }[]).map((item) => item.id)).toEqual([...ids].reverse())
      expect(res.body.items[0]).toEqual({
        id: ids[2],
        kind: 'promote',
        from: 'staging',
        to: 'main',
        actor: `user:${fx.user.id}`,
        at: expect.any(String),
        scope: [{ prefix: 'landing/' }],
        publish: false,
        message: 'Promoted from staging',
        counts: { created: 1, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 },
      })
      expect(res.body.items[1]).toMatchObject({ publish: true, counts: { published: 1 } })
    })

    it('pages by record id', async () => {
      const first = await fx.api.list({ limit: 2 }).expect(200)
      expect((first.body.items as { id: string }[]).map((item) => item.id)).toEqual([ids[2], ids[1]])
      const second = await fx.api.list({ limit: 2, cursor: first.body.nextCursor as string }).expect(200)
      expect((second.body.items as { id: string }[]).map((item) => item.id)).toEqual([ids[0]])
      expect(second.body.nextCursor).toBeNull()

      const foreign = await fx.api.list({ cursor: 'not-ours' }).expect(422)
      expect(foreign.body).toMatchObject({
        message: 'Could not list the promotions.',
        fields: { cursor: 'Start again from the first page.' },
      })
      const zero = await fx.api.list({ limit: 0 }).expect(422)
      expect(zero.body.fields.limit).toBeDefined()
    })

    it('answers one record with its entries, and 404 for one this environment does not hold', async () => {
      const res = await fx.api.get(ids[1]).expect(200)
      expect(res.body).toMatchObject({
        id: ids[1],
        publish: true,
        entries: [{ key: 'landing/two', locale: 'en-US', status: 'created', version: 1, published: true }],
      })

      const missing = await fx.api.get(new Types.ObjectId().toHexString()).expect(404)
      expect(missing.body).toEqual({ error: 'not_found', message: 'No such promotion.' })
      await fx.api.get('not-an-id').expect(404)

      // A record from another environment's list is nobody's business here.
      await fx.write('main', 'landing/back', { v: 1 })
      const into = await promotions(app, fx.cookie, fx.slug, 'staging')
        .promote({ from: 'main', entries: [{ key: 'landing/back' }] })
        .expect(200)
      await fx.api.get(into.body.promotion as string).expect(404)
      await promotions(app, fx.cookie, fx.slug, 'staging').get(into.body.promotion as string).expect(200)
    })

    it('puts a clone at the top of the cloned environment’s list', async () => {
      await createEnvironment(app, fx.cookie, fx.slug, {
        key: 'preview',
        name: 'Preview',
        cloneFrom: 'staging',
        includeDrafts: true,
      })
      const res = await promotions(app, fx.cookie, fx.slug, 'preview').list().expect(200)
      expect(res.body.items).toHaveLength(1)
      expect(res.body.items[0]).toMatchObject({
        kind: 'clone',
        from: 'staging',
        to: 'preview',
        scope: null,
        message: 'Cloned from staging',
        counts: { created: 4 },
      })
    })

    it('shows where a version came from in the history', async () => {
      const promoted = await fx.main.versions('landing/two', 'en-US').expect(200)
      expect(promoted.body.items[0]).toMatchObject({
        number: 1,
        promotedFrom: { kind: 'promote', env: 'staging', version: 1 },
      })
      const cloned = await docs(app, fx.cookie, fx.slug, 'preview').versions('landing/one', 'en-US').expect(200)
      expect(cloned.body.items[0]).toMatchObject({
        promotedFrom: { kind: 'clone', env: 'staging', version: 1 },
      })
      const saved = await fx.staging.versions('landing/one', 'en-US').expect(200)
      expect(saved.body.items[0].promotedFrom).toBeNull()
    })

    /**
     * Pins the sibling's contract: a record names its environments by key
     * beside the ids (§3.1), so once the environment-deletion route, as
     * introduced by the locales-environments plan, has removed the source,
     * the record still reads.
     */
    it('still reads once the source environment is gone', async () => {
      await request(app.getHttpServer())
        .delete(`/api/v1/projects/${fx.slug}/envs/preview`)
        .set('Cookie', fx.cookie)
        .expect(204)
      const res = await fx.api.get(ids[0]).expect(200)
      expect(res.body.from).toBe('staging')
      await request(app.getHttpServer())
        .delete(`/api/v1/projects/${fx.slug}/envs/staging`)
        .set('Cookie', fx.cookie)
        .expect(204)
      const after = await fx.api.list().expect(200)
      expect((after.body.items as { from: string }[]).every((item) => item.from === 'staging')).toBe(true)
    })
  })

  describe('who may do what', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.write('staging', 'landing/hero', { v: 1 })
    })

    it('a content:read key compares and lists, and may not promote', async () => {
      const reader = await fx.key('content:read')
      await fx.as(reader).compare({ from: 'staging', scope: [{ prefix: '' }] }).expect(200)
      await fx.as(reader).list().expect(200)
      const refused = await fx
        .as(reader)
        .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
        .expect(403)
      expect(refused.body.message).toMatch(/content:write/)
    })

    it('a content:write key promotes drafts, and needs content:publish to publish', async () => {
      const writer = await fx.key('content:read', 'content:write')
      const source = await snapshot(fx.stagingId)
      const recordsBefore = await records.countDocuments({ toEnvId: new Types.ObjectId(fx.mainId) })
      const refused = await fx
        .as(writer)
        .promote({ from: 'staging', entries: [{ key: 'landing/hero' }], publish: true })
        .expect(403)
      expect(refused.body).toEqual({ error: 'forbidden', message: 'This needs the content:publish scope.' })
      // Before anything was read or written.
      await fx.main.get('landing/hero', 'en-US').expect(404)
      expect(await records.countDocuments({ toEnvId: new Types.ObjectId(fx.mainId) })).toBe(recordsBefore)
      expect(await snapshot(fx.stagingId)).toEqual(source)

      await fx.as(writer).promote({ from: 'staging', entries: [{ key: 'landing/hero' }] }).expect(200)
      const publisher = await fx.key('content:read', 'content:write', 'content:publish')
      const res = await fx
        .as(publisher)
        .promote({ from: 'staging', entries: [{ key: 'landing/hero' }], publish: true })
        .expect(200)
      expect(res.body.results[0]).toMatchObject({ status: 'unchanged', publishStatus: 'published' })
    })

    it('a key bound to the target may not promote from another environment', async () => {
      const bound = await createKey(app, fx.cookie, fx.slug, {
        name: 'main only',
        scopes: ['content:read', 'content:write'],
        env: 'main',
      })
      const res = await fx
        .as(basicAuth(bound.keyId, bound.secret))
        .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
        .expect(403)
      expect(res.body.message).toBe('This key is bound to main and cannot read staging.')
    })

    it('answers a stranger the way every content route does', async () => {
      const stranger = await registerAndLogin(app)
      await promotions(app, stranger.cookie, fx.slug, 'main')
        .compare({ from: 'staging', scope: [{ prefix: '' }] })
        .expect(404)
      await promotions(app, fx.cookie, fx.slug, 'nope')
        .compare({ from: 'staging', scope: [{ prefix: '' }] })
        .expect(404)
    })
  })
```

and, **as the last block of the file** (its own application flushes this worker's Redis, which would sign out every session the blocks above hold):

```ts
  describe('the promotion rate limit', () => {
    // Four, because the empty `staging` created below is a clone-or-create
    // call and spends the first of them.
    const LIMIT = 4
    let own: TestApp
    let cookie: string[]
    let slug: string

    beforeAll(async () => {
      // Its own application: the budget is per actor and per window, and a
      // limit this small would be spent by the fixtures of any other block.
      own = await withTestApp({ env: { PROMOTION_RATE_LIMIT: String(LIMIT) } })
      const owner = await registerAndLogin(own.app)
      cookie = owner.cookie
      const project = await createProject(own.app, cookie, {
        defaultLocale: 'en-US',
        locales: ['en-US'],
      })
      slug = project.slug
      await createEnvironment(own.app, cookie, slug, { key: 'staging', name: 'Staging' })
    })
    afterAll(async () => {
      await own?.close()
    })

    it('is one budget per actor across compare, promote and clone', async () => {
      const client = promotions(own.app, cookie, slug, 'main')
      const scope = [{ prefix: '' }]
      // Three left after the create of `staging`.
      const statuses: number[] = []
      for (let i = 0; i < LIMIT - 1; i++) {
        statuses.push((await client.compare({ from: 'staging', scope })).status)
      }
      expect(statuses).toEqual(Array(LIMIT - 1).fill(200))

      const over = await client.compare({ from: 'staging', scope }).expect(429)
      expect(over.body).toMatchObject({ error: 'rate_limited' })
      await client.promote({ from: 'staging', entries: [{ key: 'landing/x' }] }).expect(429)
      await postEnvironment(own.app, cookie, slug, {
        key: 'preview',
        name: 'Preview',
        cloneFrom: 'main',
      }).expect(429)
      // The listing is not counted: it is a read the dashboard makes on every visit.
      await client.list().expect(200)

      // Another actor has a budget of its own.
      const key = await createKey(own.app, cookie, slug, {
        name: 'CI',
        scopes: ['content:read', 'content:write'],
      })
      await promotions(own.app, basicAuth(key.keyId, key.secret), slug, 'main')
        .compare({ from: 'staging', scope })
        .expect(200)
    })
  })
```

(`request` from `supertest` and `postEnvironment` join the file's imports.)

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- config.spec env-example promotion.e2e views.e2e openapi.spec`
Expected: FAIL — `promotionRateLimit` is undefined; `PROMOTION_RATE_LIMIT` is refused as unknown by the harness (it is not in the schema yet — the app boots, but the limit is never applied and the 429 never comes); the listing routes answer 404; `promotedFrom` is absent from the history view.

- [ ] **Step 3: The listing, the record and `promotedFrom`**

Create `apps/api/src/promotions/promotions-query.service.ts`:

```ts
import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model, type QueryFilter } from 'mongoose'
import type { ContentContext } from '../documents/context'
import {
  decodePromotionCursor,
  encodePromotionCursor,
  isRecordId,
  NO_SUCH_PROMOTION,
} from './inputs'
import { Promotion, type PromotionDocument } from './schemas/promotion.schema'
import {
  toPromotionSummaryView,
  toPromotionView,
  type PromotionPage,
  type PromotionRow,
  type PromotionView,
} from './views'

/** What `GET …/promotions` was asked for, already bounded by the controller. */
export type PromotionsQuery = { limit: number; cursor?: string }

/**
 * The read side of the audit trail: the promotions *into* one environment.
 *
 * Into, because that is the list a person looks at — what has landed here,
 * and when — and `toEnvId` is what the collection is indexed on. A record
 * whose source environment has since been deleted still answers, with the
 * key it stored.
 */
@Injectable()
export class PromotionsQueryService {
  constructor(
    @InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>,
  ) {}

  /**
   * One page, newest first, keyset on `_id` — an ObjectId orders by the
   * instant it was minted, which is the instant the record was written.
   * `entries` is left out: ten summaries cost ten small rows.
   */
  async list(ctx: ContentContext, query: PromotionsQuery): Promise<PromotionPage> {
    const after = decodePromotionCursor(query.cursor)
    const filter: QueryFilter<PromotionDocument> = { toEnvId: ctx.environment._id }
    // Strictly below: the cursor names the last record of the previous page.
    if (after !== null) filter._id = { $lt: new Types.ObjectId(after) }

    const rows = await this.promotions
      .find(filter)
      .select({ entries: 0 })
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .lean<PromotionRow[]>()
      .exec()
    const page = rows.slice(0, query.limit)
    const last = page[page.length - 1]
    return {
      items: page.map(toPromotionSummaryView),
      nextCursor: rows.length > query.limit && last ? encodePromotionCursor(last._id) : null,
    }
  }

  /** One record with its entries; 404 unless it is a promotion into this environment. */
  async byId(ctx: ContentContext, id: string): Promise<PromotionView> {
    const row = isRecordId(id)
      ? await this.promotions
          .findOne({ _id: new Types.ObjectId(id), toEnvId: ctx.environment._id })
          .lean<PromotionRow | null>()
          .exec()
      : null
    if (!row) throw new NotFoundException(NO_SUCH_PROMOTION)
    return toPromotionView(row)
  }
}
```

`apps/api/src/promotions/promotions.controller.ts` — add `Get, Param, Query` to the `@nestjs/common` import, inject `private readonly auditing: PromotionsQueryService`, import `promotionsQuerySchema, COULD_NOT_LIST_PROMOTIONS` from `./inputs` and `type PromotionPage, type PromotionView` from `./views`, and add:

```ts
  @Get('promotions')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'promotions.list',
    summary: 'List the promotions into an environment',
    description:
      'Every promotion and clone that committed with `{env}` as its target, newest first, ' +
      'paged with an opaque `cursor`. Summaries only — the counts, the actor, the scope ' +
      'and the message — so a page of ten costs ten small rows; the one-record route ' +
      'carries the entries. Refused calls leave no record. A record whose source ' +
      'environment has since been deleted still answers, with the key it stored.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    query: promotionsQuerySchema,
    status: 200,
    response: view('PromotionPage'),
    responseDescription: 'One page of records, newest first.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async list(@Req() req: Request, @Query() query: unknown): Promise<PromotionPage> {
    return this.auditing.list(
      contextOf(req),
      parse(promotionsQuerySchema, query, COULD_NOT_LIST_PROMOTIONS),
    )
  }

  @Get('promotions/:id')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'promotions.get',
    summary: 'Read one promotion',
    description:
      'One record with its entries, in request order: what each entry became, the ' +
      'version the target holds, and whether this call made it live. 404 for an id ' +
      'that is not a promotion into `{env}`, whichever environment it belongs to.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'id'],
    status: 200,
    response: view('PromotionView'),
    responseDescription: 'The record, entries included.',
    errors: ['forbidden', 'notFound'],
  })
  async get(@Req() req: Request, @Param('id') id: string): Promise<PromotionView> {
    return this.auditing.byId(contextOf(req), id)
  }
```

`apps/api/src/openapi/parameters.ts` — after `keyId`:

```ts
  id: {
    name: 'id',
    required: true,
    description: 'A promotion record’s id, as the listing and a promote response report it.',
    schema: { type: 'string', pattern: '^[0-9a-f]{24}$', example: '66f1a2b3c4d5e6f7a8b9c0d1' },
  },
```

`apps/api/src/documents/views.ts` — `DocumentVersionView` gains, after `unpublishedAt`:

```ts
  /**
   * Where a promoted or cloned version came from — which of the two it was,
   * the source environment's key and the version number it held there — or
   * `null` for a version a save wrote. The history list draws it as "Promoted
   * from staging (v7)" or "Cloned from main (v3)" from `kind`, without parsing
   * the message. `origin` without the ids (§3.3).
   */
  promotedFrom: { kind: OriginKind; env: string; version: number } | null
```

(`type OriginKind` joins the import from `./schemas/document-version.schema`), and `toVersionView` sets it before `...(withBody …)`:

```ts
    promotedFrom: version.origin
      ? {
          kind: version.origin.kind,
          env: version.origin.fromEnvKey,
          version: version.origin.fromVersion,
        }
      : null,
```

`apps/api/src/documents/views.schema.ts` — import `ORIGIN_KINDS` from `./schemas/document-version.schema`; `documentVersionViewSchema` gains, after `unpublishedAt`:

```ts
    /** What copied this version here — a promotion or a clone — and from which environment and version; null for a saved version. */
    promotedFrom: z
      .strictObject({ kind: z.enum(ORIGIN_KINDS), env: z.string(), version: z.number() })
      .nullable(),
```

`docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md` §3.3 — the field reads `promotedFrom: { kind: promote | clone, env: string, version: number } | null` with the sentence "`kind` is carried so the history can say "Cloned from main (v3)" against "Promoted from staging (v7)" without parsing the message" (the dashboard plan draws it from `kind`).

- [ ] **Step 4: The rate limit — constants, configuration, guard, wiring**

`apps/api/src/auth/rate-limit.ts` — append:

```ts
/**
 * How many compares, promotions and clones one *actor* gets a minute, across
 * the three.
 *
 * One budget rather than three, counted per signed-in person or per key: the
 * three are one activity — compare, then promote what the compare showed —
 * and a limit that let a key compare freely while throttling its promotions
 * would still let it drain every environment's content. Sixty a minute lets
 * the dashboard drain a 20 000-document report (40 pages) and promote it (40
 * chunks) in one sitting, and stops a key from turning promote into a write
 * loop.
 */
export const PROMOTION_RATE_LIMIT_DEFAULT = 60

/** The window those calls are counted in. */
export const PROMOTION_RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000
```

`apps/api/src/config/config.schema.ts` — import the two constants; after `DELIVERY_RATE_LIMIT_WINDOW_MS` in the schema:

```ts
  // Counted per actor across compare, promote and clone — see `rate-limit.ts`.
  PROMOTION_RATE_LIMIT: z.coerce.number().int().positive().default(PROMOTION_RATE_LIMIT_DEFAULT),
  PROMOTION_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(PROMOTION_RATE_LIMIT_WINDOW_MS_DEFAULT),
```

`AppConfig` gains `promotionRateLimit: number` and `promotionRateLimitWindowMs: number` after `deliveryRateLimitWindowMs`, and `parseConfig` maps `promotionRateLimit: v.PROMOTION_RATE_LIMIT, promotionRateLimitWindowMs: v.PROMOTION_RATE_LIMIT_WINDOW_MS`.

`.env.example` — after `DELIVERY_RATE_LIMIT_WINDOW_MS=60000`:

```
# Compares, promotions and clones allowed per actor per window — one budget
# across the three, counted per signed-in person or per key. Sixty a minute
# lets the dashboard drain a 20 000-document report and promote it in one
# sitting, and stops a key from turning promote into a write loop.
PROMOTION_RATE_LIMIT=60

# The length of that window, in milliseconds.
PROMOTION_RATE_LIMIT_WINDOW_MS=60000
```

`turbo.json` — `"PROMOTION_RATE_LIMIT", "PROMOTION_RATE_LIMIT_WINDOW_MS"` after `"DELIVERY_RATE_LIMIT_WINDOW_MS"` in `globalPassThroughEnv`.

`apps/api/test/setup.ts` — `HARNESS_ENV` gains `'PROMOTION_RATE_LIMIT'` and `'PROMOTION_RATE_LIMIT_WINDOW_MS'` after the delivery pair, and the defaults gain:

```ts
        // Effectively unlimited too: the promotion suite drains reports and
        // promotes in a loop, and only the block testing the limit asks for
        // a real one.
        PROMOTION_RATE_LIMIT: '100000',
```

Create `apps/api/src/promotions/promotion-rate-limit.guard.ts`:

```ts
import { UnauthorizedException } from '@nestjs/common'
import { actorRef } from '../auth/actor'
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { NOT_SIGNED_IN } from '../auth/guards/session.guard'

/**
 * The promotion budget: one counter per actor, shared by compare, promote and
 * clone.
 *
 * Per actor — `user:<id>` or `key:<keyId>`, the same string content is
 * attributed to — rather than per address, because the caller is a person at
 * a dashboard or a key in a job, and either may sit behind one address with
 * many others. Mounted after `ActorGuard`, which is what puts `req.actor`
 * there: counting before authentication would let an anonymous caller spend
 * somebody else's allowance, and there would be no actor to spend it against.
 */
export const PromotionRateLimitGuard = RateLimitGuard.with({
  keyOf: (req) => {
    const actor = req.actor
    if (!actor) throw new UnauthorizedException(NOT_SIGNED_IN)
    return `promotion:${actorRef(actor)}`
  },
  limit: (config) => config.promotionRateLimit,
  windowMs: (config) => config.promotionRateLimitWindowMs,
})
```

`apps/api/src/promotions/promotions.controller.ts` — import the guard; `compare` and `promote` each gain `@UseGuards(PromotionRateLimitGuard)` directly under their `@HttpCode(200)` (a method guard runs after the class guards, so the actor is already there), and their `errors` gain `'rateLimited', 'unavailable'` — `compare`: `['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable']`; `promote`: `['forbiddenBatch', 'notFound', 'baseMismatch', 'payloadTooLarge', 'validation', 'rateLimited', 'unavailable']`. The listing routes are not limited: they are reads the dashboard makes on every visit.

`apps/api/src/promotions/promotions.module.ts` — `providers` gains `PromotionsQueryService` and `PromotionRateLimitGuard`.

`apps/api/src/environments/environments.controller.ts` — import `PromotionRateLimitGuard` from `../promotions/promotion-rate-limit.guard`; `create` gains `@UseGuards(PromotionRateLimitGuard)` and its `errors` become `['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable']`, with this sentence appended to its description: "Counted against the promotion budget (`PROMOTION_RATE_LIMIT`), clone or not: a clone is the call the budget exists for, and an empty create is too cheap to need a budget of its own."

`apps/api/src/projects/projects.module.ts` — `providers` gains `PromotionRateLimitGuard` (Nest builds a guard in the module whose controller uses it).

- [ ] **Step 5: Regenerate the contract, run the tests, lint**

Run: `npm run openapi && npm test -w apps/api -- config.spec env-example promotion.e2e views.e2e openapi.spec documents.e2e` then `npm test -w apps/api && npm run lint`.
Expected: PASS; `openapi.json` gains the two listing routes, the `id` parameter, `VersionView.promotedFrom`, and 429/503 on compare, promote and `environments.create`.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src apps/api/test openapi.json .env.example turbo.json docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md
git commit -m "feat(api): the promotion audit trail, promotedFrom, and one budget across the three

GET …/promotions lists the records into an environment newest first,
summaries only; GET …/promotions/{id} carries the entries. A version's
history says where a promotion or clone copied it from. Compare, promote and
clone share one per-actor budget, PROMOTION_RATE_LIMIT, failing closed as
every limiter does; a key needs content:publish to promote with publish."
```

---

### Task 6: The edge and security suites — references, missing schemas, retired locales, `_index`, races, deletions

No production code is planned here: every case below is an answer Tasks 1–5 already give, pinned so it cannot drift. A case that fails is a defect in `PromoteService` (or, for the locale cases, in `headsUnder`/`prepareEntries`), and the fix belongs in the file the failure names — not in the test.

**Files:**
- Modify: `apps/api/test/promotion.e2e-spec.ts` (six blocks, inserted before `describe('the promotion rate limit', …)`)

**Interfaces:**
- Consumes: everything Tasks 2–5 produced; `MAX_ATTEMPTS` from `documents.service.ts`; `FOLDER_SETTINGS_CHANGED`/`FolderSettingsChangedEvent` from `documents/folders.events.ts`; `SCHEMA_CHANGED`/`SchemaChangedEvent` from `schemas/schemas.events.ts`; `getConnectionToken`, `type ClientSession, type Connection` from mongoose; **from the locales-environments plan:** the write that removes a locale from the project's catalogue — `PATCH /api/v1/projects/{project}` with `locales` on `main` today; substitute that plan's route if it moved it.

- [ ] **Step 1: Write the tests**

Add to the imports of `apps/api/test/promotion.e2e-spec.ts`: `getConnectionToken` (beside `getModelToken`), `type ClientSession, type Connection` (beside `Types`), `seedDocument` (in the factory import), `MAX_ATTEMPTS` from `../src/documents/documents.service`, `FOLDER_SETTINGS_CHANGED, type FolderSettingsChangedEvent` from `../src/documents/folders.events`, `SCHEMA_CHANGED, type SchemaChangedEvent` from `../src/schemas/schemas.events`. Beside `HERO` at the top of the file:

```ts
/** A page schema with one typed reference slot. */
const PAGE = {
  type: 'object',
  properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' } } },
  additionalProperties: false,
}
```

Then, before the rate-limit block:

```ts
  /**
   * The error two writers appending to one document actually collide on — a
   * duplicate key on `(documentId, number)`, which carries no transient label
   * and comes straight back out — and a session that always loses that race.
   * The same double `sync.e2e-spec.ts` uses, for the same loop.
   */
  function losingSession(): ClientSession {
    const lost = Object.assign(new Error('E11000 duplicate key error collection: document_versions'), {
      code: 11000,
      keyPattern: { documentId: 1, number: -1 },
    })
    return {
      withTransaction: () => Promise.reject(lost),
      endSession: () => Promise.resolve(),
    } as unknown as ClientSession
  }

  describe('references crossing the scope', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      for (const env of ['main', 'staging'] as const) {
        await fx.write(env, '_schemas/hero', HERO)
        await fx.write(env, '_schemas/page', PAGE)
        await fx.write(env, 'pages/_index', { defaultSchema: 'page' })
      }
      await fx.write('staging', 'components/hero-a', { title: 'A' }, 'en-US', { schema: 'hero' })
      await fx.write('staging', 'pages/home', { hero: { $ref: 'components/hero-a' } })
    })

    it('refuses a typed reference whose target is neither live in the target nor earlier in the call', async () => {
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'pages/home' }] })
        .expect(422)
      expect(res.body.fields).toEqual({
        'entries.0.content.hero': 'No document at "components/hero-a".',
      })
      await fx.main.get('pages/home', 'en-US').expect(404)
    })

    it('accepts it when the component is written earlier in the same call', async () => {
      const res = await fx.api
        .promote({
          from: 'staging',
          entries: [{ key: 'components/hero-a' }, { key: 'pages/home' }],
        })
        .expect(200)
      expect((res.body.results as { status: string }[]).map((result) => result.status)).toEqual([
        'created',
        'created',
      ])
      const home = await documents
        .findOne({ envId: new Types.ObjectId(fx.mainId), key: 'pages/home' })
        .lean()
        .exec()
      expect(home?.refs).toEqual(['components/hero-a'])
    })

    it('refuses a typed reference to a document of the wrong schema', async () => {
      await fx.write('staging', 'components/plain', { title: 'P' })
      // Straight through the models: `staging` binds `pages/` to the same
      // schema, so its own save would refuse this page — and a source can
      // still hold it (the schema changed after the save, say).
      await seedDocument(app, {
        projectId: fx.projectId,
        envId: fx.stagingId,
        key: 'pages/wrong',
        locale: 'en-US',
        content: { hero: { $ref: 'components/plain' } },
      })
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'components/plain' }, { key: 'pages/wrong' }] })
        .expect(422)
      expect(res.body.fields).toEqual({
        'entries.1.content.hero': '"components/plain" is not a "hero" document.',
      })
    })

    it('accepts an untyped reference to nothing, and extracts it', async () => {
      await fx.write('staging', 'blog/post', { related: { $ref: 'blog/other' } })
      await fx.api.promote({ from: 'staging', entries: [{ key: 'blog/post' }] }).expect(200)
      const post = await documents
        .findOne({ envId: new Types.ObjectId(fx.mainId), key: 'blog/post' })
        .lean()
        .exec()
      expect(post?.refs).toEqual(['blog/other'])
    })
  })

  describe('schemas missing in the target', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.write('staging', '_schemas/hero', HERO)
      await fx.write('staging', 'heroes/_index', { defaultSchema: 'hero' })
      await fx.write('staging', 'heroes/one', { title: 'One' })
      await fx.write('staging', 'heroes/bound', { title: 'Bound' }, 'en-US', { schema: 'hero' })
    })

    it('refuses a folder default the target lacks, per entry, naming the fix, and writes nothing', async () => {
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'heroes/_index' }, { key: 'heroes/one' }] })
        .expect(422)
      expect(res.body.fields).toEqual({
        'entries.1.schema': 'No schema "hero" in main; promote _schemas/hero with it.',
      })
      // The `_index` landed inside the transaction and went with it.
      await fx.main.get('heroes/_index', 'en-US').expect(404)
      await fx.main.get('heroes/one', 'en-US').expect(404)
    })

    it('refuses a document’s own binding the target lacks, the same way', async () => {
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'heroes/bound' }] })
        .expect(422)
      expect(res.body.fields).toEqual({
        'entries.0.schema': 'No schema "hero" in main; promote _schemas/hero with it.',
      })
    })

    it('measures a document against nothing when the target folder binds nothing', async () => {
      // The source folder bound it; the target's folder settings are the
      // binding, and the person who wants the binding to travel promotes the
      // `_index` (§8.3).
      const res = await fx.api.promote({ from: 'staging', entries: [{ key: 'heroes/one' }] }).expect(200)
      expect(res.body.results[0]).toMatchObject({ status: 'created' })
      const one = await fx.main.get('heroes/one', 'en-US').expect(200)
      expect(one.body).toMatchObject({ effectiveSchema: null, schemaSource: null })
    })

    it('accepts everything once the schema is in the call', async () => {
      const res = await fx.api
        .promote({
          from: 'staging',
          entries: [
            { key: 'heroes/bound' },
            { key: 'heroes/_index' },
            { key: '_schemas/hero' },
          ],
        })
        .expect(200)
      expect((res.body.results as { status: string }[]).map((result) => result.status)).toEqual([
        'created',
        'created',
        'created',
      ])
    })
  })

  describe('locales not in the project', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture(['en-US', 'de-DE'])
      await fx.write('staging', 'landing/hero', { v: 1 })
      await fx.write('staging', 'landing/hero', { v: 1 }, 'de-DE')
      await fx.write('main', 'landing/hero', { v: 1 }, 'de-DE')
      // The catalogue loses `de`: the write the locales-environments plan
      // routes this through is `PATCH /projects/{slug}` today.
      await request(app.getHttpServer())
        .patch(`/api/v1/projects/${fx.slug}`)
        .set('Cookie', fx.cookie)
        .send({ locales: ['en-US'] })
        .expect(200)
    })

    it('leaves rows in a retired locale out of both sides of a compare', async () => {
      const res = await fx.api.compare({ from: 'staging', scope: [{ prefix: 'landing/' }] }).expect(200)
      const items = res.body.items as CompareItem[]
      expect(items.map((item) => `${item.key}@${item.locale}`)).toEqual(['landing/hero@en-US'])
      expect(res.body.summary).toEqual({ added: 1, changed: 0, removed: 0, unchanged: 0 })
    })

    it('cannot name a retired locale in a scope or an entry', async () => {
      const scoped = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'landing/', locales: ['de-DE'] }] })
        .expect(422)
      expect(scoped.body.fields).toEqual({ 'scope.0.locales': 'This project does not have a de-DE locale.' })
      const entry = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/hero', locale: 'de-DE' }] })
        .expect(422)
      expect(entry.body.fields).toEqual({ 'entries.0.locale': 'This project does not have a de-DE locale.' })
      // Neither copied nor deleted: the row in main is still there, untouched.
      expect(
        await documents.countDocuments({
          envId: new Types.ObjectId(fx.mainId),
          key: 'landing/hero',
          locale: 'de-DE',
          deletedAt: null,
        }),
      ).toBe(1)
    })
  })

  describe('folder settings', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.write('staging', '_schemas/hero', HERO)
      await fx.write('staging', 'landing/_index', { defaultSchema: 'hero', searchable: false })
      await fx.write('staging', 'landing/_index', {}, 'de-DE')
      await fx.write('staging', 'landing/page', { title: 'Page' })
    })

    it('promotes an _index first, binds the documents under it, and retires the listings', async () => {
      const generationKey = `q:gen:${fx.mainId}`
      const before = Number((await harness.redis.get(generationKey)) ?? 0)
      const settings: FolderSettingsChangedEvent[] = []
      const schemas: SchemaChangedEvent[] = []
      const onSettings = (event: FolderSettingsChangedEvent) => settings.push(event)
      const onSchema = (event: SchemaChangedEvent) => schemas.push(event)
      app.get(EventEmitter2).on(FOLDER_SETTINGS_CHANGED, onSettings)
      app.get(EventEmitter2).on(SCHEMA_CHANGED, onSchema)
      try {
        const res = await fx.api
          .promote({
            from: 'staging',
            entries: [
              { key: 'landing/page' },
              { key: 'landing/_index', locale: 'de-DE' },
              { key: 'landing/_index' },
              { key: '_schemas/hero' },
            ],
          })
          .expect(200)
        expect((res.body.results as { status: string }[]).every((r) => r.status === 'created')).toBe(true)
      } finally {
        app.get(EventEmitter2).off(FOLDER_SETTINGS_CHANGED, onSettings)
        app.get(EventEmitter2).off(SCHEMA_CHANGED, onSchema)
      }
      const page = await fx.main.get('landing/page', 'en-US').expect(200)
      expect(page.body).toMatchObject({
        effectiveSchema: 'hero',
        schemaSource: 'folder',
        searchable: false,
        searchableSource: 'folder',
      })
      // After the commit: the folder in both locales, and the schema.
      expect(settings).toEqual([
        { projectId: fx.projectId, envId: fx.mainId, path: 'landing/' },
        { projectId: fx.projectId, envId: fx.mainId, path: 'landing/' },
      ])
      expect(schemas).toEqual([{ projectId: fx.projectId, envId: fx.mainId, name: 'hero' }])
      expect(Number(await harness.redis.get(generationKey))).toBeGreaterThan(before)
    })

    it('deletes an _index the source no longer holds, like any document', async () => {
      await fx.staging.del('landing/_index', 'en-US').expect(204)
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/_index' }] })
        .expect(200)
      expect(res.body.results[0]).toMatchObject({ status: 'deleted', version: null })
      const page = await fx.main.get('landing/page', 'en-US').expect(200)
      expect(page.body).toMatchObject({ effectiveSchema: null, searchable: true })
    })
  })

  describe('concurrent edits', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
    })

    it('copies what the source holds now, not what the compare showed, unless sourceHash pins it', async () => {
      await fx.write('staging', 'landing/moving', { v: 1 })
      const compared = await fx.api
        .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
        .expect(200)
      const shown = byKey(compared.body.items as CompareItem[], 'landing/moving')
      const newer = await fx.write('staging', 'landing/moving', { v: 2 })

      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'landing/moving', baseHash: null }] })
        .expect(200)
      expect(res.body.results[0]).toMatchObject({ status: 'created', version: 1 })
      const read = await fx.main.get('landing/moving', 'en-US').expect(200)
      expect(read.body).toMatchObject({ content: { v: 2 }, contentHash: newer.hash })
      expect(shown?.sourceHash).not.toBe(newer.hash)
    })

    it('answers 409 conflict when it has lost the race as often as it may, applying nothing', async () => {
      await fx.write('staging', 'landing/raced', { v: 1 })
      const connection = app.get<Connection>(getConnectionToken())
      const spy = jest.spyOn(connection, 'startSession').mockResolvedValue(losingSession())
      try {
        const res = await fx.api
          .promote({ from: 'staging', entries: [{ key: 'landing/raced' }] })
          .expect(409)
        expect(res.body).toEqual({
          error: 'conflict',
          message: 'Another writer changed these documents; retry the promotion.',
        })
        expect(spy).toHaveBeenCalledTimes(MAX_ATTEMPTS)
      } finally {
        spy.mockRestore()
      }
      await fx.main.get('landing/raced', 'en-US').expect(404)
      expect(await records.countDocuments({ toEnvId: new Types.ObjectId(fx.mainId) })).toBe(0)
    })
  })

  describe('deletions', () => {
    let fx: Fixture
    beforeAll(async () => {
      fx = await fixture()
      await fx.write('main', 'components/hero-a', { title: 'A' })
      await fx.write('main', 'pages/home', { hero: { $ref: 'components/hero-a' } })
      await fx.write('staging', 'pages/home', { hero: { $ref: 'components/hero-a' } })
    })

    it('refuses to delete what live content still references, naming the referrers, and applies nothing', async () => {
      await fx.write('staging', 'landing/extra', { v: 1 })
      const res = await fx.api
        .promote({
          from: 'staging',
          entries: [{ key: 'landing/extra' }, { key: 'components/hero-a' }],
        })
        .expect(409)
      expect(res.body).toEqual({
        error: 'in_use',
        message: expect.any(String),
        usedBy: [{ key: 'pages/home', locale: 'en-US' }],
      })
      await fx.main.get('landing/extra', 'en-US').expect(404)
      await fx.main.get('components/hero-a', 'en-US').expect(200)
    })

    it('allows the deletion when the referrer stops referencing it in the same call', async () => {
      await fx.write('staging', 'pages/home', { hero: null })
      const res = await fx.api
        .promote({
          from: 'staging',
          entries: [{ key: 'components/hero-a' }, { key: 'pages/home' }],
        })
        .expect(200)
      expect(res.body.results).toEqual([
        { key: 'components/hero-a', locale: 'en-US', status: 'deleted', version: null, publishStatus: null },
        { key: 'pages/home', locale: 'en-US', status: 'updated', version: 2, publishStatus: null },
      ])
      await fx.main.get('components/hero-a', 'en-US').expect(404)
    })

    it('answers not-found on the second run', async () => {
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: 'components/hero-a' }] })
        .expect(200)
      expect(res.body.results[0]).toMatchObject({ status: 'not-found', version: null })
    })

    it('allows the deletion when the referrer is deleted in the same call too', async () => {
      await fx.write('main', 'components/hero-b', { title: 'B' })
      await fx.write('main', 'pages/about', { hero: { $ref: 'components/hero-b' } })
      const res = await fx.api
        .promote({
          from: 'staging',
          entries: [{ key: 'components/hero-b' }, { key: 'pages/about' }],
        })
        .expect(200)
      expect((res.body.results as { status: string }[]).map((r) => r.status)).toEqual([
        'deleted',
        'deleted',
      ])
    })

    it('does not refuse deleting a schema that documents are bound to; the next save is refused', async () => {
      await fx.write('main', '_schemas/hero', HERO)
      await fx.write('main', 'heroes/one', { title: 'One' }, 'en-US', { schema: 'hero' })
      const res = await fx.api
        .promote({ from: 'staging', entries: [{ key: '_schemas/hero' }] })
        .expect(200)
      expect(res.body.results[0]).toMatchObject({ status: 'deleted' })
      const save = await fx.main
        .put('heroes/one', 'en-US', { type: 'json', content: { title: 'Two' } })
        .expect(422)
      expect(save.body.fields.schema).toBe('This project has no schema named "hero".')
    })

    it('announces a deletion as a change to what is live, after the commit', async () => {
      await fx.write('main', 'landing/going', { v: 1 })
      await fx.main.publish([{ key: 'landing/going', locale: 'en-US' }]).expect(200)
      const seen: PublishChangedEvent[] = []
      const listener = (event: PublishChangedEvent) => seen.push(event)
      app.get(EventEmitter2).on(PUBLISH_CHANGED, listener)
      try {
        await fx.api.promote({ from: 'staging', entries: [{ key: 'landing/going' }] }).expect(200)
      } finally {
        app.get(EventEmitter2).off(PUBLISH_CHANGED, listener)
      }
      expect(seen).toEqual([
        { projectId: fx.projectId, envId: fx.mainId, key: 'landing/going', locale: 'en-US' },
      ])
    })
  })
```

- [ ] **Step 2: Run them**

Run: `npm test -w apps/api -- promotion.e2e`
Expected: PASS. A failure names the file to fix: `entries.N.content.<path>` wording → `documents.service.ts`'s `assertTargets` is the author, and the promotion must not re-word it; the `_index` events → `sync/announce.ts`; a retired-locale row showing up → `headsUnder`'s locale clause; a race answered with 500 → `PromoteService.promote`'s loop. Fix there, re-run.

- [ ] **Step 3: Run the whole suite and lint, then commit**

Run: `npm test -w apps/api && npm run lint`.

```bash
git add apps/api/test/promotion.e2e-spec.ts
git commit -m "test(api): pin the edges of a promotion

References that cross the scope, schemas the target lacks, locales the
project has retired, folder settings hoisted first, the two races, and the
deletion guard — each an answer the service already gives, held so it
cannot drift."
```

---

### Task 7: Documentation — README, chart, spec confirmations, and the generated types

**Files:**
- Modify: `README.md`, `charts/quillet/values.yaml`, `charts/quillet/templates/_helpers.tpl`, `charts/quillet/README.md`, `docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md` (§14)
- Regenerate: `apps/dashboard/src/api/schema.d.ts` (`npm run api:types`), `openapi.json` (unchanged — confirm)

**Interfaces:**
- Produces: nothing code-facing. The dashboard plan reads `schema.d.ts` from here.
- Consumes: the routes and shapes of Tasks 2–5, exactly as the transcript below exercises them.

- [ ] **Step 1: The chart carries the new budget**

`charts/quillet/values.yaml` — after `deliveryRateLimitWindowMs: 60000`:

```yaml
  # Compares, promotions and clones per actor per window, one budget across
  # the three.
  promotionRateLimit: 60
  promotionRateLimitWindowMs: 60000
```

`charts/quillet/templates/_helpers.tpl` — in `quillet.configData`, after the `DELIVERY_RATE_LIMIT_WINDOW_MS` line:

```
PROMOTION_RATE_LIMIT: {{ .Values.config.promotionRateLimit | quote }}
PROMOTION_RATE_LIMIT_WINDOW_MS: {{ .Values.config.promotionRateLimitWindowMs | quote }}
```

`charts/quillet/README.md` — in the values table, after `config.deliveryRateLimitWindowMs`:

```
| `config.promotionRateLimit`                  | `60`                                                                        | Compares, promotions and clones per actor per window.                        |
| `config.promotionRateLimitWindowMs`          | `60000`                                                                     |                                                                               |
```

Run: `bash scripts/chart-check.sh` (it lints and renders the chart; the rendered ConfigMap now carries both variables — `helm template … | grep PROMOTION_RATE_LIMIT` shows two lines).

- [ ] **Step 2: The README**

In the Configuration table, after the `DELIVERY_RATE_LIMIT_WINDOW_MS` row:

```
| `PROMOTION_RATE_LIMIT`          | `60`    | Compares, promotions and clones per actor per window — one budget across the three.       |
| `PROMOTION_RATE_LIMIT_WINDOW_MS` | `60000` | Length of that window.                                                                   |
```

(re-run `npm run format` so Prettier realigns the table.)

Insert a section between `## Schemas and references` (it ends just before `## Browser verification`) and `## Browser verification`, continuing the transcript's `handbook` project, `cookies.txt`, `$CLI` and `$DELIVERY`:

````markdown
## Promoting between environments

Content moves between environments the way a working copy moves to the server:
a **compare** says what differs, a **promote** applies the rows you choose in
one transaction, and every promotion leaves a record. Environments are created
empty, or as a **clone** of another.

**1. Clone `main` to `staging`.** Every published document in `main` becomes
version 1 in `staging`; `includeDrafts: true` would carry a differing draft as
version 2. History is not copied, and nothing is validated — every body was
accepted when it was saved. The environment appears only once the copy is
complete.

```bash
curl -s -X POST http://localhost:3000/api/v1/projects/handbook/environments -b cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"key":"staging","name":"Staging","cloneFrom":"main"}'
# {"id":"...","key":"staging","name":"Staging","isDefault":false,"createdAt":"..."}
```

**2. Edit in `staging`.** A save there is a draft there; `main` is untouched.

```bash
curl -s -X PUT \
  "http://localhost:3000/api/v1/projects/handbook/envs/staging/documents/guides/intro?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"md","content":"# Introduction\n\nWelcome to the handbook, second edition."}'
# {"key":"guides/intro","locale":"en-US","version":2,"contentHash":"7c1d…", ... }
```

**3. Compare.** The route is addressed to the *target*; the source is in the
body. The scope is `sync/diff`'s: folders, each optionally narrowed to some
locales. `targetHash` is what the promotion sends back as `baseHash`.

```bash
curl -s -X POST "http://localhost:3000/api/v1/projects/handbook/envs/main/compare" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"from":"staging","scope":[{"prefix":"guides/"}]}'
# {"from":"staging","to":"main",
#  "summary":{"added":0,"changed":1,"removed":0,"unchanged":0},
#  "items":[{"key":"guides/intro","locale":"en-US","status":"changed","type":"md","targetType":"md",
#            "title":"Introduction","sourceVersion":2,"sourceHash":"7c1d…",
#            "targetVersion":1,"targetHash":"aace0321…","metadataDiffers":false,"missingRefs":[]}],
#  "nextCursor":null}
```

**4. Promote, and publish in the same step.** Each entry names a key and a
locale and, optionally, the target head you last saw. `publish: true` makes
every promoted head live at one instant; it needs `content:publish`.

```bash
curl -s -X POST "http://localhost:3000/api/v1/projects/handbook/envs/main/promote" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"from":"staging","scope":[{"prefix":"guides/"}],
       "entries":[{"key":"guides/intro","locale":"en-US","baseHash":"aace0321…"}],
       "publish":true,"message":"Second edition"}'
# {"promotion":"66f1a2b3c4d5e6f7a8b9c0d1",
#  "results":[{"key":"guides/intro","locale":"en-US","status":"updated","version":2,"publishStatus":"published"}]}

curl -s "http://localhost:3000/d/v1/handbook/main/content/guides/intro" -u "$DELIVERY"
# {"key":"guides/intro", ... ,"content":"# Introduction\n\nWelcome to the handbook, second edition.",
#  "_meta":{ ... ,"version":2, ... }}
```

The version `main` now holds is its own — number 2 in `main`'s history, with
`"promotedFrom":{"kind":"promote","env":"staging","version":2}` on it — and `staging` is
byte-for-byte what it was.

**5. A stale base is refused.** Edit `guides/intro` in `main`, then promote
against the hash the compare showed: nothing is applied, and every stale entry
is named.

```bash
curl -s -X POST "http://localhost:3000/api/v1/projects/handbook/envs/main/promote" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"from":"staging","entries":[{"key":"guides/intro","locale":"en-US","baseHash":"aace0321…"}]}'
# HTTP 409
# {"error":"base_mismatch","message":"Another writer changed these documents; compare again and retry.",
#  "conflicts":[{"key":"guides/intro","locale":"en-US","remoteVersion":3,"remoteHash":"91e0…"}]}
```

A key the source no longer holds is a deletion in the target — refused with
409 `in_use` while live content still references it, unless that content is
deleted in the same call. A key that is `json` on one side and `md` on the
other is refused per entry; so is a document whose schema the target lacks
(`No schema "hero" in main; promote _schemas/hero with it.`) — promote the
schema in the same call and it lands first. `GET …/envs/main/promotions` lists
what has landed in `main`, newest first; `GET …/promotions/{id}` carries the
entries. Compare, promote and clone share one budget per actor,
`PROMOTION_RATE_LIMIT`.
````

Under `## The OpenAPI contract`, after the follow-ups subsection, add:

```markdown
### Environment promotion

Additive: three routes under `…/envs/{env}` (`POST compare`, `POST promote`,
`GET promotions` and `GET promotions/{id}`), two optional fields on
`POST …/environments` (`cloneFrom`, `includeDrafts`), and one nullable field on
every history entry (`VersionView.promotedFrom`). Nothing an existing client
sends changes meaning. A plain `POST …/environments` is now counted against
`PROMOTION_RATE_LIMIT` — sixty a minute per actor — which no client creating
environments by hand will meet.
```

- [ ] **Step 3: The spec's §14, confirmed**

Append to the table in §14 of `docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md`:

```markdown
| `metadataChanged` on a write | Computed by comparing the five fields before and after `applyMetadata` (`documents/metadata.ts`), not by `document.isModified()`: `refs` and `deletedAt` are assigned on the same document a moment later, and a value comparison has no ordering to get wrong. The same comparison decides `metadataDiffers`, so the report and the write cannot disagree (§4.2, §5.3). |
| The 503 the limiter can answer | `rate_limit_unavailable` is declared beside `rate_limited` on compare, promote and `environments.create`, as on every other limited route: the limiter fails closed, and a client is told so (§10). |
| An empty create and the budget | `POST …/environments` is counted against `PROMOTION_RATE_LIMIT` whether or not it clones: the guard is on the route, a clone is what the budget exists for, and an empty create is too cheap to need a budget of its own (§10). |
| "Written earlier in this same call" | Earlier in the *request*: within each of the three write groups (`_index`, `_schemas/`, the rest) entries are applied in request order, exactly as a push applies them, so a typed reference's target must precede the page that names it or be live in the target already. The dashboard sends selections in key order and the CLI shape (§13) will; a caller that sends a page before its component is refused with the save's sentence (§8.2). |
| The source's own conflicts | A stale `sourceHash` and a stale `baseHash` are one 409 `base_mismatch`, listing the source conflicts first; nothing in the source is named as a "remote" except its head (§8.7). |
| A clone's record | `publish: false`, `scope: null`, `message: "Cloned from <from>"`, `counts.created` the documents written, `entries: []` (§3.1, §6.2). |
| `promotedFrom.kind` | `VersionView.promotedFrom` carries `kind` (`promote` \| `clone`) beside `env` and `version`, so the history says "Cloned from main (v3)" against "Promoted from staging (v7)" from the field rather than by parsing the message; §3.3 amended in Task 5 (the dashboard plan's request). |
| Locales in every example | Region-qualified — `en-US`, `de-DE`, `uk-UA` — as the locale catalogue the locales-environments plan introduced spells them; every fixture and every README example here uses those. |
```

Also amend §5.4's route list sentence to read `errors: ['forbiddenBatch', 'notFound', 'baseMismatch', 'payloadTooLarge', 'rateLimited', 'unavailable', 'validation']` — "the push's list plus the limiter's two".

- [ ] **Step 4: The generated types, and the last full run**

Run: `npm run openapi && git status --short openapi.json` — nothing printed (the contract was regenerated in Task 5). Then `npm run api:types`, which rewrites `apps/dashboard/src/api/schema.d.ts`; then `npm test -w apps/api && npm run lint && npm run build`.
Expected: the suite green, lint clean, and the dashboard still builds against the regenerated types (every change is additive; a dashboard type error here is a regression to fix, not to work around).

- [ ] **Step 5: Commit**

```bash
git add README.md charts/quillet docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md apps/dashboard/src/api/schema.d.ts
git commit -m "docs: promoting between environments

The README continues the transcript — clone, edit, compare, promote with
publish, read it back, and the 409 a stale base gets — and names the new
budget; the chart carries it; the spec records what execution settled; the
dashboard's generated types pick up the new routes and fields."
```

---

## Self-review

**Spec coverage.** §3.1 `promotions` (T1 schema, T3/T4 writes, T5 reads); §3.2 `origin` (T1, written in T3/T4); §3.3 `promotedFrom` (T5); §4.1–§4.5 compare — `from`/scope/limit/cursor sentences, every field of an item, summary on the first page, `(key, locale)` order, `headsUnder` beside `remoteUnder`, the 20 000 bound and its sentence, `_index`/`_schemas/` included, project locales only (T2; retired locale pinned T6); §5.1 promote request (T2 inputs, T3), §5.2 the nine stages in order (T3 — the source row re-read in the session, `checkMayWriteAll` before the transaction, `staleBases`, the three-group hoist, `bindingSettings` re-read, `assertDeletableAll`, `publishInSession`, the record, `announceBatch` + publish events), §5.3 statuses including metadata-only `updated` and `publishStatus`, §5.4 every envelope (T3, T5, T6), §5.5 publish in the same transaction with `content:publish` (T3, T5); §6 clone — the §6.1 table (`planClone`), the bound and its sentence, 500-document chunks, the pre-minted id, the row inserted last, rollback on a duplicate key or failure, the migrate warning, the `clone` record, cache untouched (T4); §7 the two audit routes, `limit` 1–50, keyset on `_id`, 404 `No such promotion.`, a deleted source still readable (T5); §8.1 (T6 deletions), §8.2 (T6 references), §8.3 (T3 `reworded`, T6), §8.4 (T2 `headsUnder`, T6), §8.5 (T3 hoist, T6 folder settings), §8.6 (T3 `assertTypesAgree`), §8.7 (T3 `sourceHash`, T6 races), §8.8 (T3 source re-read; the target-deleted orphan is the migrate warning of T4), §8.9 (the publish primitive — no new code), §8.10 (nothing to do; the file-storage `assets[]` recomputation is named in T4 for when it is on the branch); §10 roles and scopes (T5 tests), env-bound keys (T2 `resolveSource`), folder policy (T3), bounds (T2/T3/T4/T5 inputs), rate limit with its two variables everywhere they must appear (T5, T7), `x-request-id` (already on every response), nothing on delivery, the source read-only (`withEnvironment` only reaches reads; snapshots in T2/T3/T5); §11 every API unit and e2e case named (T2 unit + e2e, T3, T4, T5, T6), OpenAPI regenerated per task with the three routes, the two fields and the six new components; §12 configuration, migration (indexes via `syncEveryIndex` since the model is on the connection; the orphan warning), the README section (T7); §13 nothing to change; §14 confirmations (T7); §15 criteria 1–6 and 8 are the e2e cases of T2–T5 (7 is the dashboard plan's). **Not in this plan:** §9 (dashboard), the CLI (§13), and — the sibling's — environment deletion and the locale catalogue, pinned by assertions in T4, T5 and T6.

**Placeholder scan.** No `TBD`/`TODO`/"similar to Task"; every code step carries the code; the two "if the sibling moved it" notes name today's route and say to substitute.

**Type consistency.** `staleBases`/`BaseClaim` (T1) are what T3 calls; `publishInSession(session, ctx, PublishTargetRef[], now, message)` and `PublishedBatch { results, changed, schemas }` (T1) are what T3 calls and reads; `announceBatch(events, ctx, results, revived)` (T1) takes `PromoteResult[]` structurally (T3); `WriteOutcome.metadataChanged` and `UpsertInput.origin` (T1) are read and set in T3; `sameMetadata` (T1) is used by T2's `toCompareItem` and T1's `applyMetadata`; `HeadRow extends DocumentMetadata` (T2) is what `sameMetadata` takes; `HeadsSlice { heads, frontier }` (T2) is what `mergePage` takes; `scopeArray`/`hashSchema`/`baseHashSchema`/`fieldsOf` are exported in T2 before T2's `inputs.ts` and T3's `reworded` import them; `resolveSource(environments, ctx, from, message)` and `withEnvironment` (T2) are called in T3; `parse` is exported from the controller file in T2 and used for the T3/T5 routes; `PromotionRow`/`toPromotionSummaryView`/`toPromotionView` (T2 views) are what T5's query service maps; `encodePromotionCursor(last._id)` takes a `Types.ObjectId` (it has `toHexString`); `isRecordId`/`decodePromotionCursor` (T2) are used in T5; `MAX_COMPARE_DOCUMENTS`, `withThousands`, `NO_SUCH_ENVIRONMENT` (T2) are what T4's clone imports; `ENVIRONMENT_KEY_TAKEN` (T4) is thrown by both `EnvironmentsService.create` and `CloneService`; `PromotionRateLimitGuard` (T5) is provided by both `PromotionsModule` and `ProjectsModule`; the fixture's `records`, `versions`, `documents`, `snapshot`, `byKey`, `HERO`, `Fixture.delivery` (T2/T3) and `PAGE` (T6) are what T5/T6 read; `losingSession` (T6) is the shape `sync.e2e-spec.ts` uses against `Connection.startSession`.
