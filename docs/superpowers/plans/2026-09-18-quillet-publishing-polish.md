# Quillet Publishing Polish — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The publish confirmation lists every live document a publish changes — including one whose draft dropped the reference its live version still holds — lets the person open any of them separately, says honestly where the list stops, points each blocker at its field or its related entry, and publishes exactly the version the person reviewed.

**Architecture:** Deliverable 2 of `docs/reviews/2026-09-17-cms-next-iteration.md`. One data change closes the documented gap: `Document` gains `publishedRefs[]`, written by the publish transaction from the row's own `refs[]` (the current version is what gets published, and `refs[]` is derived from the current version's body, so at that instant the two are the same keys) and cleared by unpublish, with a migration backfill for rows already live. `PublishImpactService.liveReferrers` and `DeliveryCacheService.referrersOf` both read `publishedRefs` instead of `refs`, so the summary and the cache stay one distance apart as `REFERRER_HOPS` promises. The impact view gains `affectsLimit`, `affectsDepth` and `blockers[]` (path, message, related key) so the dialog labels its limits from data rather than duplicated constants. `publish` accepts an optional `version` per entry and refuses with 409 `conflict` when the current draft is a different version, checked inside the existing transaction; callers omitting it are unchanged. The dialog renders affected entries as links that open in a new tab with `env`/`locale`/`prefix` preserved, sends the reviewed version on confirm, and offers "Refresh summary" on a 409.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, Jest 30 + supertest; React 19, TanStack Query/Router, Vitest + Testing Library + MSW.

**Spec:** `docs/reviews/2026-09-17-cms-next-iteration.md` §2 "Publishing polish" (lines 172–239).

## Design decisions settled here

1. **`publishedRefs[]` on `Document`**, not on `DocumentVersion`: the two readers (impact, cache) query the `documents` collection by `envId` and `deletedAt`, and a per-version field would need a join on every hop. Written as `document.refs` at publish time (exact, no recomputation, no schema lookup) and `[]` at unpublish. Backfilled by the migration from the published version's `{ "$ref" }` pointers; a backfilled row can miss *link* targets its `refs[]` would have held — the migration report says so, and the next publish of that row corrects it.
2. **Impact keeps its second pass** (loading the published body and re-checking `collectReferences`) so the only semantic change is *which candidates are found*; link-only referrers stay out of `affects` as today. The cache switches its candidate query to `publishedRefs` and keeps everything else.
3. **The version precondition is `version` on a publish entry**, checked inside the transaction before any write, reported as the existing 409 `conflict` envelope with a message naming every mismatched entry (`Version 3 of "pages/home" (en-US) is no longer the current draft; it is version 4 now. Refresh the summary and publish again.`). Unpublish gets its own body schema without `version`.
4. **Affected entries open in a new tab.** The review says "open separately without discarding the current draft"; a new tab is exactly that, needs no return-state machinery, and the existing unsaved guard is untouched. The link is a TanStack `Link` (so `env` is preserved through the router's search handling) with `target="_blank" rel="noopener"`.
5. **Blockers point at a field path and, when the problem is about another document, at that document.** The API adds `blockers: { path, message, target: string | null }[]` beside the unchanged `problems` map; `target` is the key `assertTargetsLive` was refusing over. The dialog shows the path, the message, and an "Open <key>" link when there is a target.
6. **Honest limits from data:** `affectsLimit` (= `MAX_AFFECTED`) and `affectsDepth` (= `REFERRER_HOPS`) travel on the view. The dialog lists up to 50, then says `and N more` when it has the rest, and when `affectsTruncated` is set says `Showing the first N. The list stops at 200 documents per level, two levels deep, so there may be more.` — every number read off the view.

## Global Constraints

- **Branch:** `feat/cms-next-iteration` (already exists; the shared-media work is committed before this plan starts). Never push; the user merges.
- **No new dependency.**
- **Environment:** `source ~/.nvm/nvm.sh && nvm use 26` in every shell. `node_modules` is installed. Mongo (27017), Redis (6381) and MinIO (9002) are running from the main checkout; **never** run `docker compose up/down` here.
- **API tests:** `npm test -w apps/api` is safe from this worktree; never run two Jest runs at once. Single file: `npm test -w apps/api -- test/publish-impact.e2e-spec.ts`.
- **Dashboard tests** live under `apps/dashboard/test/`; single file: `npm test -w apps/dashboard -- test/versions/publish-dialog.test.tsx`.
- **Playwright must NOT be run from this worktree.** Edit e2e specs only where a task says; verify by reading.
- **Suites before each commit that touches code:** the changed package's tests; `npm run lint` and `npm run build` at the end of each task.
- `npm run openapi && npm run api:types` after any view/route/body-schema change; commit `openapi.json` and `apps/dashboard/src/api/schema.d.ts`; `npm test -w apps/api -- test/openapi.spec.ts` must pass.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`. Short docblocks that say *why*.
- **Commits:** conventional prefix, imperative subject, a body that says why, ending with `Co-Authored-By: <model> <noreply@anthropic.com>` (the model actually writing the commit).
- **Never weaken an existing assertion.**
- **Vocabulary on screen:** "document", "locale", "live", "version", "summary". Not "impact", "dry run", "refs", "hop".

---

## File Structure

```
apps/api/src/documents/
  schemas/document.schema.ts          + publishedRefs: string[]; index { projectId, envId, publishedRefs }
  publishing.service.ts               publish write: publishedRefs = document.refs; unpublish: []; version precondition; blocker targets from assertTargetsLive
  publishing.controller.ts            publishSchema gains version; unpublishSchema without it
  publish-impact.service.ts           reads publishedRefs; view gains affectsLimit/affectsDepth/blockers
  views.ts, views.schema.ts           PublishImpactView + PublishBlocker
apps/api/src/delivery/delivery-cache.service.ts   referrersOf reads publishedRefs
apps/api/scripts/migrate.ts           backfillPublishedRefs
apps/api/test/
  publish-impact.e2e-spec.ts          the gap case (+ locale fallback), limits and blockers on the view
  publishing.e2e-spec.ts              publishedRefs written/cleared; the version precondition
  delivery-cache.spec.ts              referrer() seeds publishedRefs; a dropped draft reference still invalidates
  migrate.spec.ts (or wherever backfillBoundSchemas is tested — grep)   backfillPublishedRefs
openapi.json, apps/dashboard/src/api/schema.d.ts  regenerated

apps/dashboard/src/
  components/confirm-dialog.tsx       + body?: ReactNode rendered outside DialogDescription
  components/versions/publish-dialog.tsx   links, limits, blockers, reviewed version, refresh on conflict
  components/versions/publish-controls.tsx onPublish(version: number)
  components/editor/document-editor.tsx    targets carry version; publish error code exposed
  api/hooks/publishing.ts             PublishTarget.version?
apps/dashboard/test/
  render.tsx                          + renderWithRouter(ui, path)
  versions/publish-dialog.test.tsx    links, limits, blockers, stale-data error, refresh
  versions/publish-controls.test.tsx  renderWithRouter
  routes/document-versions.test.tsx   confirm body carries the version; 409 → refresh
  msw/handlers.ts                     publish(): version check → 409; impact: blockers/limits; published body from state.versions
  msw/fixtures.ts                     fx.publishImpact()

README.md, docs/feature-status.md
```

---

## Part A — API

### Task 1: `publishedRefs[]` — written by publish, read by impact and cache, backfilled

**Files:**
- Modify: `apps/api/src/documents/schemas/document.schema.ts:92-111, 163-174`
- Modify: `apps/api/src/documents/publishing.service.ts:185-207` (publish `write`), `:229-262` (unpublish `write`)
- Modify: `apps/api/src/documents/publish-impact.service.ts:128-145`
- Modify: `apps/api/src/delivery/delivery-cache.service.ts:288-313`
- Modify: `apps/api/scripts/migrate.ts` (new `backfillPublishedRefs`, called from `migrate()`)
- Test: `apps/api/test/publish-impact.e2e-spec.ts`, `apps/api/test/publishing.e2e-spec.ts`, `apps/api/test/delivery-cache.spec.ts`, the migration spec

**Interfaces:**
- Produces: `Document.publishedRefs: string[]` (default `[]`), index `{ projectId: 1, envId: 1, publishedRefs: 1 }`. `backfillPublishedRefs(connection): Promise<{ project, env, stamped }[]>`.

- [ ] **Step 1: The failing impact test (the documented gap)**

In `apps/api/test/publish-impact.e2e-spec.ts`, beside "ignores a live page whose published body no longer points here" (line 192), add — using the file's `fixture()`, `impact()` and the `PAGE`/`HERO` schemas exactly as that test does:

```ts
it('lists a live page whose draft dropped the reference its published body still holds', async () => {
  const it = await fixture()
  await it.api.publish([{ key: 'components/hero' }]).expect(200)
  // v1 points at the hero and goes live.
  await it.api
    .put('pages/home', 'en-US', {
      type: 'json',
      content: { title: 'Home', hero: { $ref: 'components/hero' } },
      schema: 'page',
    })
    .expect(200)
  await it.api.publish([{ key: 'pages/home' }]).expect(200)
  // v2 drops it and stays a draft: readers are still served v1.
  await it.api
    .put('pages/home', 'en-US', { type: 'json', content: { title: 'Home' }, schema: 'page' })
    .expect(200)
  await it.api.put('components/hero', 'en-US', { type: 'json', content: { title: 'B' }, schema: 'hero' }).expect(200)

  const res = await impact(it, 'components/hero').expect(200)
  expect(res.body.affects).toEqual([{ key: 'pages/home', locale: 'en-US' }])
})

it('finds that page under the reader’s locale when a translation is published', async () => {
  // Same setup as above, then a de-DE hero; pages/home exists only in en-US,
  // so a de-DE reader of it is served the en-US live body, which points here.
  ...
  const res = await impact(it, 'components/hero', 'de-DE').expect(200)
  expect(res.body.affects).toEqual([{ key: 'pages/home', locale: 'de-DE' }])
})
```

For the second test copy the translation setup from the test at line 256 ("reaches a referrer live only in the default locale, under the reader's locale") and add the dropped-draft step.

- [ ] **Step 2: The failing publishing tests**

In `apps/api/test/publishing.e2e-spec.ts`, a new `describe('what a publish records about references')`. The file already reaches the `documents` model (`app.get<Model<DocumentDocument>>(getModelToken(DocumentSchemaClass.name))` — see `seedEmptyDocument`); read a row's `publishedRefs` the same way:

```ts
it('copies the row’s refs into publishedRefs when the version goes live, and clears them on unpublish', async () => {
  ...put pages/home v1 pointing at components/hero (publish the hero + schemas first as the fixture does)...
  await fx.api.publish([{ key: 'pages/home' }]).expect(200)
  expect((await rowOf('pages/home', 'en-US')).publishedRefs).toEqual(['components/hero'])
  // The draft moves on; what is live has not.
  await fx.api.put('pages/home', 'en-US', { type: 'json', content: { title: 'Home' }, schema: 'page' }).expect(200)
  expect((await rowOf('pages/home', 'en-US')).publishedRefs).toEqual(['components/hero'])
  await fx.api.unpublish([{ key: 'pages/home' }]).expect(200)
  expect((await rowOf('pages/home', 'en-US')).publishedRefs).toEqual([])
})
```

- [ ] **Step 3: The failing cache test**

In `apps/api/test/delivery-cache.spec.ts`, the `referrer(key, refs, deleted)` helper (line 146) seeds a row with `refs`. Give it a fourth parameter `publishedRefs = refs` and seed both. Add:

```ts
it('still purges a page whose draft dropped the reference its live version holds', async () => {
  await referrer('stale/page', [], false, ['stale/leaf'])
  ...whatever the neighbouring tests do to cache stale/page and then invalidateReferrers('stale/leaf')...
  expect(await cached('stale/page')).toBeNull()   // use the file's own assertion helper
})
```

- [ ] **Step 4: See them fail**

Run: `npm test -w apps/api -- test/publish-impact.e2e-spec.ts test/publishing.e2e-spec.ts test/delivery-cache.spec.ts`
Expected: the new cases fail (`affects: []`, `publishedRefs` undefined, page still cached).

- [ ] **Step 5: The field and the two writers**

`document.schema.ts`, after `refs` (line ~103):

```ts
  /**
   * The keys the *published* version points at — `refs` as it stood when
   * that version went live, copied by the publish and cleared by the
   * unpublish. `refs` follows the draft; a reader is served this. The
   * publish-impact summary and the delivery cache both find referrers
   * through it, so a draft that dropped a reference stops hiding the page
   * that still serves it.
   */
  @Prop({ type: [String], default: [] })
  publishedRefs!: string[]
```

and the index `DocumentSchema.index({ projectId: 1, envId: 1, publishedRefs: 1 })` with a one-line comment naming the two readers.

`publishing.service.ts` publish `write`: the `documents.updateOne` becomes `{ publishedVersionId: current, publishedRefs: document.refs }` with the comment: *the current version is what goes live, and `refs` was derived from it on save, so at this instant the two are the same keys — no second derivation, no schema read.* Unpublish `write`: `{ publishedVersionId: null, publishedRefs: [] }`.

`publish-impact.service.ts:132`: `refs: { $in: frontier }` → `publishedRefs: { $in: frontier }`. Rewrite the docblock at 103-116: found through `publishedRefs[]` and confirmed on the published body. Keep the confirmation pass (decision 2) and say why in one sentence (link-only referrers stay out, as before).

`delivery-cache.service.ts:288-313`: `refs` → `publishedRefs` in `referrersOf`; replace the docblock's "the fix is a follow-up" paragraph with what is now true: the cache serves published bodies, so it follows published references, and a draft that drops one no longer hides the page still serving it.

- [ ] **Step 6: The backfill**

In `apps/api/scripts/migrate.ts`, following `backfillBoundSchemas` (per project, per environment, one report per environment with a `stamped` count):

```ts
/**
 * Rows already live before `publishedRefs` existed hold `[]`, which would hide
 * every one of them from the publish-impact summary and the cache. Fills it
 * from the published version's body. `refs` is derived with the schema in
 * hand and also holds link targets; this reads only `{ "$ref" }` pointers, so
 * a backfilled row can miss a link target until its next publish — the report
 * names the count so an operator knows which rows were touched.
 */
export async function backfillPublishedRefs(connection: Connection): Promise<PublishedRefsReport[]>
```

Per environment: `documents.find({ projectId, envId, publishedVersionId: { $ne: null }, publishedRefs: { $size: 0 } })` selecting `_id, publishedVersionId, currentVersionId, refs`; for rows where `publishedVersionId` equals `currentVersionId` write `publishedRefs: refs`; otherwise load the published version's `content` and write `refKeysOf(collectReferences(content))` (import both from `../src/schemas/references`). Skip rows whose result is `[]` (nothing to stamp, and re-running must stay idempotent). Call it from `migrate()` after `backfillBoundSchemas`, logging one JSON line the way the others do. Add a test beside the existing backfill test (grep `backfillBoundSchemas` under `apps/api/test/`).

- [ ] **Step 7: Run, lint, commit**

```bash
npm test -w apps/api && npm run lint
git add apps/api/src apps/api/scripts apps/api/test
git commit -m "feat(publishing): follow published references, not the draft's

A page whose draft dropped a reference its live version still holds
was missing from the publish-impact summary and from the cache purge:
refs[] follows the draft. The publish now copies refs into
publishedRefs on the row, the unpublish clears it, and both readers
find referrers through it. A migration backfills rows already live.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 2: Limits and blockers on the view; the version precondition on publish

**Files:**
- Modify: `apps/api/src/documents/views.ts:386-413`, `views.schema.ts:150-183`
- Modify: `apps/api/src/documents/publish-impact.service.ts:86-100`
- Modify: `apps/api/src/documents/publishing.service.ts` (`PublishTarget`, `ResolvedTarget`, `resolveTargets`, `dryRun`, `assertPublishable`/`assertTargetsLive`, `publish` check)
- Modify: `apps/api/src/documents/publishing.controller.ts:33-48, 140-172`
- Test: `apps/api/test/publish-impact.e2e-spec.ts`, `apps/api/test/publishing.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PublishBlocker = { path: string; message: string; target: string | null }
  export type PublishImpactView = { ...existing; affectsLimit: number; affectsDepth: number; blockers: PublishBlocker[] }
  export type PublishTarget = { key: string; locale?: string; version?: number }
  ```
  `POST publish` body entry accepts `version` (positive integer, optional). Mismatch → 409 `{ error: 'conflict', message }`. Unpublish body: `key`, `locale` only.

- [ ] **Step 1: Failing impact tests**

```ts
it('says how far the list reaches and where it stops', async () => {
  const it = await fixture()
  const res = await impact(it, 'components/hero').expect(200)
  expect(res.body.affectsLimit).toBe(200)
  expect(res.body.affectsDepth).toBe(2)
})

it('names the document a blocker is about', async () => {
  // Same setup as "reports why the publish would be refused" (line 296).
  ...
  expect(res.body.blockers).toEqual([
    { path: 'content.hero', message: 'Publish "components/hero" first.', target: 'components/hero' },
  ])
  expect(res.body.problems).toEqual({ 'content.hero': 'Publish "components/hero" first.' })
})

it('leaves target empty for a blocker about the body itself', async () => {
  // A schema violation: e.g. a required field missing. Read assertPublishable's
  // `missing`/`invalid` branch (lines ~751-775) for the sentence and set up a
  // page whose published-schema check fails.
  expect(res.body.blockers[0].target).toBeNull()
})
```

Extend the first test at line 112 (`toEqual` on the whole body) with the three new fields so it keeps proving the whole shape.

- [ ] **Step 2: Failing publishing tests**

New `describe('publishing the version that was reviewed')` in `apps/api/test/publishing.e2e-spec.ts`:

```ts
it('publishes when the named version is still the current draft', async () => {
  ...put landing/hero → v1...
  const res = await fx.api.publish([{ key: 'landing/hero', version: 1 }]).expect(200)
  expect(res.body.results[0].version).toBe(1)
})

it('refuses when the draft moved on, naming both versions, and writes nothing', async () => {
  ...put v1, then put v2...
  const res = await fx.api.publish([{ key: 'landing/hero', version: 1 }]).expect(409)
  expect(res.body).toEqual({
    error: 'conflict',
    message: 'Version 1 of "landing/hero" (en-US) is no longer the current draft; it is version 2 now. Refresh the summary and publish again.',
  })
  const doc = await fx.api.get('landing/hero', 'en-US').expect(200)
  expect(doc.body.publishedVersion).toBeNull()
})

it('refuses a batch whole when one entry is stale', async () => {
  ...two documents; one stale; expect 409 naming only the stale one; neither published...
})

it('publishes whatever is current when no version is named, as before', ...)

it('refuses a version that is not a positive integer', async () => {
  const res = await fx.api.publish([{ key: 'landing/hero', version: 0 }]).expect(422)
  expect(res.body.fields).toEqual({ 'documents.0.version': 'Name a version this API gave you.' })
})

it('ignores nothing on unpublish: version is not a field there', async () => {
  const res = await fx.api.unpublish([{ key: 'landing/hero', version: 1 }]).expect(422)
  ...
})
```

The last: only if `unpublishSchema` is a `strictObject`; if the controller's neighbouring schemas are plain `z.object` (unknown keys dropped), make both entry schemas `z.strictObject` **only if** an existing test proves unknown keys are refused elsewhere on this controller — otherwise drop that test and leave unpublish's entry schema as a plain object without `version`, and say so in the report.

- [ ] **Step 3: Implement the view**

`views.ts`: add `PublishBlocker` and the three fields. `views.schema.ts`: `publishBlockerSchema = z.strictObject({ path: z.string(), message: z.string(), target: z.string().nullable() })`, and on the view `affectsLimit: z.number().int()`, `affectsDepth: z.number().int()`, `blockers: z.array(publishBlockerSchema)`; register `PublishBlocker` in `RESPONSE_VIEWS` (`apps/api/src/openapi/components.ts`). Update the view's description text (the paragraph at `views.schema.ts:177-180` that documents the omission) — the dropped-draft omission is closed by Task 1; say what is *still* left out (link-only referrers; more than `affectsLimit` per level; beyond `affectsDepth`).

`publish-impact.service.ts`: `affectsLimit: MAX_AFFECTED`, `affectsDepth: REFERRER_HOPS`, `blockers` built from `problems` plus a `targets: Map<string, string>` the dry run returns (below).

- [ ] **Step 4: Blocker targets from `assertTargetsLive`**

`dryRun` returns `{ results, problems }`; make it `{ results, problems, targets: Record<string, string> }` where `targets` maps a problem path (already stripped of `documents.N.`) to the key the refusal is about. In `assertPublishable`, thread an optional `report?: { targets: Map<string, string> }` through to `assertTargetsLive` (lines 869-908), which sets `report.targets.set(at, key)` beside every `noDocumentAt(key)` / `publishTargetFirst(key)` it writes. `publish` passes nothing; `dryRun` passes a map and returns it.

- [ ] **Step 5: The version precondition**

`PublishTarget` gains `version?: number`; `ResolvedTarget` carries it; `resolveTargets` copies it. In `publish`, the `check` callback currently calls `assertPublishable`; before it, add the version check. `check`'s signature gains the `versionOf` that `load` returns (extend `apply` to pass it):

```ts
/** Every entry that named a version the draft has moved past, refused together, before any write. */
function assertReviewedVersions(
  documents: DocumentDocument[],
  resolved: ResolvedTarget[],
  versionOf: (id: Types.ObjectId) => DocumentVersionDocument | undefined,
): void {
  const stale: string[] = []
  documents.forEach((document, index) => {
    const expected = resolved[index]?.version
    if (expected === undefined) return
    const current = document.currentVersionId ? versionOf(document.currentVersionId)?.number ?? null : null
    if (current !== expected) {
      stale.push(
        `Version ${expected} of "${document.key}" (${document.locale}) is no longer the current draft; it is ${current === null ? 'gone' : `version ${current}`} now.`,
      )
    }
  })
  if (stale.length > 0) {
    throw new WriteConflictException(`${stale.join(' ')} Refresh the summary and publish again.`)
  }
}
```

Read `TransitionState`/`load` for the exact `versionOf` type. `WriteConflictException` is in `apps/api/src/common/errors/write-conflict.ts`.

Controller: `publishSchema` entry gains `version: z.number().int().positive('Name a version this API gave you.').optional()` (check zod 4's message-argument form used elsewhere in this file); add `unpublishSchema` = the same without `version`, and point the unpublish route at it. Update the publish route description with one sentence on `version`.

- [ ] **Step 6: Run, regenerate, lint, commit**

```bash
npm test -w apps/api && npm run openapi && npm run api:types && npm test -w apps/api -- test/openapi.spec.ts && npm run lint
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(publishing): publish the reviewed version; say where the summary stops

A publish entry may name the version the person reviewed; a draft that
moved on is refused with 409 conflict inside the transaction, before
any write, naming both versions. Callers that name nothing are
unchanged. The summary now carries its own limits and, per blocker,
the document the refusal is about, so a dialog can label and link
from data rather than from constants copied across the wire.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part B — Dashboard

### Task 3: The dialog links, labels its limits, and points blockers somewhere

**Files:**
- Modify: `apps/dashboard/src/components/confirm-dialog.tsx` (`body?: ReactNode`)
- Modify: `apps/dashboard/src/components/versions/publish-dialog.tsx`
- Modify: `apps/dashboard/test/render.tsx` (`renderWithRouter`)
- Modify: `apps/dashboard/test/msw/handlers.ts:1294-1350` (impact: `affectsLimit`, `affectsDepth`, `blockers`; published body from `state.versions`)
- Modify: `apps/dashboard/test/msw/fixtures.ts` (`fx.publishImpact`)
- Test: `apps/dashboard/test/versions/publish-dialog.test.tsx`, `publish-controls.test.tsx`

**Interfaces:**
- Consumes: the view from Task 2.
- Produces: `ConfirmDialog.body` — rendered between the description and the action, outside `DialogDescription`, for content that holds links or real lists. `renderWithRouter(ui, path = '/p/acme/content')` in `test/render.tsx`: a memory router whose one catch-all route renders `ui`, with the query client, so a component holding a `<Link>` can be tested without the real route tree.

- [ ] **Step 1: The test helper**

`apps/dashboard/test/render.tsx`:

```tsx
/**
 * A component that holds a `<Link>` needs a router; this is the smallest
 * one: a single catch-all route that renders `ui` at `path`. For a test of a
 * whole screen use `renderRoute`, which mounts the real tree.
 */
export function renderWithRouter(ui: ReactNode, path = '/p/acme/content') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const catchAll = createRoute({ getParentRoute: () => rootRoute, path: '$', component: () => <>{ui}</> })
  const router = createRouter({
    routeTree: rootRoute.addChildren([catchAll]),
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient },
  })
  return { router, queryClient, ...render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>) }
}
```

Read `renderRoute` (lines 48-62) for the exact imports and the `context` shape the real tree expects (`routeTree.gen`'s root route may declare `context: { queryClient }`); match it. If the catch-all pattern is `'$'` vs `'*'` in this TanStack version, check `content.$.tsx`.

- [ ] **Step 2: Failing dialog tests**

Convert `publish-dialog.test.tsx` and `publish-controls.test.tsx` from `renderWithProviders` to `renderWithRouter` (the `controls()` helper at lines 25-41 is the one place). Then add:

```ts
it('links each affected document so it can be opened separately, in this environment', async () => {
  ...seed docs/intro live pointing at landing/hero (as the test at line 67 does)...
  const dialog = await openDialog()
  const link = within(dialog).getByRole('link', { name: 'docs/intro (en-US)' })
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute('rel', 'noopener')
  expect(link.getAttribute('href')).toBe('/p/acme/content/docs/intro?locale=en-US&prefix=docs%2F')
})
```

(Render at a path carrying `?env=staging` and assert `env=staging` survives in the href — the `search={(current) => ({ ...current, locale, prefix })}` form preserves it. Check `documentPath`/`folderOf` in `apps/dashboard/src/lib/tree.ts` for the exact prefix value.)

```ts
it('counts what it did not list', async () => {
  ...override IMPACT with fx.publishImpact({ affects: 60 rows, affectsLimit: 200, affectsDepth: 2 })...
  expect(dialog).toHaveTextContent('and 10 more')
})

it('says where the list stops when the API stopped first', async () => {
  ...affects: 200 rows, affectsTruncated: true...
  expect(dialog).toHaveTextContent('Showing the first 50. The list stops at 200 documents per level, two levels deep, so there may be more.')
})

it('points a blocker at the document it is about', async () => {
  ...blockers: [{ path: 'content.hero', message: 'Publish "components/hero" first.', target: 'components/hero' }]...
  expect(within(dialog).getByRole('link', { name: 'Open components/hero' })).toHaveAttribute('href', expect.stringContaining('/p/acme/content/components/hero'))
  expect(dialog).toHaveTextContent('hero: Publish "components/hero" first.')
})

it('keeps Publish unavailable when a refresh fails over a summary it already had', async () => {
  ...first impact succeeds; flip the handler to 500; click Try again; expect alert AND disabled Publish...
})
```

Add `fx.publishImpact(overrides)` to `fixtures.ts` with sane defaults (`key: 'landing/hero'`, `locale: 'en-US'`, `version: 2`, `status: 'published'`, `affects: []`, `affectsLimit: 200`, `affectsDepth: 2`, `fallbackLocales: []`, `problems: {}`, `blockers: []`).

- [ ] **Step 3: `ConfirmDialog.body`**

Add the prop with a docblock: *content that belongs to the answer but is not flat text — a list of links. Rendered after the description and outside it, for the reason `action` is: `DialogDescription` is read as one sentence.* Render `{body ? <div className="text-sm">{body}</div> : null}` between the header and `action`.

- [ ] **Step 4: The dialog**

`Summary` keeps the status sentence, the count sentence, the fallback sentence and the "Publishing would be refused:" heading inside the description (they are flat text). The two lists move to `body`:

```tsx
<ul className="mt-1 list-disc pl-5 font-mono text-xs">
  {listed.map((row) => (
    <li key={`${row.key}@${row.locale}`}>
      <Link
        to={documentPath(slug, row.key)}
        search={(current) => ({ ...current, locale: row.locale, prefix: folderOf(row.key) })}
        target="_blank"
        rel="noopener"
        className="underline-offset-4 hover:underline"
      >{`${row.key} (${row.locale})`}</Link>
    </li>
  ))}
</ul>
```

followed by the limits line:

```ts
const listed = impact.affects.slice(0, MAX_LISTED)
const more = impact.affects.length - listed.length
const limits = impact.affectsTruncated
  ? `Showing the first ${listed.length}. The list stops at ${impact.affectsLimit} documents per level, ${inWords(impact.affectsDepth)} levels deep, so there may be more.`
  : more > 0 ? `and ${more} more` : null
```

(`inWords` for small numbers — grep the dashboard for an existing helper (`use-upload-queue.ts:65` has one); reuse or move it to `lib/`.) Blockers:

```tsx
<ul className="mt-1 list-disc pl-5 text-xs">
  {impact.blockers.map((b) => (
    <li key={b.path}>
      {pathLedMessage(b.path, b.message)}
      {b.target ? <> <Link ... to={documentPath(slug, b.target)} search={(current) => ({ ...current, prefix: folderOf(b.target) })} target="_blank" rel="noopener">{`Open ${b.target}`}</Link></> : null}
    </li>
  ))}
</ul>
```

`confirmDisabled={impact.data === undefined || impact.isError || refused}` (the stale-data hole). `refused = impact.data.blockers.length > 0`.

- [ ] **Step 5: The MSW impact handler**

`handlers.ts:1294-1350`: add `affectsLimit: 200`, `affectsDepth: 2`, and `blockers` built beside `problems` (target = `ref.key`). For the published-body question: the double's `affects` walks `row.content`; make it walk the *published* body — `state.versions.get(id)?.find((v) => v.number === row.publishedVersion)?.content ?? row.content` — so a dashboard test can seed a dropped-draft case if it wants to (not required here; the API proves it). Keep the one-hop simplification.

- [ ] **Step 6: Run, lint, build, commit**

```bash
npm test -w apps/dashboard && npm run lint && npm run build
git add apps/dashboard
git commit -m "feat(dashboard): open an affected document from the publish summary

Each live document the summary lists is now a link that opens in a
new tab with the environment, locale and folder carried along; the
draft underneath is untouched. The summary says where it stops from
what the API tells it, a blocker about another document links to it,
and a summary that failed to refresh no longer leaves Publish enabled
over the old answer.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

### Task 4: Confirm publishes the reviewed version; a stale one asks for a refresh

**Files:**
- Modify: `apps/dashboard/src/api/hooks/publishing.ts:24-27` (`PublishTarget.version?`)
- Modify: `apps/dashboard/src/components/versions/publish-controls.tsx:21-58, 172-187` (`onPublish(version: number)`)
- Modify: `apps/dashboard/src/components/versions/publish-dialog.tsx` (`onConfirm(version)`, refresh on conflict)
- Modify: `apps/dashboard/src/components/editor/document-editor.tsx:112-119, 455-477`
- Modify: `apps/dashboard/test/msw/handlers.ts:1844-1884` (`publish()`: the version check)
- Test: `apps/dashboard/test/routes/document-versions.test.tsx`, `apps/dashboard/test/versions/publish-dialog.test.tsx`

**Interfaces:**
- Consumes: `version` on the publish entry (Task 2); `impact.data.version`.
- Produces: `PublishDialogProps.onConfirm: (version: number) => void | Promise<void>`; `PublishDialogProps.errorCode: string | null` (the publish error's `code`) so the dialog can offer a refresh on `conflict`; `PublishControlsProps.onPublish: (version: number) => …`.

- [ ] **Step 1: Failing tests**

`document-versions.test.tsx`, test at line 134 (`recordPublish()` captures the body): extend its assertion to `{ documents: [{ key: 'landing/hero', locale: 'en-US', version: 1 }] }` (the version the seeded hero holds). Add:

```ts
it('asks for a fresh summary when the draft moved on between the summary and the confirm', async () => {
  await renderRoute(HERO)
  await userEvent.click(within(topBar()).getByRole('button', { name: 'Publish' }))
  const dialog = await screen.findByRole('dialog', { name: 'Publish this document?' })
  const confirm = within(dialog).getByRole('button', { name: 'Publish' })
  await waitFor(() => expect(confirm).toBeEnabled())
  // Somebody else saves v2 while the dialog is open.
  const id = documentId('landing/hero', 'en-US')
  const row = state.documents.get(id)!
  state.documents.set(id, { ...row, version: 2, contentHash: 'v2' })
  await userEvent.click(confirm)
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('is no longer the current draft')
  expect(confirm).toBeDisabled()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Refresh summary' }))
  await waitFor(() => expect(dialog).toHaveTextContent('Version 2 goes live'))
  expect(confirm).toBeEnabled()
  await userEvent.click(confirm)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(state.documents.get(id)?.publishedVersion).toBe(2)
})
```

MSW `publish()` (handlers.ts:1844-1884): when an entry carries `version` and it differs from `document.version`, collect the sentence and answer `envelope(409, 'conflict', `${sentences.join(' ')} Refresh the summary and publish again.`)` before writing anything.

- [ ] **Step 2: Wire the version through**

`PublishTarget` gains `version?: number`. `PublishDialog`: `onConfirm={() => onConfirm(impact.data!.version)}` (the button is disabled while `impact.data` is undefined, so the assertion is honest — say so in a comment). New prop `errorCode: string | null`; when `errorCode === 'conflict'`, `action` renders `Refresh summary` (`onClick={() => { onErrorCleared(); void impact.refetch() }}`) and `confirmDisabled` is true until the refetch settles. Read how `publish.reset` reaches the dialog today (`onPublishClosed`) and add `onErrorCleared` to the same seam, or reuse `onPublishClosed` if it already resets the mutation — pick the one that keeps `PublishControls`' props minimal.

`PublishControls`: `onPublish: (version: number) => void | Promise<void>`; pass `publishErrorCode` through. `document-editor.tsx`: `onPublish={async (version) => { await publish.mutateAsync([{ key: doc.key, locale: doc.locale, version }]) }}`; `publishErrorCode={isApiError(publish.error) ? publish.error.code : null}`. Remove the `targets` memo if nothing else uses it (grep).

- [ ] **Step 3: Run, lint, build, commit**

```bash
npm test -w apps/dashboard && npm run lint && npm run build
git add apps/dashboard
git commit -m "feat(dashboard): publish the version the summary showed

Confirm used to publish whatever was current, which could be a save
that landed after the person read the summary. The dialog now sends
the version it summarised; a draft that moved on is refused, and the
dialog offers a fresh summary rather than a blind retry.

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Part C — Documentation

### Task 5: Say what changed

**Files:**
- Modify: `README.md` (line 125 step 8: mention the confirmation and its links; lines 1945-1950: the impact bullet gains limits/blockers and drops the omission; add a `version` bullet for `publish`; the dashboard section around 640-667 gets one bullet on the dialog's links and refresh)
- Modify: `docs/feature-status.md:25` (Publishing impact row: Remaining loses "a draft that dropped a reference…"; Evidence gains the new tests)
- Read only, do not run: `apps/dashboard/e2e/a11y.spec.ts:394-406` — confirm `dialog.getByText('pages/home (en-US)')` still matches a link's text (it does; if the assertion needed changing, change it and say it was not run).

- [ ] **Step 1: Edit, format, lint, commit**

```bash
npx prettier --write README.md docs/feature-status.md && npm run lint
git add README.md docs/feature-status.md
git commit -m "docs(publishing): the summary follows what is live, links out, and publishes what was reviewed

Co-Authored-By: <model> <noreply@anthropic.com>"
```

---

## Verification focus (from the review, mapped)

| Review item | Where proven |
| --- | --- |
| Live-versus-draft references | Task 1 impact test + cache test + migration test |
| Locale fallback | Task 1 second impact test |
| Cycles and report limits | existing two-hop test + `seenKeys` unchanged; limits on the view (Task 2) and in the dialog (Task 3) |
| Concurrent saves after preview | Task 2 409 tests; Task 4 dashboard test |
| Failed impact reads | Task 3 stale-data test |
| Refusal on confirmation | existing `keeps a refused publish in front of the person` + Task 4 |
| Keyboard navigation, return-to-editor state | links are native anchors in a `<ul>` outside the description; new tab leaves the editor as it was; the a11y e2e spec is read, not run |
