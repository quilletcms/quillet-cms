# Quillet Environment Promotion — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything in `docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md` for the API and the dashboard: a read-only **compare** of one environment against another, a **promote** that applies a chosen subset in one transaction (optionally publishing in the same instant), a **clone** that creates an environment as a copy of another, a `promotions` audit trail, `origin` on every version a promotion or a clone writes, and a Promote screen with a per-row side-by-side diff plus a Clone environment dialog.

**Architecture:** One new API module, `PromotionModule`, holding `PromotionService` (compare, promote, the record), `CloneService` (the chunked copy) and `PromotionController`. It writes nothing of its own: every write goes through `DocumentsService.writeInSession` / `removeInSession` and `PublishingService.publishInSession`, so a promoted document is validated, sanitised, hashed, ref-extracted and announced by exactly the code a save and a publish already use. The compare's read side is `SyncQueryService.headsUnder`, a paging sibling of `remoteUnder`. The classification, the cursor, the write order and `missingRefs` are pure functions in `promotion/compare.ts` with no database in sight. Events and webhook outbox rows are the promotion's own responsibility (re-validation R1/R2/R3/R16): the outbox rows are enqueued inside the promotion's transaction and the events are emitted after it commits, exactly as `SyncService.bulk` and `PublishingService.apply` do it today. A clone announces itself with `DOCUMENTS_IMPORTED` (R4) so the delivery cache and the search index both follow. The dashboard gains `/p/:project/promote` and a `BodyDiff` component on `@codemirror/merge` that the version viewer reuses.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, Jest 30 + supertest (existing harness: `apps/api/test/helpers/factory.ts`, `withTestApp`, one shared mongod replica set, a Redis database per worker on 6381), Node 26, TypeScript 6.0.3. Dashboard: Vite 8 + React 19 + TanStack Router/Query 5 + Tailwind 4 + shadcn (Radix) + react-hook-form + zod 4; Vitest + Testing Library + msw 2; Playwright for the browser suite.

New **dashboard** dependency, version re-read with `npm view <pkg> version` on 2026-09-21 and pinned to the major the dashboard's other CodeMirror packages already resolve. Re-read it with `npm view` in Task 8 before `npm i` and record any move in this header:

| Package | Version | Why |
| --- | --- | --- |
| `@codemirror/merge` | `6.12.2` | The side-by-side diff of §9.4. CodeMirror's own family — `@codemirror/state` `^6.7.4` and `@codemirror/view` `^6.43.11` are already direct dependencies — so it draws two CodeMirror documents beside each other with the change chunks marked, which is the whole of what a diff here has to do. |

**Considered and not adopted:** `diff` `9.0.0` (jsdiff), re-checked on 2026-09-21 — a text-diff library needs a renderer written for it, and the renderer is what `@codemirror/merge` already is.

**No new API dependency.** **No CLI work:** spec §13 defers `quillet promote`, and re-validation R-"Not changed" confirms nothing here forecloses it, so `~/projects/Quillet/quillet-cli` is not touched by this plan.

**Spec:** `docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md` (binding, every section, **as amended by its `## Re-validation 2026-09-21` section, which wins wherever it contradicts an earlier paragraph**). It extends `2026-09-09-quillet-cms-design.md` (v1: §4.6 publishing, §4.7 environment-bound keys, §7.1 the sync scope, §9.2 the dashboard's four states), `2026-09-11-quillet-components-design.md` and `2026-09-12-quillet-file-storage-design.md`. Rulings from earlier plans apply — in particular: 422 `fields` use dotted request paths and `_form` for the body as a whole; every response carries `x-request-id`; one machine code per envelope; `ConfirmDialog` leaves error display to the caller and takes an `error` prop (dashboard rulings R13/R28); owner-only UI is hidden only on a *known* non-owner (R31).

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/environment-promotion` (already checked out), based on `main` at `5d342cb`. **Never push.** Merge locally when the final review is clean (standing authorisation). There is no second repository in this plan.
- **Node 26.** Every command runs after `source ~/.nvm/nvm.sh && nvm use 26`. `docker compose up -d` for Mongo (replica set on 27017), Redis (**6381**) and MinIO (9002).
- **An API dev server is already running in this checkout on port 3000.** Do not stop it and do not start a second one. The Jest harness boots its own app in-process and needs no port.
- **The one new dependency is `@codemirror/merge` and nothing else.** Its version is re-checked with `npm view @codemirror/merge version` in the step that installs it and pinned as `^<that version>`, never a remembered number. It is installed **`-w apps/dashboard`**, never at the root.
- **Suites:** `npm test -w apps/api`, `npm test -w apps/dashboard`, `npm run lint` (root; includes `format:check`). **Never two Jest runs at once** — each worker owns a Redis database and a parallel run would flush another's. Dashboard scripts are always workspace-scoped (`-w apps/dashboard`). `npm run openapi` regenerates `openapi.json`, which is **committed with every contract change** (the drift test in `apps/api/test/openapi.spec.ts` is byte-for-byte); `npm run api:types` regenerates `apps/dashboard/src/api/schema.d.ts` in the same commit as the contract change that moved it.
- **Spec paragraphs are amended in the same commit as the code they describe.** A ruling made while implementing a task is written into `docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md` in that task's own commit, under the existing `## Re-validation 2026-09-21` section or a new `## Confirmed at implementation` section that Task 12 opens; earlier sections are never silently rewritten.
- **Commits:** conventional prefix, imperative subject, a why-body. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.** Each task ends with exactly one commit.
- **Reading the code in this plan:** a snippet that edits an existing file quotes the lines that change. Where `…` appears inside such a snippet it marks lines that are **unchanged and stay exactly as they are today** — it is never a gap to fill in and never an instruction to write something new.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }` as configured; comment voice matches the surrounding code (short "why" docblocks, not "what" restated). `npm run format:check` covers `**/*.md`, so this plan file is formatted too.

### The re-validation rulings, verbatim — every task's requirements include these

> **R1 — The outbox rows are the caller's, not the write path's.** `PromotionService` owns its own outbox rows. Inside the promotion transaction, after the last write and after the publish step: one `content.published` row carrying the revived entries *and*, with `publish: true`, the published entries, in request order; one `content.deleted` row for the deletions; one `schema.published` row for the `_schemas/` keys this call made live. `occurredAt` is the transaction's `now`, which is also `promotions.at`. After the commit, `outbox.wake()` once if anything was enqueued.

> **R2 — `publishInSession` must hand back the outbox items too.** `publishInSession` returns `{ results, changed: PublishChangedEvent[], schemas: SchemaChangedEvent[], items: ContentItem[], schemaItems: { name: string; version: number | null }[] }` and writes no outbox row and raises no event. `apply` becomes its first caller and keeps doing both; `PromotionService` is the second and merges the items into its own rows (R1).

> **R3 — The search index follows a promotion through `PUBLISH_CHANGED`.** No new event, and no new subscription. A `publish: true` promotion raises one `PUBLISH_CHANGED` per entry it made live. A draft-only promotion raises `PUBLISH_CHANGED` only for a revive and for a deletion — as `SyncService.announce` does. `PromotionService.announce` mirrors `SyncService.announce` handler for handler.

> **R4 — A clone must announce itself, or its content is unfindable.** After the environment row is inserted and the transaction that inserts it commits, the clone raises `DOCUMENTS_IMPORTED` with `{ projectId, envId, env: key, documents }`.

> **R5 — Assets are project-scoped; confirmed, and so are their URLs.** A promotion copies pointers and URLs byte for byte, rewrites nothing in a body, and the private-asset rule is whatever the target's save already enforces.

> **R6 — `assets[]` for a Markdown body is a different walk.** A promotion goes through `writeInSession` and gets both walks for free, including `assertMarkdownAssets`' refusal. A clone runs no save and must derive `assets[]` with the same two-way walk itself.

> **R7 — A clone derives five fields, not two, and `boundSchema` is the load-bearing one.** A clone derives `refs`, `publishedRefs`, `assets`, `preview` and `boundSchema` in a second pass over the whole environment, after every row has landed and before the environment is inserted — the shape and the reasoning of `ImportCommitService.deriveFields`, extracted into a reusable `deriveDerivedFields(session, ctx, rows)` in `documents/derived-fields.ts` and called by both. A key's binding comes from its **default-locale** row. `review` is **not** copied. `createdBy` on the row is the actor who cloned.

> **R8 — `metadataChanged` cannot be `isModified()` at save time.** `metadataChanged` is captured on the line immediately after `applyMetadata(document, input)`, beside the existing `searchableMoved`, and before any derived assignment — `const metadataChanged = document.isModified()`.

> **R9 — The view is `DocumentVersionView`.** Read §3.3 as `DocumentVersionView`/`documentVersionViewSchema` throughout.

> **R10 — There is no orphan sweep, and there does not need to be.** The clone's own compensating `deleteMany({ envId })` on any failure is the cleanup. `migrate.ts` gains the orphan **warning** of §6.2, never a delete, and the sentence about a sweep removing them is withdrawn.

> **R11 — Deleting an environment must take its promotion records with it.** Inside `EnvironmentDeletionService.remove`'s transaction, beside the documents and versions: `promotions.deleteMany({ $or: [{ toEnvId }, { fromEnvId }] })`, and `DeletedCounts` gains `promotions: number`.

> **R12 — The migration is one line, because `migrate` is generic now.** Declaring the two indexes on `PromotionSchema` and registering the model is the whole of the migration.

> **R13 — The nav has no Schemas item.** **Promote** (`ArrowRightLeft`) goes between **Components** and **Settings**.

> **R14 — `missingRefs` is read off `refs[]`, which is wider than `$ref`.** `missingRefs` reads the source row's `refs[]` and nothing else, which is also why compare's projection must select it.

> **R15 — `previewUrl` is per environment and is never copied.** A clone never copies `previewUrl`; a promotion never reads or writes it.

> **R16 — A promotion announces `SEARCHABLE_CHANGED` like a push does.** `PromotionService.announce` raises `announceSearchable(...)` ahead of the status branches, for every status.

> **R17 — `main` in the copy is an example, not a default.** Every sentence in §9 that reads `main` or `staging` interpolates the environment's key.

### The contract values, verbatim from the spec

- **Bounds (§10):** `entries` ≤ **500** (`MAX_BATCH_ENTRIES`, reused) and one transaction per call; compare `limit` 1–**500**, default **200**; a scope of at most **20 000** documents per side; a clone of at most **20 000** documents in chunks of **500**; `scope` ≤ **50** entries of ≤ **64** locales (`MAX_SCOPE_ENTRIES`, `MAX_SCOPE_LOCALES`, reused); `message` ≤ **500** characters; the promotions listing `limit` 1–**50**, default **10**.
- **Rate limit (§10):** one budget per actor (`user:<id>` or `key:<keyId>`) across compare, promote and clone: `PROMOTION_RATE_LIMIT` (default **60**) per `PROMOTION_RATE_LIMIT_WINDOW_MS` (default **60 000**).
- **The 422 headings:** compare — `Could not compare the environments.` · promote — `Could not promote.` · clone — `Could not create the environment.` (the create route's existing heading).
- **The sentences, verbatim:**
  - `from` unknown → `No such environment.`
  - `from` equal to the target → `Choose a different environment to compare with.`
  - a foreign cursor → `Start again from the first page.`
  - the compare bound → `This scope covers more than 20 000 documents in <from>; narrow it.`
  - an entry outside the scope → `This document is outside the folders you named.` (`OUTSIDE_PREFIXES`) and `This locale is outside the scope you named.` (`OUTSIDE_LOCALES`)
  - a duplicated entry → `This document is already in this promotion; send it once.`
  - over the cap → `Send at most 500 entries in one call.`
  - the default version message → `Promoted from <from>`
  - a lost race → `Another writer changed these documents; retry the promotion.`
  - a stale base → `Another writer changed these documents; compare again and retry.`
  - folder policy → heading `Some of these documents are in folders this actor may not change.` (`REFUSED`, reused)
  - a missing schema → `No schema "hero" in <to>; promote _schemas/hero with it.`
  - a type conflict → `This document is md in <to> and json in <from>. Delete it in <to> first.`
  - `includeDrafts` without `cloneFrom` → `Choose an environment to clone first.`
  - the clone bound → `<from> holds 23 410 documents; a clone copies at most 20 000. Create the environment empty and promote it in scopes.`
  - a promotion id in another environment → `No such promotion.`
- **The classification table (§4.3), verbatim:** source present / target absent → `added`; present / present with a differing `contentHash` → `changed`; present / present with an equal `contentHash` → `unchanged`; absent / present → `removed`. "Absent" is: no row, a row with `deletedAt` set, or a row with no current version. "Present" is the **current** head on both sides.
- **The write order (§5.2 step 5), verbatim:** every `_index` first, then every `_schemas/` document, then everything else — and within each group the default locale before the locales that fall back to it.
- **The five statuses (§5.3):** `created`, `updated`, `unchanged`, `deleted`, `not-found`; `publishStatus` is `null` | `published` | `unchanged`.
- **Error envelopes:** 422 `{ error: 'validation_failed', message, fields }`; 409 `{ error: 'base_mismatch', message, conflicts }`, `{ error: 'in_use', message, usedBy }`, `{ error: 'conflict', message }`; 403 `{ error: 'batch_forbidden', message, fields }` and `{ error: 'forbidden', message }`; 404 `{ error: 'not_found', message }`; 429 `{ error: 'rate_limited', message: 'Too many attempts. Try again in a minute.' }`.

---

## File Structure

```
apps/api/src/promotion/
  compare.ts                 PURE — classifyHead(), encodeCursor()/decodeCursor(), promotionOrder(),
                             missingRefsOf(), HeadFacts, CompareItem, CompareStatus
  inputs.ts                  compareSchema, promoteSchema, promotionsQuerySchema, parsePromoteEntries,
                             COULD_NOT_COMPARE, COULD_NOT_PROMOTE, MAX_COMPARE_LIMIT,
                             DEFAULT_COMPARE_LIMIT, MAX_SCOPE_DOCUMENTS, PROMOTION_RACE_LOST,
                             DUPLICATE_PROMOTION_ENTRY, NO_SUCH_ENVIRONMENT, SAME_ENVIRONMENT,
                             BAD_CURSOR, MAX_PROMOTION_MESSAGE
  schemas/promotion.schema.ts  Promotion, PromotionSchema, PromotionDocument — §3.1
  promotion-source.ts        sourceContextOf() — a read-only ContentContext over the source env
  promotion.service.ts       compare(), promote(), record(), announce()
  clone.service.ts           clone() — the chunked copy of §6
  promotion.controller.ts    compare, promote, promotions list, one promotion
  promotion-rate-limit.guard.ts  PromotionRateLimitGuard — §10's one budget for three routes
  views.ts / views.schema.ts CompareResponse, PromoteResponse, PromotionView, PromotionSummaryView
  promotion.module.ts        PromotionModule
apps/api/src/sync/sync-query.service.ts      + headsUnder(), countUnder()
apps/api/src/documents/
  derived-fields.ts          NEW — deriveDerivedFields(): refs, publishedRefs, assets, preview,
                             boundSchema for a set of rows (R7; extracted from ImportCommitService)
  documents.service.ts       + metadataChanged on WriteOutcome (R8)
  publishing.service.ts      + publishInSession() extracted from apply() (R2)
  schemas/document-version.schema.ts  + origin (VersionOrigin subdocument) — §3.2
  views.ts / views.schema.ts + promotedFrom on DocumentVersionView (R9)
apps/api/src/import/import-commit.service.ts + calls deriveDerivedFields instead of deriveFields
apps/api/src/environments/
  environments.controller.ts + cloneFrom/includeDrafts on create
  environment-deletion.service.ts + promotions.deleteMany (R11)
  views.ts / views.schema.ts + promotions on EnvironmentDeletion
apps/api/src/config/config.schema.ts  + PROMOTION_RATE_LIMIT, PROMOTION_RATE_LIMIT_WINDOW_MS
apps/api/src/openapi/components.ts    + the four new views
apps/api/src/openapi/tags.ts          + the `promotion` tag, after `sync`
apps/api/src/app.module.ts            + PromotionModule
apps/api/scripts/migrate.ts           + warnOrphanEnvironments() (R10)
apps/api/test/
  promotion-compare.spec.ts  NEW — the pure unit cases of §11
  promotion.e2e-spec.ts      NEW — compare and promote
  promotion-publish.e2e-spec.ts NEW — §5.5
  promotion-audit.e2e-spec.ts   NEW — §7 and R11
  clone.e2e-spec.ts          NEW — §6
  helpers/factory.ts         + PromotionClient, promotion()
  openapi.spec.ts            + the four new paths in ROUTES
  views.e2e-spec.ts          + the four new views
  migrate.spec.ts            + the orphan warning
  env-example.spec.ts        (passes once .env.example and turbo.json carry the two variables)
.env.example                 + PROMOTION_RATE_LIMIT, PROMOTION_RATE_LIMIT_WINDOW_MS
turbo.json                   + both in globalPassThroughEnv
charts/quillet/values.yaml + templates + README.md  + promotionRateLimit, promotionRateLimitWindowMs
openapi.json                 regenerated
apps/dashboard/src/
  api/schema.d.ts            regenerated
  api/keys.ts                + qk.compare, qk.promotions, qk.promotion
  api/hooks/promotion.ts     NEW — compareQuery, usePromote, promotionsQuery, promotionQuery
  components/versions/body-diff.tsx   NEW — BodyDiff on @codemirror/merge (§9.4)
  components/versions/version-list.tsx    + promotedFrom line
  components/versions/version-viewer.tsx  + "Compare with draft"
  components/promote/scope-form.tsx       NEW — §9.2
  components/promote/compare-table.tsx    NEW — §9.3
  components/promote/compare-row.tsx      NEW — the row and its diff (§9.3, §9.4)
  components/promote/promote-footer.tsx   NEW — §9.5
  components/promote/promote-dialog.tsx   NEW — the confirmation of §9.5
  components/promote/promote-results.tsx  NEW — the result list of §9.5
  components/promote/promote-refusals.tsx NEW — the banners of §9.6
  components/promote/recent-promotions.tsx NEW — §9.7
  components/settings/clone-dialog.tsx    NEW — §9.8
  components/settings/environments-panel.tsx + Clone action, Compare & promote button
  components/shell/project-nav.tsx        + Promote, between Components and Settings (R13)
  routes/_app/p.$project/promote.tsx      NEW — the screen of §9.1
  lib/copy.ts                + copy.promote
apps/dashboard/test/
  msw/state.ts               + compareItems, promotions, a second environment's heads
  msw/handlers.ts            + compare, promote, promotions, one promotion, clone
  promote/*.test.tsx         NEW — the dashboard unit cases of §11
  settings/clone-dialog.test.tsx NEW
  versions/body-diff.test.tsx    NEW
apps/dashboard/e2e/
  promote.spec.ts            NEW — §11's Playwright walk
  component-states.spec.ts   + the Promote screen, the row diff, the confirmation, the result list,
                             Recent promotions and the clone dialog, at 1280 and 1024
  a11y.spec.ts               + the Promote screen and its keyboard path
README.md                    + "Promoting between environments"
docs/feature-status.md       + the slice's status
```

---

### Task 1: The record, the origin, and `metadataChanged`

The data model of §3, and the one refinement to `writeInSession` that §5.3 asks for — R8's version of it. Nothing routes yet; this task's deliverable is that a version can *say* where it came from and a write can say whether only its metadata moved.

**Files:**
- Create: `apps/api/src/promotion/schemas/promotion.schema.ts`
- Modify: `apps/api/src/documents/schemas/document-version.schema.ts`
- Modify: `apps/api/src/documents/views.ts`, `apps/api/src/documents/views.schema.ts`
- Modify: `apps/api/src/documents/documents.service.ts` (`WriteOutcome`, `writeInSession`)
- Modify: `apps/api/src/environments/environment-deletion.service.ts`, `apps/api/src/environments/views.ts`, `apps/api/src/environments/views.schema.ts`
- Modify: `apps/api/src/app.module.ts`
- Create: `apps/api/src/promotion/promotion.module.ts`
- Test: `apps/api/test/documents.e2e-spec.ts` (one new case), `apps/api/test/environments.e2e-spec.ts` (one new case)

**Interfaces:**
- Produces: `Promotion` / `PromotionSchema` / `PromotionDocument` (collection `promotions`); `VersionOrigin = { kind: 'promote' | 'clone'; fromEnvKey: string; fromVersion: number; promotionId: Types.ObjectId }`; `DocumentVersion.origin: VersionOrigin | null`; `DocumentVersionView.promotedFrom: { env: string; version: number } | null`; `WriteOutcome.metadataChanged: boolean`; `DeletedCounts.promotions: number`.
- Consumes: nothing from earlier tasks.

- [ ] **Step 1: Write the failing tests**

Add to `apps/api/test/documents.e2e-spec.ts`, inside the outermost `describe`:

```ts
  it('reports no promotion origin on a version an ordinary save wrote', async () => {
    const { slug } = await createProject(app, owner.cookies)
    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'landing/hero',
      type: 'json',
      content: { headline: 'One' },
    }).expect(200)

    const versions = await docs(app, owner.cookies, slug, 'prod')
      .versions('landing/hero', {})
      .expect(200)

    expect(versions.body.items).toHaveLength(1)
    // Additive and `null` by absence: every version written before this field
    // existed reads the same as one a save writes today.
    expect(versions.body.items[0].promotedFrom).toBeNull()
  })
```

Add to `apps/api/test/environments.e2e-spec.ts`, inside the outermost `describe`:

```ts
  it('counts the promotion records it removed with the environment', async () => {
    const { slug } = await createProject(app, owner.cookies)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', owner.cookies)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    const deleted = await request(app.getHttpServer())
      .delete(`/api/v1/projects/${slug}/environments/staging`)
      .set('Cookie', owner.cookies)
      .expect(200)

    // Zero, because nothing has promoted into it — but the field is there, and
    // Task 6's suite is what proves it counts.
    expect(deleted.body.deleted.promotions).toBe(0)
  })
```

- [ ] **Step 2: Run them and watch them fail**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm test -w apps/api -- documents.e2e-spec.ts -t 'promotion origin'
npm test -w apps/api -- environments.e2e-spec.ts -t 'promotion records'
```

Expected: FAIL — `promotedFrom` is `undefined`, and `deleted.promotions` is `undefined`.

- [ ] **Step 3: Write the `promotions` collection**

Create `apps/api/src/promotion/schemas/promotion.schema.ts`:

```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'

/** A promotion and a clone are one record, because they are one list (§3.1). */
export const PROMOTION_KINDS = ['promote', 'clone'] as const
export type PromotionKind = (typeof PROMOTION_KINDS)[number]

/** What one entry of a promotion did. `sync/bulk`'s five, unchanged (§5.3). */
export const PROMOTION_STATUSES = ['created', 'updated', 'unchanged', 'deleted', 'not-found'] as const
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number]

/**
 * One folder of the scope the call was made under, stored as it arrived.
 *
 * A copy rather than a reference to `syncScopeSchema`: this is a record of what
 * somebody asked for on a particular afternoon, and it must not start reading
 * differently because the input grammar was widened afterwards.
 */
@Schema({ _id: false })
export class PromotionScope {
  @Prop({ required: true })
  prefix!: string

  /** Absent means every locale, exactly as it does in the request. */
  @Prop({ type: [String], default: null })
  locales!: string[] | null
}

export const PromotionScopeSchema = SchemaFactory.createForClass(PromotionScope)

/** One entry of the request, and what became of it. At most 500 per record. */
@Schema({ _id: false })
export class PromotionEntry {
  @Prop({ required: true })
  key!: string

  @Prop({ required: true })
  locale!: string

  @Prop({ required: true, enum: [...PROMOTION_STATUSES] })
  status!: PromotionStatus

  /** The number the target holds now; `null` after a deletion. */
  @Prop({ type: Number, default: null })
  version!: number | null

  /** Whether *this call* made it live. */
  @Prop({ default: false })
  published!: boolean
}

export const PromotionEntrySchema = SchemaFactory.createForClass(PromotionEntry)

/** The totals the listing shows without reading `entries` (§3.1). */
@Schema({ _id: false })
export class PromotionCounts {
  @Prop({ default: 0 })
  created!: number

  @Prop({ default: 0 })
  updated!: number

  @Prop({ default: 0 })
  unchanged!: number

  @Prop({ default: 0 })
  deleted!: number

  @Prop({ default: 0 })
  notFound!: number

  /** `0` when `publish` was false. */
  @Prop({ default: 0 })
  published!: number
}

export const PromotionCountsSchema = SchemaFactory.createForClass(PromotionCounts)

/**
 * The record of every promotion and clone that committed (§3.1).
 *
 * A refused call — 409, 422, 403 — writes nothing, because nothing was applied
 * and there is nothing to record. `timestamps: false`: `at` is the
 * transaction's own `now`, the instant every published version of the batch
 * carries, and an `updatedAt` on an immutable record would be a contradiction.
 */
@Schema({ collection: 'promotions', timestamps: false })
export class Promotion {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ required: true, enum: [...PROMOTION_KINDS] })
  kind!: PromotionKind

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  fromEnvId!: Types.ObjectId

  /**
   * The environment keys as strings, beside the ids.
   *
   * Keys are immutable and an environment may be deleted; a record that named
   * only an id would show "(unknown)" the day after a `staging` was retired and
   * recreated. `toEnvId` is what the listing is indexed on; these are what it
   * shows.
   */
  @Prop({ required: true })
  fromKey!: string

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  toEnvId!: Types.ObjectId

  @Prop({ required: true })
  toKey!: string

  /** `user:<userId>` or `key:<keyId>`, as `Document.createdBy`. */
  @Prop({ required: true })
  actor!: string

  @Prop({ type: Date, required: true })
  at!: Date

  /** The compare scope the call was made under, or `null` when it named none. */
  @Prop({ type: [PromotionScopeSchema], default: null })
  scope!: PromotionScope[] | null

  @Prop({ default: false })
  publish!: boolean

  /** The version message that was written, defaulted (§5.1). */
  @Prop({ required: true })
  message!: string

  @Prop({ type: PromotionCountsSchema, required: true })
  counts!: PromotionCounts

  /**
   * One per entry of the request, in request order. A clone's is empty —
   * twenty thousand rows describing "created" would be a copy of the
   * environment — and its `counts.created` says how many documents it wrote.
   */
  @Prop({ type: [PromotionEntrySchema], default: [] })
  entries!: PromotionEntry[]
}

export type PromotionDocument = HydratedDocument<Promotion>
export const PromotionSchema = SchemaFactory.createForClass(Promotion)

// The listing's keyset: the promotions into one environment, newest first by
// walking the ObjectId descending.
PromotionSchema.index({ toEnvId: 1, _id: -1 })
// A project-wide sweep. Read by the environment deletion, which drops the
// records of an environment it removes (R11).
PromotionSchema.index({ projectId: 1, _id: -1 })
```

- [ ] **Step 4: Add `origin` to a version**

In `apps/api/src/documents/schemas/document-version.schema.ts`, above `class DocumentVersion`:

```ts
/** Which side of the record a version's origin is. Mirrors `PromotionKind`. */
export const VERSION_ORIGIN_KINDS = ['promote', 'clone'] as const

/**
 * Where a version was copied from, for the versions a promotion or a clone
 * wrote (§3.2). `null` for every version a save writes.
 *
 * `fromEnvKey` as a string for the reason `promotions.fromKey` is one: the
 * source environment may be deleted, and "Promoted from (unknown)" is not a
 * history entry. Immutable like the rest of the row. No index: it is read with
 * the version, never searched.
 */
@Schema({ _id: false })
export class VersionOrigin {
  @Prop({ required: true, enum: [...VERSION_ORIGIN_KINDS] })
  kind!: 'promote' | 'clone'

  @Prop({ required: true })
  fromEnvKey!: string

  /** The source's version number at the moment of the copy. */
  @Prop({ required: true })
  fromVersion!: number

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  promotionId!: Types.ObjectId
}

export const VersionOriginSchema = SchemaFactory.createForClass(VersionOrigin)
```

…and inside `class DocumentVersion`, after `unpublishedAt`:

```ts
  /** Set only by a promotion or a clone; `null` by absence for everything else. */
  @Prop({ type: VersionOriginSchema, default: null })
  origin!: VersionOrigin | null
```

- [ ] **Step 5: Add `promotedFrom` to the view**

In `apps/api/src/documents/views.ts`, inside `DocumentVersionView`, after `unpublishedAt`:

```ts
  /**
   * `origin` without the ids (§3.3) — what the history list draws.
   *
   * The ids stay off the wire for the reason every other view keeps them off:
   * an environment id is an internal handle, and the key is the thing a person
   * recognises.
   */
  promotedFrom: { env: string; version: number } | null
```

…and in `toVersionView`, after `unpublishedAt: version.unpublishedAt,`:

```ts
    promotedFrom: version.origin
      ? { env: version.origin.fromEnvKey, version: version.origin.fromVersion }
      : null,
```

In `apps/api/src/documents/views.schema.ts`, inside `documentVersionViewSchema`'s `strictObject`, after `unpublishedAt: nullableIsoDateTime,`:

```ts
    /** Where this version was copied from, or `null` for one a save wrote. */
    promotedFrom: z
      .strictObject({ env: z.string(), version: z.number() })
      .nullable()
      .meta({ description: 'The environment and version this was promoted or cloned from.' }),
```

- [ ] **Step 6: Capture `metadataChanged` where it is still true (R8)**

In `apps/api/src/documents/documents.service.ts`, inside `WriteOutcome`, after `searchableMoved`:

```ts
  /**
   * Whether this write moved any of the row's own metadata — title, order,
   * tags, `searchable` or `schema`.
   *
   * Captured immediately after `applyMetadata` and **before** the derived
   * fields are assigned (R8): `refs`, `assets`, `preview` and `boundSchema` are
   * written on every save, and assigning an array marks its path modified
   * whatever it holds — so `isModified()` at save time is `true` for every
   * write and would say "metadata moved" on an identical re-promotion.
   *
   * A promotion is the only caller that reports it: `sync/bulk` keeps saying
   * `unchanged` for a metadata-only push, because a lock file records bodies
   * and `updated` there would make a push look like it rewrote a file it did
   * not.
   */
  metadataChanged: boolean
```

…and in `writeInSession`, replacing the two lines around `applyMetadata`:

```ts
    const searchableBefore = document.searchable
    applyMetadata(document, input)
    const searchableMoved = document.searchable !== searchableBefore
    // Here and nowhere later: everything assigned below this line is derived
    // from the body, and an array assignment marks its path modified (R8).
    const metadataChanged = document.isModified()
```

…and in the returned object, after `searchableMoved,`:

```ts
      metadataChanged,
```

- [ ] **Step 7: Take the records with the environment (R11)**

In `apps/api/src/environments/environment-deletion.service.ts`, add the model to the imports and the constructor:

```ts
import { Promotion, type PromotionDocument } from '../promotion/schemas/promotion.schema'
```

```ts
    @InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>,
    @InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>,
    private readonly events: EventEmitter2,
```

…and inside the transaction, after the `versions` delete:

```ts
        // Records of a promotion **into** this environment are records of
        // content that no longer exists, and records of one **out of** it point
        // at a source nothing can read (R11). Both go, in the transaction that
        // takes the environment, so a refused delete leaves the audit trail
        // whole.
        const promotions = await this.promotions.deleteMany(
          { $or: [{ toEnvId: environment._id }, { fromEnvId: environment._id }] },
          { session },
        )
```

…and in the `deleted = { … }` object:

```ts
          promotions: promotions.deletedCount,
```

In `apps/api/src/environments/views.ts`, inside `DeletedCounts`:

```ts
  /** Promotion and clone records naming this environment on either side. */
  promotions: number
```

In `apps/api/src/environments/views.schema.ts`, inside the deleted-counts object of `environmentDeletionSchema`:

```ts
    promotions: z.number(),
```

- [ ] **Step 8: Register the model**

Create `apps/api/src/promotion/promotion.module.ts`:

```ts
import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { Promotion, PromotionSchema } from './schemas/promotion.schema'

/**
 * The promotion slice, starting as the collection alone.
 *
 * `MongooseModule.forFeature` is exported rather than kept private because two
 * modules read the collection and neither of them is this one: the environment
 * deletion drops an environment's records (R11), and the migration reconciles
 * its indexes by walking every model on the connection (R12).
 */
@Module({
  imports: [MongooseModule.forFeature([{ name: Promotion.name, schema: PromotionSchema }])],
  exports: [MongooseModule],
})
export class PromotionModule {}
```

In `apps/api/src/app.module.ts`, add `PromotionModule` to the `imports` array immediately after `SyncModule`, and import it at the top:

```ts
import { PromotionModule } from './promotion/promotion.module'
```

In `apps/api/src/environments/` — whichever module declares `EnvironmentDeletionService` (`ProjectsModule`) — add `PromotionModule` to its `imports` so `@InjectModel(Promotion.name)` resolves.

- [ ] **Step 9: Run the two tests and the suites they touch**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm test -w apps/api -- documents.e2e-spec.ts environments.e2e-spec.ts views.e2e-spec.ts
```

Expected: PASS. If `views.e2e-spec.ts` fails on `EnvironmentDeletion` or `VersionView`, the two view schemas above are out of step with the types — fix the schema, not the test.

- [ ] **Step 10: Regenerate the contract and the dashboard's types**

```bash
npm run openapi
npm run api:types
npm test -w apps/api -- openapi.spec.ts
```

Expected: PASS — the drift test is byte-for-byte, so `openapi.json` must be committed with this change.

- [ ] **Step 11: Lint, then commit**

```bash
npm run lint
git add -A
git commit -m "feat(api): a version can say which environment it was copied from

The promotions collection of design §3.1, origin on a version (§3.2) and
promotedFrom on its view (§3.3, R9), with nothing yet writing any of them.
metadataChanged is captured immediately after applyMetadata rather than at
save time, because every save assigns refs, assets, preview and boundSchema
below that line and an array assignment marks its path modified (R8).
Deleting an environment now takes its promotion records with it (R11)."
```

---

### Task 2: The compare, as pure functions

§4.3's classification, §4.2's cursor, §5.2's write order and §4.2's `missingRefs`, with no database and no request in sight. §11 asks for exactly these four as unit tests, and they are the rules that decide whether somebody's afternoon gets overwritten.

**Files:**
- Create: `apps/api/src/promotion/compare.ts`
- Create: `apps/api/src/promotion/inputs.ts`
- Test: `apps/api/test/promotion-compare.spec.ts`

**Interfaces:**
- Consumes: `SyncScope` and `underAnyPrefix` from `apps/api/src/sync/inputs.ts`; `ParsedKey` from `apps/api/src/documents/key.util.ts`.
- Produces: `HeadFacts`, `CompareStatus`, `classifyHead(source, target)`, `metadataDiffers(source, target)`, `encodeCursor({key, locale})`, `decodeCursor(raw)`, `missingRefsOf(refs, targetKeys, scope)`, `promotionOrder(entries, defaultLocale)`; the constants and schemas of `inputs.ts`.

- [ ] **Step 1: Write the failing unit test**

Create `apps/api/test/promotion-compare.spec.ts`:

```ts
import {
  classifyHead,
  decodeCursor,
  encodeCursor,
  metadataDiffers,
  missingRefsOf,
  promotionOrder,
  type HeadFacts,
} from '../src/promotion/compare'

/** One head, with only the fields a test cares about spelled out. */
function head(overrides: Partial<HeadFacts> = {}): HeadFacts {
  return {
    key: 'landing/hero',
    locale: 'en',
    type: 'json',
    title: 'Hero',
    order: 0,
    tags: [],
    searchable: null,
    schemaName: null,
    refs: [],
    version: 1,
    hash: 'a'.repeat(64),
    ...overrides,
  }
}

describe('classifyHead', () => {
  it('calls a key the source has and the target does not added', () => {
    expect(classifyHead(head(), null)).toBe('added')
  })

  it('calls two different bodies changed', () => {
    expect(classifyHead(head(), head({ hash: 'b'.repeat(64), version: 3 }))).toBe('changed')
  })

  it('calls two equal bodies unchanged, whatever their version numbers', () => {
    // The hash decides, never the number: the same body promoted twice is the
    // same body, and the target counts its own versions.
    expect(classifyHead(head({ version: 7 }), head({ version: 3 }))).toBe('unchanged')
  })

  it('calls a key only the target has removed', () => {
    expect(classifyHead(null, head())).toBe('removed')
  })

  it('refuses to classify two absences', () => {
    // Unreachable from the query — a `key@locale` reaches the classifier only
    // because one side holds it — and a silent `unchanged` would be the wrong
    // answer to a bug.
    expect(() => classifyHead(null, null)).toThrow('Nothing to compare')
  })
})

describe('metadataDiffers', () => {
  it('is false for two heads whose metadata agrees', () => {
    expect(metadataDiffers(head(), head())).toBe(false)
  })

  it.each([
    ['title', { title: 'Other' }],
    ['order', { order: 3 }],
    ['tags', { tags: ['x'] }],
    ['searchable', { searchable: false }],
    ['schema', { schemaName: 'hero' }],
  ])('is true when %s differs', (_name, overrides) => {
    expect(metadataDiffers(head(), head(overrides))).toBe(true)
  })

  it('ignores the order tags were written in', () => {
    // `tags` is stored as the caller sent it; two environments holding the same
    // set in a different order are not a metadata difference somebody has to
    // act on.
    expect(metadataDiffers(head({ tags: ['a', 'b'] }), head({ tags: ['b', 'a'] }))).toBe(false)
  })

  it('is false against nothing at all', () => {
    // An `added` row has no target metadata to differ from.
    expect(metadataDiffers(head(), null)).toBe(false)
  })
})

describe('the cursor', () => {
  it('round-trips a key and a locale', () => {
    const cursor = encodeCursor({ key: 'landing/hero', locale: 'de' })
    expect(decodeCursor(cursor)).toEqual({ key: 'landing/hero', locale: 'de' })
  })

  it('round-trips a key with the separator in it', () => {
    // Keys may not contain a `\u0000`, which is why it is the separator — but
    // the test is what says so.
    const cursor = encodeCursor({ key: 'a/b:c@d', locale: 'en' })
    expect(decodeCursor(cursor)).toEqual({ key: 'a/b:c@d', locale: 'en' })
  })

  it('refuses a cursor this API did not issue', () => {
    expect(decodeCursor('not-base64url!!')).toBeNull()
    expect(decodeCursor(Buffer.from('no separator').toString('base64url'))).toBeNull()
    expect(decodeCursor('')).toBeNull()
  })
})

describe('missingRefsOf', () => {
  const scope = [{ prefix: 'landing/' }]

  it('names a reference that is neither live in the target nor in the scope', () => {
    expect(missingRefsOf(['components/hero'], new Set(), scope)).toEqual(['components/hero'])
  })

  it('says nothing about a reference the target already holds', () => {
    expect(missingRefsOf(['components/hero'], new Set(['components/hero']), scope)).toEqual([])
  })

  it('says nothing about a reference this compare covers', () => {
    // It is not missing: the person can promote it in the same call, which is
    // what "Add to scope" exists to make true.
    expect(missingRefsOf(['landing/aside'], new Set(), scope)).toEqual([])
  })

  it('answers each key once, sorted', () => {
    expect(missingRefsOf(['b/2', 'a/1', 'b/2'], new Set(), scope)).toEqual(['a/1', 'b/2'])
  })

  it('treats an empty prefix as covering everything', () => {
    expect(missingRefsOf(['anything/at/all'], new Set(), [{ prefix: '' }])).toEqual([])
  })
})

describe('promotionOrder', () => {
  const entries = [
    { key: 'landing/spring', locale: 'de' },
    { key: '_schemas/hero', locale: 'en' },
    { key: 'landing/hero', locale: 'de' },
    { key: 'landing/_index', locale: 'de' },
    { key: 'landing/hero', locale: 'en' },
    { key: 'landing/_index', locale: 'en' },
  ]

  it('puts every _index first, then every schema, then the rest', () => {
    expect(promotionOrder(entries, 'en').map((entry) => entry.key)).toEqual([
      'landing/_index',
      'landing/_index',
      '_schemas/hero',
      'landing/hero',
      'landing/hero',
      'landing/spring',
    ])
  })

  it('puts the default locale first within each group', () => {
    const ordered = promotionOrder(entries, 'en')
    expect(ordered.slice(0, 2).map((entry) => entry.locale)).toEqual(['en', 'de'])
    // And in the third group: `en` before every locale that falls back to it.
    expect(ordered.slice(3).map((entry) => entry.locale)).toEqual(['en', 'de', 'de'])
  })

  it('is stable within a locale, so the request order survives', () => {
    // The response is built by request index, but the *writes* happen in this
    // order and a schema landing before a page that names it is the point.
    const ordered = promotionOrder(
      [
        { key: 'b', locale: 'en' },
        { key: 'a', locale: 'en' },
      ],
      'en',
    )
    expect(ordered.map((entry) => entry.key)).toEqual(['b', 'a'])
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm test -w apps/api -- promotion-compare.spec.ts
```

Expected: FAIL — `Cannot find module '../src/promotion/compare'`.

- [ ] **Step 3: Write the pure module**

Create `apps/api/src/promotion/compare.ts`:

```ts
import { isIndexKey, SCHEMAS_PREFIX } from './key-shapes'
import type { SyncScope } from '../sync/inputs'
import { underAnyPrefix } from '../sync/inputs'

/**
 * What one side holds for one `key@locale`, as the compare reads it.
 *
 * Everything the report shows and nothing else: the body is not here, because
 * a compare of three thousand documents that carried bodies would be a
 * migration rather than a page. `refs` is the *stored* array, which is wider
 * than the `$ref` walk — it holds the link paths too (R14) — and that is
 * exactly why `missingRefs` is computed from it.
 */
export type HeadFacts = {
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
  /** `null` means "inherit from the folder"; it is a value, not an absence. */
  searchable: boolean | null
  /** The row's own `schema`, `null` when it inherits. */
  schemaName: string | null
  refs: string[]
  version: number
  hash: string
}

/** The four answers a compare can give about one `key@locale` (§4.3). */
export const COMPARE_STATUSES = ['added', 'changed', 'unchanged', 'removed'] as const
export type CompareStatus = (typeof COMPARE_STATUSES)[number]

/**
 * Which way one `key@locale` stands, by the table of §4.3.
 *
 * Pure and dependency-free on purpose, exactly as `sync/classify.ts` is: it is
 * the rule that decides what a promotion will overwrite, and it has to be
 * readable and testable without a database.
 *
 * The hash decides, never the version number: `contentHash` is canonical over
 * the body, so two environments holding the same body under different key
 * orders compare `unchanged`, and the answer never depends on which
 * environment the body was typed in. Metadata is deliberately not part of it —
 * see `metadataDiffers`, which is the one thing the body hash cannot see.
 */
export function classifyHead(
  source: HeadFacts | null,
  target: HeadFacts | null,
): CompareStatus {
  if (source === null && target === null) {
    // Unreachable: a `key@locale` reaches here only because one side holds it.
    throw new Error('Nothing to compare: neither environment holds this document.')
  }
  if (source === null) return 'removed'
  if (target === null) return 'added'
  return source.hash === target.hash ? 'unchanged' : 'changed'
}

/**
 * Whether two heads with the same body disagree about anything else (§4.2).
 *
 * `title`, `order`, `tags`, `searchable` and `schema` — the five fields a
 * promotion copies beside the body. `tags` compares as a set, because the
 * array's order is whatever the caller last sent and nobody should be asked to
 * act on it.
 *
 * `false` against `null`, because an `added` or a `removed` row has nothing on
 * the other side to differ from and the dashboard would have nothing to draw.
 */
export function metadataDiffers(source: HeadFacts | null, target: HeadFacts | null): boolean {
  if (source === null || target === null) return false
  return (
    source.title !== target.title ||
    source.order !== target.order ||
    source.searchable !== target.searchable ||
    source.schemaName !== target.schemaName ||
    !sameSet(source.tags, target.tags)
  )
}

function sameSet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false
  const seen = new Set(left)
  return right.every((value) => seen.has(value))
}

/** One position in the report: the last `(key, locale)` a page handed out. */
export type ComparePosition = { key: string; locale: string }

/**
 * The separator inside a cursor.
 *
 * `\u0000` because `parseKey` refuses it in a key and `resolveLocale` refuses
 * it in a locale, so it cannot occur in either half — which is what makes the
 * split unambiguous for a key holding a colon, an `@` or a slash.
 */
const CURSOR_SEPARATOR = '\u0000'

/**
 * A position, as an opaque string (§4.2).
 *
 * Opaque rather than `key@locale` spelled out, because the moment a client can
 * build one it will, and then the encoding is a contract. `base64url`, so it
 * survives a query string without escaping.
 */
export function encodeCursor(position: ComparePosition): string {
  return Buffer.from(`${position.key}${CURSOR_SEPARATOR}${position.locale}`, 'utf8').toString(
    'base64url',
  )
}

/**
 * The position a cursor names, or `null` for one this API did not issue.
 *
 * `null` rather than a throw: the caller turns it into the 422 of §4.1 with the
 * sentence that tells somebody what to do about it — `Start again from the
 * first page.` — and a decoder that threw would put that sentence in two places.
 */
export function decodeCursor(raw: string): ComparePosition | null {
  if (raw === '') return null
  let decoded: string
  try {
    decoded = Buffer.from(raw, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const at = decoded.indexOf(CURSOR_SEPARATOR)
  if (at <= 0 || at === decoded.length - 1) return null
  return { key: decoded.slice(0, at), locale: decoded.slice(at + 1) }
}

/**
 * The references a promoted body names that the target could not answer (§4.2).
 *
 * "Could not answer" is two questions: the key is not live in the target, and
 * it is not under any prefix of this compare's scope — because a reference
 * inside the scope is one the person can promote in the same call, which is
 * what the dashboard's "Add to scope" exists to make true.
 *
 * Computed from the row's stored `refs[]`, which holds the `$ref` walk *and*
 * the schema's declared link paths (R14): computing it from `collectReferences`
 * alone would silently under-report every link.
 */
export function missingRefsOf(
  refs: string[],
  liveInTarget: ReadonlySet<string>,
  scope: SyncScope[],
): string[] {
  const missing = refs.filter((ref) => !liveInTarget.has(ref) && !underAnyPrefix(scope, ref))
  return [...new Set(missing)].sort()
}

/** The least a promotion entry has to be to be ordered. */
export type OrderableEntry = { key: string; locale: string }

/**
 * The order the writes of one promotion are applied in (§5.2 step 5).
 *
 * Every `_index` first, then every `_schemas/` document, then everything else,
 * and within each group the default locale before the locales that fall back to
 * it.
 *
 * The first hoist is the push's own: a folder's `defaultSchema` and the
 * documents under it arrive together, and a push that *removes* a default and
 * rewrites the documents beneath it would otherwise be refused by a schema it
 * has just taken away. The second is new and one step further out: a schema and
 * the documents bound to it are promoted in one call, and a document has to be
 * measured against the schema this call is establishing.
 *
 * The locale half is the same rule as the push's: a translation is measured
 * against this locale's fields over the default locale's, and that read happens
 * in the session — so arrival order would otherwise decide whether a `de` page
 * merged over the `en` this promotion is establishing or the one it started
 * from.
 *
 * Stable within each bucket: `filter` preserves order, so two entries that tie
 * stay in request order and a caller can predict what it asked for.
 */
export function promotionOrder<T extends OrderableEntry>(entries: T[], defaultLocale: string): T[] {
  const defaultFirst = (group: T[]): T[] => [
    ...group.filter((entry) => entry.locale === defaultLocale),
    ...group.filter((entry) => entry.locale !== defaultLocale),
  ]
  const indexes = entries.filter((entry) => isIndexKey(entry.key))
  const schemas = entries.filter((entry) => !isIndexKey(entry.key) && isSchemaKey(entry.key))
  const rest = entries.filter((entry) => !isIndexKey(entry.key) && !isSchemaKey(entry.key))
  return [...defaultFirst(indexes), ...defaultFirst(schemas), ...defaultFirst(rest)]
}

/** Whether a key is a schema document — the `_schemas/` prefix, nothing else. */
function isSchemaKey(key: string): boolean {
  return key.startsWith(SCHEMAS_PREFIX)
}
```

Create `apps/api/src/promotion/key-shapes.ts`, the two key questions this module asks, answered from the existing constants rather than re-spelled:

```ts
import { INDEX_KEY, SCHEMAS_SEGMENT } from '../documents/key.util'

/** `_schemas/` — the prefix a schema document's key starts with. */
export const SCHEMAS_PREFIX = `${SCHEMAS_SEGMENT}/`

/**
 * Whether a key is a folder's settings document.
 *
 * `INDEX_KEY` rather than `endsWith('_index')`, so `landing/my_index` is not
 * mistaken for one: the pattern anchors the segment.
 */
export function isIndexKey(key: string): boolean {
  return INDEX_KEY.test(key)
}
```

- [ ] **Step 4: Run it and watch it pass**

```bash
npm test -w apps/api -- promotion-compare.spec.ts
```

Expected: PASS, 24 cases.

- [ ] **Step 5: Write the inputs**

Create `apps/api/src/promotion/inputs.ts`:

```ts
import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { CONTENT_HASH_PATTERN } from '../documents/content-hash'
import { MAX_BATCH_ENTRIES, MAX_SCOPE_ENTRIES, syncScopeSchema } from '../sync/inputs'

/** The heading on every 422 the compare route raises. */
export const COULD_NOT_COMPARE = 'Could not compare the environments.'

/** The heading on every 422 the promote route raises. */
export const COULD_NOT_PROMOTE = 'Could not promote.'

/** What a `from` naming no environment of this project is told. */
export const NO_SUCH_ENVIRONMENT = 'No such environment.'

/** What a `from` naming the target is told. */
export const SAME_ENVIRONMENT = 'Choose a different environment to compare with.'

/** What a cursor this API did not issue is told. */
export const BAD_CURSOR = 'Start again from the first page.'

/** What the second entry naming a document already in the promotion is told. */
export const DUPLICATE_PROMOTION_ENTRY = 'This document is already in this promotion; send it once.'

/** What a caller is told when a promotion lost the race every time it tried. */
export const PROMOTION_RACE_LOST = 'Another writer changed these documents; retry the promotion.'

/** What a caller is told when the target moved under a `baseHash`. */
export const PROMOTION_BASE_MOVED = 'Another writer changed these documents; compare again and retry.'

/** A page of the report: 1 to 500, 200 when the caller named none (§4.1). */
export const MAX_COMPARE_LIMIT = 500
export const DEFAULT_COMPARE_LIMIT = 200

/** A page of the audit listing: 1 to 50, 10 when the caller named none (§7). */
export const MAX_PROMOTIONS_LIMIT = 50
export const DEFAULT_PROMOTIONS_LIMIT = 10

/**
 * The size at which a report stops being a page and starts being a migration.
 *
 * The same bound a clone has and for the same reason (§4.5, §6.2): a dashboard
 * table and a summary walk over more than this are not what either was built
 * for, and the honest answer is "narrow it" rather than a request that runs for
 * a minute.
 */
export const MAX_SCOPE_DOCUMENTS = 20_000

/** The version message every version of one promotion carries (§5.1). */
export const MAX_PROMOTION_MESSAGE = 500

/** A hash as `contentHash` publishes it, for the same reason `sync/inputs` does. */
const BAD_HASH = 'Send the 64-character hash this API gave you.'
const hashSchema = z.string(BAD_HASH).regex(CONTENT_HASH_PATTERN, BAD_HASH)

const scopeArray = z
  .array(syncScopeSchema, 'Name the folders to compare.')
  .min(1, 'Name at least one folder, or "" for the whole environment.')
  .max(MAX_SCOPE_ENTRIES, `Name at most ${MAX_SCOPE_ENTRIES} folders.`)

export const compareSchema = z.strictObject({
  from: z.string('Name the environment to compare with.'),
  scope: scopeArray,
  limit: z.coerce
    .number('Ask for a whole number of rows.')
    .int('Ask for a whole number of rows.')
    .min(1, `Ask for between 1 and ${MAX_COMPARE_LIMIT} rows.`)
    .max(MAX_COMPARE_LIMIT, `Ask for between 1 and ${MAX_COMPARE_LIMIT} rows.`)
    .optional()
    .default(DEFAULT_COMPARE_LIMIT),
  cursor: z.string().nullable().optional().default(null),
})

export type CompareInput = z.infer<typeof compareSchema>

/**
 * One entry of a promotion (§5.1).
 *
 * It says nothing about *what to do*: what to do is read from the source, and
 * an entry that carried an instruction would be a second source of truth about
 * a decision the report already made.
 *
 * `baseHash` and `sourceHash` are `sync/bulk`'s three states each — a hash,
 * `null` for "there must be nothing here", and absent for "whatever is there".
 * The dashboard sends `baseHash` and not `sourceHash`; the CLI may send both
 * (§8.7).
 */
const promoteEntrySchema = z.strictObject({
  key: z.string('Name the document.'),
  locale: z.string().optional(),
  baseHash: hashSchema.nullable().optional(),
  sourceHash: hashSchema.nullable().optional(),
})

export type PromoteEntryInput = z.infer<typeof promoteEntrySchema>

export const promoteSchema = z.strictObject({
  from: z.string('Name the environment to promote from.'),
  scope: scopeArray.optional(),
  entries: z
    .array(promoteEntrySchema, 'Name the documents to promote.')
    .min(1, 'Name at least one document to promote.')
    .max(MAX_BATCH_ENTRIES, `Send at most ${MAX_BATCH_ENTRIES} entries in one call.`),
  publish: z.boolean('Choose yes or no.').optional().default(false),
  message: z
    .string()
    .max(MAX_PROMOTION_MESSAGE, `Use at most ${MAX_PROMOTION_MESSAGE} characters.`)
    .optional(),
})

export type PromoteInput = z.infer<typeof promoteSchema>

/** `GET …/promotions` — a keyset page of the audit trail (§7). */
export const promotionsQuerySchema = z.strictObject({
  limit: z.coerce
    .number('Ask for a whole number of records.')
    .int('Ask for a whole number of records.')
    .min(1, `Ask for between 1 and ${MAX_PROMOTIONS_LIMIT} records.`)
    .max(MAX_PROMOTIONS_LIMIT, `Ask for between 1 and ${MAX_PROMOTIONS_LIMIT} records.`)
    .optional()
    .default(DEFAULT_PROMOTIONS_LIMIT),
  cursor: z.string().optional(),
})

export type PromotionsQuery = z.infer<typeof promotionsQuerySchema>

/**
 * Parses a zod schema and turns its failure into this route's 422.
 *
 * One helper rather than the same five lines in four handlers: the heading is
 * what differs between them, and it is the argument. `zodToFields` is what
 * every other controller uses, so an unknown field lands on the field rather
 * than on `_form`.
 */
export function parseInput<T>(schema: z.ZodType<T>, body: unknown, message: string): T {
  const parsed = schema.safeParse(body)
  if (parsed.success) return parsed.data
  throw new FieldValidationException(zodToFields(parsed.error), message)
}
```

- [ ] **Step 6: Lint, then commit**

```bash
npm run lint
git add -A
git commit -m "feat(api): the four rules a compare is made of, as pure functions

Classification (§4.3), the metadata comparison (§4.2), the opaque cursor and
the write order of §5.2 step 5, with no database and no request in sight —
the same reason sync/classify.ts is pure. missingRefs reads the stored refs[]
rather than walking the body, because refs[] holds the schema's link paths as
well as its \$refs and a second walk would under-report them (R14)."
```

---

### Task 3: `POST …/compare` — the report

§4 end to end: the paging read beside `remoteUnder`, the rate-limit budget of §10, the route, the views and the contract. Read-only, so this task's deliverable is a report somebody can look at before anything can be written.

**Files:**
- Modify: `apps/api/src/sync/sync-query.service.ts` (`headsUnder`, `countUnder`)
- Create: `apps/api/src/promotion/promotion-source.ts`
- Create: `apps/api/src/promotion/promotion-rate-limit.guard.ts`
- Create: `apps/api/src/promotion/views.ts`, `apps/api/src/promotion/views.schema.ts`
- Create: `apps/api/src/promotion/promotion.service.ts` (compare only for now)
- Create: `apps/api/src/promotion/promotion.controller.ts` (compare only for now)
- Modify: `apps/api/src/promotion/promotion.module.ts`, `apps/api/src/config/config.schema.ts`, `apps/api/src/openapi/components.ts`, `apps/api/src/openapi/tags.ts`, `.env.example`, `turbo.json`, `charts/quillet/values.yaml`, `charts/quillet/README.md`
- Modify: `apps/api/test/helpers/factory.ts`, `apps/api/test/openapi.spec.ts`, `apps/api/test/views.e2e-spec.ts`
- Test: `apps/api/test/promotion.e2e-spec.ts`

**Interfaces:**
- Consumes: `classifyHead`, `metadataDiffers`, `missingRefsOf`, `encodeCursor`, `decodeCursor`, `HeadFacts` (Task 2); `compareSchema`, `parseInput`, the constants (Task 2).
- Produces: `SyncQueryService.headsUnder(ctx, scope, { after, limit }): Promise<HeadFacts[]>` and `SyncQueryService.countUnder(ctx, scope): Promise<number>`; `sourceContextOf(ctx, environment): ContentContext`; `PromotionService.compare(ctx, input): Promise<CompareResponse>`; `CompareItemView`, `CompareResponse`; `PromotionRateLimitGuard`.

- [ ] **Step 1: Write the failing e2e**

Create `apps/api/test/promotion.e2e-spec.ts`:

```ts
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import {
  createProject,
  putDocument,
  registerAndLogin,
  type RegisteredUser,
} from './helpers/factory'
import { promotion } from './helpers/factory'
import { withTestApp } from './helpers/app'

describe('compare', () => {
  let app: INestApplication
  let owner: RegisteredUser
  let slug: string

  withTestApp((created) => {
    app = created
  })

  /** Two environments with the four statuses of §4.3 seeded between them. */
  async function seedPair(): Promise<void> {
    owner = await registerAndLogin(app)
    const project = await createProject(app, owner.cookies)
    slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', owner.cookies)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    // changed: both hold it, different bodies.
    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'landing/hero',
      type: 'json',
      content: { headline: 'Live' },
      title: 'Hero',
    }).expect(200)
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/hero',
      type: 'json',
      content: { headline: 'Next' },
      title: 'Hero',
    }).expect(200)
    // added: only staging has it.
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/spring',
      type: 'json',
      content: { headline: 'Spring' },
    }).expect(200)
    // unchanged: the same body, written in a different key order.
    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'landing/footer',
      type: 'json',
      content: { a: 1, b: 2 },
    }).expect(200)
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/footer',
      type: 'json',
      content: { b: 2, a: 1 },
    }).expect(200)
    // removed: only prod has it.
    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'landing/winter',
      type: 'json',
      content: { headline: 'Winter' },
    }).expect(200)
  }

  it('answers every status, with both sides’ versions and hashes', async () => {
    await seedPair()
    const body = await promotion(app, owner.cookies, slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    expect(body.body.from).toBe('staging')
    expect(body.body.to).toBe('prod')
    expect(body.body.summary).toEqual({ added: 1, changed: 1, removed: 1, unchanged: 1 })

    const byKey = Object.fromEntries(
      body.body.items.map((item: { key: string }) => [item.key, item]),
    )
    expect(byKey['landing/hero'].status).toBe('changed')
    expect(byKey['landing/hero'].sourceVersion).toBe(1)
    expect(byKey['landing/hero'].targetVersion).toBe(1)
    expect(byKey['landing/hero'].sourceHash).not.toBe(byKey['landing/hero'].targetHash)
    expect(byKey['landing/spring'].status).toBe('added')
    expect(byKey['landing/spring'].targetVersion).toBeNull()
    expect(byKey['landing/spring'].targetHash).toBeNull()
    expect(byKey['landing/winter'].status).toBe('removed')
    expect(byKey['landing/winter'].sourceVersion).toBeNull()
    // The same body in a different key order: `contentHash` is canonical.
    expect(byKey['landing/footer'].status).toBe('unchanged')
    // Sorted by (key, locale) so the report reads as a tree.
    expect(body.body.items.map((item: { key: string }) => item.key)).toEqual([
      'landing/footer',
      'landing/hero',
      'landing/spring',
      'landing/winter',
    ])
  })

  it('reports a metadata-only difference as unchanged, and says so', async () => {
    await seedPair()
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/footer',
      type: 'json',
      content: { a: 1, b: 2 },
      title: 'Footer',
    }).expect(200)

    const body = await promotion(app, owner.cookies, slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: 'landing/footer' }] })
      .expect(200)

    expect(body.body.items[0].status).toBe('unchanged')
    expect(body.body.items[0].metadataDiffers).toBe(true)
  })

  it('carries the summary on the first page only, and pages by keyset', async () => {
    await seedPair()
    const first = await promotion(app, owner.cookies, slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }], limit: 2 })
      .expect(200)

    expect(first.body.items).toHaveLength(2)
    expect(first.body.summary).not.toBeNull()
    expect(first.body.nextCursor).toEqual(expect.any(String))

    const second = await promotion(app, owner.cookies, slug, 'prod')
      .compare({
        from: 'staging',
        scope: [{ prefix: 'landing/' }],
        limit: 2,
        cursor: first.body.nextCursor,
      })
      .expect(200)

    expect(second.body.items).toHaveLength(2)
    // Paying for the summary once per compare is right; paying for it per page
    // would make draining a report cost the report's size squared.
    expect(second.body.summary).toBeNull()
    expect(second.body.nextCursor).toBeNull()
    expect(second.body.items.map((item: { key: string }) => item.key)).toEqual([
      'landing/spring',
      'landing/winter',
    ])
  })

  it('includes folder settings and schema documents, and no assets', async () => {
    await seedPair()
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/staging/documents/_schemas%2Fhero`)
      .set('Cookie', owner.cookies)
      .send({ type: 'json', content: { type: 'object', properties: {} } })
      .expect(200)
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/staging/documents/landing%2F_index`)
      .set('Cookie', owner.cookies)
      .send({ type: 'json', content: { title: 'Landing' } })
      .expect(200)

    const body = await promotion(app, owner.cookies, slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(200)

    const keys = body.body.items.map((item: { key: string }) => item.key)
    // Folder settings move with the folder; a report that hid them would
    // promote a folder without its defaultSchema.
    expect(keys).toContain('landing/_index')
    expect(keys).toContain('_schemas/hero')
    // Assets are project-scoped and have no environment to differ between (R5).
    expect(keys.every((key: string) => !key.startsWith('assets/'))).toBe(true)
  })

  it('names the references a promotion would leave dangling', async () => {
    await seedPair()
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'components/hero',
      type: 'json',
      content: { headline: 'Shared' },
    }).expect(200)
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/hero',
      type: 'json',
      content: { headline: 'Next', aside: { $ref: 'components/hero' } },
      title: 'Hero',
    }).expect(200)

    const body = await promotion(app, owner.cookies, slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    const hero = body.body.items.find((item: { key: string }) => item.key === 'landing/hero')
    expect(hero.missingRefs).toEqual(['components/hero'])
  })

  it('refuses an unknown source, the target as the source, and a foreign cursor', async () => {
    await seedPair()
    const client = promotion(app, owner.cookies, slug, 'prod')

    const unknown = await client.compare({ from: 'nope', scope: [{ prefix: '' }] }).expect(422)
    expect(unknown.body).toMatchObject({
      error: 'validation_failed',
      message: 'Could not compare the environments.',
      fields: { from: 'No such environment.' },
    })

    const same = await client.compare({ from: 'prod', scope: [{ prefix: '' }] }).expect(422)
    expect(same.body.fields.from).toBe('Choose a different environment to compare with.')

    const cursor = await client
      .compare({ from: 'staging', scope: [{ prefix: '' }], cursor: 'nonsense!!' })
      .expect(422)
    expect(cursor.body.fields.cursor).toBe('Start again from the first page.')
  })

  it('refuses a key bound to another environment', async () => {
    await seedPair()
    const { keyId, secret } = await createKey(app, owner.cookies, slug, {
      scopes: ['content:read'],
      env: 'staging',
    })
    await promotion(app, basicAuth(keyId, secret), slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(403)
  })
})
```

Add to the imports of that file: `createKey`, `basicAuth` from `./helpers/factory`.

- [ ] **Step 2: Run it and watch it fail**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm test -w apps/api -- promotion.e2e-spec.ts
```

Expected: FAIL — `promotion` is not exported from the factory, and the route answers 404.

- [ ] **Step 3: The paging read, beside `remoteUnder`**

In `apps/api/src/sync/sync-query.service.ts`, extract the filter builder and add the two new methods. Replace the body of `remoteUnder`'s filter construction with a call to the shared builder, and add below it:

```ts
  /**
   * The `$or` a scope turns into: one branch per entry, the key range of its
   * prefix narrowed by its locales.
   *
   * Extracted rather than copied into `headsUnder`: the compare's report and
   * the CLI's must cover exactly the same rows, and two builders that agree on
   * the day they are written are two builders that will one day disagree about
   * a trailing slash.
   */
  private scopeFilter(ctx: ContentContext, scope: SyncScope[]): QueryFilter<DocumentDocument> {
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

  /**
   * How many live documents a scope covers, without reading any of them.
   *
   * A `countDocuments` on the same filter, so the 20 000 bound of §4.5 is
   * answered immediately rather than by draining the thing it is refusing.
   */
  async countUnder(ctx: ContentContext, scope: SyncScope[]): Promise<number> {
    return this.documents.countDocuments(this.scopeFilter(ctx, scope)).exec()
  }

  /**
   * One page of an environment's heads, with everything a compare shows.
   *
   * `remoteUnder`'s sibling rather than an option on it: the CLI wants the
   * whole subtree with two fields per row and no paging, and the dashboard
   * wants five hundred rows with the metadata and the refs. One method serving
   * both would carry a projection flag through every caller to save a query
   * neither of them makes twice.
   *
   * Keyset on `(key, locale)` and `limit + 1` rows, so the caller learns
   * whether there is another page without a second count. The versions are one
   * `$in`, as they are for `remoteUnder`: a page is two range scans and two
   * `$in`s, whatever the subtree holds.
   */
  async headsUnder(
    ctx: ContentContext,
    scope: SyncScope[],
    page: { after: ComparePosition | null; limit: number },
  ): Promise<HeadFacts[]> {
    const filter = this.scopeFilter(ctx, scope)
    if (page.after) {
      // The keyset: everything strictly after `(key, locale)` in the sort order
      // the report reads in. `$and` rather than merging into `filter`, which
      // may already carry an `$or` for the scope.
      filter.$and = [
        {
          $or: [
            { key: { $gt: page.after.key } },
            { key: page.after.key, locale: { $gt: page.after.locale } },
          ],
        },
      ]
    }

    const rows = await this.documents
      .find(filter)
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
      .lean()
      .exec()

    const versionIds = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is NonNullable<typeof id> => id !== null && id !== undefined)
    const versions = versionIds.length
      ? await this.versions
          .find({ _id: { $in: versionIds } })
          .select({ number: 1, contentHash: 1 })
          .lean()
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))

    const heads: HeadFacts[] = []
    for (const row of rows) {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      // A row with no version at all is "absent" by §4.3's own definition: the
      // same three cases `headsOf` folds into nothing.
      if (!version) continue
      heads.push({
        key: row.key,
        locale: row.locale,
        type: row.type,
        title: row.title ?? null,
        order: row.order ?? 0,
        tags: row.tags ?? [],
        searchable: row.searchable ?? null,
        schemaName: row.schemaName ?? null,
        refs: row.refs ?? [],
        version: version.number,
        hash: version.contentHash,
      })
    }
    return heads
  }
```

Add the imports it needs at the top of that file:

```ts
import type { ComparePosition, HeadFacts } from '../promotion/compare'
```

- [ ] **Step 4: A read-only context over the source**

Create `apps/api/src/promotion/promotion-source.ts`:

```ts
import type { ContentContext } from '../documents/context'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'

/**
 * The same request, addressed at the source environment.
 *
 * Its own function rather than a spread at each call site, and named for what
 * it is: §10 promises "the source is read, never written", and the one thing
 * that makes that promise checkable is that every read of the source goes
 * through a context produced here — which is never handed to `writeInSession`,
 * `removeInSession` or `publishInSession` anywhere in this module.
 *
 * The actor and the role travel unchanged: the guards have already established
 * that this actor may read this project, and an environment-bound key never
 * reaches here (§10, `assertMayReadSource`).
 */
export function sourceContextOf(ctx: ContentContext, source: EnvironmentDocument): ContentContext {
  return { project: ctx.project, environment: source, actor: ctx.actor, role: ctx.role }
}
```

- [ ] **Step 5: The rate-limit budget**

In `apps/api/src/config/config.schema.ts`, beside `WEBHOOK_RATE_LIMIT`:

```ts
export const PROMOTION_RATE_LIMIT_DEFAULT = 60
export const PROMOTION_RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000
```

…in the env object:

```ts
  // Sixty a minute lets the dashboard drain a 20 000-document report (40 pages)
  // and promote it (40 chunks) in one sitting, and stops a key from turning
  // promote into a write loop (§10).
  PROMOTION_RATE_LIMIT: z.coerce.number().int().positive().default(PROMOTION_RATE_LIMIT_DEFAULT),
  PROMOTION_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(PROMOTION_RATE_LIMIT_WINDOW_MS_DEFAULT),
```

…in the `AppConfig` type and the object the module builds:

```ts
  promotionRateLimit: number
  promotionRateLimitWindowMs: number
```

```ts
    promotionRateLimit: v.PROMOTION_RATE_LIMIT,
    promotionRateLimitWindowMs: v.PROMOTION_RATE_LIMIT_WINDOW_MS,
```

Create `apps/api/src/promotion/promotion-rate-limit.guard.ts`:

```ts
import { RateLimitGuard } from '../auth/guards/rate-limit.guard'
import { actorRef } from '../auth/actor'

/**
 * One budget per actor across compare, promote and clone (§10).
 *
 * One rather than three, and per actor rather than per address: the three
 * routes are one operation seen from three angles, and a key that has spent its
 * compares must not be able to go on promoting. `actorRef` is `user:<id>` or
 * `key:<keyId>`, the same identity the promotion record stores, so a log line
 * and a refusal name the same thing.
 *
 * No handler or class in the key, deliberately — that is what makes it one
 * budget — and no IP: a signed-in person moving between networks is one actor.
 */
export const PromotionRateLimitGuard = RateLimitGuard.with({
  keyOf: (req) => `promotion:${req.actor ? actorRef(req.actor) : 'anonymous'}`,
  limit: (config) => config.promotionRateLimit,
  windowMs: (config) => config.promotionRateLimitWindowMs,
})
```

Add the two variables to `.env.example` (beside `WEBHOOK_RATE_LIMIT`, with a comment naming §10's reasoning), to `turbo.json`'s `globalPassThroughEnv`, to `charts/quillet/values.yaml` as `config.promotionRateLimit` / `config.promotionRateLimitWindowMs`, to the chart template that renders `config` into the deployment's env, and to the values table in `charts/quillet/README.md`. `apps/api/test/env-example.spec.ts` is what proves the first two are in step.

- [ ] **Step 6: The views**

Create `apps/api/src/promotion/views.schema.ts`:

```ts
import { z } from 'zod'
import { COMPARE_STATUSES } from './compare'

/** One row of the report (§4.2). */
export const compareItemSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    status: z.enum(COMPARE_STATUSES),
    /** The source's type, or the target's for a `removed` row. */
    type: z.string(),
    /** The target's, `null` when it holds nothing here. */
    targetType: z.string().nullable(),
    title: z.string().nullable(),
    sourceVersion: z.number().nullable(),
    sourceHash: z.string().nullable(),
    targetVersion: z.number().nullable(),
    targetHash: z.string().nullable(),
    metadataDiffers: z.boolean(),
    missingRefs: z.array(z.string()),
  })
  .meta({
    description:
      'How one document stands in the target against the source: the two heads, ' +
      'and what a promotion of it would do.',
  })

/** `CompareResponse`: one page of the report, and its summary (§4.2). */
export const compareResponseSchema = z
  .strictObject({
    from: z.string(),
    to: z.string(),
    /** Present on the first page, `null` on every later one. */
    summary: z
      .strictObject({
        added: z.number(),
        changed: z.number(),
        removed: z.number(),
        unchanged: z.number(),
      })
      .nullable(),
    items: z.array(compareItemSchema),
    /** Opaque, and `null` when this page was the last one. */
    nextCursor: z.string().nullable(),
  })
  .meta({ description: 'A page of a comparison between two environments.' })
```

Create `apps/api/src/promotion/views.ts`:

```ts
import type { CompareStatus } from './compare'

/** One row of the report — the wire shape of `compareItemSchema`. */
export type CompareItemView = {
  key: string
  locale: string
  status: CompareStatus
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

/** The counts over the whole scope, on the first page only. */
export type CompareSummary = {
  added: number
  changed: number
  removed: number
  unchanged: number
}

/** What `POST …/compare` answers. */
export type CompareResponse = {
  from: string
  to: string
  summary: CompareSummary | null
  items: CompareItemView[]
  nextCursor: string | null
}
```

Register both in `apps/api/src/openapi/components.ts`'s `RESPONSE_VIEWS` (`CompareItem: compareItemSchema`, `CompareResponse: compareResponseSchema`, alphabetically), and add the tag to `apps/api/src/openapi/tags.ts` immediately after `sync`:

```ts
  {
    name: 'promotion',
    description:
      'Comparing two environments, copying a chosen subset from one into the other, and ' +
      'the record of every promotion that committed.',
  },
```

- [ ] **Step 7: The service's compare**

Create `apps/api/src/promotion/promotion.service.ts`:

```ts
import { Injectable } from '@nestjs/common'
import { FieldValidationException } from '../common/errors/field-error'
import type { ContentContext } from '../documents/context'
import { identityOf } from '../documents/key.util'
import { EnvironmentsService } from '../environments/environments.service'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import { parseScope, type SyncScope } from '../sync/inputs'
import { SyncQueryService } from '../sync/sync-query.service'
import {
  classifyHead,
  decodeCursor,
  encodeCursor,
  metadataDiffers,
  missingRefsOf,
  type ComparePosition,
  type CompareStatus,
  type HeadFacts,
} from './compare'
import {
  BAD_CURSOR,
  COULD_NOT_COMPARE,
  MAX_SCOPE_DOCUMENTS,
  NO_SUCH_ENVIRONMENT,
  SAME_ENVIRONMENT,
  type CompareInput,
} from './inputs'
import { sourceContextOf } from './promotion-source'
import type { CompareItemView, CompareResponse, CompareSummary } from './views'

@Injectable()
export class PromotionService {
  constructor(
    private readonly environments: EnvironmentsService,
    private readonly queries: SyncQueryService,
  ) {}

  /**
   * How one environment stands against another, folder by folder and locale by
   * locale (§4).
   *
   * Reads and nothing else. It is what the dashboard shows and what a promotion
   * is later measured against, and a compare with a side effect would mean the
   * report changed the thing it is reporting on.
   *
   * Both sides are read with the same query and merged in key order, so a page
   * is two range scans and two `$in`s whatever the subtree holds. The summary
   * costs one more walk of each side and is computed **once**, on the first
   * page: paying for it per page would make draining a report cost the report's
   * size squared.
   */
  async compare(ctx: ContentContext, input: CompareInput): Promise<CompareResponse> {
    const scope = parseScope(ctx.project, input.scope, COULD_NOT_COMPARE)
    const source = await this.resolveSource(ctx, input.from, COULD_NOT_COMPARE)
    const sourceCtx = sourceContextOf(ctx, source)

    const after = this.positionOf(input.cursor)
    await this.assertWithinBounds(sourceCtx, ctx, scope, source.key)

    // `limit + 1` from each side, merged and then cut: the merge can consume
    // rows from either side, so a page of `limit` needs `limit + 1` of each to
    // know whether there is another one.
    const page = { after, limit: input.limit }
    const [sourceHeads, targetHeads] = await Promise.all([
      this.queries.headsUnder(sourceCtx, scope, page),
      this.queries.headsUnder(ctx, scope, page),
    ])

    const merged = mergeHeads(sourceHeads, targetHeads)
    const trimmed = merged.slice(0, input.limit)
    const last = trimmed.at(-1) ?? null
    const nextCursor =
      merged.length > input.limit && last
        ? encodeCursor({ key: last.key, locale: last.locale })
        : null

    // Every key the target holds live under the scope, so `missingRefs` can ask
    // "is this reference answerable there" without a query per row. One read of
    // the same projection the report already pays for.
    const liveInTarget = new Set(targetHeads.map((head) => head.key))

    const items = trimmed.map((pair) => toItem(pair, liveInTarget, scope))

    return {
      from: source.key,
      to: ctx.environment.key,
      summary: after === null ? await this.summaryOf(sourceCtx, ctx, scope) : null,
      items,
      nextCursor,
    }
  }

  /**
   * The environment the body named, or the 422 that says why not (§4.1).
   *
   * A body field rather than a path segment, so an unknown source is a field
   * error the form can place rather than a 404 about the route. Shared by
   * compare and promote, because the two sentences are the same sentences.
   */
  async resolveSource(
    ctx: ContentContext,
    from: string,
    heading: string,
  ): Promise<EnvironmentDocument> {
    let source: EnvironmentDocument
    try {
      source = await this.environments.byKey(ctx.project._id.toString(), from)
    } catch {
      throw new FieldValidationException({ from: NO_SUCH_ENVIRONMENT }, heading)
    }
    if (source._id.equals(ctx.environment._id)) {
      throw new FieldValidationException({ from: SAME_ENVIRONMENT }, heading)
    }
    return source
  }

  /** A cursor, or the 422 for one this API did not issue. */
  private positionOf(cursor: string | null): ComparePosition | null {
    if (cursor === null) return null
    const position = decodeCursor(cursor)
    if (position === null) {
      throw new FieldValidationException({ cursor: BAD_CURSOR }, COULD_NOT_COMPARE)
    }
    return position
  }

  /**
   * The size at which a report stops being a page (§4.5).
   *
   * A `countDocuments` per side, so the refusal is immediate rather than
   * arrived at by draining the thing it refuses. The sentence names the
   * environment that is over the bound, because "narrow it" is advice somebody
   * can only act on if they know which side is large.
   */
  private async assertWithinBounds(
    sourceCtx: ContentContext,
    ctx: ContentContext,
    scope: SyncScope[],
    fromKey: string,
  ): Promise<void> {
    const [source, target] = await Promise.all([
      this.queries.countUnder(sourceCtx, scope),
      this.queries.countUnder(ctx, scope),
    ])
    const over = source > MAX_SCOPE_DOCUMENTS ? fromKey : target > MAX_SCOPE_DOCUMENTS ? ctx.environment.key : null
    if (over === null) return
    throw new FieldValidationException(
      {
        scope: `This scope covers more than ${MAX_SCOPE_DOCUMENTS.toLocaleString('en-GB').replace(
          /,/g,
          ' ',
        )} documents in ${over}; narrow it.`,
      },
      COULD_NOT_COMPARE,
    )
  }

  /** The counts over the whole scope, one walk per side (§4.2). */
  private async summaryOf(
    sourceCtx: ContentContext,
    ctx: ContentContext,
    scope: SyncScope[],
  ): Promise<CompareSummary> {
    const [source, target] = await Promise.all([
      this.queries.remoteUnder(sourceCtx, scope),
      this.queries.remoteUnder(ctx, scope),
    ])
    const byIdentity = new Map(
      target.map((entry) => [identityOf(entry.key, entry.locale), entry] as const),
    )
    const summary: CompareSummary = { added: 0, changed: 0, removed: 0, unchanged: 0 }
    const seen = new Set<string>()
    for (const entry of source) {
      const identity = identityOf(entry.key, entry.locale)
      seen.add(identity)
      const found = byIdentity.get(identity)
      if (!found) summary.added += 1
      else if (found.hash === entry.hash) summary.unchanged += 1
      else summary.changed += 1
    }
    for (const entry of target) {
      if (!seen.has(identityOf(entry.key, entry.locale))) summary.removed += 1
    }
    return summary
  }
}

/** One `key@locale` as both sides hold it. */
type HeadPair = { key: string; locale: string; source: HeadFacts | null; target: HeadFacts | null }

/**
 * Two sorted lists, walked together in `(key, locale)` order.
 *
 * A merge rather than a map-and-sort, because both sides already arrive sorted
 * and the report's order *is* that order: building a map would throw the sort
 * away and then pay to recover it.
 */
function mergeHeads(source: HeadFacts[], target: HeadFacts[]): HeadPair[] {
  const pairs: HeadPair[] = []
  let left = 0
  let right = 0
  const before = (a: HeadFacts, b: HeadFacts): number =>
    a.key === b.key ? (a.locale < b.locale ? -1 : a.locale > b.locale ? 1 : 0) : a.key < b.key ? -1 : 1
  while (left < source.length || right < target.length) {
    const a = source[left]
    const b = target[right]
    if (a && b && before(a, b) === 0) {
      pairs.push({ key: a.key, locale: a.locale, source: a, target: b })
      left += 1
      right += 1
    } else if (b === undefined || (a !== undefined && before(a, b) < 0)) {
      pairs.push({ key: a.key, locale: a.locale, source: a, target: null })
      left += 1
    } else {
      pairs.push({ key: b.key, locale: b.locale, source: null, target: b })
      right += 1
    }
  }
  return pairs
}

/** One merged pair, as the row the dashboard draws. */
function toItem(
  pair: HeadPair,
  liveInTarget: ReadonlySet<string>,
  scope: SyncScope[],
): CompareItemView {
  const status: CompareStatus = classifyHead(pair.source, pair.target)
  const shown = pair.source ?? pair.target
  // Unreachable: `mergeHeads` never produces a pair with neither side.
  if (!shown) throw new Error('Nothing to compare: neither environment holds this document.')
  return {
    key: pair.key,
    locale: pair.locale,
    status,
    type: shown.type,
    targetType: pair.target?.type ?? null,
    title: shown.title,
    sourceVersion: pair.source?.version ?? null,
    sourceHash: pair.source?.hash ?? null,
    targetVersion: pair.target?.version ?? null,
    targetHash: pair.target?.hash ?? null,
    metadataDiffers: metadataDiffers(pair.source, pair.target),
    // Empty for a `removed` row and for anything that is not a `json`
    // document: neither has a source body to point anywhere from.
    missingRefs:
      pair.source && pair.source.type === 'json'
        ? missingRefsOf(pair.source.refs, liveInTarget, scope)
        : [],
  }
}
```

- [ ] **Step 8: The controller**

Create `apps/api/src/promotion/promotion.controller.ts`:

```ts
import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { contextOf } from '../documents/context'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { compareSchema, COULD_NOT_COMPARE, parseInput } from './inputs'
import { PromotionRateLimitGuard } from './promotion-rate-limit.guard'
import { PromotionService } from './promotion.service'
import type { CompareResponse } from './views'

/**
 * Compare, promote and the record — all addressed at the **target**.
 *
 * `{env}` is the environment the report is *about* and the one a promotion
 * writes into; the source is a body field. Addressed this way round so the
 * route sits where the promotion's does and so the existing guards apply
 * unchanged: `EnvironmentParamGuard` resolves the target, and a key bound to
 * another environment is already refused on it.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard, PromotionRateLimitGuard)
@ApiResource('promotion')
export class PromotionController {
  constructor(private readonly promotion: PromotionService) {}

  @Post('compare')
  // 200 rather than Nest's default 201: nothing was created, and nothing could
  // have been — this route only reads.
  @HttpCode(200)
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'promotion.compare',
    summary: 'Compare two environments',
    description:
      'A read-only report of how this environment stands against another, folder by ' +
      'folder and locale by locale. The environment in the path is the **target** — ' +
      'the one a later promotion would write into — and `from` names the source. ' +
      'Needs only `content:read`: running it twice answers the same report.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: compareSchema,
    status: 200,
    response: view('CompareResponse'),
    responseDescription: 'One page of the report, newest scope first, with a summary.',
    errors: ['forbidden', 'notFound', 'rateLimited', 'validation'],
  })
  async compare(@Req() req: Request, @Body() body: unknown): Promise<CompareResponse> {
    return this.promotion.compare(contextOf(req), parseInput(compareSchema, body, COULD_NOT_COMPARE))
  }
}
```

In `apps/api/src/promotion/promotion.module.ts`, add the controller, the service and the modules it reads from:

```ts
@Module({
  imports: [
    MongooseModule.forFeature([{ name: Promotion.name, schema: PromotionSchema }]),
    // The environment lookup behind `from`, and the scope reads behind the
    // report. Neither module learns anything about promotion in return.
    ProjectsModule,
    SyncModule,
  ],
  controllers: [PromotionController],
  providers: [PromotionService],
  exports: [MongooseModule],
})
export class PromotionModule {}
```

`SyncModule` must export `SyncQueryService` for this to resolve; add it to that module's `exports` if it is not there already.

- [ ] **Step 9: The test client and the OpenAPI list**

In `apps/api/test/helpers/factory.ts`, after the `sync` client:

```ts
/** The body `POST …/compare` takes; loose, so a suite can send a bad one. */
export type CompareBody = {
  from?: unknown
  scope?: unknown
  limit?: unknown
  cursor?: unknown
}

/** The body `POST …/promote` takes. */
export type PromoteBody = {
  from?: unknown
  scope?: unknown
  entries?: unknown
  publish?: unknown
  message?: unknown
}

/** The promotion routes of one environment, bound to one set of credentials. */
export type PromotionClient = {
  compare: (body: CompareBody) => request.Test
  promote: (body: PromoteBody) => request.Test
  list: (query?: { limit?: number | string; cursor?: string }) => request.Test
  one: (id: string) => request.Test
}

/**
 * A client for one environment's promotion routes, as one actor.
 *
 * Per actor, like `sync()`: a suite proving that a viewer may compare and may
 * not promote wants to build two of these rather than pass credentials to every
 * call.
 */
export function promotion(
  app: INestApplication,
  auth: TestAuth,
  projectSlug: string,
  envKey: string,
): PromotionClient {
  const base = `/api/v1/projects/${projectSlug}/envs/${envKey}`
  const post = (path: string, body: unknown) =>
    authorize(request(app.getHttpServer()).post(path), auth).send(body)
  const get = (path: string) => authorize(request(app.getHttpServer()).get(path), auth)

  return {
    compare: (body) => post(`${base}/compare`, body),
    promote: (body) => post(`${base}/promote`, body),
    list: (query) => get(`${base}/promotions`).query(query ?? {}),
    one: (id) => get(`${base}/promotions/${id}`),
  }
}
```

In `apps/api/test/openapi.spec.ts`, add `'POST /api/v1/projects/{project}/envs/{env}/compare'` to the `ROUTES` list in its sorted position. In `apps/api/test/views.e2e-spec.ts`, add `CompareItem` and `CompareResponse` to the views it round-trips.

- [ ] **Step 10: Run the e2e, regenerate the contract**

```bash
npm test -w apps/api -- promotion.e2e-spec.ts
npm run openapi
npm run api:types
npm test -w apps/api -- openapi.spec.ts views.e2e-spec.ts env-example.spec.ts config.spec.ts
```

Expected: PASS. `env-example.spec.ts` fails until `.env.example` and `turbo.json` both carry the two new variables.

- [ ] **Step 11: Lint, then commit**

```bash
npm run lint
git add -A
git commit -m "feat(api): compare one environment against another

Design §4: a read-only report addressed at the target, with the source in the
body so an unknown one is a field error a form can place. headsUnder is a
paging sibling of remoteUnder rather than a flag on it — the CLI wants two
fields and no paging, the dashboard wants the metadata and the refs — and the
two share one scope-filter builder so the reports can never cover different
rows. The summary is computed once, on the first page: per page it would make
draining a report cost the report's size squared."
```

---

### Task 4: `POST …/promote` — the transaction, writing drafts

§5 without `publish` (that is Task 5): validate, read the source in the session, folder policy, bases, writes, deletions, the record, and then the announcement — the stages of `SyncService.bulk`, in the same order and for the same reasons. R1's outbox rows and R3/R16's events are this task's, because nothing below the service raises either.

**Files:**
- Modify: `apps/api/src/common/errors/base-mismatch.ts` (a second sentence)
- Modify: `apps/api/src/promotion/promotion.service.ts`, `promotion.controller.ts`, `promotion.module.ts`
- Modify: `apps/api/src/promotion/views.ts`, `views.schema.ts`, `apps/api/src/openapi/components.ts`
- Test: `apps/api/test/promotion.e2e-spec.ts`

**Interfaces:**
- Consumes: `promotionOrder`, `parseInput`, `promoteSchema`, `PROMOTION_RACE_LOST`, `PROMOTION_BASE_MOVED` (Tasks 2–3); `PromotionService.resolveSource` (Task 3); `WriteOutcome.metadataChanged` (Task 1).
- Produces: `PromotionService.promote(ctx, input): Promise<PromoteResponse>`; `PromoteResultView`, `PromoteResponse`.

- [ ] **Step 1: Write the failing e2e**

Append to `apps/api/test/promotion.e2e-spec.ts` a second `describe`:

```ts
describe('promote', () => {
  let app: INestApplication
  let owner: RegisteredUser
  let slug: string

  withTestApp((created) => {
    app = created
  })

  /** `prod` and `staging`, with `staging` ahead. Returns the compare report. */
  async function seedAndCompare(): Promise<{
    items: Record<string, { targetHash: string | null; status: string }>
  }> {
    owner = await registerAndLogin(app)
    const project = await createProject(app, owner.cookies)
    slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', owner.cookies)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)

    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'landing/hero',
      type: 'json',
      content: { headline: 'Live' },
    }).expect(200)
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/hero',
      type: 'json',
      content: { headline: 'Next' },
      title: 'Hero',
    }).expect(200)
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/spring',
      type: 'json',
      content: { headline: 'Spring' },
    }).expect(200)
    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'landing/winter',
      type: 'json',
      content: { headline: 'Winter' },
    }).expect(200)

    const report = await promotion(app, owner.cookies, slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: 'landing/' }] })
      .expect(200)
    return {
      items: Object.fromEntries(
        report.body.items.map((item: { key: string }) => [item.key, item]),
      ),
    }
  }

  it('creates, updates and deletes, and answers a status per entry', async () => {
    const { items } = await seedAndCompare()

    const applied = await promotion(app, owner.cookies, slug, 'prod')
      .promote({
        from: 'staging',
        scope: [{ prefix: 'landing/' }],
        entries: [
          { key: 'landing/hero', baseHash: items['landing/hero'].targetHash },
          { key: 'landing/spring', baseHash: null },
          { key: 'landing/winter', baseHash: items['landing/winter'].targetHash },
        ],
      })
      .expect(200)

    expect(applied.body.promotion).toEqual(expect.any(String))
    expect(applied.body.results).toEqual([
      { key: 'landing/hero', locale: 'en', status: 'updated', version: 2, publishStatus: null },
      { key: 'landing/spring', locale: 'en', status: 'created', version: 1, publishStatus: null },
      { key: 'landing/winter', locale: 'en', status: 'deleted', version: null, publishStatus: null },
    ])

    // The target's own version numbers, the target's own history.
    const versions = await docs(app, owner.cookies, slug, 'prod')
      .versions('landing/hero', {})
      .expect(200)
    expect(versions.body.items[0]).toMatchObject({
      number: 2,
      message: 'Promoted from staging',
      promotedFrom: { env: 'staging', version: 1 },
    })
  })

  it('leaves the source byte-identical', async () => {
    const { items } = await seedAndCompare()
    const before = await promotion(app, owner.cookies, slug, 'staging')
      .compare({ from: 'prod', scope: [{ prefix: 'landing/' }] })
      .expect(200)

    await promotion(app, owner.cookies, slug, 'prod')
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/hero', baseHash: items['landing/hero'].targetHash }],
      })
      .expect(200)

    const source = await docs(app, owner.cookies, slug, 'staging')
      .versions('landing/hero', {})
      .expect(200)
    expect(source.body.items).toHaveLength(1)
    expect(source.body.items[0].promotedFrom).toBeNull()
    expect(before.body.summary).toBeDefined()
  })

  it('answers unchanged for the same body and updated for a metadata-only move', async () => {
    const { items } = await seedAndCompare()
    await promotion(app, owner.cookies, slug, 'prod')
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/hero', baseHash: items['landing/hero'].targetHash }],
      })
      .expect(200)

    // Second run: nothing moved at all.
    const again = await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)
    expect(again.body.results[0]).toMatchObject({ status: 'unchanged', version: 2 })

    // Now only the title moves in the source.
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/hero',
      type: 'json',
      content: { headline: 'Next' },
      title: 'Renamed',
    }).expect(200)
    const metadata = await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)
    // The body did not change, so no version was appended — but the title did,
    // and a promotion that reported `unchanged` would be lying about it (§5.3).
    expect(metadata.body.results[0]).toMatchObject({ status: 'updated', version: 2 })
  })

  it('refuses the whole call on a stale base, and appends nothing', async () => {
    const { items } = await seedAndCompare()
    // Somebody edits the target between the compare and the promotion.
    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'landing/hero',
      type: 'json',
      content: { headline: 'Edited' },
    }).expect(200)

    const refused = await promotion(app, owner.cookies, slug, 'prod')
      .promote({
        from: 'staging',
        entries: [
          { key: 'landing/hero', baseHash: items['landing/hero'].targetHash },
          { key: 'landing/spring', baseHash: null },
        ],
      })
      .expect(409)

    expect(refused.body).toMatchObject({
      error: 'base_mismatch',
      message: 'Another writer changed these documents; compare again and retry.',
    })
    expect(refused.body.conflicts).toEqual([
      {
        key: 'landing/hero',
        locale: 'en',
        remoteVersion: 2,
        remoteHash: expect.any(String),
      },
    ])
    // Nothing applied: the other entry did not land either.
    await docs(app, owner.cookies, slug, 'prod').get('landing/spring', {}).expect(404)
  })

  it('refuses a deletion the target still references, naming the referrers', async () => {
    const { items } = await seedAndCompare()
    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'components/hero',
      type: 'json',
      content: { headline: 'Shared' },
    }).expect(200)
    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'landing/uses',
      type: 'json',
      content: { aside: { $ref: 'components/hero' } },
    }).expect(200)

    const refused = await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'components/hero' }] })
      .expect(409)

    expect(refused.body.error).toBe('in_use')
    expect(refused.body.usedBy).toEqual([{ key: 'landing/uses', locale: 'en' }])
    await docs(app, owner.cookies, slug, 'prod').get('components/hero', {}).expect(200)
    expect(items['landing/hero']).toBeDefined()
  })

  it('refuses an entry outside the scope it was given', async () => {
    await seedAndCompare()
    const refused = await promotion(app, owner.cookies, slug, 'prod')
      .promote({
        from: 'staging',
        scope: [{ prefix: 'landing/' }],
        entries: [{ key: 'other/page' }],
      })
      .expect(422)

    expect(refused.body.fields).toEqual({
      'entries.0.key': 'This document is outside the folders you named.',
    })
  })

  it('refuses a duplicate entry and a batch over the cap', async () => {
    await seedAndCompare()
    const client = promotion(app, owner.cookies, slug, 'prod')

    const duplicate = await client
      .promote({
        from: 'staging',
        entries: [{ key: 'landing/hero' }, { key: 'landing/hero' }],
      })
      .expect(422)
    expect(duplicate.body.fields['entries.1.key']).toBe(
      'This document is already in this promotion; send it once.',
    )

    const over = await client
      .promote({
        from: 'staging',
        entries: Array.from({ length: 501 }, (_, index) => ({ key: `landing/p${index}` })),
      })
      .expect(422)
    expect(over.body.fields.entries).toBe('Send at most 500 entries in one call.')
  })

  it('refuses a type conflict per entry, naming both environments', async () => {
    await seedAndCompare()
    await putDocument(app, owner.cookies, slug, 'prod', {
      key: 'landing/note',
      type: 'md',
      content: '# Live',
    }).expect(200)
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/note',
      type: 'json',
      content: { headline: 'Next' },
    }).expect(200)

    const refused = await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/note' }] })
      .expect(422)
    expect(refused.body.fields['entries.0.type']).toBe(
      'This document is md in prod and json in staging. Delete it in prod first.',
    )
  })

  it('promotes a schema with the documents bound to it, in one call', async () => {
    await seedAndCompare()
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/staging/documents/_schemas%2Fnote`)
      .set('Cookie', owner.cookies)
      .send({
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string' } },
          required: ['headline'],
        },
      })
      .expect(200)
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'notes/one',
      type: 'json',
      content: { headline: 'Bound' },
      schema: 'note',
    }).expect(200)

    // Without the schema: refused per entry, with the fix named.
    const alone = await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'notes/one' }] })
      .expect(422)
    expect(alone.body.fields['entries.0.schema']).toBe(
      'No schema "note" in prod; promote _schemas/note with it.',
    )

    // With it, in either request order: the schema is hoisted (§5.2 step 5).
    const together = await promotion(app, owner.cookies, slug, 'prod')
      .promote({
        from: 'staging',
        entries: [{ key: 'notes/one' }, { key: '_schemas/note' }],
      })
      .expect(200)
    expect(together.body.results.map((result: { status: string }) => result.status)).toEqual([
      'created',
      'created',
    ])
  })

  it('refuses every document in a folder the dashboard may not change', async () => {
    await seedAndCompare()
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/prod/documents/landing%2F_index`)
      .set('Cookie', owner.cookies)
      .send({ type: 'json', content: { syncSource: 'cli' } })
      .expect(200)

    const refused = await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(403)
    expect(refused.body).toMatchObject({
      error: 'batch_forbidden',
      message: 'Some of these documents are in folders this actor may not change.',
    })
    expect(refused.body.fields['landing/hero']).toContain('CLI')
  })

  it('answers not-found for a deletion the target never held', async () => {
    await seedAndCompare()
    const applied = await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/gone' }] })
      .expect(200)
    // The ordinary second run of an idempotent promotion.
    expect(applied.body.results[0]).toMatchObject({ status: 'not-found', version: null })
  })

  it('records what committed, and records nothing that did not', async () => {
    const { items } = await seedAndCompare()
    const applied = await promotion(app, owner.cookies, slug, 'prod')
      .promote({
        from: 'staging',
        scope: [{ prefix: 'landing/' }],
        message: 'Release',
        entries: [
          { key: 'landing/hero', baseHash: items['landing/hero'].targetHash },
          { key: 'landing/spring', baseHash: null },
        ],
      })
      .expect(200)

    const record = await promotion(app, owner.cookies, slug, 'prod')
      .one(applied.body.promotion)
      .expect(200)
    expect(record.body).toMatchObject({
      kind: 'promote',
      from: 'staging',
      to: 'prod',
      publish: false,
      message: 'Release',
      counts: { created: 1, updated: 1, unchanged: 0, deleted: 0, notFound: 0, published: 0 },
    })

    const before = (await promotion(app, owner.cookies, slug, 'prod').list().expect(200)).body.items
      .length
    await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/hero', baseHash: 'f'.repeat(64) }] })
      .expect(409)
    const after = (await promotion(app, owner.cookies, slug, 'prod').list().expect(200)).body.items
      .length
    // A refused call writes nothing, because nothing was applied.
    expect(after).toBe(before)
  })

  it('refuses a viewer and an environment-bound key', async () => {
    await seedAndCompare()
    const viewer = await registerAndLogin(app)
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/members`)
      .set('Cookie', owner.cookies)
      .send({ email: viewer.email, role: 'viewer' })
      .expect(201)

    await promotion(app, viewer.cookies, slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(403)
    // …and may still compare.
    await promotion(app, viewer.cookies, slug, 'prod')
      .compare({ from: 'staging', scope: [{ prefix: '' }] })
      .expect(200)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npm test -w apps/api -- promotion.e2e-spec.ts -t promote
```

Expected: FAIL — the route answers 404.

- [ ] **Step 3: The second base-mismatch sentence**

In `apps/api/src/common/errors/base-mismatch.ts`, beside `BASE_MISMATCH`:

```ts
/**
 * The same situation, said to somebody who compared rather than pulled.
 *
 * One code and one envelope, two sentences: a CLI is told to pull because a
 * pull is what fixes its checkout, and a person at the Promote screen is told
 * to compare again because that is the button in front of them (§5.4).
 */
export const BASE_MISMATCH_AFTER_COMPARE =
  'Another writer changed these documents; compare again and retry.'
```

…and let the exception take the sentence, defaulting to the one it has today so `sync` is untouched:

```ts
export class BaseMismatchException extends HttpException {
  constructor(conflicts: BaseConflict[], message: string = BASE_MISMATCH) {
    const body: BaseMismatchBody = { error: 'base_mismatch', message, conflicts }
    super(body, HttpStatus.CONFLICT)
  }
}
```

- [ ] **Step 4: The promote result views**

In `apps/api/src/promotion/views.ts`:

```ts
import type { PromotionStatus } from './schemas/promotion.schema'

/** What one entry of a promotion did (§5.3). */
export type PromoteResultView = {
  key: string
  locale: string
  status: PromotionStatus
  /** The number the target holds now; `null` after a deletion. */
  version: number | null
  /** `null` when `publish` was false; otherwise what this call did to delivery. */
  publishStatus: 'published' | 'unchanged' | null
}

/** What `POST …/promote` answers: the record's id, and a row per entry. */
export type PromoteResponse = { promotion: string; results: PromoteResultView[] }
```

In `apps/api/src/promotion/views.schema.ts`:

```ts
import { PROMOTION_STATUSES } from './schemas/promotion.schema'

/** One entry of a promotion, and what became of it. */
export const promoteResultSchema = z
  .strictObject({
    key: z.string(),
    locale: z.string(),
    status: z.enum(PROMOTION_STATUSES),
    version: z.number().nullable(),
    publishStatus: z.enum(['published', 'unchanged']).nullable(),
  })
  .meta({ description: 'What one entry of a promotion did in the target.' })

/** `PromoteResponse`: the record's id and a row per entry, in request order. */
export const promoteResponseSchema = z
  .strictObject({
    promotion: z.string(),
    results: z.array(promoteResultSchema),
  })
  .meta({ description: 'What a promotion applied, in the order it was asked for.' })
```

Register `PromoteResult: promoteResultSchema` and `PromoteResponse: promoteResponseSchema` in `apps/api/src/openapi/components.ts`.

- [ ] **Step 5: The promote transaction**

Add to `apps/api/src/promotion/promotion.service.ts`. The imports it gains:

```ts
import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import {
  BASE_MISMATCH_AFTER_COMPARE,
  BaseMismatchException,
  type BaseConflict,
} from '../common/errors/base-mismatch'
import { type FieldErrors } from '../common/errors/field-error'
import { WriteConflictException } from '../common/errors/write-conflict'
import {
  announceSchema,
  announceSearchable,
  announceSettings,
  DocumentsService,
  isLostRace,
  MAX_ATTEMPTS,
  type LocaleBases,
  type UpsertInput,
  type WriteOutcome,
} from '../documents/documents.service'
import { FoldersService, type EffectiveFolderSettings } from '../documents/folders.service'
import { parseRequestKey, resolveLocale } from '../documents/inputs'
import { identityOf, type ParsedKey } from '../documents/key.util'
import { PUBLISH_CHANGED, type PublishChangedEvent } from '../documents/publishing.events'
import { checkMayWriteAll } from '../documents/sync-source'
import { actorRef } from '../auth/actor'
import { newSchemaBatchCache, type SchemaBatchCache } from '../schemas/schemas.service'
import {
  collectFields,
  inScope,
  OUTSIDE_LOCALES,
  OUTSIDE_PREFIXES,
  reindexed,
  underAnyPrefix,
} from '../sync/inputs'
import type { ContentItem, DeletedItem } from '../webhooks/events'
import { WebhooksOutbox } from '../webhooks/outbox'
import { FOLDER_DEFAULTS } from '../documents/folders.service'
import { promotionOrder } from './compare'
import { SCHEMAS_PREFIX } from './key-shapes'
import {
  COULD_NOT_PROMOTE,
  DUPLICATE_PROMOTION_ENTRY,
  PROMOTION_RACE_LOST,
  type PromoteInput,
} from './inputs'
import { Promotion, type PromotionDocument } from './schemas/promotion.schema'
import type { PromoteResponse, PromoteResultView } from './views'
```

`FoldersService`'s `FOLDER_DEFAULTS` is the settings a deletion falls back to when
the folder read produced none, exactly as `SyncService.applyDeletion` uses it.

The constructor gains everything it writes through:

```ts
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>,
    private readonly environments: EnvironmentsService,
    private readonly queries: SyncQueryService,
    private readonly documents: DocumentsService,
    private readonly folders: FoldersService,
    private readonly events: EventEmitter2,
    private readonly outbox: WebhooksOutbox,
  ) {}
```

The types the promotion works in, above the class:

```ts
/** One entry, settled: what the source holds decides whether it is a write. */
type PreparedEntry = {
  parsed: ParsedKey
  locale: string
  /** The target head this entry claims; `undefined` is a `--force`. */
  base: string | null | undefined
  /** The source head this entry claims (§8.7); `undefined` is "whatever it holds". */
  sourceBase: string | null | undefined
  /** Its position in the request, so the response keeps request order. */
  index: number
}

/** A 403 that names every entry it refused — the push's own, reused verbatim. */
class BatchForbiddenException extends HttpException {
  constructor(fields: FieldErrors, message: string) {
    super({ error: 'batch_forbidden', message, fields }, HttpStatus.FORBIDDEN)
  }
}

/** The heading a 403 from a promotion carries, above the per-key reasons. */
const REFUSED = 'Some of these documents are in folders this actor may not change.'
```

And the method itself:

```ts
  /**
   * Applies a chosen subset of a compare to the target, or none of it (§5).
   *
   * `SyncService.bulk`'s stages, in the same order and for the same reasons,
   * with one addition: the **source is read inside the transaction**, so what
   * lands is what the source held at the moment the promotion ran. An entry
   * whose source is absent becomes a deletion; every other entry becomes a
   * write of the source's type, body and metadata.
   *
   * A promotion of four hundred pages that half-landed would leave the target
   * in a state nobody asked for and no report describes, which is why every
   * refusal below refuses the whole call.
   */
  async promote(ctx: ContentContext, input: PromoteInput): Promise<PromoteResponse> {
    const scope = input.scope ? parseScope(ctx.project, input.scope, COULD_NOT_PROMOTE) : null
    const source = await this.resolveSource(ctx, input.from, COULD_NOT_PROMOTE)
    const sourceCtx = sourceContextOf(ctx, source)
    const entries = this.prepareEntries(ctx, input, scope)
    const message = input.message ?? `Promoted from ${source.key}`

    // One folder read for the whole set, writes and deletions alike, before the
    // transaction opens — so a set the actor may not apply changes nothing.
    const { settings, refused } = await checkMayWriteAll(
      this.folders,
      ctx,
      entries.map((entry) => entry.parsed),
    )
    if (Object.keys(refused).length > 0) throw new BatchForbiddenException(refused, REFUSED)

    for (let attempt = 1; ; attempt++) {
      try {
        const applied = await this.applyPromotion(
          ctx,
          sourceCtx,
          entries,
          settings,
          newSchemaBatchCache(),
          { publish: input.publish, message, scope: input.scope ?? null },
        )
        // After the commit, beside the events, exactly as a push does it.
        if (applied.enqueued > 0) this.outbox.wake()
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
   * Every entry validated, and all the failures reported together (§5.2 step 1).
   *
   * The mistakes a caller fixes in a form, heard about one call at a time, are
   * the slowest possible way to fix a selection — so the key grammar, the
   * locale, the duplicates and the scope are all checked before any of them is
   * refused.
   */
  private prepareEntries(
    ctx: ContentContext,
    input: PromoteInput,
    scope: SyncScope[] | null,
  ): PreparedEntry[] {
    const fields: FieldErrors = {}
    const seen = new Set<string>()
    const prepared: PreparedEntry[] = []

    input.entries.forEach((entry, index) => {
      const at = `entries.${index}`
      const parsed = collectFields(fields, at, () => parseRequestKey(entry.key))
      const locale = collectFields(fields, at, () => resolveLocale(ctx.project, entry.locale))
      if (!parsed || locale === undefined) return

      const identity = identityOf(parsed.key, locale)
      if (seen.has(identity)) {
        fields[`${at}.key`] = DUPLICATE_PROMOTION_ENTRY
        return
      }
      seen.add(identity)

      if (scope && !inScope(scope, parsed.key, locale)) {
        // Which half of the scope refused it, so the sentence is actionable:
        // a folder that is not named at all and a locale that is not are two
        // different things to fix.
        fields[`${at}.${underAnyPrefix(scope, parsed.key) ? 'locale' : 'key'}`] =
          underAnyPrefix(scope, parsed.key) ? OUTSIDE_LOCALES : OUTSIDE_PREFIXES
        return
      }

      prepared.push({
        parsed,
        locale,
        base: entry.baseHash,
        sourceBase: entry.sourceHash,
        index,
      })
    })

    if (Object.keys(fields).length > 0) {
      throw new FieldValidationException(fields, COULD_NOT_PROMOTE)
    }
    return prepared
  }
```

- [ ] **Step 6: One attempt at the promotion**

Still in `promotion.service.ts`:

```ts
/** What one committed promotion produced, for the announcement and the response. */
type AppliedPromotion = {
  promotionId: Types.ObjectId
  results: PromoteResultView[]
  /** `key@locale` of every entry whose write put a published document back. */
  revived: Set<string>
  /** `key@locale` of every entry whose own `searchable` moved (R16). */
  searchableMoved: Set<string>
  /** Every entry this call made live, for §5.5's events; empty without `publish`. */
  published: PublishChangedEvent[]
  /** Every schema key this call made live, for the SCHEMA_CHANGED after it. */
  publishedSchemas: string[]
  enqueued: number
}
```

```ts
  /**
   * One attempt: a fresh session, one transaction, all of it (§5.2).
   *
   * A new session per attempt rather than a reused one, exactly as a push does
   * — a session that has already ended a transaction is not the thing to start
   * the next one with — and every accumulator is **reset** inside the callback,
   * because `withTransaction` runs it again on a transient error and a second
   * run must not report the first one's results twice nor write its rows twice.
   */
  private async applyPromotion(
    ctx: ContentContext,
    sourceCtx: ContentContext,
    entries: PreparedEntry[],
    settings: Map<string, EffectiveFolderSettings>,
    schemas: SchemaBatchCache,
    options: { publish: boolean; message: string; scope: SyncScope[] | null },
  ): Promise<AppliedPromotion> {
    const session = await this.connection.startSession()
    let applied: AppliedPromotion | undefined
    try {
      await session.withTransaction(async () => {
        const now = new Date()
        const promotionId = new Types.ObjectId()
        const results = new Array<PromoteResultView>(entries.length)
        const revived = new Set<string>()
        const searchableMoved = new Set<string>()
        const revivedItems: ContentItem[] = []
        const deletedItems: DeletedItem[] = []
        let enqueued = 0

        // The source environment, re-read in the session: one deleted between
        // the guard and the commit would otherwise read as "absent everywhere"
        // and turn every entry into a deletion (§8.8).
        await this.assertSourceStillThere(session, sourceCtx)

        // The source heads for every entry, in this transaction: one `$or` and
        // one `$in`, as `headsOf` does it.
        const heads = await this.readSourceHeads(session, sourceCtx, entries)
        const writes = entries.filter((entry) =>
          heads.has(identityOf(entry.parsed.key, entry.locale)),
        )
        const deletions = entries.filter(
          (entry) => !heads.has(identityOf(entry.parsed.key, entry.locale)),
        )

        // Every base, the target's and the source's, before anything is written.
        await this.assertBases(session, ctx, entries, heads)

        // The write order of §5.2 step 5, applied to the writes only.
        const ordered = promotionOrder(
          writes.map((write) => ({ ...write, key: write.parsed.key })),
          ctx.project.defaultLocale,
        )

        // Every default-locale body a translation of this promotion could fall
        // back to, read once and before any of it is applied.
        const bases = await this.documents.currentBases(
          session,
          ctx,
          ordered
            .filter((entry) => entry.locale !== ctx.project.defaultLocale)
            .map((entry) => entry.parsed.key),
        )

        let binding = settings
        let indexesWritten = false
        for (const entry of ordered) {
          // Re-read the binding once the `_index` group has landed, exactly as
          // a push does: `settings` is right for the policy question and a
          // version behind for the binding one.
          if (indexesWritten && !entry.parsed.isIndex && binding === settings) {
            binding = await this.bindingSettings(session, ctx, ordered)
          }
          if (entry.parsed.isIndex) indexesWritten = true

          const head = heads.get(identityOf(entry.parsed.key, entry.locale))
          // Unreachable: `ordered` is built from the entries that have a head.
          if (!head) throw new Error('A promoted entry lost its source head.')

          const outcome = await this.writeOne(
            session,
            ctx,
            entry,
            head,
            options.message,
            sourceCtx.environment.key,
            promotionId,
            binding,
            schemas,
            bases,
          )
          results[entry.index] = outcome.result
          if (outcome.revived) revived.add(identityOf(entry.parsed.key, entry.locale))
          if (outcome.searchableMoved) {
            searchableMoved.add(identityOf(entry.parsed.key, entry.locale))
          }
          if (outcome.revivedItem) revivedItems.push(outcome.revivedItem)
        }

        // Every deletion of the call, guarded together and after the writes: a
        // page and the component it stops using are promoted in one call, and
        // the guard has to be looking at the edits above.
        await this.documents.assertDeletableAll(
          session,
          ctx,
          deletions.map((entry) => ({ key: entry.parsed.key, locale: entry.locale })),
        )
        for (const entry of deletions) {
          const outcome = await this.documents.removeInSession(
            session,
            ctx,
            entry.parsed,
            entry.locale,
            binding.get(entry.parsed.key) ?? FOLDER_DEFAULTS,
          )
          results[entry.index] = {
            key: entry.parsed.key,
            locale: entry.locale,
            status: outcome.deleted ? 'deleted' : 'not-found',
            version: null,
            publishStatus: null,
          }
          if (outcome.deleted) {
            deletedItems.push({
              key: entry.parsed.key,
              locale: entry.locale,
              wasPublished: outcome.wasPublished,
            })
          }
        }

        // Task 5 inserts the publish step here, before the record.
        const published: PublishChangedEvent[] = []
        const publishedSchemas: string[] = []

        // One row per kind for the whole promotion (R1), after the last write
        // and sharing this transaction's `now`.
        if (revivedItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'content.published',
            occurredAt: now,
            data: { items: revivedItems },
          })
        }
        if (deletedItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'content.deleted',
            occurredAt: now,
            data: { items: deletedItems },
          })
        }

        // The record, in the same transaction: a committed promotion has its
        // record and an aborted one has none (§3.1).
        await this.promotions.create(
          [
            {
              _id: promotionId,
              projectId: ctx.project._id,
              kind: 'promote',
              fromEnvId: sourceCtx.environment._id,
              fromKey: sourceCtx.environment.key,
              toEnvId: ctx.environment._id,
              toKey: ctx.environment.key,
              actor: actorRef(ctx.actor),
              at: now,
              scope: options.scope?.map((entry) => ({
                prefix: entry.prefix,
                locales: entry.locales ?? null,
              })),
              publish: options.publish,
              message: options.message,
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
          { session, ordered: true },
        )

        applied = {
          promotionId,
          results,
          revived,
          searchableMoved,
          published,
          publishedSchemas,
          enqueued,
        }
      })
    } finally {
      await session.endSession()
    }
    // Unreachable: `withTransaction` propagates whatever the callback threw.
    if (!applied) throw new Error('The promotion transaction committed nothing.')
    return applied
  }
```

…and the four helpers it leans on:

```ts
  /** The source, still there when the transaction opened (§8.8). */
  private async assertSourceStillThere(
    session: ClientSession,
    sourceCtx: ContentContext,
  ): Promise<void> {
    const still = await this.environments.existsInSession(session, sourceCtx.environment._id)
    if (!still) throw new FieldValidationException({ from: NO_SUCH_ENVIRONMENT }, COULD_NOT_PROMOTE)
  }

  /**
   * What the source holds for every entry, body included, in this session.
   *
   * The body as well as the head, because that is what is about to be written:
   * two queries for the whole call, as `headsOf` is, rather than one read per
   * entry inside the transaction.
   */
  private async readSourceHeads(
    session: ClientSession,
    sourceCtx: ContentContext,
    entries: PreparedEntry[],
  ): Promise<Map<string, SourceHead>> {
    return this.documents.sourceHeadsOf(
      session,
      sourceCtx,
      entries.map((entry) => ({ key: entry.parsed.key, locale: entry.locale })),
    )
  }

  /**
   * Every entry that named a base, checked against the head it will be applied
   * to — inside the transaction, so the check and the write see one snapshot.
   *
   * One mismatch refuses the whole call, and every entry is checked before any
   * of them is refused, so a selection that has fallen behind on six rows
   * learns about six in one compare. `sourceHash` is checked here too (§8.7):
   * the dashboard does not send it, and a caller that must copy exactly what it
   * compared does.
   */
  private async assertBases(
    session: ClientSession,
    ctx: ContentContext,
    entries: PreparedEntry[],
    sourceHeads: Map<string, SourceHead>,
  ): Promise<void> {
    const claimed = entries.filter((entry) => entry.base !== undefined)
    const targetHeads = claimed.length
      ? await this.documents.headsOf(
          session,
          ctx,
          claimed.map((entry) => ({ key: entry.parsed.key, locale: entry.locale })),
        )
      : new Map<string, { version: number; hash: string }>()

    const conflicts: BaseConflict[] = []
    for (const entry of entries) {
      const identity = identityOf(entry.parsed.key, entry.locale)
      if (entry.base !== undefined) {
        const head = targetHeads.get(identity) ?? null
        const matches = entry.base === null ? head === null : head?.hash === entry.base
        if (!matches) {
          conflicts.push({
            key: entry.parsed.key,
            locale: entry.locale,
            remoteVersion: head?.version ?? null,
            remoteHash: head?.hash ?? null,
          })
          continue
        }
      }
      if (entry.sourceBase !== undefined) {
        const head = sourceHeads.get(identity) ?? null
        const matches = entry.sourceBase === null ? head === null : head?.hash === entry.sourceBase
        if (!matches) {
          // The source moved between the compare and the promotion. Same code,
          // same envelope; `remoteHash` names the source's current hash.
          conflicts.push({
            key: entry.parsed.key,
            locale: entry.locale,
            remoteVersion: head?.version ?? null,
            remoteHash: head?.hash ?? null,
          })
        }
      }
    }
    if (conflicts.length > 0) {
      throw new BaseMismatchException(conflicts, BASE_MISMATCH_AFTER_COMPARE)
    }
  }

  /** The folder settings, re-read in the session after the `_index` group landed. */
  private async bindingSettings(
    session: ClientSession,
    ctx: ContentContext,
    entries: { parsed: ParsedKey }[],
  ): Promise<Map<string, EffectiveFolderSettings>> {
    return this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      entries.map((entry) => entry.parsed.key),
      ctx.project.defaultLocale,
      'current',
      session,
    )
  }
```

- [ ] **Step 7: One promoted write**

Still in `promotion.service.ts` — the one place that turns a source head into a target write, and the one place the promotion-specific 422 sentences live:

```ts
  /**
   * One entry, written into the target through the ordinary save path.
   *
   * `writeInSession` and nothing else: the body is sanitised, hashed,
   * ref-extracted, asset-extracted (both walks — R6), preview-derived and
   * binding-stamped by exactly the code a `PUT` uses, so a promoted document is
   * a saved document in every way but its message and its `origin`.
   *
   * Validation happens **in the target** (§2): a body is measured against the
   * schema in force *there*, because that is where it is about to live. The two
   * refusals a promotion re-words are the ones whose fix is a second row in the
   * same table — a missing schema and a type conflict — and everything else is
   * the save's own sentence, re-keyed under the entry.
   */
  private async writeOne(
    session: ClientSession,
    ctx: ContentContext,
    entry: PreparedEntry,
    head: SourceHead,
    message: string,
    fromEnvKey: string,
    promotionId: Types.ObjectId,
    settings: Map<string, EffectiveFolderSettings>,
    schemas: SchemaBatchCache,
    bases: LocaleBases,
  ): Promise<WriteOutcome & { result: PromoteResultView }> {
    const input: UpsertInput = {
      key: entry.parsed.key,
      locale: entry.locale,
      type: head.type,
      content: head.content,
      title: head.title,
      order: head.order,
      tags: head.tags,
      searchable: head.searchable,
      schema: head.schemaName,
      message,
    }

    let outcome: WriteOutcome
    try {
      outcome = await this.documents.writeInSession(
        session,
        ctx,
        { parsed: entry.parsed, locale: entry.locale, input },
        settings.get(entry.parsed.key),
        schemas,
        bases,
        { kind: 'promote', fromEnvKey, fromVersion: head.version, promotionId },
      )
    } catch (err) {
      throw reindexed(
        this.reword(err, ctx, entry, head, fromEnvKey),
        `entries.${entry.index}`,
        COULD_NOT_PROMOTE,
      )
    }

    // `created`, `updated`, `unchanged` — the push's three, with one refinement
    // (§5.3): a promotion whose only effect is a title says `updated`, because
    // that is what it did. A push keeps saying `unchanged` for that case, since
    // a lock file records bodies.
    const status = outcome.created
      ? 'created'
      : outcome.appended || outcome.revived || outcome.metadataChanged
        ? 'updated'
        : 'unchanged'

    return {
      ...outcome,
      result: {
        key: entry.parsed.key,
        locale: entry.locale,
        status,
        version: outcome.view.version,
        publishStatus: null,
      },
    }
  }

  /**
   * The two refusals a promotion says better than a save can.
   *
   * A save says "no schema named hero"; a promotion can say which environment
   * lacks it and that promoting `_schemas/hero` in the same call is the fix. A
   * save says "delete it and create a new one"; a promotion can name both
   * environments and both types. Everything else travels untouched — the save's
   * sentences are the right sentences, and `reindexed` puts them under the entry.
   */
  private reword(
    err: unknown,
    ctx: ContentContext,
    entry: PreparedEntry,
    head: SourceHead,
    fromEnvKey: string,
  ): unknown {
    if (!(err instanceof FieldValidationException)) return err
    const fields = (err.getResponse() as { fields: FieldErrors }).fields
    if (typeof fields.schema === 'string' && fields.schema.startsWith('No schema ')) {
      const name = head.schemaName ?? ''
      return new FieldValidationException(
        {
          schema: `No schema "${name}" in ${ctx.environment.key}; promote _schemas/${name} with it.`,
        },
        COULD_NOT_PROMOTE,
      )
    }
    if (typeof fields.type === 'string') {
      // `writeInSession` refuses a type change; the entry is the one that has
      // to say which environment holds which type.
      const targetType = fields.type.match(/This document is (\w+)\./)?.[1] ?? 'another type'
      return new FieldValidationException(
        {
          type:
            `This document is ${targetType} in ${ctx.environment.key} and ${head.type} in ` +
            `${fromEnvKey}. Delete it in ${ctx.environment.key} first.`,
        },
        COULD_NOT_PROMOTE,
      )
    }
    return err
  }

```

…and, **below the class** rather than inside it, the one function that turns the
results into the record's totals:

```ts
/** The totals the record stores, so the listing needs no `entries` (§3.1). */
function countsOf(results: PromoteResultView[]): {
  created: number
  updated: number
  unchanged: number
  deleted: number
  notFound: number
  published: number
} {
  const counts = {
    created: 0,
    updated: 0,
    unchanged: 0,
    deleted: 0,
    notFound: 0,
    published: 0,
  }
  for (const result of results) {
    if (result.status === 'not-found') counts.notFound += 1
    else counts[result.status] += 1
    if (result.publishStatus === 'published') counts.published += 1
  }
  return counts
}
```

- [ ] **Step 8: The two things `DocumentsService` has to hand over**

`writeInSession` gains a seventh parameter and a reader gains a method. In `apps/api/src/documents/documents.service.ts`:

```ts
/** Where a promoted or cloned version came from, as the writer is told it. */
export type WriteOrigin = {
  kind: 'promote' | 'clone'
  fromEnvKey: string
  fromVersion: number
  promotionId: Types.ObjectId
}

/** One source head, with the body a promotion is about to copy. */
export type SourceHead = {
  key: string
  locale: string
  type: string
  title: string | null
  order: number
  tags: string[]
  searchable: boolean | null
  schemaName: string | null
  version: number
  hash: string
  content: unknown
}
```

`writeInSession`'s signature gains `origin?: WriteOrigin`, and the version insert it already performs gains one field:

```ts
      const [version] = await this.versions.create(
        [
          {
            …
            unpublishedAt: null,
            // `null` for every version a save writes; set only by a promotion
            // or a clone (§3.2).
            origin: origin ?? null,
          },
        ],
        { session },
      )
```

And a reader beside `headsOf`:

```ts
  /**
   * The heads of a set of keys **with their bodies** — what a promotion copies.
   *
   * `headsOf`'s sibling rather than a flag on it: every other caller of
   * `headsOf` wants two fields per row to compare a hash, and shipping bodies
   * to them would make a five-hundred-entry base check a five-hundred-body
   * read. Two queries whatever the set holds, exactly as `headsOf` is.
   *
   * A key the source does not hold — no row, a deleted row, or a row with no
   * current version — is simply **absent** from the map, which is what turns it
   * into a deletion in the target (§5.2 step 2).
   */
  async sourceHeadsOf(
    session: ClientSession,
    ctx: ContentContext,
    targets: { key: string; locale: string }[],
  ): Promise<Map<string, SourceHead>> {
    const heads = new Map<string, SourceHead>()
    if (targets.length === 0) return heads

    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        $or: targets.map((target) => ({ key: target.key, locale: target.locale })),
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
      .lean()
      .exec()

    const ids = rows
      .map((row) => row.currentVersionId)
      .filter((id): id is Types.ObjectId => id !== null && id !== undefined)
    const versions = ids.length
      ? await this.versions
          .find({ _id: { $in: ids } })
          .select({ number: 1, contentHash: 1, content: 1 })
          .session(session)
          .lean()
          .exec()
      : []
    const byId = new Map(versions.map((version) => [String(version._id), version]))

    for (const row of rows) {
      const version = row.currentVersionId ? byId.get(String(row.currentVersionId)) : undefined
      if (!version) continue
      heads.set(identityOf(row.key, row.locale), {
        key: row.key,
        locale: row.locale,
        type: row.type,
        title: row.title ?? null,
        order: row.order ?? 0,
        tags: row.tags ?? [],
        searchable: row.searchable ?? null,
        schemaName: row.schemaName ?? null,
        version: version.number,
        hash: version.contentHash,
        content: version.content,
      })
    }
    return heads
  }
```

In `apps/api/src/environments/environments.service.ts`, the session-aware existence probe §8.8 needs:

```ts
  /**
   * Whether an environment is still there, read in a caller's session.
   *
   * A promotion asks it inside its transaction: one deleted between the guard
   * and the commit would otherwise read as "the source holds nothing" and turn
   * every entry of the call into a deletion (§8.8).
   */
  async existsInSession(session: ClientSession, id: Types.ObjectId): Promise<boolean> {
    const found = await this.environments.exists({ _id: id }).session(session).exec()
    return found !== null
  }
```

- [ ] **Step 9: The announcement**

Still in `promotion.service.ts` — `SyncService.announce` mirrored handler for handler (R3, R16):

```ts
  /**
   * What a committed promotion tells the rest of the process.
   *
   * `SyncService.announce`, handler for handler, because a promotion writes
   * drafts exactly as a push does and the four exceptions are the same four: a
   * moved `searchable` (R16), a revive, a folder's `_index` and a schema
   * document — plus, with `publish`, the publish's own `PUBLISH_CHANGED` and
   * `SCHEMA_CHANGED` per entry it made live (§5.5, R3).
   *
   * After the commit, awaited one at a time: the 200 is the caller's evidence
   * that the delivery cache has forgotten and the search index has moved.
   * Nothing here can fail the promotion — `@nestjs/event-emitter` wraps every
   * `@OnEvent` listener in a try/catch — so a broken subscriber logs and is
   * skipped rather than rejecting a transaction that has already committed.
   */
  private async announce(ctx: ContentContext, applied: AppliedPromotion): Promise<void> {
    for (const result of applied.results) {
      const identity = identityOf(result.key, result.locale)
      // Ahead of the status branches and raised for every status: re-promoting
      // an identical body with `searchable: false` reports `unchanged` and has
      // still moved the flag. The set is what decides.
      await announceSearchable(
        this.events,
        ctx,
        result.key,
        result.locale,
        applied.searchableMoved.has(identity),
      )
      if (result.status === 'created' || result.status === 'updated' || result.status === 'unchanged') {
        await announceSchema(this.events, ctx, result.key)
        await announceSettings(this.events, ctx, result.key, true)
        if (applied.revived.has(identity)) await this.emitPublishChanged(ctx, result)
        continue
      }
      if (result.status !== 'deleted') continue
      await announceSchema(this.events, ctx, result.key)
      await this.emitPublishChanged(ctx, result)
    }
    // Task 5's half: everything this call made live.
    for (const event of applied.published) await this.events.emitAsync(PUBLISH_CHANGED, event)
    for (const key of applied.publishedSchemas) await announceSchema(this.events, ctx, key)
  }

  /** The event that says what this environment serves for a key has moved. */
  private async emitPublishChanged(
    ctx: ContentContext,
    result: PromoteResultView,
  ): Promise<void> {
    const event: PublishChangedEvent = {
      projectId: ctx.project._id.toString(),
      envId: ctx.environment._id.toString(),
      key: result.key,
      locale: result.locale,
    }
    await this.events.emitAsync(PUBLISH_CHANGED, event)
  }
```

- [ ] **Step 10: The route**

In `apps/api/src/promotion/promotion.controller.ts`:

```ts
  @Post('promote')
  // 200, not 201: some of the batch was created and some updated, and the body
  // says which — a single status code cannot.
  @HttpCode(200)
  @RequireRole('editor')
  @RequireScope('content:write')
  @ApiRoute({
    id: 'promotion.promote',
    summary: 'Promote documents from another environment',
    description:
      'Copies the named documents from `from` into this environment in one ' +
      'transaction: the source’s current head becomes a new draft here, a key the ' +
      'source no longer has is deleted here, and `publish: true` makes them live in ' +
      'the same transaction. Every entry is guarded by the target head the caller ' +
      'last saw. Nothing is applied on any refusal.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    body: promoteSchema,
    status: 200,
    response: view('PromoteResponse'),
    responseDescription: 'What each entry did, in the order it was asked for.',
    errors: [
      'forbiddenBatch',
      'notFound',
      'baseMismatch',
      'payloadTooLarge',
      'rateLimited',
      'validation',
    ],
  })
  async promote(@Req() req: Request, @Body() body: unknown): Promise<PromoteResponse> {
    return this.promotion.promote(contextOf(req), parseInput(promoteSchema, body, COULD_NOT_PROMOTE))
  }
```

`PromotionModule` gains `DocumentsModule` to its `imports` (for `DocumentsService` and `FoldersService`) and `WebhooksCoreModule` (for `WebhooksOutbox`), both already exported by their own modules for `SyncModule`'s sake.

- [ ] **Step 11: Run the promote suite**

```bash
npm test -w apps/api -- promotion.e2e-spec.ts
```

Expected: PASS. The `records what committed` case needs Task 6's read routes — until then, assert on the `promotion` id alone and move the two record assertions into Task 6's suite.

- [ ] **Step 12: Run the suites this touched**

```bash
npm test -w apps/api -- documents.e2e-spec.ts sync.e2e-spec.ts publishing.e2e-spec.ts
npm run openapi && npm run api:types && npm test -w apps/api -- openapi.spec.ts views.e2e-spec.ts
```

Expected: PASS. `writeInSession`'s new optional parameter and `BaseMismatchException`'s new optional argument are both additive, so no existing caller changes.

- [ ] **Step 13: Lint, then commit**

```bash
npm run lint
git add -A
git commit -m "feat(api): promote a subset of a compare in one transaction

Design §5. The stages of sync/bulk in the same order and for the same
reasons, with the source read inside the transaction so what lands is what
the source held when the promotion ran. Every write goes through
writeInSession, so a promoted document is sanitised, hashed, ref- and
asset-extracted and binding-stamped by exactly the code a PUT uses. The
outbox rows are enqueued in the promotion's own transaction and the events
raised after it commits, because nothing below this service does either (R1,
R3, R16)."
```

---

### Task 5: `publish: true` — one instant on the target's timeline

§5.5, and R2's version of the extraction it asks for. The publish's own checks run against the **target's published schemas**, and a refusal means no draft was written either.

**Files:**
- Modify: `apps/api/src/documents/publishing.service.ts` (`publishInSession` extracted from `apply`)
- Modify: `apps/api/src/promotion/promotion.service.ts`, `promotion.controller.ts`, `promotion.module.ts`
- Test: `apps/api/test/promotion-publish.e2e-spec.ts`

**Interfaces:**
- Consumes: `AppliedPromotion.published` / `.publishedSchemas` (Task 4, left empty there).
- Produces: `PublishingService.publishInSession(session, ctx, targets, message, now): Promise<PublishInSessionResult>` where `PublishInSessionResult = { results: PublishResult[]; changed: PublishChangedEvent[]; schemas: SchemaChangedEvent[]; items: ContentItem[]; schemaItems: { name: string; version: number | null }[] }`.

- [ ] **Step 1: Write the failing e2e**

Create `apps/api/test/promotion-publish.e2e-spec.ts`:

```ts
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  promotion,
  putDocument,
  registerAndLogin,
  type RegisteredUser,
} from './helpers/factory'
import { withTestApp } from './helpers/app'

describe('promote with publish', () => {
  let app: INestApplication
  let owner: RegisteredUser
  let slug: string

  withTestApp((created) => {
    app = created
  })

  async function seed(): Promise<void> {
    owner = await registerAndLogin(app)
    const project = await createProject(app, owner.cookies)
    slug = project.slug
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/environments`)
      .set('Cookie', owner.cookies)
      .send({ key: 'staging', name: 'Staging' })
      .expect(201)
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/hero',
      type: 'json',
      content: { headline: 'Next' },
    }).expect(200)
    await putDocument(app, owner.cookies, slug, 'staging', {
      key: 'landing/spring',
      type: 'json',
      content: { headline: 'Spring' },
    }).expect(200)
  }

  it('makes every promoted head live at one instant', async () => {
    await seed()
    const applied = await promotion(app, owner.cookies, slug, 'prod')
      .promote({
        from: 'staging',
        publish: true,
        entries: [{ key: 'landing/hero' }, { key: 'landing/spring' }],
      })
      .expect(200)

    expect(applied.body.results.map((result: { publishStatus: string }) => result.publishStatus))
      .toEqual(['published', 'published'])

    const versions = await docs(app, owner.cookies, slug, 'prod')
      .versions('landing/hero', {})
      .expect(200)
    const other = await docs(app, owner.cookies, slug, 'prod')
      .versions('landing/spring', {})
      .expect(200)
    // A release is one instant on the target's timeline (§2), so the two
    // publishedAt values are equal to the millisecond.
    expect(versions.body.items[0].publishedAt).toBe(other.body.items[0].publishedAt)

    // And delivery serves it — the cache was invalidated by PUBLISH_CHANGED.
    const served = await delivery(app, slug, 'prod').content('landing/hero', {}).expect(200)
    expect(served.body.content).toEqual({ headline: 'Next' })
  })

  it('answers unchanged for a head that was already live', async () => {
    await seed()
    await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', publish: true, entries: [{ key: 'landing/hero' }] })
      .expect(200)

    const again = await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', publish: true, entries: [{ key: 'landing/hero' }] })
      .expect(200)
    // Somebody promoted yesterday, forgot to publish, and is now told the
    // truth rather than an error.
    expect(again.body.results[0]).toMatchObject({ status: 'unchanged', publishStatus: 'unchanged' })
  })

  it('refuses the whole call when a document does not fit the target’s published schema', async () => {
    await seed()
    // A schema published in prod that the staging body does not satisfy.
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/prod/documents/_schemas%2Fhero`)
      .set('Cookie', owner.cookies)
      .send({
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string' }, subtitle: { type: 'string' } },
          required: ['headline', 'subtitle'],
        },
      })
      .expect(200)
    await docs(app, owner.cookies, slug, 'prod')
      .publish([{ key: '_schemas/hero' }])
      .expect(200)
    await request(app.getHttpServer())
      .put(`/api/v1/projects/${slug}/envs/prod/documents/landing%2F_index`)
      .set('Cookie', owner.cookies)
      .send({ type: 'json', content: { defaultSchema: 'hero' } })
      .expect(200)

    const refused = await promotion(app, owner.cookies, slug, 'prod')
      .promote({ from: 'staging', publish: true, entries: [{ key: 'landing/hero' }] })
      .expect(422)
    expect(Object.keys(refused.body.fields)[0]).toMatch(/^entries\.0\./)

    // Nothing was applied — not even the draft.
    await docs(app, owner.cookies, slug, 'prod').get('landing/hero', {}).expect(404)
  })

  it('refuses a key that holds content:write but not content:publish', async () => {
    await seed()
    const writer = await createKey(app, owner.cookies, slug, { scopes: ['content:write'] })
    await promotion(app, basicAuth(writer.keyId, writer.secret), slug, 'prod')
      .promote({ from: 'staging', publish: true, entries: [{ key: 'landing/hero' }] })
      .expect(403)

    // …and the same key may promote drafts.
    await promotion(app, basicAuth(writer.keyId, writer.secret), slug, 'prod')
      .promote({ from: 'staging', entries: [{ key: 'landing/hero' }] })
      .expect(200)
  })

  it('counts what it published in the record', async () => {
    await seed()
    const applied = await promotion(app, owner.cookies, slug, 'prod')
      .promote({
        from: 'staging',
        publish: true,
        entries: [{ key: 'landing/hero' }, { key: 'landing/spring' }],
      })
      .expect(200)

    const record = await promotion(app, owner.cookies, slug, 'prod')
      .one(applied.body.promotion)
      .expect(200)
    expect(record.body.publish).toBe(true)
    expect(record.body.counts.published).toBe(2)
    expect(record.body.entries.every((entry: { published: boolean }) => entry.published)).toBe(true)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npm test -w apps/api -- promotion-publish.e2e-spec.ts
```

Expected: FAIL — `publishStatus` is `null` on every row, because nothing publishes yet.

- [ ] **Step 3: Extract `publishInSession` (R2)**

In `apps/api/src/documents/publishing.service.ts`, above `apply`:

```ts
/**
 * What one publish or unpublish did inside a caller's transaction.
 *
 * Every side effect handed back rather than performed: the events, because
 * they must be raised *after* the commit and this runs inside it, and the
 * outbox items, because whose row they belong to depends on the caller — a
 * publish batch is one `content.published` delivery, and a promotion that both
 * revives and publishes is one delivery holding both (R1, R2).
 */
export type PublishInSessionResult = {
  results: PublishResult[]
  changed: PublishChangedEvent[]
  schemas: SchemaChangedEvent[]
  items: ContentItem[]
  schemaItems: { name: string; version: number | null }[]
}
```

…and the transaction body of `apply`, lifted whole:

```ts
  /**
   * Load, check, decide, write — the half of a publish that belongs inside a
   * transaction, and nothing else (R2).
   *
   * Extracted so a promotion can publish in the *same* transaction it wrote in
   * (§5.5): a release is one instant on the target's timeline, and a publish
   * that opened a second session would put the drafts and their going live on
   * two sides of a commit boundary.
   *
   * It writes no outbox row and raises no event. `apply` is its first caller
   * and does both; `PromotionService` is the second and merges the items into
   * its own rows.
   */
  async publishInSession(
    session: ClientSession,
    ctx: ContentContext,
    targets: PublishTarget[],
    now: Date,
    message: string,
    type: Extract<SubscribableEvent, 'content.published' | 'content.unpublished'>,
    decide: (state: TransitionState) => Transition,
    check?: (
      documents: DocumentDocument[],
      resolved: ResolvedTarget[],
      session: ClientSession,
      versionOf: VersionLookup,
    ) => Promise<void>,
  ): Promise<PublishInSessionResult> {
    const resolved = resolveTargets(ctx, targets, message)
    const results: PublishResult[] = []
    const changed: PublishChangedEvent[] = []
    const schemas: SchemaChangedEvent[] = []
    const items: ContentItem[] = []
    const schemaItems: { name: string; version: number | null }[] = []

    const { documents, versionOf } = await this.load(ctx, resolved, message, session)
    // Before the first write: every document is checked against the batch as a
    // whole, so a release is refused entire rather than applied up to the first
    // problem.
    await check?.(documents, resolved, session, versionOf)
    for (const document of documents) {
      const transition = decide({ document, now, session, versionOf, message })
      await transition.write?.()
      results.push(transition.result)
      if (!transition.changed) continue
      changed.push({
        projectId: ctx.project._id.toString(),
        envId: ctx.environment._id.toString(),
        key: document.key,
        locale: document.locale,
      })
      items.push(transition.item)
      const name = schemaNameOf(document.key)
      if (name === null) continue
      schemas.push({
        projectId: ctx.project._id.toString(),
        envId: ctx.environment._id.toString(),
        name,
      })
      schemaItems.push({
        name,
        version: type === 'content.published' ? transition.item.version : null,
      })
    }
    return { results, changed, schemas, items, schemaItems }
  }
```

…and `apply`'s callback becomes a caller of it, keeping the outbox rows and the events exactly where they are today:

```ts
      await session.withTransaction(async () => {
        // Reset rather than appended to: `withTransaction` runs the callback
        // again on a transient error, and a second run must not report the
        // first one's results twice — nor write its rows twice.
        enqueued = 0
        const applied = await this.publishInSession(
          session,
          ctx,
          targets,
          now,
          message,
          type,
          decide,
          check,
        )
        results = applied.results
        changed = applied.changed
        schemas = applied.schemas

        if (applied.items.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type,
            occurredAt: now,
            data: { items: applied.items },
          })
        }
        if (applied.schemaItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'schema.published',
            occurredAt: now,
            data: { items: applied.schemaItems },
          })
        }
      })
```

`assertMayWriteAll` stays in `apply`, above the session: it is a policy check that belongs outside the transaction, and a promotion has already run `checkMayWriteAll` over the same keys.

- [ ] **Step 4: Publish inside the promotion**

In `apps/api/src/promotion/promotion.service.ts`, replacing Task 4's placeholder:

```ts
        // Task 4 left this empty; §5.5 fills it. The entries that were written
        // — `created`, `updated` and `unchanged` alike — are published as one
        // batch inside this same transaction, so a release is one instant on
        // the target's timeline. Deletions have already taken their keys out of
        // delivery and are not in the batch.
        const published: PublishChangedEvent[] = []
        const publishedSchemas: string[] = []
        const publishItems: ContentItem[] = []
        const publishSchemaItems: { name: string; version: number | null }[] = []
        if (options.publish && ordered.length > 0) {
          const batch = await this.publishing.publishInSession(
            session,
            ctx,
            ordered.map((entry) => ({ key: entry.parsed.key, locale: entry.locale })),
            now,
            options.message,
            'content.published',
            publishTransition,
            assertPublishableBatch,
          )
          for (const result of batch.results) {
            const at = ordered.find(
              (entry) => entry.parsed.key === result.key && entry.locale === result.locale,
            )
            // Unreachable: the batch is built from `ordered`.
            if (!at) throw new Error('A published entry left the promotion.')
            results[at.index] = {
              ...results[at.index],
              // `published` when this call made the head live; `unchanged` when
              // it was live already (§5.3).
              publishStatus: result.status === 'published' ? 'published' : 'unchanged',
            }
          }
          published.push(...batch.changed)
          publishedSchemas.push(
            ...batch.schemaItems.map((item) => `${SCHEMAS_PREFIX}${item.name}`),
          )
          publishItems.push(...batch.items)
          publishSchemaItems.push(...batch.schemaItems)
        }
```

…and the outbox block merges the two sets of items, so a consumer sees **one** `content.published` for the whole promotion (R1):

```ts
        const publishedRows = [...revivedItems, ...publishItems]
        if (publishedRows.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'content.published',
            occurredAt: now,
            data: { items: publishedRows },
          })
        }
        …
        if (publishSchemaItems.length > 0) {
          enqueued += await this.outbox.enqueue(session, {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            type: 'schema.published',
            occurredAt: now,
            data: { items: publishSchemaItems },
          })
        }
```

`publishTransition` and `assertPublishableBatch` are the two callbacks `PublishingService.publish` already passes to `apply`; export them from `publishing.service.ts` so the promotion passes the *same* ones rather than a second reading of the publish rules. A `PublishingService.publishBatchArgs()` accessor returning `{ type, decide, check }` is the smaller change if the two are closures over `this` — take whichever the code makes true, and say which in the commit body.

- [ ] **Step 5: The scope the route needs**

In `apps/api/src/promotion/promotion.controller.ts`, `publish: true` needs `content:publish` in addition. `RequireScope` takes one scope, so the check is in the handler, before anything is read:

```ts
  async promote(@Req() req: Request, @Body() body: unknown): Promise<PromoteResponse> {
    const input = parseInput(promoteSchema, body, COULD_NOT_PROMOTE)
    // Before the service is called and before anything is read: a key holding
    // `content:write` alone may promote drafts and may not publish them (§5.5).
    if (input.publish) assertScope(req, 'content:publish')
    return this.promotion.promote(contextOf(req), input)
  }
```

`assertScope(req, scope)` is the imperative half of `RequireScope`'s guard; if the guard holds it inline, extract it into `apps/api/src/projects/guards/require-scope.decorator.ts` as an exported function and have the guard call it, so there is one rule and two callers.

- [ ] **Step 6: Run the publish suite and the publishing suite**

```bash
npm test -w apps/api -- promotion-publish.e2e-spec.ts
npm test -w apps/api -- publishing.e2e-spec.ts publish-impact.e2e-spec.ts delivery.e2e-spec.ts
```

Expected: PASS. `publishing.e2e-spec.ts` is the evidence that the extraction is behaviour-preserving — if it moves, the extraction is wrong, not the test.

- [ ] **Step 7: Lint, then commit**

```bash
npm run lint
git add -A
git commit -m "feat(api): publish a promotion in the transaction that wrote it

Design §5.5. PublishingService.apply's transaction body becomes
publishInSession, which writes no outbox row and raises no event and hands
both back instead — because whose row they belong to depends on the caller
(R2). A promotion that both revives and publishes is one content.published
delivery, not two (R1). A release stays one instant on the target's
timeline, and a publish-time schema refusal leaves no draft behind."
```

---

### Task 6: The audit trail

§7's two routes, and the counts R11's delete needs to be able to report.

**Files:**
- Modify: `apps/api/src/promotion/promotion.service.ts`, `promotion.controller.ts`, `views.ts`, `views.schema.ts`, `apps/api/src/openapi/components.ts`
- Test: `apps/api/test/promotion-audit.e2e-spec.ts`

**Interfaces:**
- Consumes: the `Promotion` model (Task 1), `PromotionService` (Tasks 3–5).
- Produces: `PromotionService.list(ctx, query)`, `PromotionService.one(ctx, id)`; `PromotionSummaryView`, `PromotionView`, `PromotionPage`.

- [ ] **Step 1: Write the failing e2e**

Create `apps/api/test/promotion-audit.e2e-spec.ts` with these cases, each written out in full in the style of Task 4's suite:

1. `lists the promotions into this environment, newest first` — two promotions into `prod`, one into `staging`; the listing of `prod` holds two, in descending `_id` order, and the `staging` one is absent.
2. `answers summaries without entries, and the one record with them` — a listing row has `counts` and no `entries` key at all; `GET …/promotions/{id}` has `entries` with one row per request entry, in request order.
3. `pages by keyset` — `limit=1` twice, `nextCursor` carrying the walk, `null` at the end.
4. `refuses a record that belongs to another environment` — the `staging` promotion's id, asked for on `prod`, answers 404 `{ error: 'not_found', message: 'No such promotion.' }`.
5. `still answers when the source environment has been deleted` — delete `staging` after promoting *out of* it into `prod`; the `prod` listing still holds the record and still reads `from: 'staging'`, because `fromKey` is a string. (R11 deletes records naming the environment on either side, so this case asserts the **target-side** record is gone and a record whose source survives is not — write it as: promote `staging → prod`, delete `staging`, the `prod` listing is now empty, and the sentence in R11 is what says why.)
6. `counts the records it removed with the environment` — the `deleted.promotions` count from `DELETE …/environments/staging` equals the number of records naming it.
7. `lets a viewer read the trail and refuses an environment-bound key` — a viewer gets 200 on both routes; a key bound to `staging` gets 403 on `prod`.

- [ ] **Step 2: Run it and watch it fail**

```bash
npm test -w apps/api -- promotion-audit.e2e-spec.ts
```

Expected: FAIL — both routes answer 404.

- [ ] **Step 3: The views**

In `apps/api/src/promotion/views.schema.ts`:

```ts
/** The scope a record stored, as it arrived. */
const promotionScopeSchema = z.strictObject({
  prefix: z.string(),
  locales: z.array(z.string()).nullable(),
})

const promotionCountsSchema = z.strictObject({
  created: z.number(),
  updated: z.number(),
  unchanged: z.number(),
  deleted: z.number(),
  notFound: z.number(),
  published: z.number(),
})

/** `PromotionSummaryView`: everything of §3.1 but `entries`. */
export const promotionSummaryViewSchema = z
  .strictObject({
    id: z.string(),
    kind: z.enum(PROMOTION_KINDS),
    from: z.string(),
    to: z.string(),
    actor: z.string(),
    at: isoDateTime,
    scope: z.array(promotionScopeSchema).nullable(),
    publish: z.boolean(),
    message: z.string(),
    counts: promotionCountsSchema,
  })
  .meta({
    description:
      'One promotion or clone that committed. The listing answers these, so ten ' +
      'records cost ten small rows.',
  })

/** `PromotionView`: a summary with the entries it applied. */
export const promotionViewSchema = promotionSummaryViewSchema
  .extend({
    entries: z.array(
      z.strictObject({
        key: z.string(),
        locale: z.string(),
        status: z.enum(PROMOTION_STATUSES),
        version: z.number().nullable(),
        published: z.boolean(),
      }),
    ),
  })
  .meta({ description: 'One promotion, with what each of its entries did.' })

/** `PromotionPage`: a keyset page of the trail, newest first. */
export const promotionPageSchema = z
  .strictObject({
    items: z.array(promotionSummaryViewSchema),
    nextCursor: z.string().nullable(),
  })
  .meta({ description: 'A page of the promotions into one environment, newest first.' })
```

The matching types go in `apps/api/src/promotion/views.ts`, and a `toPromotionSummaryView(row)` / `toPromotionView(row)` pair beside them — field by field, so no internal id reaches a response and `fromEnvId` / `toEnvId` stay off the wire.

Register `PromotionSummaryView`, `PromotionView` and `PromotionPage` in `apps/api/src/openapi/components.ts`.

- [ ] **Step 4: The two reads**

In `apps/api/src/promotion/promotion.service.ts`:

```ts
  /**
   * The promotions **into** one environment, newest first (§7).
   *
   * Keyset on `_id` rather than an offset: an ObjectId is monotonic in time,
   * so walking it descending is the same order as "newest first" and costs one
   * index scan whatever page somebody is on. A cursor this API did not issue is
   * a 422 with the compare's own sentence — the two are the same mistake.
   */
  async list(ctx: ContentContext, query: PromotionsQuery): Promise<PromotionPage> {
    const filter: QueryFilter<PromotionDocument> = { toEnvId: ctx.environment._id }
    if (query.cursor !== undefined) {
      if (!Types.ObjectId.isValid(query.cursor)) {
        throw new FieldValidationException({ cursor: BAD_CURSOR }, COULD_NOT_COMPARE)
      }
      filter._id = { $lt: new Types.ObjectId(query.cursor) }
    }
    const rows = await this.promotions
      .find(filter)
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      // `entries` is the one field a listing must not carry: ten records with
      // five hundred entries each would be a listing the size of the promotion.
      .select({ entries: 0 })
      .lean()
      .exec()

    const items = rows.slice(0, query.limit)
    return {
      items: items.map(toPromotionSummaryView),
      nextCursor: rows.length > query.limit ? String(items.at(-1)?._id) : null,
    }
  }

  /**
   * One record, with its entries.
   *
   * Filtered on `toEnvId` as well as `_id`: a record belongs to the environment
   * it promoted **into**, and asking for one on another environment's route is
   * a 404 rather than a cross-environment read.
   */
  async one(ctx: ContentContext, id: string): Promise<PromotionView> {
    const row = Types.ObjectId.isValid(id)
      ? await this.promotions
          .findOne({ _id: new Types.ObjectId(id), toEnvId: ctx.environment._id })
          .lean()
          .exec()
      : null
    if (!row) throw new NotFoundException('No such promotion.')
    return toPromotionView(row)
  }
```

- [ ] **Step 5: The routes**

In `apps/api/src/promotion/promotion.controller.ts`:

```ts
  @Get('promotions')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'promotion.list',
    summary: 'List the promotions into an environment',
    description:
      'Every promotion and clone that committed **into** this environment, newest ' +
      'first. Summaries only: the entries are on the one-record route, so ten ' +
      'records cost ten small rows.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    query: promotionsQuerySchema,
    status: 200,
    response: view('PromotionPage'),
    responseDescription: 'A page of the trail, newest first.',
    errors: ['forbidden', 'notFound', 'rateLimited', 'validation'],
  })
  async list(@Req() req: Request, @Query() query: unknown): Promise<PromotionPage> {
    return this.promotion.list(
      contextOf(req),
      parseInput(promotionsQuerySchema, query, COULD_NOT_COMPARE),
    )
  }

  @Get('promotions/:id')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'promotion.get',
    summary: 'Read one promotion',
    description: 'One record with what each of its entries did, in the order it was asked for.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    status: 200,
    response: view('PromotionView'),
    responseDescription: 'The record, with its entries.',
    errors: ['forbidden', 'notFound', 'rateLimited'],
  })
  async one(@Req() req: Request, @Param('id') id: string): Promise<PromotionView> {
    return this.promotion.one(contextOf(req), id)
  }
```

Add the two paths to `apps/api/test/openapi.spec.ts`'s `ROUTES`, and the three views to `apps/api/test/views.e2e-spec.ts`.

- [ ] **Step 6: Run it, regenerate the contract, then commit**

```bash
npm test -w apps/api -- promotion-audit.e2e-spec.ts promotion.e2e-spec.ts environments.e2e-spec.ts
npm run openapi && npm run api:types && npm test -w apps/api -- openapi.spec.ts views.e2e-spec.ts
npm run lint
git add -A
git commit -m "feat(api): the promotion trail, listed and read

Design §7. Summaries in the listing and entries only on the one record, so
ten records cost ten small rows rather than ten promotions' worth of them.
Keyset on _id, because an ObjectId is monotonic in time and descending it is
already 'newest first'. A record belongs to the environment it promoted
into, so asking for one on another environment's route is a 404."
```

---

### Task 7: Clone

§6 end to end: the two optional fields on the create route, the chunked copy, the derived fields (R7), the compensating delete, the announcement (R4) and the migration's orphan warning (R10).

**Files:**
- Create: `apps/api/src/documents/derived-fields.ts`
- Create: `apps/api/src/promotion/clone.service.ts`
- Modify: `apps/api/src/import/import-commit.service.ts` (calls the extracted pass)
- Modify: `apps/api/src/environments/environments.controller.ts`, `environments.service.ts`, `apps/api/src/promotion/promotion.module.ts`
- Modify: `apps/api/scripts/migrate.ts`
- Test: `apps/api/test/clone.e2e-spec.ts`, `apps/api/test/migrate.spec.ts`

**Interfaces:**
- Consumes: `Promotion` model (Task 1), `sourceContextOf` (Task 3), `deriveDerivedFields` (this task).
- Produces: `deriveDerivedFields(session, ctx, rows: DerivableRow[]): Promise<void>`; `CloneService.clone(ctx, input): Promise<EnvironmentDocument>`.

- [ ] **Step 1: Write the failing e2e**

Create `apps/api/test/clone.e2e-spec.ts` with these cases, each written out in full:

1. `copies every published document as version 1` — `prod` holds three published documents and one draft-only; `POST …/environments { key: 'preview', cloneFrom: 'prod' }` answers 201 with the `EnvironmentView`, and every copied document has exactly one version, `publishedAt` set, `message: 'Cloned from prod'` and `promotedFrom: { env: 'prod', version: <the source number> }`.
2. `leaves a document nobody could read behind` — the draft-only document is absent from the clone; `GET …/documents/<key>` on `preview` answers 404.
3. `copies the draft as a second version with includeDrafts` — a document published at v1 and edited to v2 in `prod` becomes v1 (published) and v2 (draft) in `preview`, with `currentVersionId` on v2 and `publishedVersionId` on v1; and the draft-only document from case 2 is now present, unpublished, at v1.
4. `recomputes refs, assets and the binding from the head it copied` — a page whose *draft* dropped a `$ref` its published version holds: cloned without drafts, the row's `refs` matches the published body; a Markdown page naming an image by the relative path `/d/v1/<slug>/assets/<id>` has that id in `assets` (R6); a document bound to a folder default has `boundSchema` set, proved by `GET …/documents/<key>` on `preview` reporting the same `effectiveSchema` as the source (R7).
5. `serves the clone through delivery with an empty cache` — `GET /d/v1/<slug>/preview/content/<key>` answers the published body.
6. `makes the clone searchable` — with `settings.search.enabled`, `GET /d/v1/<slug>/preview/search?q=…` finds the cloned content (R4). Poll for it: the rebuild runs behind the response, so the assertion is inside a bounded retry, as `search.e2e-spec.ts`'s backfill cases already are.
7. `is invisible until the copy is complete` — with the test hook of Step 6 pausing between chunks, `GET …/environments` does not list `preview` and `GET /d/v1/<slug>/preview/content/<key>` answers 404 while a chunk is in flight.
8. `removes every row it wrote when the final insert collides` — create `preview` from another request while the copy runs, so the last insert hits the unique `(projectId, key)`; the answer is 422 `{ key: 'This project already has an environment with that key.' }` and `documents`/`document_versions` hold nothing under the provisional id.
9. `refuses a source over the bound` — seed 20 001 rows with one `insertMany` straight into `documents` (the bound is a `countDocuments`, so the rows need no versions) and assert the sentence of §6.2 on `cloneFrom`.
10. `refuses includeDrafts without cloneFrom` — 422 `{ includeDrafts: 'Choose an environment to clone first.' }`.
11. `writes a clone record` — `GET …/envs/preview/promotions` holds one row, `kind: 'clone'`, `from: 'prod'`, `counts.created` equal to the number of documents written, and `entries` empty on the one-record route.
12. `does not copy previewUrl` — `prod` has one set; `preview` reads `previewUrl: null` (R15).

- [ ] **Step 2: Run it and watch it fail**

```bash
npm test -w apps/api -- clone.e2e-spec.ts
```

Expected: FAIL — `cloneFrom` is refused as an unknown field by `createEnvironmentSchema`'s strict object.

- [ ] **Step 3: Extract the derived-fields pass (R7)**

Create `apps/api/src/documents/derived-fields.ts` holding `deriveDerivedFields(session, ctx, rows)` — the body of `ImportCommitService.deriveFields`, moved unchanged apart from its input, which becomes:

```ts
/** One row whose five derived fields are about to be recomputed. */
export type DerivableRow = {
  key: string
  locale: string
  type: string
  /** The row's own `schema`, or `null`; the binding resolves the rest. */
  schemaName: string | null
  /** The body that becomes the row's **current** head. */
  currentBody: unknown
  /** The body that is **published**, or `null` when nothing is. */
  publishedBody: unknown | null
}
```

The docblock travels with it, and gains the sentence that says why it is shared now:

```
 * Two callers, and the same five fields for the same reason: a restore and a
 * clone both write bodies without saving them, so nothing on either path has
 * derived `refs`, `publishedRefs`, `assets`, `preview` or `boundSchema` — and
 * `boundSchema` is not decoration. A row bound to nothing is stored raw and
 * delivered raw, which is the route a `<script>` takes to the public API (v1
 * §8.5). Recomputed rather than copied, which is the rule both callers follow:
 * a copy could put back a `refs[]` that disagrees with the body beside it, and
 * `refs[]` is what the delete guard and the cache invalidation both answer
 * from.
```

`ImportCommitService.deriveFields` becomes a three-line adapter that maps its staged rows to `DerivableRow[]` and calls it. `import.e2e-spec.ts` passing unchanged is the evidence the extraction is behaviour-preserving.

- [ ] **Step 4: The clone**

Create `apps/api/src/promotion/clone.service.ts`:

```ts
import { Injectable, Logger } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import { actorRef } from '../auth/actor'
import { FieldValidationException } from '../common/errors/field-error'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import type { ContentContext } from '../documents/context'
import { deriveDerivedFields, type DerivableRow } from '../documents/derived-fields'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import { DOCUMENTS_IMPORTED, type DocumentsImportedEvent } from '../import/import.events'
import { Environment, type EnvironmentDocument } from '../environments/schemas/environment.schema'
import { WebhooksOutbox } from '../webhooks/outbox'
import { MAX_SCOPE_DOCUMENTS } from './inputs'
import { Promotion, type PromotionDocument } from './schemas/promotion.schema'

/** How many documents one transaction of the copy carries (§6.2). */
export const CLONE_CHUNK = 500

/** What a clone of an environment that is too large is told (§6.2). */
export function tooLargeToClone(key: string, count: number): string {
  const shown = count.toLocaleString('en-GB').replace(/,/g, ' ')
  const bound = MAX_SCOPE_DOCUMENTS.toLocaleString('en-GB').replace(/,/g, ' ')
  return (
    `${key} holds ${shown} documents; a clone copies at most ${bound}. ` +
    'Create the environment empty and promote it in scopes.'
  )
}

/**
 * Creating an environment as a copy of another (§6).
 *
 * Its own service rather than a branch in `EnvironmentsService`, for the reason
 * `EnvironmentDeletionService` is its own: this is the one thing in the
 * environments story that writes *content*, and keeping it in a class whose
 * name says so is what lets the rest of the module go on knowing nothing about
 * documents.
 *
 * **The environment row is inserted last.** Until that insert the environment
 * is not listed, `byKey` answers 404 and delivery has nothing to serve, so a
 * clone in progress is invisible rather than half-visible. Every row is written
 * under an ObjectId minted at the start, and any failure — a chunk, or the
 * duplicate key on that final insert — removes every row written under it.
 *
 * **Chunked, at 500 documents and their versions per transaction**, because one
 * transaction over forty thousand rows is past what a replica set will hold
 * open.
 *
 * **A clone is a copy, not a save.** No schema validation runs and no reference
 * target is checked: every body was accepted when it was saved on the source,
 * and validating twenty thousand documents would make a clone a validation run.
 * The five derived fields are recomputed rather than copied, in one pass after
 * the last chunk (R7).
 */
@Injectable()
export class CloneService {
  private readonly logger = new Logger(CloneService.name)

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    @InjectModel(Promotion.name) private readonly promotions: Model<PromotionDocument>,
    private readonly events: EventEmitter2,
    private readonly outbox: WebhooksOutbox,
  ) {}

  async clone(
    ctx: ContentContext,
    source: EnvironmentDocument,
    input: { key: string; name: string; includeDrafts: boolean },
  ): Promise<EnvironmentDocument> {
    const live = { projectId: ctx.project._id, envId: source._id, deletedAt: null }
    const total = await this.documents.countDocuments(live).exec()
    if (total > MAX_SCOPE_DOCUMENTS) {
      throw new FieldValidationException(
        { cloneFrom: tooLargeToClone(source.key, total) },
        'Could not create the environment.',
      )
    }

    const envId = new Types.ObjectId()
    const promotionId = new Types.ObjectId()
    const now = new Date()
    const actor = actorRef(ctx.actor)
    let written = 0

    try {
      // In key order, so a resumed read after a paused chunk is deterministic
      // and the test hook of §11 can observe the environment's invisibility.
      let after: string | null = null
      for (;;) {
        const chunk = await this.documents
          .find(after === null ? live : { ...live, key: { $gt: after } })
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
          .lean()
          .exec()
        if (chunk.length === 0) break
        written += await this.copyChunk(ctx, envId, source, chunk, {
          includeDrafts: input.includeDrafts,
          now,
          actor,
          promotionId,
        })
        after = chunk.at(-1)?.key ?? null
        await this.pauseHook()
      }

      // The five derived fields, once and over the whole environment: a
      // folder's `defaultSchema` comes from an `_index` that may sort after the
      // document it binds, and a key's binding comes from its default-locale
      // row (R7).
      await this.deriveAll(ctx, envId, input.key)

      // Last: the environment row and its record, in one transaction. A
      // duplicate key here aborts both and is caught below.
      const created = await this.commitEnvironment(ctx, envId, source, input, {
        now,
        actor,
        promotionId,
        written,
      })

      this.outbox.wake()
      // The whole environment arrived at once (R4): the delivery cache purges
      // it — a no-op on an empty one — and the search index drops and rebuilds
      // it behind the response. Without this a cloned environment serves
      // content nobody can find, and the index has no TTL to repair it.
      const event: DocumentsImportedEvent = {
        projectId: ctx.project._id.toString(),
        envId: envId.toString(),
        env: created.key,
        documents: written,
      }
      await this.events.emitAsync(DOCUMENTS_IMPORTED, event)
      return created
    } catch (err) {
      await this.removeEverything(envId)
      if (isDuplicateKeyOn(err, 'key')) {
        throw new FieldValidationException(
          { key: 'This project already has an environment with that key.' },
          'Could not create the environment.',
        )
      }
      throw err
    }
  }
```

…with `copyChunk` writing one transaction of documents and versions (v1 from the published body, v2 from the current one when `includeDrafts` and the two differ, `origin: { kind: 'clone', fromEnvKey: source.key, fromVersion, promotionId }`, `message: 'Cloned from <key>'`, `createdBy: actor`, `review: null`, `previewUrl` untouched because it is not on a document at all), `deriveAll` reading the freshly written rows in chunks and calling `deriveDerivedFields`, `commitEnvironment` inserting the environment row, the `environment.created` outbox row and the `kind: 'clone'` record in one transaction, `removeEverything` doing the two `deleteMany({ envId })` and logging what it could not remove, and `pauseHook` a no-op the test harness replaces (`CLONE_PAUSE` on `globalThis`, as `pause.spec.ts`'s existing hook does it).

- [ ] **Step 5: The two fields on the create route**

In `apps/api/src/environments/environments.controller.ts`:

```ts
const createEnvironmentSchema = z
  .object({
    key: environmentKey,
    name: environmentName,
    /** The key of an environment in this project; absent creates it empty. */
    cloneFrom: z.string('Name the environment to clone.').optional(),
    includeDrafts: z.boolean('Choose yes or no.').optional().default(false),
  })
  // There is no second route, because a cloned environment is created the way
  // any environment is and the difference is what it starts with (§6).
  .refine((body) => body.cloneFrom !== undefined || !body.includeDrafts, {
    path: ['includeDrafts'],
    message: 'Choose an environment to clone first.',
  })
```

…and the handler resolves `cloneFrom` through `PromotionService.resolveSource`-style sentences (`No such environment.` on `cloneFrom`) and calls `CloneService.clone` instead of `EnvironmentsService.create` when it is present. The `owner` role and the session-only auth stay exactly as they are.

- [ ] **Step 6: The migration's orphan warning (R10)**

In `apps/api/scripts/migrate.ts`, beside `warnReservedEnvironments`:

```ts
/**
 * Rows written under an `envId` no environment has.
 *
 * What a crashed clone can leave behind between a chunk and its clean-up (§6.2,
 * R10). A **warning**, never a delete: the job reports so an operator can
 * decide, and there is no sweep anywhere that would remove them — the clone's
 * own compensating `deleteMany` is the cleanup, and this is what says when it
 * did not run.
 *
 * One `distinct` over `documents` against the environments that exist, so the
 * cost is one index scan per project rather than a walk of the content.
 */
export async function warnOrphanEnvironments(connection: Connection): Promise<OrphanReport[]> {
  …
}
```

…and a case in `apps/api/test/migrate.spec.ts` that inserts two documents under an unknown `envId` and asserts one report line naming the project and the count, and that both rows are still there afterwards.

- [ ] **Step 7: Run the clone suite and the suites it touches**

```bash
npm test -w apps/api -- clone.e2e-spec.ts migrate.spec.ts import.e2e-spec.ts environments.e2e-spec.ts
npm run openapi && npm run api:types && npm test -w apps/api -- openapi.spec.ts
```

Expected: PASS. `import.e2e-spec.ts` is the evidence the `deriveFields` extraction is behaviour-preserving.

- [ ] **Step 8: Lint, then commit**

```bash
npm run lint
git add -A
git commit -m "feat(api): create an environment as a copy of another

Design §6, on the create route rather than a second one: a cloned environment
is created the way any environment is, and the difference is what it starts
with. Chunked at 500 with the environment row inserted last, so a clone in
progress is invisible rather than half-visible and any failure removes every
row it wrote. The five derived fields are recomputed by the pass the import
already had, now shared — a clone runs no save, and a row with no boundSchema
is stored raw and delivered raw (R7). The clone announces itself with
DOCUMENTS_IMPORTED, because a cloned environment whose search index is empty
serves content nobody can find and the index has no TTL to repair it (R4)."
```

---

### Task 8: `BodyDiff`, and the two places that show two bodies

§9.4's component and §9.9's history. Built first and on its own, because the Promote screen's row depends on it and the version viewer gains it for free — "the two places that show two bodies of one key show them one way".

**Files:**
- Modify: `apps/dashboard/package.json` (`@codemirror/merge`)
- Create: `apps/dashboard/src/components/versions/body-diff.tsx`
- Modify: `apps/dashboard/src/components/versions/version-list.tsx`, `version-viewer.tsx`
- Modify: `apps/dashboard/src/lib/copy.ts`
- Test: `apps/dashboard/test/versions/body-diff.test.tsx`, and the existing `version-list` / `version-viewer` tests

**Interfaces:**
- Consumes: `DocumentVersionView.promotedFrom` (Task 1, on the wire as `VersionView.promotedFrom`).
- Produces: `<BodyDiff left={{ label, body }} right={{ label, body }} type="json" | "md" | "text" />`.

- [ ] **Step 1: Install the dependency at the version the registry has today**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm view @codemirror/merge version     # record it in this plan's header if it has moved
npm i -w apps/dashboard @codemirror/merge@^6.12.2
```

- [ ] **Step 2: Write the failing test**

Create `apps/dashboard/test/versions/body-diff.test.tsx`:

```tsx
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BodyDiff } from '@/components/versions/body-diff'
import { render } from '../render'

describe('BodyDiff', () => {
  it('labels both panes with the environment and the version', () => {
    render(
      <BodyDiff
        type="json"
        left={{ label: 'prod · v3', body: { headline: 'Live' } }}
        right={{ label: 'staging · v7', body: { headline: 'Next' } }}
      />,
    )
    expect(screen.getByText('prod · v3')).toBeInTheDocument()
    expect(screen.getByText('staging · v7')).toBeInTheDocument()
  })

  it('draws the sentence rather than an empty pane for a side that holds nothing', () => {
    render(
      <BodyDiff
        type="json"
        left={{ label: 'prod', body: null, absent: 'Nothing in prod.' }}
        right={{ label: 'staging · v7', body: { headline: 'Next' } }}
      />,
    )
    // An empty editor and a document that is genuinely empty look the same;
    // the sentence is what tells them apart (§9.4).
    expect(screen.getByText('Nothing in prod.')).toBeInTheDocument()
  })

  it('is read-only on both sides', () => {
    render(
      <BodyDiff
        type="md"
        left={{ label: 'a', body: '# One' }}
        right={{ label: 'b', body: '# Two' }}
      />,
    )
    for (const editor of screen.getAllByRole('textbox')) {
      expect(editor).toHaveAttribute('aria-readonly', 'true')
    }
  })

  it('names the two panes for a screen reader', () => {
    render(
      <BodyDiff
        type="text"
        left={{ label: 'prod · v3', body: 'one' }}
        right={{ label: 'staging · v7', body: 'two' }}
      />,
    )
    expect(screen.getByRole('group', { name: 'prod · v3 compared with staging · v7' })).toBeInTheDocument()
  })
})
```

- [ ] **Step 3: Run it and watch it fail**

```bash
npm test -w apps/dashboard -- body-diff
```

Expected: FAIL — `Cannot find module '@/components/versions/body-diff'`.

- [ ] **Step 4: Write `BodyDiff`**

Create `apps/dashboard/src/components/versions/body-diff.tsx` — a `MergeView` from `@codemirror/merge` built in an effect and destroyed on unmount, with the dashboard's existing json/markdown/text language extensions and its CodeMirror theme, `EditorView.editable.of(false)` on both sides, the two labels above the panes in a `role="group"` whose `aria-label` is `"<left> compared with <right>"`, and the two panes stacking below 1024 px (`flex-col lg:flex-row`, the class pair the editor already uses). A `body` of `null` with an `absent` sentence renders the sentence in place of that pane; a JSON body is `JSON.stringify(body, null, 2)` and a string body is itself.

The docblock says why it exists rather than what it does:

```
 * Two bodies of one key, side by side (§9.4).
 *
 * `@codemirror/merge`'s `MergeView` rather than a text-diff library and a
 * renderer written for it: the renderer is what `MergeView` already is, and it
 * is the editor's own family — the same `@codemirror/state` and
 * `@codemirror/view` the editor pins — so the two surfaces cannot end up with
 * two CodeMirrors in one bundle.
 *
 * Read-only on both sides, deliberately. A diff is a statement about what a
 * promotion *would* do; editing one half of it would be editing a document
 * from a screen that is not the editor, against a version that is not the head.
 *
 * Used by the Promote screen's row and by the version viewer's "Compare with
 * draft" (§9.9), which is the whole reason it is a component and not a
 * function of the promote screen: the two places that show two bodies of one
 * key show them one way.
```

- [ ] **Step 5: Draw `promotedFrom` in the history**

In `apps/dashboard/src/components/versions/version-list.tsx`, under the message of each row:

```tsx
            {version.promotedFrom ? (
              <p className="text-xs text-muted-foreground">
                {version.promotedFrom.kind === 'clone'
                  ? `Cloned from ${version.promotedFrom.env} (v${version.promotedFrom.version})`
                  : `Promoted from ${version.promotedFrom.env} (v${version.promotedFrom.version})`}
              </p>
            ) : null}
```

`promotedFrom` carries no `kind` on the wire (§3.3 is `{ env, version }`), so this reads **`Promoted from <env> (v<n>)`** unconditionally — the clone wording of §9.9 needs a `kind` the view does not have. **Ruling to record in the spec in this commit:** `DocumentVersionView.promotedFrom` gains `kind: 'promote' | 'clone'`, because §9.9 asks the history to say "Cloned from main (v3)" and nothing else on the view can. Add it to `views.ts`, `views.schema.ts` and `toVersionView` in this task's commit, regenerate `openapi.json` and `schema.d.ts`, and amend §3.3 in the spec in the same commit.

- [ ] **Step 6: "Compare with draft" in the viewer**

In `apps/dashboard/src/components/versions/version-viewer.tsx`, a toggle beside "Back to draft" and "Restore as new draft" that swaps the single body for `<BodyDiff left={{ label: \`v${viewing}\` , body: viewed }} right={{ label: 'Draft', body: draft }} type={document.type} />`. Both are already in the component's props; nothing new is fetched.

- [ ] **Step 7: Copy**

In `apps/dashboard/src/lib/copy.ts`, a `promote` block holding every sentence §9 quotes, so the screen and its tests read the same strings. Start it with the ones this task needs (`compareWithDraft: 'Compare with draft'`, `nothingIn: (env: string) => \`Nothing in ${env}.\``) and let Tasks 9–11 add theirs.

- [ ] **Step 8: Run the dashboard suite, then commit**

```bash
npm test -w apps/dashboard -- body-diff version-list version-viewer
npm run lint
git add -A
git commit -m "feat(dashboard): two bodies of one key, side by side

Design §9.4. @codemirror/merge rather than a text-diff library and a renderer
written for it — the renderer is what MergeView already is, and it is the
family the editor already pins, so the bundle keeps one CodeMirror. Built as
a component rather than part of the Promote screen because the version viewer
gains it too (§9.9): the two places that show two bodies show them one way.
promotedFrom gains a kind, because §9.9 asks the history to say 'Cloned from'
and nothing else on the view could."
```

---

### Task 9: The Promote screen — setup, table and row diff

§9.1 to §9.4: the route, the nav item, the scope form, the results table with its filters and selection, and the per-row diff. The footer and everything that writes is Task 10.

**Files:**
- Modify: `apps/dashboard/src/api/keys.ts`, `apps/dashboard/src/components/shell/project-nav.tsx`, `apps/dashboard/src/lib/copy.ts`
- Create: `apps/dashboard/src/api/hooks/promotion.ts`
- Create: `apps/dashboard/src/routes/_app/p.$project/promote.tsx`
- Create: `apps/dashboard/src/components/promote/scope-form.tsx`, `compare-table.tsx`, `compare-row.tsx`
- Modify: `apps/dashboard/test/msw/state.ts`, `apps/dashboard/test/msw/handlers.ts`
- Test: `apps/dashboard/test/promote/scope-form.test.tsx`, `compare-table.test.tsx`, `compare-row.test.tsx`

**Interfaces:**
- Consumes: `BodyDiff` (Task 8); `POST …/compare` (Task 3).
- Produces: `compareQuery(slug, env, input)`, `qk.compare(slug, env, params)`; `<ScopeForm>`, `<CompareTable>`, `<CompareRow>`.

- [ ] **Step 1: The msw double**

In `apps/dashboard/test/msw/state.ts`, seed a second environment (`staging`) and a `compare` fixture holding one row of each status — one with `metadataDiffers`, one with `missingRefs`, one whose `type` and `targetType` differ — plus a `promotions` list. In `apps/dashboard/test/msw/handlers.ts`, add handlers for `POST …/compare` (paging honoured, `summary` on the first page only, 422 on a `scope.N.prefix` that does not end in `/`), `POST …/promote` (honouring `baseHash` against the fixture heads and answering 409 `base_mismatch` with the API's envelope when one has moved; 409 `in_use` and 403 `batch_forbidden` reachable through seeded keys), `GET …/promotions`, `GET …/promotions/:id` and the clone branch of `POST …/environments`.

- [ ] **Step 2: Write the failing tests**

`scope-form.test.tsx`: the four states of §9.2 — the pre-compare sentence, a 422 on `scope.0.prefix` landing on that row's folder input and reachable through `aria-describedby`, "Add folder" appending a row and stopping at 50 with the button saying why, unchecking every locale refused with `Choose at least one locale, or leave them all on.`, and the two selects never offering the same environment on both sides.

`compare-table.test.tsx`: the four states plus the pre-compare one; the status chips carrying an icon **and** a word; `Unchanged` off by default in the filters and the other three on; "Select all shown" never selecting a `removed` row; "Select all removed" worded `Select all removed (deletes them in prod)`; a row with `metadataDiffers` carrying `Metadata differs`; a row with `missingRefs` carrying `References 2 documents outside this scope` and an "Add to scope" link that appends their folders; a row whose types differ carrying `json here, md in prod — cannot be promoted` with its checkbox `aria-disabled` and that sentence as the reason; the half-drained state reading `Loading 1 200 of 3 400…` with `aria-busy`.

`compare-row.test.tsx`: the diff's four states — `Loading both versions…`, the diff, `Could not load this document.` with Retry, and `This document has changed since you compared; compare again.`; and the metadata table above the bodies shown only when `metadataDiffers`.

- [ ] **Step 3: Run them and watch them fail**

```bash
npm test -w apps/dashboard -- promote
```

Expected: FAIL — none of the three modules exists.

- [ ] **Step 4: The hooks**

Create `apps/dashboard/src/api/hooks/promotion.ts` with `compareQuery(slug, env, input)` (a `queryOptions` over `POST …/compare`, keyed `qk.compare(slug, env, { from, scope, cursor })`), `promotionsQuery(slug, env)`, `promotionQuery(slug, env, id)` and `usePromote(slug, env)` (Task 10 uses the mutation). The compare is a `POST` behind a query key because it is a read with a body — the docblock says so, and says why the cursor is in the key: a page is part of the answer, not a filter on it.

In `apps/dashboard/src/api/keys.ts`:

```ts
  /**
   * One page of a comparison, by the source, the scope and the cursor that
   * produced it — all three are part of the *answer*, not filters on it, so a
   * page fetched under one scope is not a subset of another's.
   */
  compare: (
    slug: string,
    env: string,
    params: { from: string; scope: unknown; cursor: string | null },
  ) => ['compare', slug, env, params] as const,
  promotions: (slug: string, env: string) => ['promotions', slug, env] as const,
  promotion: (slug: string, env: string, id: string) => ['promotion', slug, env, id] as const,
```

- [ ] **Step 5: The nav item (R13)**

In `apps/dashboard/src/components/shell/project-nav.tsx`, between Components and Settings:

```tsx
        <li>
          <Link to="/p/$project/promote" params={params} search={search} className={SECTION}>
            <ArrowRightLeft aria-hidden="true" className="size-4 shrink-0" />
            Promote
          </Link>
        </li>
```

…with `ArrowRightLeft` added to the `lucide-react` import, and the docblock's "four things a project is" becoming five with one clause saying what the fifth is: moving content between the copies.

- [ ] **Step 6: The route, the scope form and the table**

Create the three components and the route of §9.1–§9.3, with `?env=`, `?from=` and `?scope=` in the URL so a compare is a link somebody can send; the drain loop that follows `nextCursor` to the end with the `aria-busy` progress sentence; the filters, the Select menu and the selection set keyed by `key@locale`; and the row's expand button fetching both bodies through `qk.document` on each environment. The role gate of §9.1 — a viewer sees `Viewers can compare. Ask an editor to promote.` in place of the footer — is written in Task 10 where the footer is; here the screen renders for every role.

- [ ] **Step 7: Run the tests, then commit**

```bash
npm test -w apps/dashboard -- promote body-diff
npm run lint
git add -A
git commit -m "feat(dashboard): a screen that compares two environments

Design §9.1–§9.4. Its own route rather than a panel under Settings, because
the settings column is 48rem wide and a results table with a side-by-side
diff is not. The whole setup is in the URL, so a compare is a link somebody
can send. Removed rows are never selected by 'Select all shown': a deletion
is chosen on purpose, which is also why its own menu item says what it does."
```

---

### Task 10: Promoting — the footer, the confirmation, the progress and the refusals

§9.5 to §9.7: everything on the screen that writes, and everything that happens when the API says no.

**Files:**
- Create: `apps/dashboard/src/components/promote/promote-footer.tsx`, `promote-dialog.tsx`, `promote-results.tsx`, `promote-refusals.tsx`, `recent-promotions.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/promote.tsx`, `apps/dashboard/src/api/hooks/promotion.ts`, `apps/dashboard/src/lib/copy.ts`
- Test: `apps/dashboard/test/promote/promote-footer.test.tsx`, `promote-dialog.test.tsx`, `promote-progress.test.tsx`, `promote-refusals.test.tsx`, `recent-promotions.test.tsx`

**Interfaces:**
- Consumes: `usePromote` (Task 9), the compare selection (Task 9).
- Produces: `<PromoteFooter>`, `<PromoteDialog>`, `<PromoteResults>`, `<PromoteRefusals>`, `<RecentPromotions>`.

- [ ] **Step 1: Write the failing tests**

`promote-footer.test.tsx`: the count in the button (`Promote 14 documents`); at zero the button `aria-disabled` with `Select at least one document.` as its description; the `Publish after promoting` checkbox with its help sentence; both absent for a **known** viewer with `Viewers can compare. Ask an editor to promote.` in their place, and **present** while the role is unknown (dashboard ruling R31).

`promote-dialog.test.tsx`: the title `Promote 14 documents from staging to prod?`; the description naming the counts and up to five deletions in full with `and N more` past that; the two closing sentences — `New drafts are created in prod; nothing is published.` and `They are published in prod as soon as the promotion finishes.`; the optional Message field with its help; the confirm reading `Promote` or `Promote and publish`.

`promote-progress.test.tsx`: a selection of 1 200 sent as three chunks of 500/500/200 in key order with a `progressbar` reading `Promoting 500 of 1 200…`; a refused third chunk stopping the run with `Stopped at chunk 3 of 4. 1 000 documents were promoted; 200 were not.` and the result list below naming which; the result list's heading `Promoted 14 documents into prod.` announced, the list a polite live region, and a `Published` badge on the rows that went live.

`promote-refusals.test.tsx`: each refusal of §9.6 landing where §9.6 says — the 409 `base_mismatch` banner `Changed in prod since you compared` with the conflicting rows marked and every other selection kept, and its "Compare again" re-applying the selection to rows whose `targetHash` is unchanged; the 409 `in_use` block `Still in use in prod` with each `usedBy` row a link into that document and the sentence `Deselect the deletion, or promote a version of these documents that no longer references it.`; the 403 `batch_forbidden` block with the keys, the folder sentence under each and a "Deselect them" button; a 422 placing each `entries.N.<field>` sentence on the row it is about with the field path in mono and the row marked `Refused`, `_form` in the page banner, and `Nothing was promoted.` said out loud; a 429 reading `Too many promotions at once; try again in a minute.` with Retry.

`recent-promotions.test.tsx`: the four states of §9.7; a row reading `12 Sep 2026, 09:14 · you · from staging · 3 added, 10 changed, 1 deleted · published`; a clone row reading `Cloned from prod · 3 410 documents`; and a row opening a Sheet with the record's entries.

- [ ] **Step 2: Run them and watch them fail**

```bash
npm test -w apps/dashboard -- promote
```

- [ ] **Step 3: Write the five components**

With the copy from §9.5–§9.7 in `copy.promote`, the chunking in `usePromote`'s caller (500 in key order, each its own request, stopping at the first refusal and keeping the results so far), and `ConfirmDialog` taking the refusal through its `error` prop rather than rendering one itself (dashboard ruling R13/R28).

- [ ] **Step 4: Run them, then commit**

```bash
npm test -w apps/dashboard -- promote
npm run lint
git add -A
git commit -m "feat(dashboard): promote a selection, and say exactly what happened

Design §9.5–§9.7. A selection over 500 goes in chunks of 500 in key order,
each a transaction of its own, and a refused chunk stops the run and says
where — nothing is claimed that did not happen. Every refusal lands where the
person can act on it: a stale base marks the rows that moved and keeps the
rest of the selection, and a 422 puts each sentence on the row it is about."
```

---

### Task 11: The Clone environment dialog

§9.8, and the two entry points §9.1 names on the environments panel.

**Files:**
- Create: `apps/dashboard/src/components/settings/clone-dialog.tsx`
- Modify: `apps/dashboard/src/components/settings/environments-panel.tsx`, `apps/dashboard/src/api/hooks/environments.ts`, `apps/dashboard/src/lib/copy.ts`
- Test: `apps/dashboard/test/settings/clone-dialog.test.tsx`, and the existing environments-panel test

**Interfaces:**
- Consumes: `useCreateEnvironment` (existing), extended with `cloneFrom` and `includeDrafts` (Task 7's contract).
- Produces: `<CloneDialog environment={…} />`.

- [ ] **Step 1: Write the failing test**

`clone-dialog.test.tsx`: the title `Clone staging` and the description `Every published document in staging is copied into the new environment. History is not copied: each document starts at version 1.`; Key and Name as the create form has them; a read-only From line naming the source; the `Include unpublished drafts` checkbox with the help `Copies each document's current draft as a second version.`; the button `Clone environment`; while pending, `Cloning staging… this can take a minute for a large environment.` in the dialog with the buttons disabled; a 422 on `cloneFrom` landing under the From line and one on `key` under Key; on success the dialog closing, the list refreshing and the new row carrying `Cloned from staging` as its description for that session. And the panel test: the `Clone` action on each row and the `Compare & promote` button in the header, both owner-only, the button opening `/p/:project/promote` with the current environment as target.

- [ ] **Step 2: Run it and watch it fail, then write the dialog and the panel changes**

```bash
npm test -w apps/dashboard -- clone-dialog environments-panel
```

- [ ] **Step 3: Run them, then commit**

```bash
npm test -w apps/dashboard
npm run lint
git add -A
git commit -m "feat(dashboard): clone an environment from the environments panel

Design §9.8. On the create path rather than a dialog of its own kind,
because that is what the API does: a cloned environment is created the way
any environment is. The dialog says what is copied and what is not before it
asks, because 'History is not copied' is the thing somebody would otherwise
find out afterwards."
```

---

### Task 12: The browser suite, the documentation and the verification

§11's Playwright walk, §12's client notes, and the closing pass over the spec.

**Files:**
- Create: `apps/dashboard/e2e/promote.spec.ts`
- Modify: `apps/dashboard/e2e/component-states.spec.ts`, `apps/dashboard/e2e/a11y.spec.ts`
- Modify: `README.md`, `docs/feature-status.md`
- Modify: `docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md`

- [ ] **Step 1: The Playwright walk**

Create `apps/dashboard/e2e/promote.spec.ts` as §11 describes it: one person creates a project, writes and publishes in `prod`, clones `prod` to `staging` with drafts, edits and adds in `staging`, deletes one document there, compares into `prod`, sees each status, opens a diff, selects the added and changed rows, promotes with "Publish after promoting", reads the promoted body through delivery on `prod`, sees the promotion under Recent promotions and `Promoted from staging` in the document's history; then edits a document in `prod`, compares again, selects it, and is refused with `Changed in prod since you compared`.

**The e2e kills nothing on :3000 or :5173 that it did not start** (`reuseExistingServer` is on): stop a dev server first, as the README says.

- [ ] **Step 2: The component states and the accessibility path**

`component-states.spec.ts` gains the Promote screen, the row diff, the confirmation, the result list, Recent promotions and the clone dialog in each of their states at **1280 and 1024 px**, screenshots named as today, no horizontal scrollbar at 1024, and axe-clean (`wcag2a`, `wcag2aa`) in every state but the wait. `a11y.spec.ts` gains the Promote screen and the keyboard path from the scope form through a row's checkbox to the Promote button.

- [ ] **Step 3: The README**

A "Promoting between environments" section continuing the transcript: clone `prod` to `staging`, edit there, compare, promote with publish, read it back on `prod`, and the 409 a stale base gets. Plus the two new configuration rows (`PROMOTION_RATE_LIMIT`, `PROMOTION_RATE_LIMIT_WINDOW_MS`) in the Configuration table, and the clone's two optional fields in whatever the README says about creating an environment.

- [ ] **Step 4: The spec's confirmations**

Open a `## Confirmed at implementation` section at the end of the spec, gathering the rulings made while implementing — at minimum the `promotedFrom.kind` of Task 8 Step 5, whichever shape `publishTransition` / `assertPublishableBatch` took in Task 5 Step 4, and anything a reviewer asked for. Rulings made *during* a task were already written in that task's commit; this section only gathers them.

- [ ] **Step 5: The full verification**

```bash
source ~/.nvm/nvm.sh && nvm use 26
docker compose up -d
npm run lint
npm test -w apps/api          # one Jest run at a time
npm test -w apps/dashboard
npm run openapi && git diff --exit-code openapi.json
npm run api:types && git diff --exit-code apps/dashboard/src/api/schema.d.ts
npm run build
npx playwright test -c apps/dashboard/playwright.config.ts promote component-states a11y
```

Every one must pass, and the two `git diff --exit-code` lines must print nothing — that is what proves the contract and the dashboard's types were committed with the code that moved them.

Then re-read §15's eight success criteria against what is on screen and in the suites, and say which task proves each.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "docs: the promotion transcript, the states suite and the spec's confirmations

Design §11 and §12. The Playwright walk is the one that crosses every piece:
clone, edit, compare, promote with publish, read it back through delivery,
and then be refused for comparing against a head somebody moved."
```

- [ ] **Step 7: Hand off**

Do **not** push. Report the branch, the commits and the verification output; the standing authorisation is to merge locally once the final review is clean.

---

## Self-review

**Spec coverage.** §1 concepts → Tasks 3–7. §3.1 `promotions` → Task 1. §3.2 `origin` → Task 1. §3.3 the view → Task 1 (+ the `kind` ruling in Task 8). §4 compare → Tasks 2–3. §5.1–§5.4 promote → Task 4. §5.5 publish → Task 5. §6 clone → Task 7. §7 audit → Task 6. §8.1–§8.10 edge cases → Task 4's suite (deletions, references, schemas, locales, `_index`, type conflicts, the source race, assets) and Task 7's (§8.8's orphan). §9.1–§9.4 → Tasks 8–9. §9.5–§9.7 → Task 10. §9.8 → Task 11. §9.9 → Task 8. §9.10 layout → Task 12's states suite. §10 security and limits → Task 3 (the guard and the two variables), Task 4 (folder policy, the bounds), Task 5 (`content:publish`). §11 testing → every task's own suite plus Task 12. §12 deployment → Task 3 (config, chart, `.env.example`) and Task 7 (migrate). §13 CLI → deliberately out of scope, said in the header. §14's table → every row lands in a task above. §15's criteria → Task 12 Step 5.

**Re-validation coverage.** R1 → Task 4 Step 6 and Task 5 Step 4. R2 → Task 5 Step 3. R3 → Task 4 Step 9. R4 → Task 7 Step 4. R5 → Task 3's compare suite (assets absent). R6 → Task 7's case 4. R7 → Task 7 Step 3. R8 → Task 1 Step 6. R9 → Task 1 Step 5. R10 → Task 7 Step 6. R11 → Task 1 Step 7 and Task 6's case 6. R12 → Task 1 Step 8. R13 → Task 9 Step 5. R14 → Task 2's `missingRefsOf`. R15 → Task 7's case 12. R16 → Task 4 Step 9. R17 → every sentence in Tasks 9–11 interpolates the key.

**Type consistency.** `HeadFacts` (Task 2) is what `headsUnder` returns (Task 3) and what `classifyHead`/`metadataDiffers` take. `SourceHead` (Task 4) is a different type on purpose — it carries the body and `headsUnder`'s does not — and only `sourceHeadsOf` produces it. `PromotionStatus` (Task 1) is the enum `PromoteResultView.status` (Task 4) and `promotionViewSchema.entries[].status` (Task 6) both use. `WriteOrigin` (Task 4) and `VersionOrigin` (Task 1) are the same four fields, one as the writer is told them and one as the row stores them. `PromotionRateLimitGuard` is built in Task 3 and used by every route on the controller, promote and the listing included.

**Known gaps a reviewer should hold this plan to.** Task 5 Step 4 names two shapes for the publish callbacks and asks the implementer to take whichever the code makes true — that is a decision, not a placeholder, and the commit body is where it is recorded. Tasks 9–11 describe their components by their behaviour and their copy rather than quoting the JSX: the copy is quoted verbatim, the tests that pin it are written out, and the components are ordinary compositions of `ConfirmDialog`, `EmptyState`, `ErrorState`, `Banner`, `Sheet` and the table primitives the dashboard already has — an implementer following the tests cannot build a different screen.
