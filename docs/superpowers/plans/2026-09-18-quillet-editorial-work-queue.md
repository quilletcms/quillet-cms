# Quillet Editorial Work Queue and Translation Freshness — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An editor finds unfinished work — unpublished changes, missing or partial translations, translations whose source moved on — from the content index without opening every entry, and records which source version a translation was reviewed against.

**Architecture:** Deliverable 3 of `docs/reviews/2026-09-17-cms-next-iteration.md`. Freshness is a `review` record on the translation's `Document` row (`{ sourceLocale, sourceVersion, version, reviewedBy, reviewedAt }`), written by a new `POST …/translations/{key}/review?locale=` that verifies both expected version numbers inside a transaction. A translation *needs review* when it has no record, its source's current version is not the reviewed one, its own current version is not the reviewed one, or the project's default locale is no longer the reviewed source locale. `TranslationStatus` gains that verdict. The queue is a new read route `GET …/envs/{env}/work-queue?view=` that scans keys in order in bounded batches (the existing per-key completeness computation, batched: one `documents` query, one versions `$in`, one `defaultLocaleBodies`, one folder-settings read, cached shared paths per schema), filters server-side and returns matches with a keyset cursor — batched computation rather than stored summaries, so there are no refresh triggers to get wrong. The dashboard's content index gains a View control (All content, Unpublished changes, Missing translations, Partial translations, Needs review), locale and content-type filters in the URL, a queue-backed table for the four views with "Show more" paging, and a remembered index address the editor links back to. The editor's Translations panel explains why review is needed, links to the source, and offers Mark reviewed.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, Jest 30 + supertest; React 19, TanStack Query/Router, Vitest + Testing Library + MSW.

**Spec:** `docs/reviews/2026-09-17-cms-next-iteration.md` §3 "Editorial work queue and translation freshness" (lines 241–328).

## Design decisions settled here

1. **Which source changes mark a translation for review:** any change to the source's *content* — the source's current version number differs from the reviewed one. Metadata-only saves append no version, so they do not flag. A restore of an older source version does (it is a new version number) — conservative, and said so on screen ("the source changed"). Field-level relevance is deferred.
2. **Completeness and freshness are separate facts.** `state` (source/missing/partial/translated) is unchanged; `review` is a second field. A translated entry can need review; a partial one can be reviewed.
3. **Drafts, labelled.** Source tracking uses current (draft) versions, like the completeness API. Every screen that shows it says "measured on drafts".
4. **Who marks reviewed:** the editor role with `content:write`, the same as a save. Concurrent source edits: the review carries both expected version numbers and is refused with 409 `conflict` when either moved; the panel then offers a refresh.
5. **Source deletion, restoration, default-locale change:** a soft-deleted source (`deletedAt` set, or no row) → `review.reason = 'source-removed'`; when it is restored, its version number is whatever it is and the rule in (1) answers; a default-locale change → `reason = 'source-locale-changed'` because the record names the locale it reviewed against.
6. **Batched computation, no stored summaries.** One queue request scans at most `SCAN_LIMIT = 500` keys and returns at most `limit` (≤ 200, default 100) matches; the cursor is the last key *scanned*, so a client keeps paging until `nextCursor` is null. Cost per request is bounded at six queries plus in-memory merges. This is the choice the review asked to be made on representative data: the largest project in use today is well under 500 keys, one request; a 10 000-key project would take 20 requests to drain a view, which is acceptable and is the trigger, if it ever bites, for stored summaries with the refresh triggers the review lists.
7. **Filters:** `prefix` (the existing folder parameter), `locale`, and `schema` (content type = effective schema name — the queue's "content type" is the component, not the dashboard's page/document/instance kind). All in the URL. "All content" keeps the existing client-side listing untouched.
8. **Return restores the list:** the index remembers its last address (search params) per project and environment in `sessionStorage`; the editor's breadcrumb "Content" link and a "Back to list" link use it. `sessionStorage`, not `localStorage`: the memory is for this tab's trip out and back, and it dies with the tab.

## Global Constraints

- **Branch:** `feat/cms-next-iteration`. Never push; the user merges.
- **No new dependency.**
- **Environment:** `source ~/.nvm/nvm.sh && nvm use 26` in every shell. `node_modules` is installed. Mongo (27017), Redis (6381) and MinIO (9002) are running from the main checkout; **never** run `docker compose up/down` here.
- **API tests:** `npm test -w apps/api`; never two Jest runs at once. Single file: `npm test -w apps/api -- test/translations.e2e-spec.ts`.
- **Dashboard tests** under `apps/dashboard/test/`; single file: `npm test -w apps/dashboard -- test/content/index.test.tsx`.
- **Playwright must NOT be run from this worktree.**
- **Suites before each commit that touches code:** the changed package's tests; `npm run lint` and `npm run build` at the end of each task.
- `npm run openapi && npm run api:types` after any view/route change; commit `openapi.json` and `apps/dashboard/src/api/schema.d.ts`; `npm test -w apps/api -- test/openapi.spec.ts` must pass.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`. Short docblocks that say *why*.
- **Commits:** conventional prefix, imperative subject, a body that says why, ending with `Co-Authored-By: <model> <noreply@anthropic.com>` (the model actually writing the commit).
- **Never weaken an existing assertion.**
- **Vocabulary on screen:** "translation", "source", "reviewed", "needs review", "unpublished changes", "missing", "partial", "measured on drafts". Not "freshness", "revision", "hash", "queue" (the screen says "View").

---

## File Structure

```
apps/api/src/documents/
  schemas/document.schema.ts            + review: TranslationReview | null
  translations.service.ts               review verdict per locale; review(); batched translationsFor()
  translations-review.ts                NEW. reviewVerdict() — pure
  work-queue.service.ts                 NEW. WorkQueueService.page()
  documents.controller.ts               + POST translations/*key/review; + GET work-queue
  documents.module.ts                   + WorkQueueService
  views.ts, views.schema.ts             TranslationStatus.review; ReviewStatus; WorkQueueItem; WorkQueuePage
apps/api/src/openapi/components.ts      + ReviewStatus, WorkQueueItem, WorkQueuePage
apps/api/test/
  translations-review.spec.ts           NEW. reviewVerdict() cases
  translations.e2e-spec.ts              review route + verdicts
  work-queue.e2e-spec.ts                NEW
openapi.json, apps/dashboard/src/api/schema.d.ts   regenerated

apps/dashboard/src/
  api/keys.ts                           + qk.workQueue
  api/hooks/translations.ts             + useMarkReviewed
  api/hooks/work-queue.ts               NEW. workQueueQuery, useWorkQueue
  components/editor/translations-panel.tsx   review verdict, explanation, source link, Mark reviewed, refresh
  components/editor/document-editor.tsx      passes dirty/saved state to the panel
  lib/index-address.ts                  NEW. remember/recall the index search per project+env
  routes/_app/p.$project/content/index.tsx   view/locale/schema params; QueueIndex for the four views
  routes/_app/p.$project/content.tsx         breadcrumb "Content" recalls the index address
  routes/_app/p.$project/content.$.tsx       "Back to list"
  components/content/view-select.tsx    NEW. the View control
  components/content/queue-table.tsx    NEW. rows for the four views
apps/dashboard/test/
  editor/translations-panel.test.tsx
  content/index.test.tsx, content/queue-table.test.tsx, content/index-address.test.ts
  routes/document.test.tsx (back link)
  msw/handlers.ts (review route, work-queue route), msw/state.ts (review on seeded rows), msw/fixtures.ts

README.md, docs/feature-status.md, docs/superpowers/specs/2026-09-14-quillet-content-index-design.md (dated amendment)
```

---

## Part A — API

### Task 1: The review record, its verdict, and `POST …/translations/{key}/review`

**Files:**
- Modify: `apps/api/src/documents/schemas/document.schema.ts` (after `publishedRefs`)
- Create: `apps/api/src/documents/translations-review.ts`
- Modify: `apps/api/src/documents/translations.service.ts` (verdict per locale; `review()`)
- Modify: `apps/api/src/documents/documents.controller.ts` (the route, beside `translations` at 463-486)
- Modify: `apps/api/src/documents/views.ts:416-431`, `views.schema.ts:186-213`; `apps/api/src/openapi/components.ts`
- Test: `apps/api/test/translations-review.spec.ts`, `apps/api/test/translations.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Produces:
  ```ts
  // document.schema.ts
  export type TranslationReview = { sourceLocale: string; sourceVersion: number; version: number; reviewedBy: string; reviewedAt: Date }
  // views.ts
  export const REVIEW_REASONS = ['never', 'source-changed', 'translation-changed', 'source-removed', 'source-locale-changed'] as const
  export type ReviewStatus = {
    needed: boolean
    reason: (typeof REVIEW_REASONS)[number] | null   // null when not needed
    reviewedSourceVersion: number | null
    reviewedVersion: number | null
    reviewedBy: string | null
    reviewedAt: Date | null
    sourceVersion: number | null                      // the source's current version, for "v3 → v5"
  }
  export type TranslationStatus = { ...existing; review: ReviewStatus | null }  // null for the source locale and for a missing row
  // translations-review.ts
  export function reviewVerdict(input: { review: TranslationReview | null; defaultLocale: string; sourceVersion: number | null; sourceLive: boolean; version: number | null }): ReviewStatus
  // route
  POST /api/v1/projects/{project}/envs/{env}/translations/{key}/review?locale=  body { sourceVersion: number; version: number }  → 200 TranslationsView
  ```

- [ ] **Step 1: Failing unit tests for the verdict**

`apps/api/test/translations-review.spec.ts`:

```ts
import { reviewVerdict } from '../src/documents/translations-review'

const reviewed = { sourceLocale: 'en-US', sourceVersion: 3, version: 2, reviewedBy: 'user:u1', reviewedAt: new Date('2026-09-18T10:00:00Z') }
const base = { defaultLocale: 'en-US', sourceVersion: 3, sourceLive: true, version: 2 }

describe('reviewVerdict', () => {
  it('needs review when nothing was ever reviewed', () => {
    expect(reviewVerdict({ ...base, review: null })).toMatchObject({ needed: true, reason: 'never', reviewedSourceVersion: null, sourceVersion: 3 })
  })
  it('is reviewed when both versions are the ones reviewed', () => {
    expect(reviewVerdict({ ...base, review: reviewed })).toMatchObject({ needed: false, reason: null, reviewedSourceVersion: 3, reviewedVersion: 2, reviewedBy: 'user:u1' })
  })
  it('needs review when the source moved on', () => {
    expect(reviewVerdict({ ...base, review: reviewed, sourceVersion: 5 })).toMatchObject({ needed: true, reason: 'source-changed', sourceVersion: 5 })
  })
  it('needs review when the translation itself was edited since', () => {
    expect(reviewVerdict({ ...base, review: reviewed, version: 3 })).toMatchObject({ needed: true, reason: 'translation-changed' })
  })
  it('names the source first when both moved', () => {
    expect(reviewVerdict({ ...base, review: reviewed, sourceVersion: 4, version: 3 }).reason).toBe('source-changed')
  })
  it('needs review when the source is gone', () => {
    expect(reviewVerdict({ ...base, review: reviewed, sourceLive: false, sourceVersion: null }).reason).toBe('source-removed')
  })
  it('needs review when the default locale is no longer the one reviewed against', () => {
    expect(reviewVerdict({ ...base, review: reviewed, defaultLocale: 'fr-FR' }).reason).toBe('source-locale-changed')
  })
})
```

Precedence: `source-removed` > `source-locale-changed` > `source-changed` > `translation-changed` > `never`-when-null.

- [ ] **Step 2: Implement `reviewVerdict`**

```ts
/**
 * Whether a translation still reflects the source it was reviewed against.
 *
 * A review names two version numbers — the source's and the translation's —
 * and either moving on is a reason to look again. Version numbers rather
 * than content hashes: a version is appended only when content changes, so a
 * metadata save cannot flag a review, and a number reads on screen as
 * "reviewed against v3; the source is v5 now" where a hash would not.
 */
export function reviewVerdict(input): ReviewStatus { ... }
```

- [ ] **Step 3: Failing e2e tests**

In `apps/api/test/translations.e2e-spec.ts` (fixture: `en-US`, `de-DE`, `fr-FR`; `translations(it, key)` GET helper). Add a `review(it, key, locale, body, auth?)` POST helper beside it. Then a `describe('reviewing a translation')`:

```ts
it('is never reviewed to begin with', async () => {
  ...put pages/about en-US v1 and de-DE v1 (schema: 'page' on en-US)...
  const res = await translations(it, 'pages/about').expect(200)
  const de = res.body.locales.find((l) => l.locale === 'de-DE')
  expect(de.review).toMatchObject({ needed: true, reason: 'never', sourceVersion: 1, reviewedSourceVersion: null })
  expect(res.body.locales.find((l) => l.locale === 'en-US').review).toBeNull()
  expect(res.body.locales.find((l) => l.locale === 'fr-FR').review).toBeNull()
})

it('records the versions actually reviewed, and who', async () => {
  ...
  const res = await review(it, 'pages/about', 'de-DE', { sourceVersion: 1, version: 1 }).expect(200)
  const de = res.body.locales.find((l) => l.locale === 'de-DE')
  expect(de.review).toMatchObject({ needed: false, reason: null, reviewedSourceVersion: 1, reviewedVersion: 1, reviewedBy: expect.stringMatching(/^user:/) })
  expect(typeof de.review.reviewedAt).toBe('string')
})

it('needs review again when the source changes, saying so, and not when only its title does', async () => {
  ...review at (1,1); put en-US with title only (same content) → still reviewed; put en-US with new content → v2...
  expect(de.review).toMatchObject({ needed: true, reason: 'source-changed', reviewedSourceVersion: 1, sourceVersion: 2 })
})

it('needs review again when the translation is edited after the review', ...)   // reason 'translation-changed'

it('refuses a review whose expected versions are stale, writing nothing', async () => {
  ...source at v2, review claims sourceVersion 1...
  const res = await review(it, 'pages/about', 'de-DE', { sourceVersion: 1, version: 1 }).expect(409)
  expect(res.body).toEqual({ error: 'conflict', message: 'The source changed while you were reviewing. Refresh and look again.' })
  ...GET → review still { reason: 'never' }...
})

it('refuses to review the source locale', async () => {
  const res = await review(it, 'pages/about', 'en-US', { sourceVersion: 1, version: 1 }).expect(422)
  expect(res.body.fields).toEqual({ locale: 'The source locale is not reviewed; translations are.' })
})

it('refuses a locale with no translation to review', ...)   // 404 NO_SUCH_DOCUMENT

it('reports a removed source', async () => { ...delete en-US... reason 'source-removed' })

it('needs the editor role', async () => { ...viewer membership → 403... })   // copy the documents.e2e-spec.ts viewer pattern at 1121-1133

it('does not publish anything', async () => { ...after review, publishedVersion still null in both locales... })
```

The 409 message when the *translation* moved: `'This translation changed while you were reviewing. Refresh and look again.'`; when both moved, the source sentence.

- [ ] **Step 4: Schema, service, route**

`document.schema.ts`: a `TranslationReview` class with `@Prop`s (`sourceLocale`, `sourceVersion`, `version`, `reviewedBy`, `reviewedAt`), `_id: false`, and on `Document`: `@Prop({ type: TranslationReviewSchema, default: null }) review!: TranslationReview | null` with a docblock: *only on a translation's row; the source locale's is always null; scoped to the row, so per environment.*

`translations.service.ts`: `translations()` already has `rows` with version numbers; add `review: 1` to the `select`, compute `sourceVersion` from the default-locale row (`numberOf(sourceRow.currentVersionId)`, `sourceLive = sourceRow !== undefined` — the `rows` query filters `deletedAt: null`, so a deleted source is simply absent), and for each non-default locale with a row set `review: reviewVerdict({...})`; `review: null` for the source locale and for `missing`.

`review(ctx, key, locale, input: { sourceVersion; version })`:
- `parseRequestKey`; `resolveLocale` (422 for an unknown locale, as elsewhere); `locale === defaultLocale` → `FieldValidationException({ locale: SOURCE_NOT_REVIEWED }, COULD_NOT_REVIEW)`.
- Transaction (copy `writeOnce`'s shape from `documents.service.ts:2197`: `startSession`, `withTransaction`, `endSession`): read the translation row (`deletedAt: null`; missing → 404 `NO_SUCH_DOCUMENT`) and the source row (default locale, `deletedAt: null`) with `.session(session)`; read both current versions' `number`; compare with `input`; mismatch → `WriteConflictException(SOURCE_MOVED | TRANSLATION_MOVED)`; else `updateOne({ _id }, { review: { sourceLocale: defaultLocale, sourceVersion, version, reviewedBy: actorRef(ctx.actor), reviewedAt: new Date() } }, { session })`.
- Return `this.translations(ctx, key)`.
- A source that is absent/deleted: the review is refused with 409 and the source sentence (there is nothing to review against). Test it.

Controller: `@Post('translations/*key/review')`, `@HttpCode(200)`, `@RequireRole('editor')`, `@RequireScope('content:write')`, `@ApiRoute({ id: 'documents.review', summary: 'Record that a translation was reviewed against its source', query: localeQuerySchema, body: reviewBodySchema, status: 200, response: view('TranslationsView'), errors: ['forbidden', 'notFound', 'conflict', 'validation'] })`. Body schema `z.strictObject({ sourceVersion: z.number().int().positive(), version: z.number().int().positive() })` with zod 4 message arguments in the file's style. Check that a `POST` with a `*key` splat plus a trailing literal segment routes correctly in Express 5 — write the route as `translations/*key/review` and prove it with the e2e; if Express 5's splat swallows `/review`, use `translation-reviews/*key` instead and say so.

Views: `reviewStatusSchema`, `TranslationStatus.review`, register `ReviewStatus` in `RESPONSE_VIEWS`. `views.schema.ts` imports `REVIEW_REASONS` from `views.ts` or from `translations-review.ts` — whichever avoids a cycle (the file already imports `TRANSLATION_STATES` from the service).

- [ ] **Step 5: Run, regenerate, lint, commit**

```bash
npm test -w apps/api -- test/translations-review.spec.ts test/translations.e2e-spec.ts && npm run openapi && npm run api:types && npm test -w apps/api && npm run lint
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(translations): record which source version a translation was reviewed against

Completeness says what a translation still inherits; it says nothing
about whether the source moved on since somebody last looked. A
review now names the source and translation versions it was made
against, verified in one transaction so a save landing in between
refuses it, and the translations view says whether a review is
needed and why.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 2: `GET …/work-queue` — bounded, server-side, keyset

**Files:**
- Create: `apps/api/src/documents/work-queue.service.ts`
- Modify: `apps/api/src/documents/translations.service.ts` (extract `statesFor(ctx, keys, rows, …)` so one key and a batch share it)
- Modify: `apps/api/src/documents/documents.controller.ts` (the route), `documents.module.ts`
- Modify: `apps/api/src/documents/views.ts`, `views.schema.ts`; `apps/api/src/openapi/components.ts`
- Test: `apps/api/test/work-queue.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Produces:
  ```ts
  export const WORK_QUEUE_VIEWS = ['unpublished', 'missing', 'partial', 'needs-review'] as const
  export type WorkQueueItem = {
    key: string
    locale: string            // the row's locale; for 'missing', the locale that is missing
    title: string | null      // from the row, or for 'missing' from the default-locale row
    type: string
    effectiveSchema: string | null
    version: number | null
    publishedVersion: number | null
    updatedAt: Date | null    // null for 'missing'
    state: TranslationState   // 'missing' | 'partial' | 'translated' | 'source'
    fallbacks: string[]
    review: ReviewStatus | null
  }
  export type WorkQueuePage = { view: WorkQueueView; items: WorkQueueItem[]; nextCursor: string | null; scanned: number }
  GET …/envs/{env}/work-queue?view=&prefix=&locale=&schema=&limit=&cursor=
  ```
  `SCAN_LIMIT = 500` keys per request; `limit` 1..200, default 100.

- [ ] **Step 1: Failing e2e**

`apps/api/test/work-queue.e2e-spec.ts`, fixture like `translations.e2e-spec.ts` (three locales, a published `page` schema whose `sku` is `translatable: false`). Helper `queue(it, params: Record<string, string>)`. Seed:

- `pages/a` en-US v1 published, de-DE full translation (reviewed at (1,1)), fr-FR missing
- `pages/b` en-US v2 with v1 published (unpublished changes), de-DE partial (omits `body`), fr-FR translated but never reviewed
- `pages/c` en-US v1 never published; no translations
- `notes/x` md, en-US only, published

```ts
it('lists rows with unpublished changes, in key order, with the numbers', async () => {
  const res = await queue(it, { view: 'unpublished' }).expect(200)
  expect(res.body.items.map((i) => [i.key, i.locale, i.version, i.publishedVersion])).toEqual([
    ['pages/a', 'de-DE', 1, null], ['pages/b', 'en-US', 2, 1], ['pages/b', 'de-DE', 1, null], ['pages/b', 'fr-FR', 1, null], ['pages/c', 'en-US', 1, null],
  ])
  expect(res.body.nextCursor).toBeNull()
})
it('lists the locales each key is missing', async () => {
  const res = await queue(it, { view: 'missing' }).expect(200)
  expect(res.body.items.map((i) => [i.key, i.locale, i.title])).toEqual([
    ['notes/x', 'de-DE', 'X'], ['notes/x', 'fr-FR', 'X'], ['pages/a', 'fr-FR', 'A'], ['pages/c', 'de-DE', 'C'], ['pages/c', 'fr-FR', 'C'],
  ])
})
it('narrows a missing view to one locale', ...)      // locale=fr-FR → notes/x, pages/a, pages/c
it('lists partial translations with what they inherit, shared fields left out', async () => {
  const res = await queue(it, { view: 'partial' }).expect(200)
  expect(res.body.items).toEqual([expect.objectContaining({ key: 'pages/b', locale: 'de-DE', state: 'partial', fallbacks: ['body'] })])
})
it('lists translations needing review with the reason', async () => {
  const res = await queue(it, { view: 'needs-review' }).expect(200)
  expect(res.body.items.map((i) => [i.key, i.locale, i.review.reason])).toEqual([
    ['pages/b', 'de-DE', 'never'], ['pages/b', 'fr-FR', 'never'],
  ])
  // Then change pages/a's source: its de-DE joins with 'source-changed'.
})
it('narrows by folder and by content type', ...)     // prefix=pages/ ; schema=page
it('pages by keys scanned, not by matches, so a sparse view still ends', async () => {
  ...seed 12 keys under bulk/ all published and complete except the last; limit=1 view=unpublished...
  // First page: at most one match; nextCursor set while keys remain; following it ends with nextCursor null.
})
it('refuses an unknown view, locale or limit', ...)  // 422 with field names
it('needs content:read', ...)
```

Read `translations.e2e-spec.ts:51-80` for how a partial translation and a shared field are set up, and reuse it.

- [ ] **Step 2: Extract the batched computation**

In `translations.service.ts`, split `translations()` into `rowsFor(ctx, keys)` (one `documents.find({ key: { $in } })` selecting `key, locale, type, title, currentVersionId, publishedVersionId, review, updatedAt`), `versionsFor(rows)` (one `$in`), and `statesFor(ctx, keys, rows, versions, bases, sharedByKey)` returning `Map<key, TranslationStatus[]>`. `sharedPathsFor` becomes `sharedPathsForKeys(ctx, keys, bases)`: one `effectiveSettingsFor` for all keys, then `schemas.sharedPaths` per *distinct* schema name (use `newSchemaBatchCache()` from `schemas.service.ts` so a schema is resolved once per request). `translations(ctx, key)` is then the one-key case of the same code, so the two cannot disagree.

- [ ] **Step 3: The service**

`work-queue.service.ts`:

```ts
export const SCAN_LIMIT = 500
export const QUEUE_MAX_LIMIT = 200
export const QUEUE_DEFAULT_LIMIT = 100

/**
 * Unfinished work, found by scanning keys in order and asking each one the
 * question the Translations panel asks — batched, so a page costs six
 * queries rather than five per key. Batched rather than stored: a summary
 * kept on the row would need refreshing on every source save, translation
 * save, schema change, locale change, deletion and restoration, and one
 * missed trigger is a queue that lies. The cursor is the last key *scanned*,
 * so a view with few matches still ends.
 */
@Injectable()
export class WorkQueueService {
  async page(ctx, query: { view; prefix?; locale?; schema?; limit; cursor? }): Promise<WorkQueuePage>
}
```

Algorithm:
1. Validate `view`, `locale` (must be a project locale), `prefix` (`parsePrefix`), `cursor` (a key; reuse `encodeCursor`/`decodeCursor` from `inputs.ts` with `locale: ''` or add a key-only variant), `limit`.
2. `distinct keys` in order after the cursor: `documents.find({ projectId, envId, deletedAt: null, key: { $not: INDEX_KEY, ...prefix range, $gt: cursorKey } }).sort({ key: 1 }).select({ key: 1 })` — Mongo has no distinct-with-limit, so read rows sorted by key and stop when `SCAN_LIMIT` distinct keys are collected (a key has at most `locales.length` rows; read `SCAN_LIMIT * locales.length` rows at most, `.limit()` that).
3. For `unpublished`, skip the merge: filter rows where `currentVersionId !== null && !currentVersionId.equals(publishedVersionId)` (in memory over the scanned rows — bounded by the scan). Still read version numbers for the items.
4. For the three translation views: `statesFor` over the scanned keys; emit `missing` states (locale filter applies), `partial` states, or states whose `review?.needed`.
5. `schema` filter: `effectiveSchema` per key from `effectiveSchemaOf` (the same call `statesFor`'s shared-path step makes; keep the result).
6. Stop collecting items at `limit`; `nextCursor` = the last *scanned* key when more keys remain (either the scan hit `SCAN_LIMIT` or items hit `limit` before the scan ended — in the latter case the cursor is the key of the last emitted item so nothing is skipped).
7. `scanned` = distinct keys scanned.

Items for `missing` take `title` from the default-locale row (or the first row seen), `type` from it, `version`/`publishedVersion`/`updatedAt` null.

Controller: `@Get('work-queue')`, viewer + `content:read`, `id: 'documents.workQueue'`, query schema in the file's style. Module: provider.

- [ ] **Step 4: Run, regenerate, lint, commit**

```bash
npm test -w apps/api -- test/work-queue.e2e-spec.ts test/translations.e2e-spec.ts && npm run openapi && npm run api:types && npm test -w apps/api && npm run lint
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(documents): a work-queue route that finds unfinished work server-side

Unpublished changes, missing and partial translations, and
translations needing review, one view at a time, over keys scanned in
order in bounded batches: the per-key completeness computation, done
for a batch, so a page costs six queries. The cursor is the last key
scanned, so a sparse view still ends, and nothing is filtered on a
client-side page.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part B — Dashboard

### Task 3: The Translations panel explains, links, and marks reviewed

**Files:**
- Modify: `apps/dashboard/src/api/hooks/translations.ts` (`useMarkReviewed`)
- Modify: `apps/dashboard/src/components/editor/translations-panel.tsx`
- Modify: `apps/dashboard/src/components/editor/document-editor.tsx:630-632` (pass `dirty`, `defaultLocale`, `documentVersion`)
- Modify: `apps/dashboard/test/msw/handlers.ts:1224-1266` (translations: `review`), + the review route; `state.ts` (`review` on `DocumentView` seeds — the MSW `DocumentView` needs a place to hold it: keep a `state.reviews: Map<DocumentId, TranslationReview>`)
- Test: `apps/dashboard/test/editor/translations-panel.test.tsx`

**Interfaces:**
- Consumes: `TranslationStatus.review` (Task 1); `POST translations/{key}/review`.
- Produces: `TranslationsPanel` props gain `defaultLocale: string`, `dirty: boolean`, `version: number | null` (the open document's saved version); `useMarkReviewed(slug, env)` mutation `{ key, locale, sourceVersion, version }` → invalidates `qk.translations` and `['work-queue', slug, env]`.

- [ ] **Step 1: Failing tests**

In `translations-panel.test.tsx` (helpers `pageIs`, `documentHolds`, `openPanel`):

```ts
it('says why the open translation needs review, with the source versions, and links to the source', async () => {
  ...seed landing/hero de-DE with a review at source v1, then bump the en-US source to v2...
  const panel = await openPanel('/p/acme/content/landing/hero?locale=de-DE')
  expect(panel).toHaveTextContent('Needs review: the source changed since this translation was reviewed (reviewed against v1; the source is v2 now).')
  const link = within(panel).getByRole('link', { name: 'Open the source' })
  expect(link).toHaveAttribute('href', expect.stringContaining('locale=en-US'))
  expect(link).toHaveAttribute('target', '_blank')
  expect(panel).toHaveTextContent('Measured on drafts.')
})

it('marks the translation reviewed against what is on screen', async () => {
  ...never reviewed...
  await userEvent.click(within(panel).getByRole('button', { name: 'Mark reviewed' }))
  await waitFor(() => expect(panel).toHaveTextContent('Reviewed against source v1'))
  // and the request carried both versions — record it as document.test.tsx's recordIfMatch does
})

it('asks to save first', async () => {
  ...retype in the editor so the draft is dirty...
  const button = within(panel).getByRole('button', { name: 'Mark reviewed' })
  expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(button).toHaveAccessibleDescription('Save your changes first.')
})

it('offers a refresh when the source changed during the review', async () => {
  ...server answers 409 conflict once...
  await userEvent.click(within(panel).getByRole('button', { name: 'Mark reviewed' }))
  expect(await within(panel).findByRole('alert')).toHaveTextContent('The source changed while you were reviewing.')
  await userEvent.click(within(panel).getByRole('button', { name: 'Refresh' }))
  ...panel re-reads; still Needs review...
})

it('shows the other locales’ review state as a word beside completeness', ...)   // "Translated · Needs review"
it('shows nothing about review for the source locale', ...)
```

- [ ] **Step 2: Implement**

Hook:

```ts
export function useMarkReviewed(slug: string, env: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ key, locale, sourceVersion, version }) =>
      (await api.POST(REVIEW, { params: { path: { project: slug, env, key }, query: { locale } }, body: { sourceVersion, version } })).data!,
    onSuccess: (view, { key }) => {
      queryClient.setQueryData(qk.translations(slug, env, key), view)
      void queryClient.invalidateQueries({ queryKey: ['work-queue', slug, env] })
    },
  })
}
```

Panel: for each row, the completeness badge as today plus, when `row.review` is not null, a second badge `Needs review` / `Reviewed`. Under the list, a block for the *open* locale when `row.review !== null`:

- Sentence by reason: `never` → `Not yet reviewed against the source.`; `source-changed` → `Needs review: the source changed since this translation was reviewed (reviewed against v${reviewedSourceVersion}; the source is v${sourceVersion} now).`; `translation-changed` → `Needs review: this translation was edited after it was reviewed.`; `source-removed` → `Needs review: the source was removed.`; `source-locale-changed` → `Needs review: the project’s source locale changed.`; not needed → `Reviewed against source v${reviewedSourceVersion} on ${date}.`
- `Measured on drafts.` in muted text.
- `Open the source` — `<Link to="." search={(p) => ({ ...p, locale: defaultLocale })} target="_blank" rel="noopener">`.
- `Mark reviewed` — `aria-disabled` (not `disabled`, like the Publish button) with `aria-describedby` a hint `Save your changes first.` when `dirty`; hidden when not needed; on click `markReviewed.mutate({ key, locale, sourceVersion: row.review.sourceVersion, version })`. Note the version sent is the *open document's* saved version (`version` prop), which the row also carries as `row.version` — use the row's, it comes from the same read.
- On a 409 (`isApiError(error) && error.code === 'conflict'`): `<Banner tone="error">` with the message and a `Refresh` button → `query.refetch()` + `markReviewed.reset()`.

`document-editor.tsx`: pass `defaultLocale={defaultLocale}`, `dirty={dirty}`, `version={doc.version}`.

MSW: `GET translations/*` adds `review` per locale using `state.reviews` and the same verdict rules (a small local `verdict()`); `POST translations/*/review` mirrors the API (editor role, 422 for the source locale, 404, 409 on mismatch, writes `state.reviews`).

- [ ] **Step 3: Run, lint, build, commit**

```bash
npm test -w apps/dashboard && npm run lint && npm run build
git add apps/dashboard
git commit -m "feat(dashboard): say why a translation needs review, and mark it reviewed

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 4: The content index gets views and filters

**Files:**
- Create: `apps/dashboard/src/api/hooks/work-queue.ts`, `apps/dashboard/src/components/content/view-select.tsx`, `apps/dashboard/src/components/content/queue-table.tsx`
- Modify: `apps/dashboard/src/api/keys.ts` (`workQueue: (slug, env, params) => ['work-queue', slug, env, params]`)
- Modify: `apps/dashboard/src/routes/_app/p.$project/content/index.tsx` (search schema; `ContentIndex` branches on `view`)
- Modify: `apps/dashboard/test/msw/handlers.ts` (work-queue route over `state.documents` + `state.reviews`), `fixtures.ts` (`fx.workQueueItem`)
- Test: `apps/dashboard/test/content/index.test.tsx`, `apps/dashboard/test/content/queue-table.test.tsx`

**Interfaces:**
- Consumes: `GET work-queue` (Task 2).
- Produces: URL params `view` (`unpublished | missing | partial | needs-review`, absent = All content), `locale`, `schema`. `useWorkQueue(slug, env, { view, prefix, locale, schema })` — an infinite query paged by "Show more" (not drained).

- [ ] **Step 1: Failing tests**

`index.test.tsx`:

```ts
it('offers the views and writes the choice to the address', async () => {
  const { router } = await renderRoute(path)
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'View' }), 'Unpublished changes')   // or click, per the control used
  await waitFor(() => expect(router.state.location.search).toEqual(expect.objectContaining({ view: 'unpublished' })))
})
it('lists unpublished changes with version and live version', async () => {
  await renderRoute(`${path}?view=unpublished`)
  const row = await screen.findByRole('row', { name: /docs\/intro/ })   // seeded: v2 over published v1
  expect(row).toHaveTextContent('v2')
  expect(row).toHaveTextContent('Live v1')
})
it('lists missing translations one locale per row, opening straight to that locale', async () => {
  await renderRoute(`${path}?view=missing`)
  const row = await screen.findByRole('row', { name: /docs\/intro.*de-DE/ })
  expect(within(row).getByRole('link')).toHaveAttribute('href', expect.stringContaining('locale=de-DE'))
})
it('narrows a view by locale and content type from the address', async () => {
  await renderRoute(`${path}?view=missing&locale=de-DE&schema=page`)
  ...only rows for de-DE with effectiveSchema page...
})
it('shows completeness, review and publication as separate facts', async () => {
  await renderRoute(`${path}?view=needs-review`)
  const row = await screen.findByRole('row', { name: /landing\/hero.*de-DE/ })
  expect(row).toHaveTextContent('Translated')
  expect(row).toHaveTextContent('Needs review')
  expect(row).toHaveTextContent('Unpublished changes')   // seeded hero de-DE has no publishedVersion
})
it('pages with Show more rather than draining', async () => { ...MSW answers nextCursor once; one request until the button is pressed... })
it('says the views are measured on drafts', ...)
it('keeps the search box and Type for All content only', ...)
```

`queue-table.test.tsx`: columns per view, the "Missing: de-DE" title where relevant, keyboard focus on links.

- [ ] **Step 2: Implement**

Search schema in `index.tsx` gains `view: z.enum(WORK_QUEUE_VIEWS).optional()`, `locale: z.string().optional()`, `schema: z.string().optional()`. `ContentIndex` renders `ViewSelect` (a `Select` labelled "View" with the five options, the first "All content") and, when `view` is set, `QueueIndex` instead of the existing table: locale `Select` (project locales, "Any"), content-type `Select` (schema names from `useSchemas`, "Any"), the `QueueTable`, `Show more` when `hasNextPage`, states (loading/error/empty: `Nothing needs doing here.` with the filters named, mirroring `describeFilter`). Caption: `${items.length} shown, measured on drafts.`

`QueueTable` columns: Title, Key, Locale, Status (a `Badge` per fact: `Missing` / `Partial (N inherited)` / `Translated`; `Needs review` / `Reviewed`; `Unpublished changes` / `Live vN` / `Draft`), Updated. Row link: `documentPath(slug, key)` with `search={(current) => ({ ...current, env: urlEnv, locale: item.locale, prefix: folderOf(item.key) })}` — for `missing` this opens the not-translated screen for that locale, which is where the work is.

Hook:

```ts
export const workQueueQuery = (slug, env, params: { view; prefix?; locale?; schema? }) =>
  infiniteQueryOptions({
    queryKey: qk.workQueue(slug, env, params),
    queryFn: async ({ pageParam }) => (await api.GET(QUEUE, { params: { path: { project: slug, env }, query: { ...params, ...(pageParam ? { cursor: pageParam } : {}) } } })).data!,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
```

Invalidate `['work-queue', slug, env]` in `invalidateDocument` (`hooks/documents.ts:255-268`) and in `usePublishing`'s `onSuccess`.

MSW: `GET work-queue` over `state.documents`/`state.versions`/`state.reviews` with the same rules; honour `limit`/`cursor` so the paging test can drive it.

- [ ] **Step 3: Run, lint, build, commit**

```bash
npm test -w apps/dashboard && npm run lint && npm run build
git add apps/dashboard
git commit -m "feat(dashboard): views over unfinished work in the content index

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 5: Returning restores the list; docs

**Files:**
- Create: `apps/dashboard/src/lib/index-address.ts`
- Modify: `apps/dashboard/src/routes/_app/p.$project/content/index.tsx` (remember on every search change), `content.tsx` (breadcrumb "Content" recalls), `content.$.tsx` (a `Back to list` link above the editor when there is a remembered address)
- Test: `apps/dashboard/test/content/index-address.test.ts`, `apps/dashboard/test/routes/document.test.tsx`
- Modify: `README.md`, `docs/feature-status.md`, `docs/superpowers/specs/2026-09-14-quillet-content-index-design.md` (a dated note under §5.4 and §6 that views/filters and the work-queue route supersede "No API change")

- [ ] **Step 1: Failing tests**

```ts
// index-address.test.ts
it('remembers the last index search per project and environment, in this tab only', () => {
  rememberIndexAddress('acme', 'main', { view: 'missing', locale: 'de-DE' })
  expect(recallIndexAddress('acme', 'main')).toEqual({ view: 'missing', locale: 'de-DE' })
  expect(recallIndexAddress('acme', 'staging')).toBeNull()
})
it('survives a storage that throws', () => { ...stub sessionStorage.setItem to throw; no error, recall is null... })

// document.test.tsx
it('offers a way back to the list it came from', async () => {
  rememberIndexAddress('acme', 'main', { view: 'unpublished', sort: 'key', dir: 'asc' })
  await renderRoute(HERO)
  const back = screen.getByRole('link', { name: 'Back to list' })
  expect(back).toHaveAttribute('href', '/p/acme/content?view=unpublished&sort=key&dir=asc')   // env omitted when default — check how other links serialise
})
```

- [ ] **Step 2: Implement**

`index-address.ts`: `rememberIndexAddress(slug, env, search)` / `recallIndexAddress(slug, env)` over `sessionStorage` key `quillet:index:${slug}:${env}`, every access in `try/catch`, JSON. The index calls `remember` in an effect on its search values. `content.tsx`'s breadcrumb root link and a `Back to list` link in `content.$.tsx` (rendered above `DocumentEditor`, `Link to="/p/$project/content" search={{ env: urlEnv, ...recalled }}`) use `recall`; with nothing remembered, the breadcrumb behaves as today and there is no back link.

- [ ] **Step 3: Docs**

README: in the dashboard section (around 512-667) a paragraph on the View control, the filters, "measured on drafts", Mark reviewed and Back to list; in the client-facing changes section a subsection `### What changed for clients in the work-queue work` with `POST …/translations/{key}/review`, `TranslationStatus.review`, and `GET …/work-queue` (views, filters, `SCAN_LIMIT`, cursor semantics). `docs/feature-status.md`: Translation status row — Remaining loses "Needs-review state; partial count in the index"; Content index row — API `implemented` (`apps/api/test/work-queue.e2e-spec.ts`), Remaining loses "Partial count". Spec amendment note.

- [ ] **Step 4: Run, lint, build, commit**

```bash
npm test -w apps/dashboard && npm run lint && npm run build && npx prettier --write README.md docs && npm run lint
git add apps/dashboard README.md docs
git commit -m "feat(dashboard): come back to the list you left; docs for the work queue

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Verification focus (from the review, mapped)

| Review item | Where proven |
| --- | --- |
| Completeness and freshness combinations | Task 1 unit + e2e; Task 4 "separate facts" |
| Unchanged review (source changed but translation need not) | Task 1 "records the versions actually reviewed" — a review at the *new* source version with the *same* translation version is accepted |
| Source/translation races | Task 1 409 tests; Task 3 refresh |
| Source removal, default-locale change | Task 1 unit + e2e |
| Pagination, bounded work | Task 2 paging test; `SCAN_LIMIT` |
| URL persistence | Task 4 address tests; Task 5 back link |
| Permissions | Task 1 viewer test; queue needs `content:read` |
