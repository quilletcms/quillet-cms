# Quillet Environment Promotion — Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dashboard half of the environment-promotion design (spec §9, in full): a **Promote** screen per project — source, target and scope above a results table that drains the whole compare report, one status chip per `key@locale`, a side-by-side diff per row, filters and select-by-status, a footer that promotes the selection in chunks of 500 with a confirmation naming source, target, counts and deletions, per-entry results, and every refusal of §9.6 landed where §9.6 says — a **Recent promotions** list with a sheet per record, a **Clone environment** dialog and per-row "Promote into…" on the environments panel, `promotedFrom` in the version history, and "Compare with draft" in the version viewer through one `BodyDiff` component on `@codemirror/merge`.

**Architecture:** The API plan ships §4 (compare), §5 (promote), §6 (clone) and §7 (audit) first; this plan starts by regenerating `src/api/schema.d.ts` from the merged `openapi.json` and consumes exactly those contracts. One hook file (`src/api/hooks/promotion.ts`) carries the four routes — the compare is an infinite query drained like `useVersions`, the promote a mutation that invalidates the target environment, the listing and the record two plain queries; the pure decisions (chunking, counts, the sentences that count things, the `entries.N.<field>` re-keying) live in `src/lib/promotion.ts` where they are tested without a screen. The msw double gains a second environment's documents and handlers for all four routes plus the two clone fields, answering the API's own status codes and sentences — `baseHash` honoured, `in_use` and `batch_forbidden` reachable through seeded keys — so every screen is tested against the real envelopes. The Promote screen is a route beside `schemas`; its parts are components under `src/components/promote/`; the diff is `components/versions/body-diff.tsx`, used by the promote row and the version viewer alike. One dependency is added: `@codemirror/merge`.

**Tech Stack:** Node 26; Vite 8 + React 19 + TanStack Router (file-based) + TanStack Query 5 + Tailwind 4 + shadcn (Radix) + react-hook-form + zod 4 + CodeMirror 6 + `@codemirror/merge` 6.12.2; Vitest 5 + Testing Library + msw 2; Playwright 1.63 + `@axe-core/playwright`; TypeScript 6.0.3.

**Spec:** `docs/superpowers/specs/2026-09-12-quillet-environment-promotion-design.md` — **§9 is binding and this plan implements all of it (§9.1–§9.10)**; §4 (compare), §5 (promote), §6 (clone) and §7 (audit) are consumed exactly as written; §11 names the dashboard tests. The v1 spec `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` §9.1–§9.5 supplies the form contract, the four states, the accessibility bar and the verification rule. Prior rulings this plan must not contradict: `docs/superpowers/plans/2026-09-10-quillet-v1-dashboard-rulings.md` and `docs/superpowers/plans/2026-09-11-quillet-components-dashboard-rulings.md` (R18: a query is made only when an action reaches for it — here, a row's two bodies are fetched only when the row is expanded).

## Global Constraints

- **Repo/branch:** `quillet-cms`, branch `feat/promotion-dashboard` cut from `main` **after the environment-promotion API plan has merged**. Nothing here is startable before that: the first step regenerates types from the merged contract and stops if `CompareResponse` is not in it.
- **Node 26.** Every command in this plan runs after `source ~/.nvm/nvm.sh && nvm use 26`.
- **Consumes (from the API plan — exact contract, already merged; spec §4–§7):**
  - `POST /api/v1/projects/{project}/envs/{env}/compare` — `{env}` is the **target**; body `{ from, scope: [{ prefix, locales? }], limit?, cursor? }` (`scope` 1–50 entries, `""` for everything, each locale one the project has; `limit` 1–500 default 200). **200** `{ from, to, summary: { added, changed, removed, unchanged } | null, items: [{ key, locale, status, type, targetType, title, sourceVersion, sourceHash, targetVersion, targetHash, metadataDiffers, missingRefs }], nextCursor }` — `summary` on the first page only, `null` after; items sorted `(key, locale)`; `status` one of `added | changed | removed | unchanged` (§4.3); `targetHash` is what a promotion sends back as `baseHash`. **422** heading `Could not compare the environments.` with `from`: `No such environment.` / `Choose a different environment to compare with.`; `scope.N.prefix`: `Use a folder path ending in a slash, such as docs/guides/.`; `scope.N.locales`: `This project does not have a fr locale.`; `cursor`: `Start again from the first page.`; `scope`: `This scope covers more than 20 000 documents in staging; narrow it.` **429** `rate_limited`. `viewer` / `content:read`.
  - `POST …/envs/{env}/promote` — body `{ from, scope?, entries: [{ key, locale?, baseHash?: string | null }], publish?: boolean, message?: string }` (`entries` 1–500; `baseHash` a hash for "only over this head", `null` for "only where the target holds nothing", absent for "whatever is there"; `message` ≤ 500 chars, default `Promoted from <from>`). **200** `{ promotion: "<id>", results: [{ key, locale, status, version, publishStatus }] }` — `status` one of `created | updated | unchanged | deleted | not-found`, `version` `null` after a deletion, `publishStatus` `null | 'published' | 'unchanged'`. Refusals, nothing applied on any of them (§5.4): **409** `base_mismatch` `{ message: "Another writer changed these documents; compare again and retry.", conflicts: [{ key, locale, remoteVersion, remoteHash }] }`; **409** `in_use` `{ message, usedBy: [{ key, locale }] }`; **409** `conflict` `{ message: "Another writer changed these documents; retry the promotion." }`; **403** `batch_forbidden` `{ message: "Some of these documents are in folders this actor may not change.", fields: { "<key>": "Folder landing/ accepts changes only from the CLI." } }`; **403** `forbidden`; **422** heading `Could not promote.` with `entries`: `Send at most 500 entries in one call.`, `entries.N.key`: `This document is already in this promotion; send it once.` / `This document is outside the folders you named.`, `entries.N.locale`: `This locale is outside the scope you named.`, `entries.N.type`: `This document is md in main and json in staging. Delete it in main first.`, `entries.N.schema`: `No schema "hero" in main; promote _schemas/hero with it.`, and the save's own body sentences re-keyed under `entries.N.content.<path>`; **413**, **429**. `editor` / `content:write`, plus `content:publish` when `publish`.
  - `POST /api/v1/projects/{project}/environments` gains `cloneFrom?: string` and `includeDrafts?: boolean` (§6). **201** `EnvironmentView` as today. **422** `cloneFrom`: `No such environment.` / `main holds 23 410 documents; a clone copies at most 20 000. Create the environment empty and promote it in scopes.`; `includeDrafts`: `Choose an environment to clone first.`; `key` as today. `owner`, session only.
  - `GET …/envs/{env}/promotions?limit=&cursor=` (`limit` 1–50 default 10) → `{ items: PromotionSummaryView[], nextCursor }`, newest first, the promotions **into** `{env}`; `PromotionSummaryView = { id, kind: 'promote' | 'clone', from, to, actor, at, scope, publish, message, counts: { created, updated, unchanged, deleted, notFound, published } }`. `GET …/promotions/{id}` → `PromotionView` = the summary plus `entries: [{ key, locale, status, version, published }]` (empty for a clone); **404** `not_found` `No such promotion.` `viewer` / `content:read`.
  - `VersionView.promotedFrom: { env: string, version: number } | null` (§3.3) — the one change to an existing view. It carries no `kind`; ruling 2 in the self-review says how "Cloned from" is told from "Promoted from".
  - Schema names the spec pins (§11): `CompareResponse`, `PromoteResponse`, `PromotionView`, `PromotionSummaryView`. Everything else is read **by path** from the regenerated file (`paths['/api/v1/projects/{project}/envs/{env}/compare']['post']…`).
- **Regenerate types first.** `npm run openapi` at the root (API → `openapi.json`), then `npm run api:types` (→ `apps/dashboard/src/api/schema.d.ts`). Both in Task 1 step 1; every type below is read from the regenerated file.
- **One new dependency: `@codemirror/merge`.** Spec §9.4 names it and the registry answered `6.12.2` on 2026-09-12; it is **re-verified with `npm view @codemirror/merge version` in Task 2 step 1** and pinned as `^<that version>`, never the remembered number. Its peer `@codemirror/view ^6.17.0` is satisfied by the dashboard's `^6.43.11`. Nothing else is installed.
- **Form contract (§9.2/§9.3):** every input goes through `Field`/`FieldLayout` (label → help → control → error, `aria-describedby`/`aria-invalid` wired); a validation error sits under the input that caused it; only page-level problems go in a `Banner`; destructive confirmations name the exact target; no toasts for actionable errors. A compare's `scope.N.prefix` lands under that row's folder input; a promote's `entries.N.<field>` lands on the row it is about, because the row is the input.
- **Four states on every screen** — loading, empty, error, populated — exercised deliberately in tests (§9.2, §9.5): the Promote screen (plus its pre-compare state and its filter-empty state), each row's diff, Recent promotions, the promotion sheet and the clone dialog each have all four. `RouteStatusPage` for route-level states.
- **Accessibility (§9.4):** keyboard reachable throughout — a row is selected from its checkbox with Space, expanded from its "Show diff" button (`aria-expanded`), selected by status from a menu, and the status filters are a `group` of `aria-pressed` buttons; visible focus rings; labels tied to controls; errors announced via `aria-live`/`role=alert`; colour never the sole carrier (every status chip is an icon *and* a word). axe clean (`wcag2a`, `wcag2aa`) on every new screen in every state at **1280** and **1024**, no horizontal scrollbar at 1024, and at 1024 the diff stacks its two panes (§9.10).
- **Copy is specific and free of jargon.** Every user-visible string in this plan is written out verbatim, most of them straight from spec §9; none is to be improvised at implementation time. Environment keys are drawn in mono wherever they are named; every action names the environments it is about ("Promote 14 documents into main", never "Promote"); every count is a number and a noun, and numbers over 999 are grouped with a space (`1 200`) by one `formatCount` — the spelling the API's own sentences use (§4.5, §6.2).
- **msw double extended for every new route** with the API's exact status codes and sentences (Task 1): a second environment's documents so every status appears in one compare, pages by keyset with `summary` on the first page only, `baseHash` honoured (a mutated head answers 409 with the API's envelope), per-entry 422s, `in_use` and `batch_forbidden` reachable through seeded keys, a promotions listing, a one-record route, and a clone that creates an environment in the fixture list. Tests that need a state the double cannot reach on its own arrange it through `state` or `server.use`, never by loosening the double.
- **e2e uses a project of its own with two environments** — `promote.spec.ts` creates its project, clones `main` to `staging` and never touches the worker's shared seed; `component-states.spec.ts` builds one per scenario with `aProjectWithTwoEnvironments`.
- **Prettier** as configured (`npm run format:check` at the root is part of `npm run lint`).
- **Verification per task:** `npm test -w apps/dashboard` and `npm run lint` (root). Tasks that touch e2e additionally run `npm run e2e -w apps/dashboard` — before which: `docker compose up -d`, and **kill anything already listening on :3000 or :5173** (`lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill`), because Playwright's `reuseExistingServer` will otherwise run the suite against a server nobody configured.
- **Commits:** conventional prefix, imperative subject, and a body saying *why*. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**

---

## File Structure

```
apps/dashboard/package.json                                @codemirror/merge, pinned to the registry's answer
apps/dashboard/src/api/schema.d.ts                         regenerated from the merged openapi.json
apps/dashboard/src/api/keys.ts                             qk.compare / qk.promotions / qk.promotion
apps/dashboard/src/api/errors.ts                           ApiError.conflicts — the 409 base_mismatch envelope
apps/dashboard/src/api/hooks/promotion.ts                  NEW — the types by name and path; useCompare (drained), usePromote,
                                                                 usePromotions, usePromotion, invalidateTarget
apps/dashboard/src/lib/format-count.ts                     NEW — formatCount: 1200 → "1 200"
apps/dashboard/src/lib/promotion.ts                        NEW — entryId, isTypeConflict, chunk, byKeyThenLocale, selectionCounts,
                                                                 describeCounts, summarySentence, entryField, foldersOf, MAX_*
apps/dashboard/src/components/versions/body-diff.tsx       NEW — BodyDiff on @codemirror/merge's MergeView (§9.4)
apps/dashboard/src/components/versions/version-viewer.tsx  "Compare with draft" (§9.9)
apps/dashboard/src/components/versions/version-mode.tsx    hands the viewer the draft's content
apps/dashboard/src/components/versions/version-list.tsx    promotedFrom under the message; `author` exported
apps/dashboard/src/components/shell/project-nav.tsx        Promote between Schemas and Settings, ArrowRightLeft icon
apps/dashboard/src/routes/_app/p.$project/promote.tsx      NEW — the Promote screen (§9.1–§9.3, §9.5–§9.7 assembled)
apps/dashboard/src/components/promote/scope-form.tsx       NEW — From, To, Folders rows, Compare (§9.2)
apps/dashboard/src/components/promote/compare-summary.tsx  NEW — the one-line summary, Compare again, the drain sentence
apps/dashboard/src/components/promote/status-chip.tsx      NEW — icon + word per status
apps/dashboard/src/components/promote/results-filters.tsx  NEW — status toggles, Filter by key, the Select menu
apps/dashboard/src/components/promote/use-selection.ts     NEW — selection by id with the targetHash it was made against
apps/dashboard/src/components/promote/results-table.tsx    NEW — the table, row selection, expand, row marks (§9.3)
apps/dashboard/src/components/promote/row-diff.tsx         NEW — the expanded row: metadata table, BodyDiff, four states (§9.4)
apps/dashboard/src/components/promote/row-notes.tsx        NEW — Metadata differs / References … / type conflict under a row
apps/dashboard/src/components/promote/promote-footer.tsx   NEW — the count button, Publish after promoting, Clear selection (§9.5)
apps/dashboard/src/components/promote/promote-dialog.tsx   NEW — the confirmation with its Message field (§9.5)
apps/dashboard/src/components/promote/use-promote-run.ts   NEW — chunks of 500, progress, stop on refusal
apps/dashboard/src/components/promote/marks.ts             NEW — RowMark, marksFrom(refusal, sent)
apps/dashboard/src/components/promote/promote-progress.tsx NEW — the progressbar and the "Stopped at chunk" sentence
apps/dashboard/src/components/promote/promote-results.tsx  NEW — the result list and its heading (§9.5)
apps/dashboard/src/components/promote/refusal-banner.tsx   NEW — one banner per refusal of §9.6
apps/dashboard/src/components/promote/recent-promotions.tsx NEW — the collapsible list and the record sheet (§9.7)
apps/dashboard/src/components/promote/format-when.ts       NEW — "12 Sep 2026, 09:14"
apps/dashboard/src/components/settings/environments-panel.tsx  Compare & promote, Clone, Promote into… (§9.8)
apps/dashboard/src/components/settings/clone-environment-dialog.tsx NEW — the Clone environment dialog
apps/dashboard/src/routes/_app/p.$project/settings/environments.tsx  passes the shell's environment down
apps/dashboard/test/msw/{fixtures,state,handlers}.ts       the promotion double: a second environment, four routes, two clone fields
apps/dashboard/test/{api,lib,versions,promote,settings,shell}/…  the unit suites named per task
apps/dashboard/e2e/{promote.spec,component-states.spec,a11y.spec,helpers}.ts
README.md                                                  the dashboard section and the verification table
```

---

### Task 1: Consume the contract — types, the query keys, the 409 envelope, the pure helpers, the hooks and the double

**Files:**
- Modify: `openapi.json` (regenerated), `apps/dashboard/src/api/schema.d.ts` (regenerated)
- Modify: `src/api/keys.ts`, `src/api/errors.ts`
- Create: `src/api/hooks/promotion.ts`, `src/lib/format-count.ts`, `src/lib/promotion.ts`
- Modify: `test/msw/{fixtures,state,handlers}.ts`
- Test: `test/lib/format-count.test.ts`, `test/lib/promotion.test.ts`, `test/api/errors.test.ts`, `test/api/promotion.test.ts`

**Interfaces:**
- Produces, in `src/api/keys.ts`: `qk.compare(slug, env, from, scope)` → `['compare', slug, env, from, scope]`; `qk.promotions(slug, env)` → `['promotions', slug, env]`; `qk.promotion(slug, env, id)` → `['promotion', slug, env, id]`.
- Produces, in `src/api/errors.ts`: `interface Conflict { key: string; locale: string; remoteVersion: number | null; remoteHash: string | null }`; `ApiError.conflicts: Conflict[]` (sixth constructor argument, `[]` by default), read from a `conflicts` array in the envelope as `usedBy` is read.
- Produces: `formatCount(count: number): string` — `999`, `1 200`, `20 000`, `23 410` (a plain space every three digits, the API's own spelling).
- Produces, in `src/lib/promotion.ts`: `MAX_SCOPE_ENTRIES = 50`, `MAX_BATCH_ENTRIES = 500`, `COMPARE_PAGE = 500`; `entryId({ key, locale }): string` (`key@locale`); `isTypeConflict({ type, targetType }): boolean`; `chunk<T>(items, size): T[][]`; `byKeyThenLocale(a, b)` (byte order, the double's rule); `selectionCounts(items) → { added, changed, removed, unchanged }`; `summarySentence(summary, to, from): string`; `describeCounts(counts): string` (`3 added, 10 changed, 1 deleted`); `documentNoun(count): string` (`1 document`, `14 documents`, `1 200 documents`); `entryField(path): { index: number; field: string } | null` (`entries.3.content.title` → `{ 3, 'content.title' }`); `foldersOf(keys): string[]` (unique `folderOf` of each, first-seen order).
- Produces, in `src/api/hooks/promotion.ts`:
  - Types, all exported: `CompareResponse = components['schemas']['CompareResponse']`, `CompareItem = CompareResponse['items'][number]`, `CompareStatus = CompareItem['status']`, `CompareSummary = NonNullable<CompareResponse['summary']>`, `ScopeEntry` (the compare body's `scope[number]`, `{ prefix: string; locales?: string[] }`), `PromoteResponse = components['schemas']['PromoteResponse']`, `PromoteResult = PromoteResponse['results'][number]`, `PromoteArgs` (the promote request body), `PromoteEntry = PromoteArgs['entries'][number]`, `PromotionView`, `PromotionSummaryView`, `PromotionCounts = PromotionSummaryView['counts']`, `PromotionEntry = PromotionView['entries'][number]`, `PromotionPage` (the listing's 200 body).
  - `interface CompareRequest { from: string; scope: ScopeEntry[] }`; `compareQuery(slug, env, request)` — an infinite query keyed `qk.compare(slug, env, request.from, request.scope)`, `limit: 500`, `staleTime: Infinity`; `useCompare(slug, env, request: CompareRequest | null) → { items: CompareItem[]; summary: CompareSummary | null; loaded: number; total: number | null; isPending: boolean; isDraining: boolean; isRefetching: boolean; isError: boolean; error: unknown; refetch: () => Promise<unknown> }` — **drained** like `useVersions`; `isPending` stays true until the last page; `isDraining` is true from the first page's arrival until the last; disabled while `request` is `null`.
  - `usePromote(slug, env)` — mutation `(body: PromoteArgs) → PromoteResponse`; on success calls `invalidateTarget(queryClient, slug, env)`.
  - `invalidateTarget(queryClient, slug, env): void` — invalidates `['documents', slug, env]`, `['document', slug, env]`, `['versions', slug, env]`, `['references', slug, env]`, `['folder', slug, env]`, `qk.schemas(slug, env)` and `qk.promotions(slug, env)`. Never the compare: the screen decides when to compare again.
  - `promotionsQuery(slug, env)` (the first page, `limit` 10) and `usePromotions(slug, env)`; `promotionQuery(slug, env, id)` and `usePromotion(slug, env, id, { enabled? })`.
- Produces, in the double: `state.envDocuments: Map<string, Map<DocumentId, DocumentView>>` (the documents of every environment but the default one; `staging` seeded so one compare into `main` answers every status), `documentsIn(env): Map<DocumentId, DocumentView>` exported from `state.ts`, `state.promotions: PromotionView[]` (newest first; seeded with one promotion into `main` and one clone into `staging`), `state.cliFolders: string[]` (folder prefixes the double refuses with 403 `batch_forbidden`), `state.promotionsUntilRateLimited: number | null`; `fx.stagingDocuments()`, `fx.promotionView(overrides)`; `fx.versionView` gains `promotedFrom: null`; the handlers for compare, promote, the listing, the one-record route and the two clone fields on `POST …/environments`; `GET …/documents/{key}` reads the environment it was asked about.

- [ ] **Step 1: Regenerate the contract**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm run openapi          # apps/api → openapi.json
npm run api:types        # openapi.json → apps/dashboard/src/api/schema.d.ts
grep -c "CompareResponse\|PromoteResponse\|PromotionView\|PromotionSummaryView" apps/dashboard/src/api/schema.d.ts
grep -n "promotedFrom" apps/dashboard/src/api/schema.d.ts
grep -n "cloneFrom\|includeDrafts" apps/dashboard/src/api/schema.d.ts
grep -n '"/api/v1/projects/{project}/envs/{env}/compare"\|"/api/v1/projects/{project}/envs/{env}/promote"\|"/api/v1/projects/{project}/envs/{env}/promotions' openapi.json
```

Expected: the four schema names present, `promotedFrom` on `VersionView`, `cloneFrom` and `includeDrafts` on the environments create body, and the four paths (`/compare`, `/promote`, `/promotions`, `/promotions/{id}`) in `openapi.json`. If any of those is missing, the API plan is not merged — stop.

- [ ] **Step 2: RED — `formatCount`, the pure helpers and `ApiError.conflicts`**

`test/lib/format-count.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { formatCount } from '@/lib/format-count'

describe('formatCount', () => {
  it.each([
    [0, '0'],
    [7, '7'],
    [999, '999'],
    [1000, '1 000'],
    [1200, '1 200'],
    [20000, '20 000'],
    [23410, '23 410'],
    [1234567, '1 234 567'],
  ])('spells %i as %s, the way the API does', (count, text) => {
    expect(formatCount(count)).toBe(text)
  })
})
```

`test/lib/promotion.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import {
  byKeyThenLocale,
  chunk,
  describeCounts,
  documentNoun,
  entryField,
  entryId,
  foldersOf,
  isTypeConflict,
  selectionCounts,
  summarySentence,
} from '@/lib/promotion'

describe('entryId', () => {
  it('is the key and the locale, which is a document’s identity in one environment', () => {
    expect(entryId({ key: 'landing/hero', locale: 'de' })).toBe('landing/hero@de')
  })
})

describe('isTypeConflict', () => {
  it('is true only when the target holds the key as another type', () => {
    expect(isTypeConflict({ type: 'json', targetType: 'md' })).toBe(true)
    expect(isTypeConflict({ type: 'json', targetType: 'json' })).toBe(false)
    // An added row has no target type, and nothing to conflict with.
    expect(isTypeConflict({ type: 'json', targetType: null })).toBe(false)
  })
})

describe('chunk', () => {
  it('cuts a list into pieces of at most `size`, in order, and leaves nothing out', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunk([1, 2], 2)).toEqual([[1, 2]])
    expect(chunk([], 2)).toEqual([])
  })
})

describe('byKeyThenLocale', () => {
  it('orders by key then locale, in byte order, as the API’s index does', () => {
    const rows = [
      { key: 'b', locale: 'en' },
      { key: 'a', locale: 'en' },
      { key: 'a', locale: 'de' },
      { key: 'Z', locale: 'en' },
    ]
    expect(rows.sort(byKeyThenLocale).map((row) => `${row.key}@${row.locale}`)).toEqual([
      'Z@en',
      'a@de',
      'a@en',
      'b@en',
    ])
  })
})

describe('selectionCounts', () => {
  it('counts a selection by status', () => {
    expect(
      selectionCounts([
        { status: 'added' },
        { status: 'changed' },
        { status: 'changed' },
        { status: 'removed' },
        { status: 'unchanged' },
      ]),
    ).toEqual({ added: 1, changed: 2, removed: 1, unchanged: 1 })
    expect(selectionCounts([])).toEqual({ added: 0, changed: 0, removed: 0, unchanged: 0 })
  })
})

describe('summarySentence', () => {
  it('is the one line above the table, with every count and both environments', () => {
    expect(
      summarySentence({ added: 3, changed: 12, removed: 1, unchanged: 240 }, 'main', 'staging'),
    ).toBe('3 added · 12 changed · 1 removed · 240 unchanged in main, compared with staging just now.')
    expect(
      summarySentence({ added: 0, changed: 1200, removed: 0, unchanged: 3400 }, 'main', 'staging'),
    ).toBe('0 added · 1 200 changed · 0 removed · 3 400 unchanged in main, compared with staging just now.')
  })
})

describe('describeCounts', () => {
  it('names the counts that are not zero, in the order added, changed, deleted, not found', () => {
    expect(
      describeCounts({ created: 3, updated: 10, unchanged: 0, deleted: 1, notFound: 0, published: 13 }),
    ).toBe('3 added, 10 changed, 1 deleted')
    expect(
      describeCounts({ created: 0, updated: 0, unchanged: 0, deleted: 0, notFound: 2, published: 0 }),
    ).toBe('2 not found')
  })

  it('falls back to the unchanged count, and then to a sentence, rather than to an empty string', () => {
    expect(
      describeCounts({ created: 0, updated: 0, unchanged: 12, deleted: 0, notFound: 0, published: 0 }),
    ).toBe('12 unchanged')
    expect(
      describeCounts({ created: 0, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 }),
    ).toBe('nothing changed')
  })
})

describe('documentNoun', () => {
  it('is a number and a noun, singular only for one', () => {
    expect(documentNoun(1)).toBe('1 document')
    expect(documentNoun(0)).toBe('0 documents')
    expect(documentNoun(14)).toBe('14 documents')
    expect(documentNoun(1200)).toBe('1 200 documents')
  })
})

describe('entryField', () => {
  it('splits an entries.N.<field> path into the entry and the field', () => {
    expect(entryField('entries.3.content.title')).toEqual({ index: 3, field: 'content.title' })
    expect(entryField('entries.0.schema')).toEqual({ index: 0, field: 'schema' })
    expect(entryField('entries.12.type')).toEqual({ index: 12, field: 'type' })
  })

  it('is null for a path that names no entry', () => {
    expect(entryField('entries')).toBeNull()
    expect(entryField('from')).toBeNull()
    expect(entryField('_form')).toBeNull()
  })
})

describe('foldersOf', () => {
  it('is each key’s folder once, in the order first seen, with the root as ""', () => {
    expect(foldersOf(['components/hero', 'components/cta', 'landing/spring', 'readme'])).toEqual([
      'components/',
      'landing/',
      '',
    ])
  })
})
```

Appended to `test/api/errors.test.ts`:

```ts
describe('a 409 base_mismatch', () => {
  it('carries every conflict the API named, and drops anything that is not one', async () => {
    const error = await toApiError(
      new Response(
        JSON.stringify({
          error: 'base_mismatch',
          message: 'Another writer changed these documents; compare again and retry.',
          conflicts: [
            { key: 'landing/hero', locale: 'en', remoteVersion: 4, remoteHash: 'aa' },
            { key: 'landing/summer', locale: 'en', remoteVersion: null, remoteHash: null },
            { key: 7 },
            'nonsense',
          ],
        }),
        { status: 409 },
      ),
    )
    expect(error.code).toBe('base_mismatch')
    expect(error.conflicts).toEqual([
      { key: 'landing/hero', locale: 'en', remoteVersion: 4, remoteHash: 'aa' },
      { key: 'landing/summer', locale: 'en', remoteVersion: null, remoteHash: null },
    ])
  })

  it('has no conflicts on any other envelope', async () => {
    const error = await toApiError(
      new Response(JSON.stringify({ error: 'not_found', message: 'No such document.' }), {
        status: 404,
      }),
    )
    expect(error.conflicts).toEqual([])
  })
})
```

Run: `npm test -w apps/dashboard -- test/lib/format-count test/lib/promotion test/api/errors` — FAIL (modules missing; `conflicts` undefined).

- [ ] **Step 3: GREEN — the helpers and the envelope**

`src/lib/format-count.ts`:

```ts
/**
 * A count, grouped in threes with a space: `999`, `1 200`, `20 000`.
 *
 * The API's own sentences spell numbers this way — "This scope covers more
 * than 20 000 documents", "main holds 23 410 documents" — and a table saying
 * "1,200" under a banner saying "20 000" would be two dashboards. A plain
 * space rather than a narrow no-break one for the same reason: the sentence on
 * screen has to equal the sentence the API sends, character for character.
 */
export function formatCount(count: number): string {
  const digits = Math.trunc(Math.abs(count)).toString()
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return count < 0 ? `-${grouped}` : grouped
}
```

`src/lib/promotion.ts`:

```ts
import { formatCount } from './format-count'
import { folderOf } from './key'
import type { CompareStatus, CompareSummary, PromotionCounts } from '@/api/hooks/promotion'

/** The API's bounds (spec §10), spelled once where the screen has to respect them. */
export const MAX_SCOPE_ENTRIES = 50
export const MAX_BATCH_ENTRIES = 500

/**
 * The page size a compare is drained at: the API's cap. Forty pages for the
 * largest scope it allows, which is what the rate limit was sized for (§10).
 */
export const COMPARE_PAGE = 500

/** `key@locale`: what a document is within one environment, as the double spells it too. */
export function entryId(entry: { key: string; locale: string }): string {
  return `${entry.key}@${entry.locale}`
}

/**
 * Whether the target holds this key as another type — `json` here and `md`
 * there — which `writeInSession` refuses (§8.6). An added row has no target
 * type and nothing to conflict with.
 */
export function isTypeConflict(item: { type: string; targetType: string | null }): boolean {
  return item.targetType !== null && item.targetType !== item.type
}

/** The list in pieces of at most `size`, in order. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const pieces: T[][] = []
  for (let at = 0; at < items.length; at += size) pieces.push(items.slice(at, at + size))
  return pieces
}

/**
 * Key then locale, in byte order — the order the API's index hands rows over
 * in, and therefore the order a chunked promotion is sent in (§9.5). Not
 * `localeCompare`, which would put `Z` after `a`.
 */
export function byKeyThenLocale(
  a: { key: string; locale: string },
  b: { key: string; locale: string },
): number {
  if (a.key !== b.key) return a.key < b.key ? -1 : 1
  if (a.locale !== b.locale) return a.locale < b.locale ? -1 : 1
  return 0
}

export type SelectionCounts = Record<CompareStatus, number>

/** How many of a selection are each status — what a confirmation is made of. */
export function selectionCounts(items: readonly { status: CompareStatus }[]): SelectionCounts {
  const counts: SelectionCounts = { added: 0, changed: 0, removed: 0, unchanged: 0 }
  for (const item of items) counts[item.status] += 1
  return counts
}

/** The one line above the table (§9.2). */
export function summarySentence(summary: CompareSummary, to: string, from: string): string {
  return (
    `${formatCount(summary.added)} added · ${formatCount(summary.changed)} changed · ` +
    `${formatCount(summary.removed)} removed · ${formatCount(summary.unchanged)} unchanged ` +
    `in ${to}, compared with ${from} just now.`
  )
}

/**
 * A record's counts as a phrase: `3 added, 10 changed, 1 deleted`. The
 * outcome words are the results list's (§9.5) — "added" for `created`,
 * "changed" for `updated` — because a listing row and a result row describe
 * the same event. Zero counts are left out; a record that changed nothing
 * says so rather than reading as an empty string.
 */
export function describeCounts(counts: PromotionCounts): string {
  const parts: string[] = []
  if (counts.created > 0) parts.push(`${formatCount(counts.created)} added`)
  if (counts.updated > 0) parts.push(`${formatCount(counts.updated)} changed`)
  if (counts.deleted > 0) parts.push(`${formatCount(counts.deleted)} deleted`)
  if (counts.notFound > 0) parts.push(`${formatCount(counts.notFound)} not found`)
  if (parts.length > 0) return parts.join(', ')
  return counts.unchanged > 0 ? `${formatCount(counts.unchanged)} unchanged` : 'nothing changed'
}

/** A number and a noun (§9.10): `1 document`, `14 documents`. */
export function documentNoun(count: number): string {
  return `${formatCount(count)} ${count === 1 ? 'document' : 'documents'}`
}

/**
 * Which entry an `entries.N.<field>` refusal is about, and which of its fields:
 * the promote route re-keys the save's own sentences under the entry (§5.4),
 * and the row is where they are placed. `null` for `entries` itself and for
 * any path that is not about one entry.
 */
export function entryField(path: string): { index: number; field: string } | null {
  const match = /^entries\.(\d+)\.(.+)$/.exec(path)
  return match ? { index: Number(match[1]), field: match[2] } : null
}

/** Each key's folder, once, in the order first seen — what "Add to scope" appends. */
export function foldersOf(keys: readonly string[]): string[] {
  const folders: string[] = []
  for (const key of keys) {
    const folder = folderOf(key)
    if (!folders.includes(folder)) folders.push(folder)
  }
  return folders
}
```

`src/api/errors.ts` — beside `usedBy`:

```ts
/** One entry a promotion was refused for: the target head it was measured against. */
export interface Conflict {
  key: string
  locale: string
  remoteVersion: number | null
  remoteHash: string | null
}
```

The constructor gains a sixth parameter after `usedBy`:

```ts
    /**
     * The entries whose `baseHash` no longer matched the target's head: a
     * promotion refused with 409 `base_mismatch`, every stale entry named
     * (spec §5.4). Empty on every other failure.
     */
    readonly conflicts: Conflict[] = [],
```

and a reader with `readUsedBy`'s rule:

```ts
/**
 * `conflicts` as we are willing to render it. As `readUsedBy`: a key and a
 * locale that are strings, a version that is a number or null, a hash that is
 * a string or null — and an entry that is anything else is left out rather
 * than drawn as `[object Object]` on a row.
 */
function readConflicts(value: unknown): Conflict[] {
  if (!Array.isArray(value)) return []
  const conflicts: Conflict[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const { key, locale, remoteVersion, remoteHash } = entry as Record<string, unknown>
    if (typeof key !== 'string' || typeof locale !== 'string') continue
    conflicts.push({
      key,
      locale,
      remoteVersion: typeof remoteVersion === 'number' ? remoteVersion : null,
      remoteHash: typeof remoteHash === 'string' ? remoteHash : null,
    })
  }
  return conflicts
}
```

`toApiError` reads `conflicts?: unknown` off the envelope and passes `readConflicts(envelope.conflicts)` as the sixth argument.

Run: `npm test -w apps/dashboard -- test/lib/format-count test/lib/promotion test/api/errors` — PASS (the `promotion.test.ts` compiles against `@/api/hooks/promotion` types only, which step 5 writes; until then `tsc` complains and vitest, which strips types, runs — write step 5's file before `npm run lint`).

- [ ] **Step 4: RED — the double and the hooks**

`test/api/promotion.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { api } from '@/api/client'
import { ApiError } from '@/api/errors'
import { useCompare, usePromote, usePromotions } from '@/api/hooks/promotion'
import { qk } from '@/api/keys'
import { renderHookWithProviders } from '../render'
import { fx } from '../msw/fixtures'
import { documentId, documentsIn, state } from '../msw/state'

const COMPARE = '/api/v1/projects/{project}/envs/{env}/compare'
const PROMOTE = '/api/v1/projects/{project}/envs/{env}/promote'
const PROMOTIONS = '/api/v1/projects/{project}/envs/{env}/promotions'
const PROMOTION = '/api/v1/projects/{project}/envs/{env}/promotions/{id}'
const ENVIRONMENTS = '/api/v1/projects/{project}/environments'
const slug = fx.project.slug

const everything = [{ prefix: '' }]

async function compare(body: Record<string, unknown> = {}) {
  return (
    await api.POST(COMPARE, {
      params: { path: { project: slug, env: 'main' } },
      body: { from: 'staging', scope: everything, ...body } as never,
    })
  ).data!
}

async function promote(body: Record<string, unknown>) {
  return (
    await api.POST(PROMOTE, {
      params: { path: { project: slug, env: 'main' } },
      body: { from: 'staging', ...body } as never,
    })
  ).data!
}

describe('the compare double', () => {
  it('answers every status over the two seeded environments, sorted by key then locale', async () => {
    const report = await compare()
    expect(report.from).toBe('staging')
    expect(report.to).toBe('main')
    expect(report.summary).toEqual({ added: 2, changed: 2, removed: 1, unchanged: 5 })
    expect(report.nextCursor).toBeNull()
    expect(report.items.map((item) => `${item.key}@${item.locale}:${item.status}`)).toEqual([
      '_schemas/cta@en:unchanged',
      '_schemas/hero@en:unchanged',
      'components/hero@en:added',
      'docs/intro@en:changed',
      'landing/_index@en:unchanged',
      'landing/hero@de:unchanged',
      'landing/hero@en:changed',
      'landing/spring@en:added',
      'notes/old_index@en:removed',
      'notes/re_indexing@en:unchanged',
    ])
  })

  it('reports versions, hashes, a differing type, differing metadata and missing references', async () => {
    const { items } = await compare({ scope: [{ prefix: 'landing/' }, { prefix: 'docs/' }] })
    const hero = items.find((item) => item.key === 'landing/hero' && item.locale === 'en')!
    expect(hero).toMatchObject({
      status: 'changed',
      type: 'json',
      targetType: 'json',
      title: 'Hero',
      sourceVersion: 7,
      targetVersion: 1,
      metadataDiffers: false,
      missingRefs: [],
    })
    expect(hero.sourceHash).not.toBe(hero.targetHash)
    expect(hero.targetHash).toBe(state.documents.get(documentId('landing/hero', 'en'))?.contentHash)

    // The same body under another title: unchanged, and said to differ.
    const held = items.find((item) => item.key === 'landing/hero' && item.locale === 'de')!
    expect(held).toMatchObject({ status: 'unchanged', metadataDiffers: true })

    // json in staging, md in main.
    const intro = items.find((item) => item.key === 'docs/intro')!
    expect(intro).toMatchObject({ status: 'changed', type: 'json', targetType: 'md' })

    // A page pointing at a component that is neither in main nor in this scope.
    const spring = items.find((item) => item.key === 'landing/spring')!
    expect(spring).toMatchObject({ status: 'added', targetType: null, targetVersion: null })
    expect(spring.targetHash).toBeNull()
    expect(spring.missingRefs).toEqual(['components/hero'])

    // Outside these two folders, so not in this report at all.
    expect(items.find((item) => item.key === 'notes/old_index')).toBeUndefined()

    // Removed: the target's title, type and version, and nothing of the source.
    const gone = (await compare()).items.find((item) => item.key === 'notes/old_index')!
    expect(gone).toMatchObject({
      status: 'removed',
      type: 'json',
      targetType: 'json',
      title: 'Old index',
      sourceVersion: null,
      sourceHash: null,
      targetVersion: 1,
      missingRefs: [],
    })
  })

  it('leaves a reference alone once the scope covers its folder', async () => {
    const { items } = await compare({ scope: [{ prefix: 'landing/' }, { prefix: 'components/' }] })
    expect(items.find((item) => item.key === 'landing/spring')?.missingRefs).toEqual([])
  })

  it('pages by cursor, with the summary on the first page only', async () => {
    const first = await compare({ limit: 4 })
    expect(first.items).toHaveLength(4)
    expect(first.summary).not.toBeNull()
    expect(first.nextCursor).not.toBeNull()

    const second = await compare({ limit: 4, cursor: first.nextCursor })
    expect(second.summary).toBeNull()
    expect(second.items[0].key).toBe('landing/_index')
    const third = await compare({ limit: 4, cursor: second.nextCursor })
    expect(third.items).toHaveLength(2)
    expect(third.nextCursor).toBeNull()
  })

  it('narrows to the locales a scope names', async () => {
    const { items } = await compare({ scope: [{ prefix: 'landing/', locales: ['de'] }] })
    expect(items.map((item) => `${item.key}@${item.locale}`)).toEqual(['landing/hero@de'])
  })

  it('refuses the target as its own source, an unknown source, a bad prefix, an unknown locale and a foreign cursor', async () => {
    await expect(compare({ from: 'main' })).rejects.toMatchObject({
      status: 422,
      message: 'Could not compare the environments.',
      fields: { from: 'Choose a different environment to compare with.' },
    })
    await expect(compare({ from: 'nowhere' })).rejects.toMatchObject({
      fields: { from: 'No such environment.' },
    })
    await expect(compare({ scope: [{ prefix: 'landing' }] })).rejects.toMatchObject({
      fields: { 'scope.0.prefix': 'Use a folder path ending in a slash, such as docs/guides/.' },
    })
    await expect(
      compare({ scope: [{ prefix: '' }, { prefix: 'landing/', locales: ['fr'] }] }),
    ).rejects.toMatchObject({ fields: { 'scope.1.locales': 'This project does not have a fr locale.' } })
    await expect(compare({ cursor: 'not-a-cursor' })).rejects.toMatchObject({
      fields: { cursor: 'Start again from the first page.' },
    })
  })

  it('answers 429 once the budget is spent', async () => {
    state.promotionsUntilRateLimited = 1
    await compare()
    await expect(compare()).rejects.toMatchObject({ status: 429, code: 'rate_limited' })
  })
})

describe('useCompare', () => {
  it('drains every page before it says it has the report, and knows how far it got', async () => {
    // Six hundred identical documents on both sides: two pages of unchanged.
    for (let i = 0; i < 600; i++) {
      const document = fx.documentView({ key: `bulk/page-${String(i).padStart(3, '0')}` })
      state.documents.set(documentId(document.key, 'en'), document)
      documentsIn('staging').set(documentId(document.key, 'en'), structuredClone(document))
    }
    const { result } = renderHookWithProviders(() =>
      useCompare(slug, 'main', { from: 'staging', scope: everything }),
    )
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.items).toHaveLength(610)
    expect(result.current.summary).toEqual({ added: 2, changed: 2, removed: 1, unchanged: 605 })
    expect(result.current.total).toBe(610)
    expect(result.current.loaded).toBe(610)
    expect(result.current.isDraining).toBe(false)
  })

  it('asks for nothing while there is no request', async () => {
    const { result } = renderHookWithProviders(() => useCompare(slug, 'main', null))
    expect(result.current.items).toEqual([])
    expect(result.current.summary).toBeNull()
  })
})

describe('the promote double', () => {
  it('creates, updates, revives metadata, leaves alone, deletes and reports not-found, in request order', async () => {
    const report = await compare()
    const by = (key: string, locale = 'en') =>
      report.items.find((item) => item.key === key && item.locale === locale)!
    const response = await promote({
      scope: everything,
      entries: [
        { key: 'landing/spring', locale: 'en', baseHash: null },
        { key: 'landing/hero', locale: 'en', baseHash: by('landing/hero').targetHash },
        { key: 'landing/hero', locale: 'de', baseHash: by('landing/hero', 'de').targetHash },
        { key: 'notes/re_indexing', locale: 'en', baseHash: by('notes/re_indexing').targetHash },
        { key: 'notes/old_index', locale: 'en', baseHash: by('notes/old_index').targetHash },
        { key: 'never/existed', locale: 'en' },
      ],
      message: 'Release 2026-09-12',
    })
    expect(response.promotion).toBe('pr3')
    expect(response.results).toEqual([
      { key: 'landing/spring', locale: 'en', status: 'created', version: 1, publishStatus: null },
      { key: 'landing/hero', locale: 'en', status: 'updated', version: 2, publishStatus: null },
      // The same body, a new title: the metadata moved, so `updated`.
      { key: 'landing/hero', locale: 'de', status: 'updated', version: 1, publishStatus: null },
      { key: 'notes/re_indexing', locale: 'en', status: 'unchanged', version: 1, publishStatus: null },
      { key: 'notes/old_index', locale: 'en', status: 'deleted', version: null, publishStatus: null },
      { key: 'never/existed', locale: 'en', status: 'not-found', version: null, publishStatus: null },
    ])

    // The target holds the source's body, and says where it came from.
    const hero = state.documents.get(documentId('landing/hero', 'en'))!
    expect(hero.content).toEqual({ title: 'Hello from staging' })
    expect(hero.version).toBe(2)
    const history = state.versions.get(documentId('landing/hero', 'en'))!
    expect(history[0]).toMatchObject({
      number: 2,
      message: 'Release 2026-09-12',
      promotedFrom: { env: 'staging', version: 7 },
    })
    expect(state.documents.get(documentId('landing/hero', 'de'))?.title).toBe('Held (neu)')
    expect(state.documents.has(documentId('notes/old_index', 'en'))).toBe(false)

    // The source is untouched.
    expect(documentsIn('staging').get(documentId('landing/hero', 'en'))?.version).toBe(7)

    // And the record was written, newest first, with the counts and the entries.
    expect(state.promotions[0]).toMatchObject({
      id: 'pr3',
      kind: 'promote',
      from: 'staging',
      to: 'main',
      publish: false,
      message: 'Release 2026-09-12',
      counts: { created: 1, updated: 2, unchanged: 1, deleted: 1, notFound: 1, published: 0 },
    })
    expect(state.promotions[0].entries).toHaveLength(6)
  })

  it('defaults the message to "Promoted from <from>"', async () => {
    await promote({ entries: [{ key: 'landing/spring', locale: 'en' }] })
    expect(state.versions.get(documentId('landing/spring', 'en'))?.[0].message).toBe(
      'Promoted from staging',
    )
  })

  it('refuses a stale base with every conflict, and appends nothing', async () => {
    const before = structuredClone([...state.documents.entries()])
    await expect(
      promote({
        entries: [
          { key: 'landing/hero', locale: 'en', baseHash: 'stale' },
          { key: 'landing/spring', locale: 'en', baseHash: null },
          { key: 'docs/intro', locale: 'en', baseHash: 'also-stale' },
        ],
      }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ApiError)
      const refusal = error as ApiError
      expect(refusal.status).toBe(409)
      expect(refusal.code).toBe('base_mismatch')
      expect(refusal.message).toBe('Another writer changed these documents; compare again and retry.')
      expect(refusal.conflicts).toEqual([
        { key: 'landing/hero', locale: 'en', remoteVersion: 1, remoteHash: expect.any(String) },
        { key: 'docs/intro', locale: 'en', remoteVersion: 2, remoteHash: 'def' },
      ])
      return true
    })
    expect([...state.documents.entries()]).toEqual(before)
    expect(state.promotions.map((record) => record.id)).toEqual(['pr2', 'pr1'])
  })

  it('treats a null base over an existing head as a conflict too', async () => {
    await expect(
      promote({ entries: [{ key: 'landing/hero', locale: 'en', baseHash: null }] }),
    ).rejects.toMatchObject({ status: 409, code: 'base_mismatch' })
  })

  it('refuses a deletion something live in the target still references', async () => {
    // A page in main pointing at the document staging no longer has.
    state.documents.set(
      documentId('pages/home', 'en'),
      fx.documentView({ key: 'pages/home', title: 'Home', content: { hero: { $ref: 'notes/old_index' } } }),
    )
    await expect(
      promote({ entries: [{ key: 'notes/old_index', locale: 'en' }] }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'in_use',
      usedBy: [{ key: 'pages/home', locale: 'en' }],
    })
    expect(state.documents.has(documentId('notes/old_index', 'en'))).toBe(true)
  })

  it('refuses a folder the CLI owns for every key in it, before anything is written', async () => {
    state.cliFolders = ['landing/']
    await expect(
      promote({
        entries: [
          { key: 'landing/spring', locale: 'en' },
          { key: 'landing/hero', locale: 'en' },
          { key: 'components/hero', locale: 'en' },
        ],
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: 'batch_forbidden',
      message: 'Some of these documents are in folders this actor may not change.',
      fields: {
        'landing/spring': 'Folder landing/ accepts changes only from the CLI.',
        'landing/hero': 'Folder landing/ accepts changes only from the CLI.',
      },
    })
    expect(state.documents.has(documentId('components/hero', 'en'))).toBe(false)
  })

  it('refuses a type conflict, a duplicate, an entry outside the scope and a batch over the cap, per entry', async () => {
    await expect(
      promote({ entries: [{ key: 'docs/intro', locale: 'en' }] }),
    ).rejects.toMatchObject({
      status: 422,
      message: 'Could not promote.',
      fields: {
        'entries.0.type': 'This document is md in main and json in staging. Delete it in main first.',
      },
    })
    await expect(
      promote({
        entries: [
          { key: 'landing/spring', locale: 'en' },
          { key: 'landing/spring', locale: 'en' },
        ],
      }),
    ).rejects.toMatchObject({
      fields: { 'entries.1.key': 'This document is already in this promotion; send it once.' },
    })
    await expect(
      promote({
        scope: [{ prefix: 'landing/', locales: ['en'] }],
        entries: [
          { key: 'components/hero', locale: 'en' },
          { key: 'landing/hero', locale: 'de' },
        ],
      }),
    ).rejects.toMatchObject({
      fields: {
        'entries.0.key': 'This document is outside the folders you named.',
        'entries.1.locale': 'This locale is outside the scope you named.',
      },
    })
    await expect(
      promote({
        entries: Array.from({ length: 501 }, (_, i) => ({ key: `bulk/${i}`, locale: 'en' })),
      }),
    ).rejects.toMatchObject({ fields: { entries: 'Send at most 500 entries in one call.' } })
  })

  it('refuses a document whose schema the target lacks, naming the fix', async () => {
    documentsIn('staging').set(
      documentId('_schemas/card', 'en'),
      fx.documentView({ key: '_schemas/card', title: null, content: { type: 'object' } }),
    )
    documentsIn('staging').set(
      documentId('cards/one', 'en'),
      fx.documentView({ key: 'cards/one', schema: 'card', content: { title: 'One' } }),
    )
    await expect(
      promote({ entries: [{ key: 'cards/one', locale: 'en' }] }),
    ).rejects.toMatchObject({
      fields: { 'entries.0.schema': 'No schema "card" in main; promote _schemas/card with it.' },
    })
    // With the schema in the same call it lands first, and the document after it.
    const response = await promote({
      entries: [
        { key: 'cards/one', locale: 'en' },
        { key: '_schemas/card', locale: 'en' },
      ],
    })
    expect(response.results.map((result) => result.status)).toEqual(['created', 'created'])
  })

  it('publishes every written entry in the same call when asked, and says which were live already', async () => {
    // `docs/intro` in staging is the same md as main has published at v1.
    documentsIn('staging').set(
      documentId('docs/intro', 'en'),
      fx.documentView({ key: 'docs/intro', type: 'md', title: 'Intro', content: '# Intro' }),
    )
    state.documents.set(
      documentId('docs/intro', 'en'),
      fx.documentView({ key: 'docs/intro', type: 'md', title: 'Intro', content: '# Intro', publishedVersion: 1 }),
    )
    const response = await promote({
      publish: true,
      entries: [
        { key: 'landing/spring', locale: 'en' },
        { key: 'docs/intro', locale: 'en' },
      ],
    })
    expect(response.results).toEqual([
      { key: 'landing/spring', locale: 'en', status: 'created', version: 1, publishStatus: 'published' },
      { key: 'docs/intro', locale: 'en', status: 'unchanged', version: 1, publishStatus: 'unchanged' },
    ])
    expect(state.documents.get(documentId('landing/spring', 'en'))?.publishedVersion).toBe(1)
    expect(state.promotions[0].counts.published).toBe(1)
    expect(state.promotions[0].entries[0]).toMatchObject({ published: true })
  })
})

describe('usePromote', () => {
  it('invalidates the target environment and its promotions, and not the compare', async () => {
    const { result, queryClient } = renderHookWithProviders(() => usePromote(slug, 'main'))
    queryClient.setQueryData(qk.documents(slug, 'main', { prefix: '' }), { pages: [], pageParams: [] })
    queryClient.setQueryData(qk.promotions(slug, 'main'), { items: [], nextCursor: null })
    queryClient.setQueryData(qk.compare(slug, 'main', 'staging', everything), { pages: [], pageParams: [] })

    await act(() =>
      result.current.mutateAsync({ from: 'staging', entries: [{ key: 'landing/spring', locale: 'en' }] }),
    )

    await waitFor(() =>
      expect(
        queryClient.getQueryState(qk.documents(slug, 'main', { prefix: '' }))?.isInvalidated,
      ).toBe(true),
    )
    expect(queryClient.getQueryState(qk.promotions(slug, 'main'))?.isInvalidated).toBe(true)
    expect(queryClient.getQueryState(qk.compare(slug, 'main', 'staging', everything))?.isInvalidated).toBe(false)
  })
})

describe('the promotions double', () => {
  it('lists the promotions into an environment, newest first, ten at a time, without entries', async () => {
    for (let i = 0; i < 12; i++) {
      await promote({ entries: [{ key: 'landing/spring', locale: 'en' }] })
    }
    const page = (await api.GET(PROMOTIONS, { params: { path: { project: slug, env: 'main' } } }))
      .data!
    expect(page.items).toHaveLength(10)
    expect(page.items[0].id).toBe('pr14')
    expect(page.items[0]).not.toHaveProperty('entries')
    expect(page.nextCursor).not.toBeNull()

    const rest = (
      await api.GET(PROMOTIONS, {
        params: { path: { project: slug, env: 'main' }, query: { cursor: page.nextCursor! } },
      })
    ).data!
    expect(rest.items.map((item) => item.id)).toEqual(['pr4', 'pr3', 'pr1'])
    expect(rest.nextCursor).toBeNull()

    // The seeded clone is a promotion into staging, and shows up there alone.
    const staging = (
      await api.GET(PROMOTIONS, { params: { path: { project: slug, env: 'staging' } } })
    ).data!
    expect(staging.items.map((item) => item.kind)).toEqual(['clone'])
  })

  it('answers one record with its entries, and 404 for one this environment does not hold', async () => {
    const record = (
      await api.GET(PROMOTION, { params: { path: { project: slug, env: 'main', id: 'pr1' } } })
    ).data!
    expect(record.entries.length).toBeGreaterThan(0)
    await expect(
      api.GET(PROMOTION, { params: { path: { project: slug, env: 'staging', id: 'pr1' } } }),
    ).rejects.toMatchObject({ status: 404, message: 'No such promotion.' })
  })

  it('is what usePromotions reads', async () => {
    const { result } = renderHookWithProviders(() => usePromotions(slug, 'main'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.items.map((item) => item.id)).toEqual(['pr1'])
  })
})

describe('the clone double', () => {
  const create = (body: Record<string, unknown>) =>
    api.POST(ENVIRONMENTS, { params: { path: { project: slug } }, body: body as never })

  it('creates the environment as a copy of the published documents, and records the clone', async () => {
    const { data } = await create({ key: 'preview', name: 'Preview', cloneFrom: 'main' })
    expect(data).toMatchObject({ key: 'preview', name: 'Preview', isDefault: false })
    expect(state.environments.map((environment) => environment.key)).toEqual(['main', 'staging', 'preview'])

    // Only `docs/intro` and `_schemas/hero` are published in the seed.
    const copied = documentsIn('preview')
    expect([...copied.keys()].sort()).toEqual(['_schemas/hero@en', 'docs/intro@en'])
    expect(copied.get('docs/intro@en')).toMatchObject({ version: 1, publishedVersion: 1, content: '# Intro' })
    expect(state.promotions[0]).toMatchObject({
      kind: 'clone',
      from: 'main',
      to: 'preview',
      message: 'Cloned from main',
      counts: { created: 2, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 },
      entries: [],
    })
  })

  it('copies every document, drafts as a second version, when asked to include drafts', async () => {
    await create({ key: 'preview', name: 'Preview', cloneFrom: 'main', includeDrafts: true })
    const copied = documentsIn('preview')
    expect(copied.size).toBe(state.documents.size)
    // Published at v1 and edited since: v1 live, v2 the draft.
    expect(copied.get('docs/intro@en')).toMatchObject({ version: 2, publishedVersion: 1 })
    // Never published: v1, unpublished.
    expect(copied.get('landing/hero@en')).toMatchObject({ version: 1, publishedVersion: null })
  })

  it('refuses an unknown source, and includeDrafts without one', async () => {
    await expect(create({ key: 'preview', name: 'Preview', cloneFrom: 'nowhere' })).rejects.toMatchObject({
      status: 422,
      fields: { cloneFrom: 'No such environment.' },
    })
    await expect(create({ key: 'preview', name: 'Preview', includeDrafts: true })).rejects.toMatchObject({
      fields: { includeDrafts: 'Choose an environment to clone first.' },
    })
    expect(state.environments).toHaveLength(2)
  })
})
```

Run: `npm test -w apps/dashboard -- test/api/promotion` — FAIL (module missing, handlers missing).

- [ ] **Step 5: GREEN — the keys and the hooks**

`src/api/keys.ts` gains, after `references`:

```ts
  /**
   * A compare report, keyed by everything the request was made of: the
   * target, the source and the scope. The scope is an array of plain objects
   * and is hashed structurally, as every key is — two forms that name the
   * same folders and locales share one entry.
   */
  compare: (
    slug: string,
    env: string,
    from: string,
    scope: { prefix: string; locales?: string[] }[],
  ) => ['compare', slug, env, from, scope] as const,
  /** The promotions *into* `env`, which is how the API indexes them. */
  promotions: (slug: string, env: string) => ['promotions', slug, env] as const,
  promotion: (slug: string, env: string, id: string) => ['promotion', slug, env, id] as const,
```

`src/api/hooks/promotion.ts`:

```ts
import { useEffect, useMemo } from 'react'
import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import { COMPARE_PAGE } from '@/lib/promotion'
import type { components, paths } from '../schema'

const COMPARE = '/api/v1/projects/{project}/envs/{env}/compare'
const PROMOTE = '/api/v1/projects/{project}/envs/{env}/promote'
const PROMOTIONS = '/api/v1/projects/{project}/envs/{env}/promotions'
const PROMOTION = '/api/v1/projects/{project}/envs/{env}/promotions/{id}'

/** The names the spec pins (§11), and the shapes read off the paths they answer on. */
export type CompareResponse = components['schemas']['CompareResponse']
export type CompareItem = CompareResponse['items'][number]
export type CompareStatus = CompareItem['status']
export type CompareSummary = NonNullable<CompareResponse['summary']>
type CompareBody = NonNullable<paths[typeof COMPARE]['post']['requestBody']>['content']['application/json']
export type ScopeEntry = CompareBody['scope'][number]
export type PromoteResponse = components['schemas']['PromoteResponse']
export type PromoteResult = PromoteResponse['results'][number]
export type PromoteArgs = NonNullable<
  paths[typeof PROMOTE]['post']['requestBody']
>['content']['application/json']
export type PromoteEntry = PromoteArgs['entries'][number]
export type PromotionView = components['schemas']['PromotionView']
export type PromotionSummaryView = components['schemas']['PromotionSummaryView']
export type PromotionCounts = PromotionSummaryView['counts']
export type PromotionEntry = PromotionView['entries'][number]
export type PromotionPage =
  paths[typeof PROMOTIONS]['get']['responses'][200]['content']['application/json']

/** What a compare is made of: where from, and which folders and locales. */
export interface CompareRequest {
  from: string
  scope: ScopeEntry[]
}

/**
 * One page of a compare report (spec §4).
 *
 * A `POST` that is a read: it changes nothing and answers the same report
 * twice, so it is cached like a query and keyed by the whole request. Stale
 * never — a report is re-read when somebody presses "Compare again" and not
 * because a tab regained focus, which would re-run forty pages for nothing.
 *
 * The page size is the API's cap, so the largest scope it allows is forty
 * requests; the summary rides on the first page and is `null` after it.
 */
export const compareQuery = (slug: string, env: string, request: CompareRequest) =>
  infiniteQueryOptions({
    queryKey: qk.compare(slug, env, request.from, request.scope),
    queryFn: async ({ pageParam }): Promise<CompareResponse> =>
      (
        await api.POST(COMPARE, {
          params: { path: { project: slug, env } },
          body: {
            from: request.from,
            scope: request.scope,
            limit: COMPARE_PAGE,
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        })
      ).data!,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: Infinity,
  })

/** A request nobody has made yet, so the disabled query still has a key. */
const NO_REQUEST: CompareRequest = { from: '', scope: [] }

/**
 * The whole report, however many pages that took (spec §9.3).
 *
 * Drained rather than paged through, for the reason `useVersions` gives: the
 * table filters and selects across the whole report, and half a report is a
 * loading state — `isPending` stays true while there is another cursor to
 * follow, and `isDraining` says so from the first page's arrival so the screen
 * can say how far it has got ("Loading 1 200 of 3 400…").
 *
 * `request` is `null` before the first compare: nothing is asked for, and the
 * screen shows its pre-compare state.
 */
export function useCompare(slug: string, env: string, request: CompareRequest | null) {
  const query = useInfiniteQuery({
    ...compareQuery(slug, env, request ?? NO_REQUEST),
    enabled: request !== null,
  })
  const { data, hasNextPage, isFetching, isError, fetchNextPage } = query

  // The drain, as `useAllDocuments` and `useVersions` run it: keyed on the
  // data too, stopped by a failure, joining rather than cancelling a fetch in
  // flight.
  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) void fetchNextPage({ cancelRefetch: false })
  }, [data, hasNextPage, isFetching, isError, fetchNextPage])

  const items = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data])
  const summary = data?.pages[0]?.summary ?? null
  const total =
    summary === null ? null : summary.added + summary.changed + summary.removed + summary.unchanged

  return {
    items,
    summary,
    loaded: items.length,
    total,
    isPending: request !== null && (query.isPending || (hasNextPage && !isError)),
    isDraining: query.isSuccess && hasNextPage && !isError,
    isRefetching: query.isRefetching,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  }
}

/**
 * Everything in the target a promotion could have changed: every listing and
 * document, every history, every reference, every folder's settings and the
 * schemas page — the promotion writes whole documents and may delete them,
 * and there is no narrower key than the environment that is honest. And the
 * promotions listing, which just gained a row.
 *
 * Not the compare. A finished promotion replaces the table with its results,
 * and "Compare again" is the person's decision to read the report afresh.
 */
export function invalidateTarget(queryClient: QueryClient, slug: string, env: string): void {
  for (const prefix of ['documents', 'document', 'versions', 'references', 'folder']) {
    void queryClient.invalidateQueries({ queryKey: [prefix, slug, env] })
  }
  void queryClient.invalidateQueries({ queryKey: qk.schemas(slug, env) })
  void queryClient.invalidateQueries({ queryKey: qk.promotions(slug, env) })
}

/**
 * One promotion: one transaction of at most 500 entries into `env` (spec §5).
 * The chunking of a larger selection is the screen's (`usePromoteRun`), because
 * each chunk is a call of its own with a result of its own.
 */
export function usePromote(slug: string, env: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: PromoteArgs): Promise<PromoteResponse> =>
      (await api.POST(PROMOTE, { params: { path: { project: slug, env } }, body })).data!,
    onSuccess: () => invalidateTarget(queryClient, slug, env),
  })
}

/** How many the Recent promotions list shows (spec §9.7). */
const RECENT = 10

/**
 * The last ten promotions into `env`. One page and no drain: the list is
 * "the last ten", and the record behind any row is the one-record route.
 */
export const promotionsQuery = (slug: string, env: string) =>
  queryOptions({
    queryKey: qk.promotions(slug, env),
    queryFn: async (): Promise<PromotionPage> =>
      (
        await api.GET(PROMOTIONS, {
          // As the regenerated type spells the query: the API's list routes
          // declare `limit` as a string it coerces (`useVersions` sends '50').
          // If the generator typed this one as a number, send `RECENT` bare.
          params: { path: { project: slug, env }, query: { limit: String(RECENT) } },
        })
      ).data!,
  })

export const usePromotions = (slug: string, env: string) => useQuery(promotionsQuery(slug, env))

export const promotionQuery = (slug: string, env: string, id: string) =>
  queryOptions({
    queryKey: qk.promotion(slug, env, id),
    queryFn: async (): Promise<PromotionView> =>
      (await api.GET(PROMOTION, { params: { path: { project: slug, env, id } } })).data!,
  })

/** `enabled` is for the sheet: a record's entries are read when it opens. */
export const usePromotion = (
  slug: string,
  env: string,
  id: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...promotionQuery(slug, env, id), ...options })
```

- [ ] **Step 6: GREEN — the double**

`test/msw/fixtures.ts` — the type re-exports gain:

```ts
export type CompareResponse = Schemas['CompareResponse']
export type CompareItem = CompareResponse['items'][number]
export type PromoteResponse = Schemas['PromoteResponse']
export type PromoteResult = PromoteResponse['results'][number]
export type PromotionView = Schemas['PromotionView']
export type PromotionSummaryView = Schemas['PromotionSummaryView']
export type PromotionEntry = PromotionView['entries'][number]
```

`fx.versionView` gains `promotedFrom: null,` before `content` (a version a save wrote). Two new members of `fx`:

```ts
  /**
   * What `staging` holds, against the seed of `main`: one of every status a
   * compare can answer, and each of the three things a row can be marked for.
   * A factory, so the seed and a test that wants a second copy both mint
   * fresh objects.
   */
  stagingDocuments(): DocumentView[] {
    return [
      // Changed: the same key, six saves later, with another body.
      fx.documentView({ version: 7, content: { title: 'Hello from staging' } }),
      // Unchanged body, another title: the one difference a hash cannot see.
      fx.documentView({ locale: 'de', title: 'Held (neu)', content: { title: 'Hallo' } }),
      // Changed, and a different type on each side: json here, md in main.
      fx.documentView({ key: 'docs/intro', title: 'Intro', version: 3, content: { title: 'Intro' } }),
      // Added, pointing at a component in a folder of its own — outside a
      // `landing/` scope, and missing in main until it is promoted too.
      fx.documentView({
        key: 'landing/spring',
        title: 'Spring',
        content: { title: 'Spring', hero: { $ref: 'components/hero' } },
      }),
      fx.documentView({ key: 'components/hero', title: 'Hero component', content: { title: 'Hero' } }),
      // The rest as main holds them, so they compare unchanged — and nothing
      // at `notes/old_index`, so that one is removed.
      fx.documentView({ key: 'landing/_index', title: null, content: { defaultSchema: 'hero' } }),
      fx.documentView({
        key: '_schemas/hero',
        title: null,
        version: 2,
        publishedVersion: 1,
        content: structuredClone(fx.heroSchema),
      }),
      fx.documentView({ key: '_schemas/cta', title: null, content: structuredClone(fx.ctaSchema) }),
      fx.documentView({
        key: 'notes/re_indexing',
        type: 'md',
        title: 'Reindexing',
        content: '# Reindexing',
      }),
    ]
  },

  /** A promotion into `main` from `staging`, as the audit route answers it (§7). */
  promotionView(overrides: Partial<PromotionView> = {}): PromotionView {
    return {
      id: 'pr1',
      kind: 'promote',
      from: 'staging',
      to: 'main',
      actor: 'user:u1',
      at: '2026-09-09T09:14:05.000Z',
      scope: [{ prefix: 'landing/' }],
      publish: true,
      message: 'Release 2026-09-09',
      counts: { created: 1, updated: 1, unchanged: 0, deleted: 0, notFound: 0, published: 2 },
      entries: [
        { key: 'landing/hero', locale: 'en', status: 'updated', version: 1, published: true },
        { key: 'landing/summer', locale: 'en', status: 'created', version: 1, published: true },
      ],
      ...overrides,
    }
  },
```

`test/msw/state.ts` — `HandlerState` gains:

```ts
  /**
   * The documents of every environment but the default one, by key. `main`
   * is `documents` above; `staging` is seeded so a compare into main answers
   * every status; a clone adds its copy here. Only the single-document read
   * and the promotion routes look here — every other handler answers `main`'s
   * documents whatever `:env` the URL names, as the double always has.
   */
  envDocuments: Map<string, Map<DocumentId, DocumentView>>
  /** Every promotion and clone that committed, newest first (spec §3.1). */
  promotions: PromotionView[]
  /** Folder prefixes a promotion is refused for with 403 `batch_forbidden`. */
  cliFolders: string[]
  /** How many compare/promote/clone calls are answered before a 429; `null` for no limit. */
  promotionsUntilRateLimited: number | null
```

`seed()` fills them:

```ts
    envDocuments: new Map([
      [
        'staging',
        new Map(
          fx.stagingDocuments().map((document) => [documentId(document.key, document.locale), document]),
        ),
      ],
    ]),
    promotions: [
      // A clone into staging, then a promotion back: what each listing shows.
      fx.promotionView({
        id: 'pr2',
        kind: 'clone',
        from: 'main',
        to: 'staging',
        at: '2026-09-09T08:00:00.000Z',
        scope: null,
        publish: false,
        message: 'Cloned from main',
        counts: { created: 8, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 },
        entries: [],
      }),
      fx.promotionView(),
    ].sort((a, b) => (a.id < b.id ? 1 : -1)),
    cliFolders: [],
    promotionsUntilRateLimited: null,
```

(`PromotionView` joins the import from `./fixtures`.) And, exported beside `documentId`:

```ts
/**
 * The documents of one environment. The default environment is `state.documents`,
 * which every existing handler reads; any other environment is its own map,
 * empty for one that was created plain.
 */
export function documentsIn(env: string): Map<DocumentId, DocumentView> {
  if (env === fx.environments[0].key) return state.documents
  let documents = state.envDocuments.get(env)
  if (!documents) {
    documents = new Map()
    state.envDocuments.set(env, documents)
  }
  return documents
}
```

`test/msw/handlers.ts` — the imports gain `documentsIn` from `./state`, `isValidKey`, `isValidPrefix`, `KEY_MESSAGE` from `@/lib/key`, and `CompareItem`, `CompareResponse`, `PromoteResult`, `PromoteResponse`, `PromotionEntry`, `PromotionSummaryView`, `PromotionView` from `./fixtures`. The sentences:

```ts
const NO_SUCH_ENVIRONMENT = 'No such environment.'
const NO_SUCH_PROMOTION = 'No such promotion.'
const COULD_NOT_COMPARE = 'Could not compare the environments.'
const COULD_NOT_PROMOTE = 'Could not promote.'
const COULD_NOT_LIST_PROMOTIONS = 'Could not list the promotions.'
const COULD_NOT_CREATE_ENVIRONMENT = 'Could not create the environment.'
const SAME_ENVIRONMENT = 'Choose a different environment to compare with.'
const BAD_PREFIX = 'Use a folder path ending in a slash, such as docs/guides/.'
const START_AGAIN = 'Start again from the first page.'
const OUTSIDE_PREFIXES = 'This document is outside the folders you named.'
const OUTSIDE_LOCALES = 'This locale is outside the scope you named.'
const DUPLICATE_ENTRY = 'This document is already in this promotion; send it once.'
const TOO_MANY_ENTRIES = 'Send at most 500 entries in one call.'
const BATCH_FORBIDDEN = 'Some of these documents are in folders this actor may not change.'
const BASE_MISMATCH = 'Another writer changed these documents; compare again and retry.'
const CHOOSE_A_SOURCE = 'Choose an environment to clone first.'
const TOO_MANY = 'Too many attempts. Try again in a minute.'
const MAX_SCOPE_ENTRIES = 50
const MAX_BATCH_ENTRIES = 500
const DEFAULT_COMPARE = 200
const MAX_COMPARE = 500
const DEFAULT_PROMOTIONS = 10
const MAX_PROMOTIONS = 50
```

The single-document read becomes environment-aware — the one existing handler that changes:

```ts
  http.get('/api/v1/projects/:project/envs/:env/documents/*', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const document = documentsIn(String(params.env)).get(
      documentId(keyOf(request, 'documents'), localeOf(request)),
    )
    if (!document) return envelope(404, 'not_found', NO_SUCH_DOCUMENT)
    return HttpResponse.json(viewOf(document))
  }),
```

`POST …/environments` gains the two fields — the body type becomes `{ key?: string; name?: string; cloneFrom?: unknown; includeDrafts?: unknown }` and, before the duplicate-key check:

```ts
    if (body.includeDrafts !== undefined && body.cloneFrom === undefined) {
      return invalid({ includeDrafts: CHOOSE_A_SOURCE }, COULD_NOT_CREATE_ENVIRONMENT)
    }
    if (
      body.cloneFrom !== undefined &&
      !state.environments.some((env) => env.key === body.cloneFrom)
    ) {
      return invalid({ cloneFrom: NO_SUCH_ENVIRONMENT }, COULD_NOT_CREATE_ENVIRONMENT)
    }
```

and, after `state.environments.push(environment)` and before the 201:

```ts
    if (typeof body.cloneFrom === 'string') {
      cloneInto(environment, body.cloneFrom, body.includeDrafts === true)
    }
```

The new handlers, after the `unpublish` one:

```ts
  // ── promotion ─────────────────────────────────────────────────────────────
  http.post('/api/v1/projects/:project/envs/:env/compare', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer') ?? rateLimited()
    if (denied) return denied
    const target = String(params.env)
    const body = (await request.json()) as {
      from?: unknown
      scope?: unknown
      limit?: unknown
      cursor?: unknown
    }
    const from = readFrom(body.from, target)
    if (isResponse(from)) return from
    const scope = readScope(body.scope, COULD_NOT_COMPARE)
    if (isResponse(scope)) return scope
    const limit = compareLimitOf(body.limit)
    if (limit === undefined) {
      return invalid({ limit: `Ask for between 1 and ${MAX_COMPARE} documents.` }, COULD_NOT_COMPARE)
    }
    const after = decodeListCursor(typeof body.cursor === 'string' ? body.cursor : null)
    if (after === undefined) return invalid({ cursor: START_AGAIN }, COULD_NOT_COMPARE)

    const rows = compareRows(from, target, scope)
    const remaining = rows.filter((row) => after === null || byKeyThenLocale(row, after) > 0)
    const items = remaining.slice(0, limit)
    const last = items.at(-1)
    const response: CompareResponse = {
      from,
      to: target,
      summary: after === null ? summaryOf(rows) : null,
      items,
      nextCursor:
        remaining.length > items.length && last
          ? encodeListCursor({ key: last.key, locale: last.locale })
          : null,
    }
    return HttpResponse.json(response)
  }),

  http.post('/api/v1/projects/:project/envs/:env/promote', async ({ params, request }) => {
    const denied = refuse(String(params.project), 'editor') ?? rateLimited()
    if (denied) return denied
    return promoteInto(String(params.env), (await request.json()) as PromoteInput)
  }),

  http.get('/api/v1/projects/:project/envs/:env/promotions', ({ params, request }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const query = new URL(request.url).searchParams
    const limit = limitOf(query.get('limit'), DEFAULT_PROMOTIONS, MAX_PROMOTIONS)
    if (limit === undefined) {
      return invalid(
        { limit: `Ask for between 1 and ${MAX_PROMOTIONS} promotions.` },
        COULD_NOT_LIST_PROMOTIONS,
      )
    }
    const raw = query.get('cursor')
    const after = raw === null || raw === '' ? null : fromBase64url(raw)
    if (after === undefined) return invalid({ cursor: BAD_CURSOR }, COULD_NOT_LIST_PROMOTIONS)

    const into = state.promotions.filter((record) => record.to === String(params.env))
    const start = after === null ? 0 : into.findIndex((record) => record.id === after) + 1
    if (after !== null && start === 0) return invalid({ cursor: BAD_CURSOR }, COULD_NOT_LIST_PROMOTIONS)
    const items = into.slice(start, start + limit).map(summaryView)
    const last = items.at(-1)
    return HttpResponse.json({
      items,
      nextCursor: into.length > start + items.length && last ? base64url(last.id) : null,
    })
  }),

  http.get('/api/v1/projects/:project/envs/:env/promotions/:id', ({ params }) => {
    const denied = refuse(String(params.project), 'viewer')
    if (denied) return denied
    const record = state.promotions.find(
      (candidate) => candidate.id === String(params.id) && candidate.to === String(params.env),
    )
    return record ? HttpResponse.json(record) : envelope(404, 'not_found', NO_SUCH_PROMOTION)
  }),
```

and, below the handlers array, the promotion double proper:

```ts
// ── the promotion double ────────────────────────────────────────────────────
//
// The shape of the API's compare, promote and clone (spec §4–§7), with the
// gaps a screen test must not mistake for rules the API lacks:
//
//  - Only `main`'s version history is kept (`state.versions`): a promotion
//    into main appends versions with `promotedFrom`; into any other
//    environment it moves the document and appends nothing.
//  - The 20 000-document bound on a compare and a clone is not enforced.
//  - A promoted body is measured against nothing but the schema's presence
//    (§8.3); the save's per-field 422s are not re-keyed under `entries.N`.
//    A test about that placement arranges the envelope with `server.use`.
//  - The folder policy is `state.cliFolders`, not an `_index` body.
//  - A clone from any environment but main copies current bodies as the
//    published version: only main has the history to say what was live.

/** A compare scope entry as the API reads one. */
type Scope = { prefix: string; locales?: string[] }

/** The 429 the limiter answers once the per-actor budget is spent (§10). */
function rateLimited(): Response | null {
  if (state.promotionsUntilRateLimited === null) return null
  if (state.promotionsUntilRateLimited <= 0) return envelope(429, 'rate_limited', TOO_MANY)
  state.promotionsUntilRateLimited -= 1
  return null
}

/** The source's key, or the 422 for a source that is unknown or is the target. */
function readFrom(raw: unknown, target: string, heading = COULD_NOT_COMPARE): string | Response {
  if (typeof raw !== 'string' || !state.environments.some((env) => env.key === raw)) {
    return invalid({ from: NO_SUCH_ENVIRONMENT }, heading)
  }
  if (raw === target) return invalid({ from: SAME_ENVIRONMENT }, heading)
  return raw
}

/** The scope, checked entry by entry as `parseScope` checks it. */
function readScope(raw: unknown, heading: string): Scope[] | Response {
  if (!Array.isArray(raw) || raw.length === 0) {
    return invalid({ scope: 'Name at least one folder, or "" for the whole project.' }, heading)
  }
  if (raw.length > MAX_SCOPE_ENTRIES) {
    return invalid({ scope: `Name at most ${MAX_SCOPE_ENTRIES} folders.` }, heading)
  }
  const fields: Record<string, string> = {}
  const scope: Scope[] = []
  raw.forEach((entry: { prefix?: unknown; locales?: unknown }, index) => {
    const prefix = typeof entry?.prefix === 'string' ? entry.prefix : null
    if (prefix === null || !isValidPrefix(prefix)) fields[`scope.${index}.prefix`] = BAD_PREFIX
    let locales: string[] | undefined
    if (entry?.locales !== undefined) {
      if (!Array.isArray(entry.locales) || entry.locales.length === 0) {
        fields[`scope.${index}.locales`] =
          'Name at least one locale, or leave this out for all of them.'
      } else {
        locales = entry.locales.map(String)
        const unknown = locales.find((locale) => !fx.project.locales.includes(locale))
        if (unknown !== undefined) {
          fields[`scope.${index}.locales`] = `This project does not have a ${unknown} locale.`
        }
      }
    }
    scope.push({ prefix: prefix ?? '', ...(locales ? { locales } : {}) })
  })
  return Object.keys(fields).length > 0 ? invalid(fields, heading) : scope
}

/** A compare page size: a JSON number 1–500, or the default when absent. */
function compareLimitOf(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return DEFAULT_COMPARE
  return Number.isInteger(raw) && (raw as number) >= 1 && (raw as number) <= MAX_COMPARE
    ? (raw as number)
    : undefined
}

function inScope(scope: Scope[], key: string, locale: string): boolean {
  return scope.some(
    (entry) => key.startsWith(entry.prefix) && (!entry.locales || entry.locales.includes(locale)),
  )
}

function underAnyPrefix(scope: Scope[], key: string): boolean {
  return scope.some((entry) => key.startsWith(entry.prefix))
}

/** "Present" in the sense of §4.3: a row with a current version. */
function head(document: DocumentView | undefined): DocumentView | null {
  return document && document.version !== null ? document : null
}

/** The document's own `searchable`, or `null` where the folder decides. */
function ownSearchable(document: DocumentView): boolean | null {
  return document.searchableSource === 'document' ? document.searchable : null
}

/** Whether `title`, `order`, `tags`, `searchable` or `schema` differ (§4.2). */
function metadataDiffers(a: DocumentView, b: DocumentView): boolean {
  return (
    a.title !== b.title ||
    a.order !== b.order ||
    JSON.stringify(a.tags) !== JSON.stringify(b.tags) ||
    ownSearchable(a) !== ownSearchable(b) ||
    a.schema !== b.schema
  )
}

/** Whether any locale of `key` is live in `documents`. */
function holds(documents: Map<DocumentId, DocumentView>, key: string): boolean {
  for (const document of documents.values()) if (document.key === key && head(document)) return true
  return false
}

/**
 * The keys a source head's references name that are neither live in the
 * target nor under a prefix of the scope (§4.2).
 */
function missingRefsOf(
  source: DocumentView,
  target: Map<DocumentId, DocumentView>,
  scope: Scope[],
): string[] {
  const keys = [...new Set(referencesIn(source).map((reference) => reference.key))]
  return keys.filter((key) => !holds(target, key) && !underAnyPrefix(scope, key))
}

/** One `key@locale` classified, exactly as §4.3 has it. */
function classify(
  a: DocumentView | null,
  b: DocumentView | null,
  target: Map<DocumentId, DocumentView>,
  scope: Scope[],
): CompareItem {
  const shown = (a ?? b) as DocumentView
  const status: CompareItem['status'] = !b
    ? 'added'
    : !a
      ? 'removed'
      : a.contentHash === b.contentHash
        ? 'unchanged'
        : 'changed'
  return {
    key: shown.key,
    locale: shown.locale,
    status,
    type: shown.type,
    targetType: b?.type ?? null,
    title: shown.title,
    sourceVersion: a?.version ?? null,
    sourceHash: a?.contentHash ?? null,
    targetVersion: b?.version ?? null,
    targetHash: b?.contentHash ?? null,
    metadataDiffers: a !== null && b !== null && metadataDiffers(a, b),
    missingRefs: a ? missingRefsOf(a, target, scope) : [],
  }
}

/** The whole report, sorted `(key, locale)`, over every locale the project has. */
function compareRows(from: string, to: string, scope: Scope[]): CompareItem[] {
  const source = documentsIn(from)
  const target = documentsIn(to)
  const rows: CompareItem[] = []
  for (const id of new Set([...source.keys(), ...target.keys()])) {
    const a = head(source.get(id))
    const b = head(target.get(id))
    if (!a && !b) continue
    const { key, locale } = (a ?? b) as DocumentView
    if (!fx.project.locales.includes(locale) || !inScope(scope, key, locale)) continue
    rows.push(classify(a, b, target, scope))
  }
  return rows.sort(byKeyThenLocale)
}

function summaryOf(rows: CompareItem[]): NonNullable<CompareResponse['summary']> {
  const summary = { added: 0, changed: 0, removed: 0, unchanged: 0 }
  for (const row of rows) summary[row.status] += 1
  return summary
}

type PromoteInput = {
  from?: unknown
  scope?: unknown
  entries?: { key?: unknown; locale?: unknown; baseHash?: unknown }[]
  publish?: unknown
  message?: unknown
}

/** One entry of a promotion, read against both environments. */
type Prepared = {
  index: number
  key: string
  locale: string
  id: DocumentId
  /** `undefined` for "whatever is there", `null` for "nothing", a hash otherwise. */
  baseHash: string | null | undefined
  source: DocumentView | null
  target: DocumentView | null
}

/**
 * The write order of §5.2: every `_index`, then every schema, then the rest,
 * and the default locale before the others within each group.
 */
function writeOrder(a: Prepared, b: Prepared): number {
  const rank = (entry: Prepared) =>
    INDEX_KEY.test(entry.key) ? 0 : entry.key.startsWith(SCHEMAS_PREFIX) ? 1 : 2
  const byGroup = rank(a) - rank(b)
  if (byGroup !== 0) return byGroup
  const aDefault = a.locale === fx.project.defaultLocale ? 0 : 1
  const bDefault = b.locale === fx.project.defaultLocale ? 0 : 1
  return aDefault - bDefault || a.index - b.index
}

/** The live documents in `documents` that point at `key`, once each. */
function referrersIn(documents: Map<DocumentId, DocumentView>, key: string): InUse['usedBy'] {
  const usedBy: InUse['usedBy'] = []
  for (const document of [...documents.values()].sort(byKeyThenLocale)) {
    if (usedBy.length >= MAX_USED_BY) break
    if (referencesIn(document).some((reference) => reference.key === key)) {
      usedBy.push({ key: document.key, locale: document.locale })
    }
  }
  return usedBy
}

/** `PromotionSummaryView`: the record without its entries. */
function summaryView(record: PromotionView): PromotionSummaryView {
  const { entries: _entries, ...summary } = record
  return summary
}

function countResults(results: PromoteResult[]): PromotionView['counts'] {
  const counts = { created: 0, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 }
  for (const result of results) {
    if (result.status === 'not-found') counts.notFound += 1
    else counts[result.status] += 1
    if (result.publishStatus === 'published') counts.published += 1
  }
  return counts
}

/**
 * `PromotionService.promote` (§5.2), stage by stage: validate every entry and
 * report together; read the source heads; the folder policy of the whole set;
 * every base; the writes in order; the deletions guarded together; publish;
 * the record. A refusal at any stage writes nothing.
 */
function promoteInto(target: string, body: PromoteInput): Response {
  const from = readFrom(body.from, target, COULD_NOT_PROMOTE)
  if (isResponse(from)) return from
  const scope = body.scope === undefined ? null : readScope(body.scope, COULD_NOT_PROMOTE)
  if (isResponse(scope)) return scope
  const raw = Array.isArray(body.entries) ? body.entries : []
  if (raw.length === 0) return invalid({ entries: 'Send at least one entry.' }, COULD_NOT_PROMOTE)
  if (raw.length > MAX_BATCH_ENTRIES) return invalid({ entries: TOO_MANY_ENTRIES }, COULD_NOT_PROMOTE)

  // 1. Validate.
  const fields: Record<string, string> = {}
  const seen = new Set<DocumentId>()
  const source = documentsIn(from)
  const targetDocuments = documentsIn(target)
  const prepared: Prepared[] = []
  raw.forEach((entry, index) => {
    const key = typeof entry.key === 'string' ? entry.key : ''
    const locale = typeof entry.locale === 'string' ? entry.locale : fx.project.defaultLocale
    if (!isValidKey(key)) {
      fields[`entries.${index}.key`] = KEY_MESSAGE
      return
    }
    if (!fx.project.locales.includes(locale)) {
      fields[`entries.${index}.locale`] = `This project does not have a ${locale} locale.`
      return
    }
    const id = documentId(key, locale)
    if (seen.has(id)) fields[`entries.${index}.key`] = DUPLICATE_ENTRY
    seen.add(id)
    if (scope && !underAnyPrefix(scope, key)) fields[`entries.${index}.key`] = OUTSIDE_PREFIXES
    else if (scope && !inScope(scope, key, locale)) fields[`entries.${index}.locale`] = OUTSIDE_LOCALES
    prepared.push({
      index,
      key,
      locale,
      id,
      baseHash:
        entry.baseHash === undefined ? undefined : entry.baseHash === null ? null : String(entry.baseHash),
      // 2. The source heads.
      source: head(source.get(id)),
      target: head(targetDocuments.get(id)),
    })
  })
  if (Object.keys(fields).length > 0) return invalid(fields, COULD_NOT_PROMOTE)

  // 3. Folder policy, for the whole set.
  const forbidden: Record<string, string> = {}
  for (const entry of prepared) {
    const folder = state.cliFolders.find((prefix) => entry.key.startsWith(prefix))
    if (folder) forbidden[entry.key] = `Folder ${folder} accepts changes only from the CLI.`
  }
  if (Object.keys(forbidden).length > 0) {
    return HttpResponse.json(
      { error: 'batch_forbidden', message: BATCH_FORBIDDEN, fields: forbidden },
      { status: 403 },
    )
  }

  // 4. Bases.
  const conflicts = prepared
    .filter(
      (entry) => entry.baseHash !== undefined && entry.baseHash !== (entry.target?.contentHash ?? null),
    )
    .map((entry) => ({
      key: entry.key,
      locale: entry.locale,
      remoteVersion: entry.target?.version ?? null,
      remoteHash: entry.target?.contentHash ?? null,
    }))
  if (conflicts.length > 0) {
    return HttpResponse.json(
      { error: 'base_mismatch', message: BASE_MISMATCH, conflicts },
      { status: 409 },
    )
  }

  // 5. What a write would refuse: a type change, a schema the target lacks.
  const refused: Record<string, string> = {}
  const arriving = new Set(prepared.filter((entry) => entry.source).map((entry) => entry.key))
  for (const entry of prepared) {
    if (!entry.source) continue
    if (entry.target && entry.target.type !== entry.source.type) {
      refused[`entries.${entry.index}.type`] =
        `This document is ${entry.target.type} in ${target} and ${entry.source.type} in ${from}. ` +
        `Delete it in ${target} first.`
      continue
    }
    if (entry.source.type !== 'json' || isReservedKey(entry.key)) continue
    const name = entry.source.schema ?? (target === fx.environments[0].key ? defaultSchemaFor(entry.key) : null)
    if (name === null) continue
    const schemaKey = `${SCHEMAS_PREFIX}${name}`
    if (!holds(targetDocuments, schemaKey) && !arriving.has(schemaKey)) {
      refused[`entries.${entry.index}.schema`] =
        `No schema "${name}" in ${target}; promote ${schemaKey} with it.`
    }
  }
  if (Object.keys(refused).length > 0) return invalid(refused, COULD_NOT_PROMOTE)

  // 6. Deletions, guarded together against what is still live in the target.
  const deleting = new Set(prepared.filter((entry) => !entry.source).map((entry) => entry.key))
  for (const entry of prepared) {
    if (entry.source || !entry.target) continue
    const usedBy = referrersIn(targetDocuments, entry.key).filter((use) => !deleting.has(use.key))
    if (usedBy.length > 0) {
      return HttpResponse.json({ error: 'in_use', message: IN_USE, usedBy }, { status: 409 })
    }
  }

  // 7. Writes, then deletions, then publish — all of it, or none of it.
  const publish = body.publish === true
  const message =
    typeof body.message === 'string' && body.message.trim() !== ''
      ? body.message
      : `Promoted from ${from}`
  const isMain = target === fx.environments[0].key
  const results = new Map<number, PromoteResult>()
  for (const entry of [...prepared].sort(writeOrder)) {
    const { key, locale, id } = entry
    if (!entry.source) {
      if (!entry.target) {
        results.set(entry.index, { key, locale, status: 'not-found', version: null, publishStatus: null })
        continue
      }
      targetDocuments.delete(id)
      if (isMain) state.versions.delete(id)
      results.set(entry.index, { key, locale, status: 'deleted', version: null, publishStatus: null })
      continue
    }
    const existing = entry.target
    let status: PromoteResult['status']
    let version: number
    if (!existing) {
      status = 'created'
      version = 1
    } else if (existing.contentHash === entry.source.contentHash) {
      status = metadataDiffers(entry.source, existing) ? 'updated' : 'unchanged'
      version = existing.version ?? 1
    } else {
      status = 'updated'
      version = (existing.version ?? 0) + 1
    }
    const written: DocumentView = {
      ...(existing ?? entry.source),
      key,
      locale,
      type: entry.source.type,
      title: entry.source.title,
      order: entry.source.order,
      tags: [...entry.source.tags],
      searchable: entry.source.searchable,
      searchableSource: entry.source.searchableSource,
      schema: entry.source.schema,
      content: structuredClone(entry.source.content),
      contentHash: entry.source.contentHash,
      version,
      publishedVersion: existing?.publishedVersion ?? null,
      createdBy: existing?.createdBy ?? `user:${state.me?.id ?? 'u1'}`,
      createdAt: existing?.createdAt ?? NOW,
      updatedAt: NOW,
    }
    let publishStatus: PromoteResult['publishStatus'] = null
    if (publish) {
      publishStatus = written.publishedVersion === version ? 'unchanged' : 'published'
      if (publishStatus === 'published') {
        if (isMain) markPublished(id, written.publishedVersion, version)
        written.publishedVersion = version
      }
    }
    targetDocuments.set(id, written)
    if (isMain && version !== existing?.version) {
      const history = state.versions.get(id) ?? []
      state.versions.set(id, [
        fx.versionView({
          number: version,
          contentHash: written.contentHash,
          message,
          createdBy: written.createdBy,
          publishedAt: publishStatus === 'published' ? PUBLISHED_AT : null,
          promotedFrom: { env: from, version: entry.source.version ?? 1 },
          content: written.content,
        }),
        ...history,
      ])
    }
    results.set(entry.index, { key, locale, status, version, publishStatus })
  }
  const ordered = prepared.map((entry) => results.get(entry.index) as PromoteResult)

  // 8. The record.
  const record: PromotionView = {
    id: `pr${state.promotions.length + 1}`,
    kind: 'promote',
    from,
    to: target,
    actor: `user:${state.me?.id ?? 'u1'}`,
    at: NOW,
    scope,
    publish,
    message,
    counts: countResults(ordered),
    entries: ordered.map(
      (result): PromotionEntry => ({
        key: result.key,
        locale: result.locale,
        status: result.status,
        version: result.version,
        published: result.publishStatus === 'published',
      }),
    ),
  }
  state.promotions.unshift(record)
  const response: PromoteResponse = { promotion: record.id, results: ordered }
  return HttpResponse.json(response)
}

/**
 * A clone (§6.1): one version per document, two with a draft when asked, and
 * a record with the count. Only main's published bodies can be told from its
 * drafts — `contentIn` reads main's history — so a clone of any other
 * environment copies current bodies as the published version.
 */
function cloneInto(environment: EnvironmentView, from: string, includeDrafts: boolean): void {
  const copied = new Map<DocumentId, DocumentView>()
  for (const [id, document] of documentsIn(from)) {
    const published = document.publishedVersion !== null
    if (!published && !includeDrafts) continue
    const hasDraft = published && document.publishedVersion !== document.version
    const live = published && from === fx.environments[0].key ? contentIn(document, 'published') : null
    const content = hasDraft && !includeDrafts && live ? live.value : document.content
    copied.set(id, {
      ...structuredClone(document),
      content,
      contentHash: hash(content),
      version: published && hasDraft && includeDrafts ? 2 : 1,
      publishedVersion: published ? 1 : null,
      createdAt: NOW,
      updatedAt: NOW,
    })
  }
  state.envDocuments.set(environment.key, copied)
  state.promotions.unshift({
    id: `pr${state.promotions.length + 1}`,
    kind: 'clone',
    from,
    to: environment.key,
    actor: `user:${state.me?.id ?? 'u1'}`,
    at: NOW,
    scope: null,
    publish: false,
    message: `Cloned from ${from}`,
    counts: { created: copied.size, updated: 0, unchanged: 0, deleted: 0, notFound: 0, published: 0 },
    entries: [],
  })
}
```

`byKeyThenLocale` in the handlers file already exists for `DocumentView`s; widen its parameter type to `{ key: string; locale: string }` so a `CompareItem` and a `ListCursor` sort by it too. `contentIn`, `markPublished`, `PUBLISHED_AT`, `referencesIn`, `MAX_USED_BY`, `defaultSchemaFor`, `isReservedKey`, `INDEX_KEY` and `SCHEMAS_PREFIX` are the file's existing helpers and imports.

Run: `npm test -w apps/dashboard -- test/api/promotion test/api` — PASS. The whole suite still passes: the only existing handler that changed reads `main` for every document test there is.

- [ ] **Step 7: Lint, and commit**

Run: `npm run lint` and `npm test -w apps/dashboard` — PASS.

```bash
git add -A
git commit -m "feat(dashboard): consume the promotion contract, with a double that answers it

The regenerated types, the query keys, the 409 base_mismatch envelope on
ApiError, the pure decisions a promotion screen is made of (chunking,
counts, the sentences that count things, entries.N re-keying), the four
hooks, and an msw double with a second environment's documents so one
compare answers every status — baseHash honoured, per-entry 422s, in_use
and batch_forbidden reachable, a listing, a record, and a clone that
creates an environment in the fixture list."
```

---

### Task 2: `BodyDiff` — two bodies side by side — "Compare with draft" in the version viewer, and "Promoted from" in the history

**Files:**
- Modify: `apps/dashboard/package.json`, `package-lock.json` (`@codemirror/merge`)
- Create: `src/components/versions/body-diff.tsx`
- Modify: `src/components/versions/version-viewer.tsx`, `src/components/versions/version-mode.tsx`, `src/components/versions/version-list.tsx`
- Test: `test/versions/body-diff.test.tsx`, `test/versions/version-viewer.test.tsx`, `test/versions/version-list.test.tsx`

**Interfaces:**
- Consumes: `contentLabel`, `readOnlyLabel`, `readOnlyExtension` from `components/editor/content-label`; `serialiseContent` from `components/editor/use-document-draft`; `useMediaQuery`; `DocumentType`.
- Produces: `interface DiffSide { label: string; value: string | null; whenEmpty: string }` and `BodyDiff({ type: DocumentType; left: DiffSide; right: DiffSide })` — two read-only CodeMirror documents beside each other through `@codemirror/merge`'s `MergeView`, each named `readOnlyLabel(label)` (`main · v3 content, read-only`) with the label drawn as a bar above its pane, the language extension of `type` on a side that has a value and none on a side drawing its `whenEmpty` sentence, change chunks marked, and the two panes stacked when `(max-width: 1024px)` matches (`data-layout="stacked"` on the wrapper).
- Produces: `VersionViewer` gains `draft: unknown` (the current draft's content) and a "Compare with draft" toggle (`aria-pressed`), present only while `head !== null`; on, the body is `BodyDiff` with left `v<number>` and right `Draft v<head>`.
- Produces: `VersionList` draws `promotedFrom` under the message — `Promoted from staging (v7)` or, for a version whose message is exactly `Cloned from <env>`, `Cloned from main (v3)` — and exports `author(createdBy, me)`.

- [ ] **Step 1: Install `@codemirror/merge`, at the version the registry answers**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm view @codemirror/merge version
```

Expected: `6.12.2` (the version the spec verified on 2026-09-12). Then, with whatever it answered:

```bash
npm install @codemirror/merge@^<answered version> -w apps/dashboard
grep -n '"@codemirror/merge"' apps/dashboard/package.json
```

Expected: `"@codemirror/merge": "^6.12.2"` (or the newer patch the registry answered) among the dashboard's `dependencies`, in alphabetical order between `@codemirror/lint` and `@codemirror/state`. `@codemirror/merge` depends on `@codemirror/view ^6.17.0` and `@codemirror/state ^6.0.0`, both already satisfied; `npm ls @codemirror/view` shows one copy.

- [ ] **Step 2: RED — `BodyDiff`**

`test/versions/body-diff.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { BodyDiff } from '@/components/versions/body-diff'

const LEFT = { label: 'main · v3', value: '{\n  "title": "Hello"\n}', whenEmpty: 'Nothing in main.' }
const RIGHT = {
  label: 'staging · v7',
  value: '{\n  "title": "Hello from staging"\n}',
  whenEmpty: 'Nothing in staging.',
}

/** jsdom has no media queries; a test about the narrow layout says it is narrow. */
function pretendWidth(matches: boolean) {
  const original = window.matchMedia
  window.matchMedia = (query: string) =>
    ({ ...original(query), matches, media: query }) as MediaQueryList
  return () => {
    window.matchMedia = original
  }
}

describe('BodyDiff', () => {
  it('draws two read-only documents, each named for the side it shows', () => {
    render(<BodyDiff type="json" left={LEFT} right={RIGHT} />)
    const left = screen.getByRole('textbox', { name: 'main · v3 content, read-only' })
    const right = screen.getByRole('textbox', { name: 'staging · v7 content, read-only' })
    expect(left).toHaveTextContent('"title": "Hello"')
    expect(right).toHaveTextContent('"title": "Hello from staging"')
    // Read-only in the strong sense: no contenteditable to type into.
    expect(left).not.toHaveAttribute('contenteditable', 'true')
    expect(right).not.toHaveAttribute('contenteditable', 'true')
    // And the labels are on screen, not only in the accessible name.
    expect(screen.getByText('main · v3')).toBeInTheDocument()
    expect(screen.getByText('staging · v7')).toBeInTheDocument()
  })

  it('marks the lines that differ', () => {
    const { container } = render(<BodyDiff type="json" left={LEFT} right={RIGHT} />)
    expect(container.querySelectorAll('.cm-changedLine').length).toBeGreaterThan(0)
  })

  it('draws the sentence for a side that holds nothing, and marks the whole other side', () => {
    const { container } = render(
      <BodyDiff type="json" left={{ ...LEFT, value: null }} right={RIGHT} />,
    )
    expect(screen.getByRole('textbox', { name: 'main · v3 content, read-only' })).toHaveTextContent(
      'Nothing in main.',
    )
    expect(container.querySelectorAll('.cm-changedLine').length).toBeGreaterThan(0)
  })

  it('sits side by side when there is room, and stacks at 1024 px', () => {
    const wide = render(<BodyDiff type="md" left={LEFT} right={RIGHT} />)
    expect(wide.container.querySelector('[data-layout]')).toHaveAttribute('data-layout', 'side-by-side')
    wide.unmount()

    const restore = pretendWidth(true)
    try {
      const narrow = render(<BodyDiff type="md" left={LEFT} right={RIGHT} />)
      expect(narrow.container.querySelector('[data-layout]')).toHaveAttribute('data-layout', 'stacked')
    } finally {
      restore()
    }
  })

  it('redraws when a side changes rather than showing the old text', () => {
    const { rerender } = render(<BodyDiff type="json" left={LEFT} right={RIGHT} />)
    rerender(
      <BodyDiff
        type="json"
        left={LEFT}
        right={{ ...RIGHT, label: 'staging · v8', value: '{\n  "title": "Newer"\n}' }}
      />,
    )
    expect(screen.getByRole('textbox', { name: 'staging · v8 content, read-only' })).toHaveTextContent(
      '"title": "Newer"',
    )
    expect(screen.queryByText('staging · v7')).toBeNull()
  })
})
```

Run: `npm test -w apps/dashboard -- test/versions/body-diff` — FAIL, module missing.

- [ ] **Step 3: GREEN — `src/components/versions/body-diff.tsx`**

```tsx
import { useEffect, useRef } from 'react'
import { cn } from 'cn'
import { MergeView } from '@codemirror/merge'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { EditorView, showPanel } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import { contentLabel, readOnlyExtension, readOnlyLabel } from '@/components/editor/content-label'
import { useMediaQuery } from '@/lib/use-media-query'
import type { DocumentType } from '@/api/hooks/documents'

/**
 * Below this the two panes stop being readable beside each other (spec
 * §9.10) — the same width the Markdown editor folds its preview at, so the
 * two screens that show two documents at once fold at one place.
 */
const NARROW = '(max-width: 1024px)'

/** One side of a diff: what it is called, and what it holds. */
export interface DiffSide {
  /** `main · v3`, `staging · v7`, `Draft v5` — an environment key stays in mono. */
  label: string
  /** The body as text, or `null` for a side that holds nothing. */
  value: string | null
  /** Drawn in place of a body this side does not have: `Nothing in main.` */
  whenEmpty: string
}

interface BodyDiffProps {
  type: DocumentType
  left: DiffSide
  right: DiffSide
}

/** The grammar a body is read with; none for plain text, none for a sentence. */
function language(type: DocumentType): Extension[] {
  return type === 'json' ? [json()] : type === 'md' ? [markdown()] : []
}

/**
 * The side's name as a bar above its pane. Inside the editor rather than
 * above the whole diff, so that when the panes stack the name stays with
 * the pane it names. Hidden from assistive technology: the pane's own
 * accessible name already says it, and saying it twice is noise.
 */
function labelPanel(text: string): Extension {
  return showPanel.of(() => {
    const dom = document.createElement('div')
    dom.className = 'cm-body-diff-label'
    dom.setAttribute('aria-hidden', 'true')
    dom.textContent = text
    return { dom, top: true }
  })
}

/**
 * Two bodies of one key, beside each other, with the chunks that differ
 * marked (spec §9.4).
 *
 * `@codemirror/merge`'s `MergeView` rather than a text diff drawn by hand:
 * it is the editor's own family, so a body reads here exactly as it reads in
 * the editor — same grammar, same line wrapping — and the diff is what it
 * already does. Built imperatively and torn down with the component, because
 * a `MergeView` owns two `EditorView`s that React cannot render for it; every
 * prop that changes what is drawn is in the effect's dependencies, so a new
 * version on either side is a new view rather than a stale one.
 *
 * Read-only in the strong sense on both sides (`readOnlyExtension`): nobody
 * is offered a field that silently discards what they type. No revert
 * controls — there is nothing here to revert into; a promotion is the
 * footer's job, and a restore is the viewer's.
 *
 * A side with nothing to show draws its `whenEmpty` sentence as its document,
 * with no grammar, so the whole other side is marked as the change it is.
 */
export function BodyDiff({ type, left, right }: BodyDiffProps) {
  const parent = useRef<HTMLDivElement>(null)
  const narrow = useMediaQuery(NARROW)

  useEffect(() => {
    const dom = parent.current
    if (!dom) return
    const side = ({ label, value, whenEmpty }: DiffSide) => ({
      doc: value ?? whenEmpty,
      extensions: [
        ...(value === null ? [] : language(type)),
        labelPanel(label),
        contentLabel(readOnlyLabel(label)),
        readOnlyExtension,
        EditorView.lineWrapping,
      ],
    })
    const view = new MergeView({
      a: side(left),
      b: side(right),
      parent: dom,
      highlightChanges: true,
      gutter: true,
      collapseUnchanged: { margin: 3, minSize: 4 },
    })
    return () => view.destroy()
  }, [type, left.label, left.value, left.whenEmpty, right.label, right.value, right.whenEmpty])

  return (
    <div
      ref={parent}
      data-layout={narrow ? 'stacked' : 'side-by-side'}
      className={cn(
        'overflow-hidden rounded-lg border text-sm',
        '[&_.cm-mergeViewEditor]:min-w-0 [&_.cm-mergeViewEditors]:min-w-0',
        '[&_.cm-editor]:max-h-[60vh]',
        '[&_.cm-body-diff-label]:border-b [&_.cm-body-diff-label]:bg-muted [&_.cm-body-diff-label]:px-2 [&_.cm-body-diff-label]:py-1 [&_.cm-body-diff-label]:font-mono [&_.cm-body-diff-label]:text-xs [&_.cm-body-diff-label]:text-muted-foreground',
        // Stacked: the merge view lays its two panes out as a flex row, and
        // a column is the whole of what "stacked" means.
        narrow && '[&_.cm-mergeViewEditors]:flex-col [&_.cm-mergeViewEditor+.cm-mergeViewEditor]:border-t',
      )}
    />
  )
}
```

Run: `npm test -w apps/dashboard -- test/versions/body-diff` — PASS. If `MergeView` throws in jsdom for a browser API it needs that jsdom lacks (the symptom is a `TypeError: … is not a function` naming a DOM method on the first render), add the missing method beside the other stand-ins in `test/setup.ts` with a two-line comment saying which library needs it, and say so in the commit body. The `Range.prototype.getClientRects` and `ResizeObserver` stand-ins already there cover what `EditorView` itself needs.

- [ ] **Step 4: RED — "Compare with draft" and "Promoted from"**

`test/versions/version-viewer.test.tsx`:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { VersionViewer } from '@/components/versions/version-viewer'

const v1 = fx.versionView({ number: 1, content: { title: 'First words' } })

describe('VersionViewer', () => {
  it('offers to compare with the draft, and draws both when asked', async () => {
    render(
      <VersionViewer
        version={v1}
        type="json"
        head={3}
        draft={{ title: 'Third draft' }}
        onBack={vi.fn()}
        onRestore={vi.fn()}
        restoring={false}
      />,
    )
    expect(screen.getByRole('textbox', { name: 'v1 content, read-only' })).toHaveTextContent(
      '"title": "First words"',
    )
    const compare = screen.getByRole('button', { name: 'Compare with draft' })
    expect(compare).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(compare)
    expect(compare).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('textbox', { name: 'v1 content, read-only' })).toHaveTextContent(
      '"title": "First words"',
    )
    expect(screen.getByRole('textbox', { name: 'Draft v3 content, read-only' })).toHaveTextContent(
      '"title": "Third draft"',
    )
    // The two other actions are unchanged by the comparison.
    expect(screen.getByRole('button', { name: 'Back to draft' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Restore as new draft' })).toBeInTheDocument()

    await userEvent.click(compare)
    expect(screen.queryByRole('textbox', { name: 'Draft v3 content, read-only' })).toBeNull()
  })

  it('has nothing to compare with when the document has no draft', () => {
    render(
      <VersionViewer
        version={v1}
        type="json"
        head={null}
        draft={undefined}
        onBack={vi.fn()}
        onRestore={vi.fn()}
        restoring={false}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Compare with draft' })).toBeNull()
  })
})
```

`test/versions/version-list.test.tsx`:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { fx } from '../msw/fixtures'
import { author, VersionList } from '@/components/versions/version-list'

describe('VersionList', () => {
  it('says where a promoted version came from, under its message', () => {
    render(
      <VersionList
        versions={[
          fx.versionView({
            number: 4,
            message: 'Release 2026-09-12',
            promotedFrom: { env: 'staging', version: 7 },
          }),
          fx.versionView({ number: 3 }),
        ]}
        me="u1"
        onView={vi.fn()}
      />,
    )
    const promoted = screen.getByText('Release 2026-09-12').closest('li') as HTMLElement
    expect(promoted).toHaveTextContent('Promoted from staging (v7)')
    const saved = screen.getByText('v3').closest('li') as HTMLElement
    expect(saved).not.toHaveTextContent('Promoted from')
  })

  it('says "Cloned from" for the version a clone wrote', () => {
    render(
      <VersionList
        versions={[
          fx.versionView({
            number: 1,
            message: 'Cloned from main',
            promotedFrom: { env: 'main', version: 3 },
          }),
        ]}
        me="u1"
        onView={vi.fn()}
      />,
    )
    expect(screen.getByText('Cloned from main (v3)')).toBeInTheDocument()
  })
})

describe('author', () => {
  it('names the signed-in person "you", a key by its id, and leaves the rest alone', () => {
    expect(author('user:u1', 'u1')).toBe('you')
    expect(author('user:u2', 'u1')).toBe('user u2')
    expect(author('key:qk_deadbeef', 'u1')).toBe('key qk_deadbeef')
    expect(author('robot', 'u1')).toBe('robot')
  })
})
```

Run: `npm test -w apps/dashboard -- test/versions/version-viewer test/versions/version-list` — FAIL (no toggle, no `draft` prop, no `promotedFrom` line, `author` not exported).

- [ ] **Step 5: GREEN — the viewer, the mode and the list**

`src/components/versions/version-viewer.tsx` — the props gain, after `head`:

```tsx
  /**
   * The current draft's content, for "Compare with draft": what this version
   * would be restored *over*. `undefined` when there is no draft, which is
   * also when there is no `head`.
   */
  draft: unknown
```

and the component becomes:

```tsx
export function VersionViewer({
  version,
  type,
  head,
  draft,
  onBack,
  onRestore,
  restoring,
}: VersionViewerProps) {
  // Whether the two bodies are on screen rather than the one. Local to the
  // viewer: it is a way of looking, and viewing another version starts over.
  const [comparing, setComparing] = useState(false)
  const past = serialiseContent(type, version.content)

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <Banner tone="info">
        <span className="flex flex-wrap items-center gap-3">
          {head === null
            ? `Viewing v${version.number}.`
            : `Viewing v${version.number} — the current draft is v${head}`}
          <Button variant="outline" size="sm" onClick={onBack}>
            Back to draft
          </Button>
          <Button size="sm" disabled={restoring} onClick={onRestore}>
            Restore as new draft
          </Button>
          {/* A toggle, not a mode switch: the version stays on screen and the
              draft is drawn beside it, so "what would a restore change" is
              answered without leaving the version (spec §9.9). Nothing to
              compare against while there is no draft. */}
          {head === null ? null : (
            <Button
              variant="outline"
              size="sm"
              aria-pressed={comparing}
              onClick={() => setComparing((current) => !current)}
            >
              Compare with draft
            </Button>
          )}
        </span>
      </Banner>

      {comparing && head !== null ? (
        <BodyDiff
          type={type}
          left={{ label: `v${version.number}`, value: past, whenEmpty: 'Nothing in this version.' }}
          right={{
            label: `Draft v${head}`,
            value: serialiseContent(type, draft),
            whenEmpty: 'Nothing in the draft.',
          }}
        />
      ) : (
        <DocumentBody type={type} value={past} readOnly label={readOnlyLabel(`v${version.number}`)} />
      )}
    </div>
  )
}
```

with `useState` imported from `react` and `BodyDiff` from `./body-diff`.

`src/components/versions/version-mode.tsx` — the `<VersionViewer …>` gains `draft={doc.content}`, with a comment: the document the route loaded *is* the draft, and the viewer draws it beside the version it is showing.

`src/components/versions/version-list.tsx` — `author` becomes `export function author(…)`, and one helper joins it:

```tsx
/**
 * Where a promoted version came from, in the words the person who made it
 * would use.
 *
 * The view carries the environment and the version and not the kind: a clone
 * and a promotion are told apart by the message, which a clone always writes
 * as exactly `Cloned from <env>` (spec §6.1) and nothing else ever does — a
 * promotion's default is `Promoted from <env>` and a person's own message is
 * whatever they typed.
 */
function originOf(version: VersionView): string | null {
  const origin = version.promotedFrom
  if (!origin) return null
  const verb = version.message === `Cloned from ${origin.env}` ? 'Cloned' : 'Promoted'
  return `${verb} from ${origin.env} (v${origin.version})`
}
```

and the row draws it after the message, inside the same `<p>`:

```tsx
                {originOf(version) === null ? null : (
                  <span className="mt-0.5 block">{originOf(version)}</span>
                )}
```

(`VersionView` in `version-list.tsx` now has `promotedFrom` from the regenerated schema; nothing else in the row changes.)

Run: `npm test -w apps/dashboard -- test/versions` — PASS.

- [ ] **Step 6: Lint, the whole suite, and commit**

Run: `npm run lint` and `npm test -w apps/dashboard` — PASS. `test/routes/document-versions.test.tsx` still passes: the viewer's default state is the single body it always drew.

```bash
git add -A
git commit -m "feat(dashboard): draw two bodies of one key side by side, and say where a version came from

BodyDiff on @codemirror/merge — the editor's own family, so a body reads
in the diff as it reads in the editor — read-only on both sides, the
changed chunks marked, a sentence in place of a side that holds nothing,
and the two panes stacked at 1024 px. The version viewer gains Compare
with draft on it, and the history draws Promoted from staging (v7) or
Cloned from main (v3) under a version's message."
```

---

### Task 3: The Promote screen — the route and sidebar entry, the setup form, the drained results table with status chips, filters and select-by-status, and its states

**Files:**
- Create: `src/routes/_app/p.$project/promote.tsx`, `src/components/promote/{scope-form,compare-summary,status-chip,results-filters,results-table}.tsx`, `src/components/promote/use-selection.ts`
- Modify: `src/components/shell/project-nav.tsx`, `src/routeTree.gen.ts` (regenerated by the router plugin on the first run)
- Test: `test/shell/project-nav.test.tsx` (new), `test/promote/addresses.ts` (shared addresses), `test/promote/scope-form.test.tsx`, `test/promote/promote-page.test.tsx`

**Interfaces:**
- Consumes: `useCompare`, `CompareItem`, `CompareStatus`, `ScopeEntry`, `CompareSummary` (Task 1); `entryId`, `isTypeConflict`, `summarySentence`, `formatCount`, `MAX_SCOPE_ENTRIES` (Task 1); `isValidPrefix`, `isIndexKey`, `isSchemaKey` from `lib/key`; `useMyRole`.
- Produces: the route `/_app/p/$project/promote` with `validateSearch` `{ env?: string; from?: string; scope?: ScopeEntry[] }` — the compare request *is* the URL: with `scope` present the compare runs, without it the screen is in its pre-compare state. The page renders, in order: the heading, `ScopeForm`, the slot Task 6 fills with `RecentPromotions` (`{/* Recent promotions: Task 6 */}`), `CompareSummary`, `ResultsFilters`, the results area in one of its states, and the slot Task 5 fills with the footer.
- Produces, in `scope-form.tsx`: `resolveFrom(urlFrom, environments, target): string | undefined` (the `?from=` when it names another environment, else the project's default environment unless that is the target, else the first other one; `undefined` with no other environment); `rowsFrom(scope, projectLocales): ScopeRow[]` and `toScope(rows, projectLocales): ScopeEntry[]` (`locales` omitted when every project locale is on); `type ScopeRow = { prefix: string; locales: string[] }`; `ScopeForm({ project, environments, target, from, scope, refusal })` — owns its navigation: From changes `?from=`, To changes `?env=` (swapping the two when the source is chosen as target), Compare writes `?from=&scope=`.
- Produces: `StatusChip({ status })` — a `span` with an icon and the word `Added` / `Changed` / `Removed` / `Unchanged`; `STATUS_WORDS: Record<CompareStatus, string>`.
- Produces: `CompareSummary({ summary, to, from, loaded, total, draining, refetching, onCompareAgain })`.
- Produces: `type StatusFilter = Record<CompareStatus, boolean>`; `DEFAULT_FILTER` (`unchanged: false`, the rest `true`); `ResultsFilters({ filter, onFilter, query, onQuery, to, onSelect })` with `onSelect(choice: 'added' | 'changed' | 'removed' | 'shown' | 'clear')`.
- Produces: `useSelection() → { selected: ReadonlyMap<string, string | null>; count: number; isSelected(id): boolean; toggle(item): void; selectMany(items): void; deselectMany(ids): void; clear(): void; reconcile(items): void }` — keyed by `entryId`, remembering the `targetHash` each row was selected against; `reconcile` keeps only the rows still present with the same `targetHash`; a type-conflict row is never selected.
- Produces: `ResultsTable({ items, isSelected, onToggle, expanded, onToggleExpanded, expandedRow? })` — a `table` captioned `Comparison`; `expanded: ReadonlySet<string>`; `expandedRow?: (item: CompareItem) => ReactNode` is the slot Task 4 fills; `ResultsTableSkeleton()` — the real header over eight skeleton rows inside a `status` region named `Loading the comparison`.

- [ ] **Step 1: RED — the navigation**

`test/shell/project-nav.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { renderRoute } from '../render'

describe('the project sections', () => {
  it('lists Promote between Schemas and Settings, carrying the environment', async () => {
    await renderRoute('/p/acme/promote?env=staging')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    expect(within(sections).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Documents',
      'Schemas',
      'Promote',
      'Settings',
    ])
    expect(within(sections).getByRole('link', { name: 'Promote' })).toHaveAttribute(
      'href',
      '/p/acme/promote?env=staging',
    )
  })

  it('marks Promote as the current section, and nothing else, and says so in the breadcrumb', async () => {
    await renderRoute('/p/acme/promote')
    const sections = await screen.findByRole('navigation', { name: 'Project sections' })
    expect(sections.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(within(sections).getByRole('link', { name: 'Promote' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Promote')
  })
})
```

Run: `npm test -w apps/dashboard -- test/shell/project-nav` — FAIL (no route, no link).

- [ ] **Step 2: RED — the setup form**

`test/promote/scope-form.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { resolveFrom, rowsFrom, toScope } from '@/components/promote/scope-form'

const [main, staging] = fx.environments

describe('resolveFrom', () => {
  it('takes ?from= when it names another environment', () => {
    expect(resolveFrom('staging', fx.environments, main)).toBe('staging')
  })

  it('falls back to the default environment, unless that is the target', () => {
    expect(resolveFrom(undefined, fx.environments, staging)).toBe('main')
    expect(resolveFrom('main', fx.environments, main)).toBe('staging')
    expect(resolveFrom('gone', fx.environments, main)).toBe('staging')
  })

  it('is undefined with nothing to compare against', () => {
    expect(resolveFrom(undefined, [main], main)).toBeUndefined()
  })
})

describe('rowsFrom and toScope', () => {
  it('start with one empty row, every locale on, meaning everything', () => {
    expect(rowsFrom(undefined, ['en', 'de'])).toEqual([{ prefix: '', locales: ['en', 'de'] }])
  })

  it('leave the locales out of the scope when every one is on, and name them otherwise', () => {
    expect(
      toScope(
        [
          { prefix: 'landing/', locales: ['de', 'en'] },
          { prefix: 'docs/', locales: ['de'] },
        ],
        ['en', 'de'],
      ),
    ).toEqual([{ prefix: 'landing/' }, { prefix: 'docs/', locales: ['de'] }])
    expect(rowsFrom([{ prefix: 'docs/', locales: ['de'] }], ['en', 'de'])).toEqual([
      { prefix: 'docs/', locales: ['de'] },
    ])
  })
})

describe('the setup form', () => {
  it('defaults From to the other environment and To to the shell’s, and lists every locale on', async () => {
    await renderRoute('/p/acme/promote')
    expect(await screen.findByRole('combobox', { name: 'From' })).toHaveValue('staging')
    expect(screen.getByRole('combobox', { name: 'To' })).toHaveValue('main')
    // The target is not offered as a source.
    expect(
      within(screen.getByRole('combobox', { name: 'From' })).queryByRole('option', { name: 'Main' }),
    ).toBeNull()
    const folders = screen.getByRole('group', { name: 'Folders' })
    expect(within(folders).getByLabelText('Folder')).toHaveValue('')
    expect(within(folders).getByLabelText('Folder')).toHaveAccessibleDescription(
      'A folder path like landing/, or leave it empty for everything.',
    )
    expect(within(folders).getByRole('checkbox', { name: 'en' })).toBeChecked()
    expect(within(folders).getByRole('checkbox', { name: 'de' })).toBeChecked()
  })

  it('writes the source and the scope into the address when Compare is pressed', async () => {
    const { router } = await renderRoute('/p/acme/promote')
    const folders = await screen.findByRole('group', { name: 'Folders' })
    await userEvent.type(within(folders).getByLabelText('Folder'), 'landing/')
    await userEvent.click(within(folders).getByRole('checkbox', { name: 'de' }))
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }))

    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        from: 'staging',
        scope: [{ prefix: 'landing/', locales: ['en'] }],
      }),
    )
  })

  it('adds and removes folder rows, and stops at fifty with the reason on the button', async () => {
    await renderRoute('/p/acme/promote')
    const folders = await screen.findByRole('group', { name: 'Folders' })
    await userEvent.click(screen.getByRole('button', { name: 'Add folder' }))
    expect(within(folders).getAllByLabelText('Folder')).toHaveLength(2)
    await userEvent.click(within(folders).getAllByRole('button', { name: 'Remove' })[1])
    expect(within(folders).getAllByLabelText('Folder')).toHaveLength(1)
    // The first row has no Remove: the form always has at least one.
    expect(within(folders).queryByRole('button', { name: 'Remove' })).toBeNull()

    for (let i = 1; i < 50; i++) await userEvent.click(screen.getByRole('button', { name: 'Add folder' }))
    const add = screen.getByRole('button', { name: 'Add folder' })
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(add).toHaveAccessibleDescription('At most 50 folders in one compare.')
  })

  it('refuses a folder without its slash, and a row with no locale, under the row they are about', async () => {
    const { router } = await renderRoute('/p/acme/promote')
    const folders = await screen.findByRole('group', { name: 'Folders' })
    await userEvent.type(within(folders).getByLabelText('Folder'), 'landing')
    await userEvent.click(within(folders).getByRole('checkbox', { name: 'en' }))
    await userEvent.click(within(folders).getByRole('checkbox', { name: 'de' }))
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }))

    await waitFor(() =>
      expect(within(folders).getByLabelText('Folder')).toHaveAccessibleDescription(
        /Use a folder path ending in a slash, such as docs\/guides\/\./,
      ),
    )
    expect(within(folders).getByRole('group', { name: 'Locales' })).toHaveAccessibleDescription(
      'Choose at least one locale, or leave them all on.',
    )
    expect(router.state.location.search).toEqual({})
  })

  it('places the API’s own refusal under the row it names', async () => {
    // A prefix the browser lets through and the API refuses: staged straight
    // in the address, which is what a sent link is.
    await renderRoute('/p/acme/promote?from=staging&scope=%5B%7B%22prefix%22%3A%22landing%2F%22%2C%22locales%22%3A%5B%22fr%22%5D%7D%5D')
    const folders = await screen.findByRole('group', { name: 'Folders' })
    await waitFor(() =>
      expect(within(folders).getByRole('group', { name: 'Locales' })).toHaveAccessibleDescription(
        'This project does not have a fr locale.',
      ),
    )
    // A message about one row stays under that row, and nowhere else.
    expect(screen.queryByText('Could not compare the environments')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('changes the target through To, and swaps the two when the source is chosen', async () => {
    const { router } = await renderRoute('/p/acme/promote?from=staging')
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'To' }), 'staging')
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ env: 'staging', from: 'main' }),
    )
    expect(screen.getByRole('combobox', { name: 'From' })).toHaveValue('main')
    // The switcher in the sidebar agrees: To is the environment.
    expect(screen.getByRole('combobox', { name: 'Environment' })).toHaveTextContent('Staging')
  })

  it('says so when the project has nothing to compare with', async () => {
    state.environments = [structuredClone(main)]
    await renderRoute('/p/acme/promote')
    expect(await screen.findByText('Nothing to compare with')).toBeInTheDocument()
    expect(
      screen.getByText('This project has one environment. Add another in Settings to promote between them.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open environments' })).toHaveAttribute(
      'href',
      '/p/acme/settings/environments',
    )
    expect(screen.queryByRole('combobox', { name: 'From' })).toBeNull()
  })
})
```

Run: `npm test -w apps/dashboard -- test/promote/scope-form` — FAIL (module missing).

- [ ] **Step 3: RED — the results table, its states, the filters and the selection**

`test/promote/addresses.ts` — the two addresses every promote suite opens, in one place so a test file never imports another test file:

```ts
/** Everything, from staging into main: the report most promote tests read. */
export const EVERYTHING = '/p/acme/promote?from=staging&scope=%5B%7B%22prefix%22%3A%22%22%7D%5D'

/** `landing/` alone, so `landing/spring`'s reference to `components/hero` falls outside the scope. */
export const LANDING = '/p/acme/promote?from=staging&scope=%5B%7B%22prefix%22%3A%22landing%2F%22%7D%5D'
```

`test/promote/promote-page.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { gate } from '../msw/gate'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, documentsIn, state } from '../msw/state'
import { EVERYTHING } from './addresses'

const COMPARE = '/api/v1/projects/:project/envs/:env/compare'
const BROKE = 'The comparison service is unreachable.'

const table = () => screen.getByRole('table', { name: 'Comparison' })
const checkboxFor = (key: string, locale = 'en') =>
  screen.getByRole('checkbox', { name: `Select ${key} (${locale})` })
/** The row, found from the checkbox that names it: a row's name is its contents. */
const rowFor = (key: string, locale = 'en') => checkboxFor(key, locale).closest('tr') as HTMLElement

describe('the promote page before a compare', () => {
  it('says what it is and asks for a source, a scope and a press of Compare', async () => {
    await renderRoute('/p/acme/promote')
    expect(await screen.findByRole('heading', { name: 'Promote' })).toBeInTheDocument()
    expect(
      screen.getByText('Copy documents from one environment into another. Compare first; nothing changes until you promote.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Choose what to compare')).toBeInTheDocument()
    expect(screen.getByText('Pick a source, a scope, and press Compare.')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Comparison' })).toBeNull()
  })
})

describe('the results table', () => {
  it('draws a skeleton table under the real header while the report is in flight', async () => {
    const { held, release } = gate()
    server.use(
      http.post(COMPARE, async () => {
        await held
      }),
    )
    await renderRoute(EVERYTHING)
    const busy = await screen.findByRole('status', { name: 'Loading the comparison' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy.querySelectorAll('tbody tr')).toHaveLength(8)
    expect(within(busy).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Select',
      'Status',
      'Key',
      'Locale',
      'Type',
      'Title',
      'Versions',
      'Diff',
    ])
    release()
    expect(await screen.findByRole('table', { name: 'Comparison' })).toBeInTheDocument()
  })

  it('says how far a long report has got while it is still arriving', async () => {
    for (let i = 0; i < 600; i++) {
      const document = fx.documentView({ key: `bulk/page-${String(i).padStart(3, '0')}` })
      state.documents.set(documentId(document.key, 'en'), document)
      documentsIn('staging').set(documentId(document.key, 'en'), structuredClone(document))
    }
    const { held, release } = gate()
    let pages = 0
    server.use(
      http.post(COMPARE, async () => {
        pages += 1
        if (pages === 2) await held
      }),
    )
    await renderRoute(EVERYTHING)
    expect(await screen.findByText('Loading 500 of 610…')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading the comparison' })).toHaveAttribute('aria-busy', 'true')
    release()
    await waitFor(() => expect(screen.queryByText('Loading 500 of 610…')).toBeNull())
    expect(screen.getByRole('table', { name: 'Comparison' })).toBeInTheDocument()
  })

  it('reports the summary in one line, with a way to compare again', async () => {
    await renderRoute(EVERYTHING)
    expect(
      await screen.findByText('2 added · 2 changed · 1 removed · 5 unchanged in main, compared with staging just now.'),
    ).toBeInTheDocument()
    let compares = 0
    server.use(
      http.post(COMPARE, () => {
        compares += 1
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Compare again' }))
    await waitFor(() => expect(compares).toBe(1))
  })

  it('draws every row with a chip that is an icon and a word, the key, the locale, the type, the title and the versions', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    // Unchanged is off by default: five of the ten rows are hidden.
    expect(within(table()).getAllByRole('row')).toHaveLength(6)

    const hero = rowFor('landing/hero')
    expect(within(hero).getByText('Changed')).toBeInTheDocument()
    expect(within(hero).getByText('Hero')).toBeInTheDocument()
    expect(within(hero).getByText('json')).toBeInTheDocument()
    expect(within(hero).getByText('v7 → v1')).toBeInTheDocument()

    const spring = rowFor('landing/spring')
    expect(within(spring).getByText('Added')).toBeInTheDocument()
    expect(within(spring).getByText('v1 → —')).toBeInTheDocument()

    const gone = rowFor('notes/old_index')
    expect(within(gone).getByText('Removed')).toBeInTheDocument()
    expect(within(gone).getByText('— → v1')).toBeInTheDocument()

    // The chip's icon is decoration beside the word, never the word itself.
    expect(within(hero).getByText('Changed').closest('[data-status]')).toHaveAttribute('data-status', 'changed')
    expect(within(hero).getByText('Changed').closest('[data-status]')?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('names a schema and a folder’s settings for what they are', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await userEvent.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Unchanged' }))
    expect(within(rowFor('_schemas/hero')).getByRole('img', { name: 'Schema' })).toBeInTheDocument()
    expect(within(rowFor('landing/_index')).getByRole('img', { name: 'Folder settings' })).toBeInTheDocument()
    expect(within(rowFor('landing/hero')).queryByRole('img')).toBeNull()
  })

  it('offers each row a diff, with the expander saying whether it is open', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const expand = within(rowFor('landing/hero')).getByRole('button', { name: 'Show diff' })
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    expand.focus()
    await userEvent.keyboard('{Enter}')
    expect(expand).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('{Enter}')
    expect(expand).toHaveAttribute('aria-expanded', 'false')
  })

  it('is empty, and says so, when neither side has anything in the scope', async () => {
    await renderRoute('/p/acme/promote?from=staging&scope=%5B%7B%22prefix%22%3A%22nowhere%2F%22%7D%5D')
    expect(await screen.findByText('Nothing to compare')).toBeInTheDocument()
    expect(screen.getByText('Neither staging nor main has documents in these folders.')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Comparison' })).toBeNull()
  })

  it('says what went wrong, and offers to try again', async () => {
    server.use(
      http.post(COMPARE, () => HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })),
    )
    await renderRoute(EVERYTHING)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(BROKE)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('puts a refusal that names no row in a banner over the results', async () => {
    server.use(
      http.post(COMPARE, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not compare the environments.',
            fields: { scope: 'This scope covers more than 20 000 documents in staging; narrow it.' },
          },
          { status: 422 },
        ),
      ),
    )
    await renderRoute(EVERYTHING)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This scope covers more than 20 000 documents in staging; narrow it.',
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })
})

describe('the filters', () => {
  it('shows Unchanged only when asked, and filters by key', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const show = screen.getByRole('group', { name: 'Show' })
    const unchanged = within(show).getByRole('button', { name: 'Unchanged' })
    expect(unchanged).toHaveAttribute('aria-pressed', 'false')
    for (const name of ['Added', 'Changed', 'Removed']) {
      expect(within(show).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
    }
    await userEvent.click(unchanged)
    expect(within(table()).getAllByRole('row')).toHaveLength(11)

    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter by key' }), 'landing/hero')
    await waitFor(() => expect(within(table()).getAllByRole('row')).toHaveLength(3))
    expect(rowFor('landing/hero', 'de')).toBeInTheDocument()
  })

  it('says when the filters hide every row, and shows them all again on request', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter by key' }), 'zzz')
    expect(await screen.findByText('No rows match')).toBeInTheDocument()
    expect(screen.getByText('Every row is hidden by the filters.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.getByRole('searchbox', { name: 'Filter by key' })).toHaveValue('')
    expect(
      within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Unchanged' }),
    ).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(within(table()).getAllByRole('row')).toHaveLength(11))
  })
})

describe('selecting rows', () => {
  it('selects a row from its checkbox, by pointer and by keyboard', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const hero = checkboxFor('landing/hero')
    await userEvent.click(hero)
    expect(hero).toBeChecked()
    const spring = checkboxFor('landing/spring')
    spring.focus()
    await userEvent.keyboard(' ')
    expect(spring).toBeChecked()
    await userEvent.keyboard(' ')
    expect(spring).not.toBeChecked()
  })

  it('selects by status from the menu, never a removed row by "all shown", and clears', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const open = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Select' }))
      return screen.findByRole('menu')
    }

    let menu = await open()
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Select all added',
      'Select all changed',
      'Select all removed (deletes them in main)',
      'Select all shown',
      'Clear selection',
    ])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Select all added' }))
    expect(checkboxFor('landing/spring')).toBeChecked()
    expect(checkboxFor('components/hero')).toBeChecked()
    expect(checkboxFor('landing/hero')).not.toBeChecked()

    menu = await open()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Select all shown' }))
    expect(checkboxFor('landing/hero')).toBeChecked()
    // A deletion is chosen by its own item, never swept up.
    expect(checkboxFor('notes/old_index')).not.toBeChecked()

    menu = await open()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Select all removed (deletes them in main)' }))
    expect(checkboxFor('notes/old_index')).toBeChecked()

    menu = await open()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Clear selection' }))
    for (const key of ['landing/spring', 'components/hero', 'landing/hero', 'notes/old_index']) {
      expect(checkboxFor(key)).not.toBeChecked()
    }
  })

  it('never selects a row whose type differs between the two environments', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const intro = checkboxFor('docs/intro')
    await userEvent.click(intro)
    expect(intro).not.toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Select all changed' }))
    expect(checkboxFor('landing/hero')).toBeChecked()
    expect(intro).not.toBeChecked()
  })

  it('starts over when the direction changes', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await userEvent.click(checkboxFor('landing/hero'))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'To' }), 'staging')
    await screen.findByText(/compared with main just now\.$/)
    expect(screen.queryByRole('checkbox', { checked: true })).toBeNull()
  })
})
```

Run: `npm test -w apps/dashboard -- test/promote/promote-page` — FAIL (route missing).

- [ ] **Step 4: GREEN — the sidebar link**

`src/components/shell/project-nav.tsx`: `ArrowRightLeft` joins the lucide import, and between Schemas and Settings:

```tsx
        <li>
          <Link to="/p/$project/promote" params={params} search={search} className={SECTION}>
            <ArrowRightLeft aria-hidden="true" className="size-4 shrink-0" />
            Promote
          </Link>
        </li>
```

The docblock's "three things a project is" becomes four: "its content, the shapes that content has to take, the way content moves between its environments, and everything about the project that is neither". `aria-current` follows the existing rule: `/promote` is a prefix of nothing else, so the default exact match is right.

- [ ] **Step 5: GREEN — the status chip and the selection**

`src/components/promote/status-chip.tsx`:

```tsx
import { Equal, Minus, Pencil, Plus, type LucideIcon } from 'lucide-react'
import { cn } from 'cn'
import type { CompareStatus } from '@/api/hooks/promotion'

/** The word for each status — the chip's text, and the outcome a filter names. */
export const STATUS_WORDS: Record<CompareStatus, string> = {
  added: 'Added',
  changed: 'Changed',
  removed: 'Removed',
  unchanged: 'Unchanged',
}

const ICONS: Record<CompareStatus, LucideIcon> = {
  added: Plus,
  changed: Pencil,
  removed: Minus,
  unchanged: Equal,
}

/**
 * One status, as an icon *and* a word (spec §9.3): colour is never the only
 * carrier, and neither is a glyph — "Removed" is what a screen reader says,
 * and what somebody skimming a column of chips reads.
 */
export function StatusChip({ status }: { status: CompareStatus }) {
  const Icon = ICONS[status]
  return (
    <span
      data-status={status}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium',
        status === 'added' && 'border-emerald-600/40 text-emerald-800 dark:text-emerald-300',
        status === 'changed' && 'border-amber-500/40 text-amber-800 dark:text-amber-300',
        status === 'removed' && 'border-destructive/40 text-destructive',
        status === 'unchanged' && 'text-muted-foreground',
      )}
    >
      <Icon aria-hidden="true" className="size-3" />
      {STATUS_WORDS[status]}
    </span>
  )
}
```

`src/components/promote/use-selection.ts`:

```ts
import { useCallback, useMemo, useState } from 'react'
import { entryId, isTypeConflict } from '@/lib/promotion'
import type { CompareItem } from '@/api/hooks/promotion'

/** A row, and the target head it was selected against. */
type Selected = ReadonlyMap<string, string | null>

/**
 * Which rows are chosen (spec §9.3).
 *
 * Keyed by `entryId` and holding each row's `targetHash` at the moment it was
 * selected: that hash is what the promotion sends as `baseHash`, and after a
 * "Compare again" it is how `reconcile` knows which selections still describe
 * the same target head (§9.6) — a row whose target moved is dropped rather
 * than promoted over somebody else's edit.
 *
 * A row whose type differs between the two environments is never selected,
 * whichever way it was asked for: a promotion of it is refused (§8.6), and a
 * selection that cannot be promoted is a promise the footer cannot keep.
 */
export function useSelection() {
  const [selected, setSelected] = useState<Selected>(() => new Map())

  const isSelected = useCallback((id: string) => selected.has(id), [selected])

  const toggle = useCallback((item: CompareItem) => {
    if (isTypeConflict(item)) return
    const id = entryId(item)
    setSelected((current) => {
      const next = new Map(current)
      if (next.has(id)) next.delete(id)
      else next.set(id, item.targetHash)
      return next
    })
  }, [])

  const selectMany = useCallback((items: readonly CompareItem[]) => {
    setSelected((current) => {
      const next = new Map(current)
      for (const item of items) if (!isTypeConflict(item)) next.set(entryId(item), item.targetHash)
      return next
    })
  }, [])

  const deselectMany = useCallback((ids: readonly string[]) => {
    setSelected((current) => {
      const next = new Map(current)
      for (const id of ids) next.delete(id)
      return next
    })
  }, [])

  const clear = useCallback(() => setSelected(new Map()), [])

  const reconcile = useCallback((items: readonly CompareItem[]) => {
    setSelected((current) => {
      const next = new Map<string, string | null>()
      for (const item of items) {
        const id = entryId(item)
        if (current.has(id) && current.get(id) === item.targetHash && !isTypeConflict(item)) {
          next.set(id, item.targetHash)
        }
      }
      return next
    })
  }, [])

  return useMemo(
    () => ({ selected, count: selected.size, isSelected, toggle, selectMany, deselectMany, clear, reconcile }),
    [selected, isSelected, toggle, selectMany, deselectMany, clear, reconcile],
  )
}
```

- [ ] **Step 6: GREEN — the setup form**

`src/components/promote/scope-form.tsx`:

```tsx
import { useEffect, useId } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Controller, useFieldArray, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Plus, X } from 'lucide-react'
import { z } from 'zod'
import { isApiError } from '@/api/errors'
import { Field, FieldLayout } from '@/components/form/field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { isValidPrefix } from '@/lib/key'
import { MAX_SCOPE_ENTRIES } from '@/lib/promotion'
import type { ScopeEntry } from '@/api/hooks/promotion'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']
type ProjectView = components['schemas']['ProjectView']

/** The API's own sentence for a prefix, said before the round trip. */
const BAD_PREFIX = 'Use a folder path ending in a slash, such as docs/guides/.'
const NO_LOCALE = 'Choose at least one locale, or leave them all on.'
const TOO_MANY_FOLDERS = `At most ${MAX_SCOPE_ENTRIES} folders in one compare.`

/** One row of the Folders list: a folder and the locales it is compared in. */
export interface ScopeRow {
  prefix: string
  locales: string[]
}

const rowSchema = z.object({
  prefix: z
    .string()
    .trim()
    .refine((prefix) => prefix === '' || isValidPrefix(prefix), BAD_PREFIX),
  locales: z.array(z.string()).min(1, NO_LOCALE),
})

const schema = z.object({
  rows: z.array(rowSchema).min(1).max(MAX_SCOPE_ENTRIES, TOO_MANY_FOLDERS),
})

type Values = z.infer<typeof schema>

/**
 * The source the screen opens with: `?from=` when it names another
 * environment, else the project's default unless that is the target, else
 * the first other one (spec §9.2). `undefined` with no other environment.
 */
export function resolveFrom(
  urlFrom: string | undefined,
  environments: EnvironmentView[],
  target: EnvironmentView,
): string | undefined {
  const others = environments.filter((environment) => environment.key !== target.key)
  if (urlFrom !== undefined && others.some((environment) => environment.key === urlFrom)) {
    return urlFrom
  }
  return (others.find((environment) => environment.isDefault) ?? others[0])?.key
}

/** The form's rows for a scope, or the one empty row a new compare starts with. */
export function rowsFrom(scope: ScopeEntry[] | undefined, projectLocales: string[]): ScopeRow[] {
  if (!scope || scope.length === 0) return [{ prefix: '', locales: [...projectLocales] }]
  return scope.map((entry) => ({ prefix: entry.prefix, locales: entry.locales ?? [...projectLocales] }))
}

/**
 * The scope the form's rows describe. `locales` is left out when every
 * project locale is on: that is what "all of them" means to the API, and a
 * link that named each locale would break the day the project gained one.
 */
export function toScope(rows: ScopeRow[], projectLocales: string[]): ScopeEntry[] {
  return rows.map((row) => {
    const all = projectLocales.every((locale) => row.locales.includes(locale))
    return { prefix: row.prefix, ...(all ? {} : { locales: [...row.locales] }) }
  })
}

interface ScopeFormProps {
  project: ProjectView
  environments: EnvironmentView[]
  /** The shell's environment: what a promotion writes into. */
  target: EnvironmentView
  /** The resolved source, never the target. */
  from: string
  /** The scope in the address, if a compare has been asked for. */
  scope: ScopeEntry[] | undefined
  /** What the last compare was refused with, for the rows it names. */
  refusal: unknown
}

/**
 * What to compare (spec §9.2): where from, where to, and which folders in
 * which locales.
 *
 * Everything it decides is written into the address — `?from=`, `?env=`,
 * `?scope=` — because the address is the request: a compare is a link
 * somebody can send, and reloading the page re-reads the same report. So the
 * form does not run the compare; it navigates, and the page runs whatever the
 * address says.
 *
 * From and To are the platform's own selects, for the reason `NativeSelect`
 * gives: a short closed list of environments, submitted and announced with
 * no plumbing. To *is* the environment switcher's value, and choosing the
 * source there swaps the two — the pair are never equal.
 */
export function ScopeForm({ project, environments, target, from, scope, refusal }: ScopeFormProps) {
  const navigate = useNavigate()
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { rows: rowsFrom(scope, project.locales) },
    mode: 'onSubmit',
  })
  const rows = useFieldArray({ control: form.control, name: 'rows' })
  const addHintId = useId()
  const full = rows.fields.length >= MAX_SCOPE_ENTRIES

  // The API's refusal, under the row it names (§9.2): `scope.N.prefix` is that
  // row's folder input, `scope.N.locales` its locales. Anything else the page
  // shows in its banner.
  useEffect(() => {
    if (!isApiError(refusal) || refusal.status !== 422) return
    for (const [path, message] of Object.entries(refusal.fields)) {
      const match = /^scope\.(\d+)\.(prefix|locales)$/.exec(path)
      if (match) {
        form.setError(`rows.${Number(match[1])}.${match[2]}` as `rows.${number}.prefix`, {
          type: 'server',
          message,
        })
      }
    }
  }, [refusal, form])

  const others = environments.filter((environment) => environment.key !== target.key)

  const submit = form.handleSubmit((values) => {
    void navigate({
      to: '.',
      search: (previous) => ({ ...previous, from, scope: toScope(values.rows, project.locales) }),
    })
  })

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-end gap-4">
        <EnvironmentSelect
          label="From"
          value={from}
          options={others}
          onChange={(key) =>
            void navigate({ to: '.', search: (previous) => ({ ...previous, from: key }) })
          }
        />
        <EnvironmentSelect
          label="To"
          value={target.key}
          options={environments}
          onChange={(key) =>
            void navigate({
              to: '.',
              search: (previous) => ({
                ...previous,
                env: key,
                // Choosing the source as the target swaps them, so the pair
                // is never the same environment twice.
                from: key === from ? target.key : previous.from,
              }),
            })
          }
        />
      </div>

      <FieldSet aria-label="Folders" className="gap-3">
        <FieldLegend variant="label">Folders</FieldLegend>
        {rows.fields.map((row, index) => (
          <div key={row.id} className="flex flex-wrap items-start gap-4 rounded-lg border p-3">
            <div className="min-w-64 flex-1">
              <Field
                control={form.control}
                name={`rows.${index}.prefix` as const}
                label="Folder"
                help="A folder path like landing/, or leave it empty for everything."
              >
                {(field) => <Input autoComplete="off" spellCheck={false} className="font-mono" {...field} />}
              </Field>
            </div>
            <LocalesField control={form.control} index={index} locales={project.locales} />
            {index === 0 ? null : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-6"
                onClick={() => rows.remove(index)}
              >
                <X aria-hidden="true" />
                Remove
              </Button>
            )}
          </div>
        ))}
        <div className="flex items-center gap-2">
          {/* `aria-disabled` with the reason as its description, so a keyboard
              user still lands on it and hears why (spec §9.4). */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={full || undefined}
            aria-describedby={full ? addHintId : undefined}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (!full) rows.append({ prefix: '', locales: [...project.locales] })
            }}
          >
            <Plus aria-hidden="true" />
            Add folder
          </Button>
          {full ? (
            <span id={addHintId} className="text-xs text-muted-foreground">
              {TOO_MANY_FOLDERS}
            </span>
          ) : null}
        </div>
      </FieldSet>

      <div>
        <Button type="submit">Compare</Button>
      </div>
    </form>
  )
}

/** From or To: a labelled native select over environments, names shown, keys sent. */
function EnvironmentSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: EnvironmentView[]
  onChange: (key: string) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((environment) => (
          <option key={environment.id} value={environment.key}>
            {environment.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}

/**
 * The locales a row is compared in: a checkbox per project locale, all on to
 * begin with. A group rather than a select, because the answer is a set —
 * and the error is the group's, wired to the fieldset as `new-key-form.tsx`
 * wires its scopes: "choose at least one" is about the set, not any one box.
 */
function LocalesField({
  control,
  index,
  locales,
}: {
  control: ReturnType<typeof useForm<Values>>['control']
  index: number
  locales: string[]
}) {
  return (
    <Controller
      control={control}
      name={`rows.${index}.locales` as const}
      render={({ field, fieldState }) => (
        <FieldLayout label="Locales" error={fieldState.error?.message}>
          {(wiring) => (
            <fieldset
              id={wiring.id}
              aria-describedby={wiring['aria-describedby']}
              aria-invalid={wiring['aria-invalid']}
              className="flex flex-wrap gap-3"
            >
              <legend className="sr-only">Locales</legend>
              {locales.map((locale) => {
                const checked = field.value.includes(locale)
                return (
                  <Label key={locale} className="flex items-center gap-2 font-mono text-sm">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(next) =>
                        field.onChange(
                          next === true
                            ? [...field.value, locale]
                            : field.value.filter((held) => held !== locale),
                        )
                      }
                    />
                    {locale}
                  </Label>
                )
              })}
            </fieldset>
          )}
        </FieldLayout>
      )}
    />
  )
}
```

`FieldLayout` draws a `<label for>` pointing at the fieldset's id — a label for a fieldset is not a labelled control, so the fieldset carries its own sr-only `<legend>` and the visible label is the row's caption; `FieldError` under it carries the message and is the fieldset's description, which is what the test reads. (If `FieldLayout`'s `FieldLabel` on a non-labelable element trips axe in Task 7, replace the visible label with a `<span>` carrying the same text and `aria-hidden`; the legend already names the group.)

- [ ] **Step 7: GREEN — the summary, the filters and the table**

`src/components/promote/compare-summary.tsx`:

```tsx
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format-count'
import { summarySentence } from '@/lib/promotion'
import type { CompareSummary as Summary } from '@/api/hooks/promotion'

interface CompareSummaryProps {
  summary: Summary
  to: string
  from: string
  loaded: number
  total: number | null
  draining: boolean
  refetching: boolean
  onCompareAgain: () => void
}

/**
 * The one line above the table (spec §9.2), and — while the report is still
 * arriving — how far it has got (§9.3). A status region, so a screen reader
 * hears the new counts after a "Compare again" without being interrupted.
 */
export function CompareSummary({
  summary,
  to,
  from,
  loaded,
  total,
  draining,
  refetching,
  onCompareAgain,
}: CompareSummaryProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" className="text-sm">
          {summarySentence(summary, to, from)}
        </p>
        <Button variant="outline" size="sm" disabled={refetching} onClick={onCompareAgain}>
          Compare again
        </Button>
      </div>
      {draining && total !== null ? (
        <p className="text-xs text-muted-foreground">
          Loading {formatCount(loaded)} of {formatCount(total)}…
        </p>
      ) : null}
    </div>
  )
}
```

`src/components/promote/results-filters.tsx`:

```tsx
import { useId } from 'react'
import { ChevronDown } from 'lucide-react'
import { STATUS_WORDS } from './status-chip'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { CompareStatus } from '@/api/hooks/promotion'

export type StatusFilter = Record<CompareStatus, boolean>

/** Unchanged off, the rest on: what somebody came here to see (spec §9.3). */
export const DEFAULT_FILTER: StatusFilter = {
  added: true,
  changed: true,
  removed: true,
  unchanged: false,
}

/** Every filter on, for "Show all". */
export const EVERYTHING: StatusFilter = { added: true, changed: true, removed: true, unchanged: true }

const STATUSES: CompareStatus[] = ['added', 'changed', 'removed', 'unchanged']

export type SelectChoice = 'added' | 'changed' | 'removed' | 'shown' | 'clear'

interface ResultsFiltersProps {
  filter: StatusFilter
  onFilter: (next: StatusFilter) => void
  query: string
  onQuery: (next: string) => void
  /** The target, named in the removed item: a deletion says where it deletes. */
  to: string
  onSelect: (choice: SelectChoice) => void
}

/**
 * The status toggles, the key filter and the Select menu (spec §9.3).
 *
 * The toggles are a `group` of pressed buttons rather than checkboxes: each
 * is a filter that is on or off, which is what `aria-pressed` says, and a
 * screen reader reads "Unchanged, toggle button, not pressed".
 *
 * "Select all shown" never takes a removed row — a deletion is chosen by its
 * own item, which says what it does.
 */
export function ResultsFilters({ filter, onFilter, query, onQuery, to, onSelect }: ResultsFiltersProps) {
  const queryId = useId()
  return (
    <div className="flex flex-wrap items-end gap-4">
      <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
        {STATUSES.map((status) => (
          <Button
            key={status}
            type="button"
            variant={filter[status] ? 'secondary' : 'outline'}
            size="sm"
            aria-pressed={filter[status]}
            onClick={() => onFilter({ ...filter, [status]: !filter[status] })}
          >
            {STATUS_WORDS[status]}
          </Button>
        ))}
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor={queryId}>Filter by key</Label>
        <Input
          id={queryId}
          type="search"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          className="w-64 font-mono"
        />
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" className="ml-auto">
            Select
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onSelect('added')}>Select all added</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onSelect('changed')}>Select all changed</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onSelect('removed')}>
            Select all removed (deletes them in {to})
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onSelect('shown')}>Select all shown</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onSelect('clear')}>Clear selection</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
```

`src/components/promote/results-table.tsx`:

```tsx
import { Fragment, type ReactNode } from 'react'
import { Braces, ChevronDown, FolderCog } from 'lucide-react'
import { cn } from 'cn'
import { StatusChip } from './status-chip'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { isIndexKey, isSchemaKey } from '@/lib/key'
import { entryId } from '@/lib/promotion'
import type { CompareItem } from '@/api/hooks/promotion'

/** `v7 → v3`, `v7 → —`, `— → v3` (spec §9.3). */
export function versionsCell(item: Pick<CompareItem, 'sourceVersion' | 'targetVersion'>): string {
  const side = (version: number | null) => (version === null ? '—' : `v${version}`)
  return `${side(item.sourceVersion)} → ${side(item.targetVersion)}`
}

const HEADERS = ['Select', 'Status', 'Key', 'Locale', 'Type', 'Title', 'Versions', 'Diff'] as const

/** The header row, shared by the table and its skeleton so the two never drift. */
function Header() {
  return (
    <thead className="border-b text-xs text-muted-foreground">
      <tr>
        {HEADERS.map((header) => (
          <th key={header} scope="col" className="px-3 py-2 font-medium">
            {header === 'Select' || header === 'Diff' ? (
              <span className="sr-only">{header}</span>
            ) : (
              header
            )}
          </th>
        ))}
      </tr>
    </thead>
  )
}

const CELL = 'px-3 py-2 align-top'

interface ResultsTableProps {
  /** The rows to draw — already filtered; the table filters nothing. */
  items: CompareItem[]
  isSelected: (id: string) => boolean
  onToggle: (item: CompareItem) => void
  expanded: ReadonlySet<string>
  onToggleExpanded: (id: string) => void
  /** What an expanded row shows under itself; nothing until Task 4. */
  expandedRow?: (item: CompareItem) => ReactNode
}

/**
 * The report as a table (spec §9.3): one row per `key@locale`, a checkbox
 * to choose it, a chip for what it is, and an expander for the diff.
 *
 * A `<table>` rather than a grid: the columns are the point, and a screen
 * reader's table navigation — "Status, Changed; Key, landing/hero" — is the
 * right way through it. The checkbox is named by the row's key and locale so
 * the list of checkboxes on the page reads as the list of documents.
 *
 * The table scrolls inside its own box; the page never scrolls sideways
 * (§9.10).
 */
export function ResultsTable({
  items,
  isSelected,
  onToggle,
  expanded,
  onToggleExpanded,
  expandedRow,
}: ResultsTableProps) {
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Comparison</caption>
        <Header />
        <tbody className="divide-y">
          {items.map((item) => {
            const id = entryId(item)
            const open = expanded.has(id)
            const detailsId = `diff-${id.replace(/[^a-z0-9]/gi, '-')}`
            return (
              <Fragment key={id}>
                <tr data-selected={isSelected(id) || undefined} className="data-selected:bg-muted/50">
                  <td className={CELL}>
                    <Checkbox
                      aria-label={`Select ${item.key} (${item.locale})`}
                      checked={isSelected(id)}
                      onCheckedChange={() => onToggle(item)}
                    />
                  </td>
                  <td className={CELL}>
                    <StatusChip status={item.status} />
                  </td>
                  <td className={cn(CELL, 'font-mono text-xs')}>
                    <span className="flex items-center gap-1.5">
                      {isSchemaKey(item.key) ? (
                        <Braces role="img" aria-label="Schema" className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : isIndexKey(item.key) ? (
                        <FolderCog role="img" aria-label="Folder settings" className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : null}
                      {item.key}
                    </span>
                  </td>
                  <td className={cn(CELL, 'font-mono text-xs')}>{item.locale}</td>
                  <td className={cn(CELL, 'font-mono text-xs')}>{item.type}</td>
                  <td className={CELL}>{item.title ?? <span className="text-muted-foreground">—</span>}</td>
                  <td className={cn(CELL, 'font-mono text-xs whitespace-nowrap')}>{versionsCell(item)}</td>
                  <td className={cn(CELL, 'text-right')}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-expanded={open}
                      aria-controls={detailsId}
                      onClick={() => onToggleExpanded(id)}
                    >
                      <ChevronDown aria-hidden="true" className={cn('transition-transform', open && 'rotate-180')} />
                      Show diff
                    </Button>
                  </td>
                </tr>
                {open ? (
                  <tr id={detailsId}>
                    <td colSpan={HEADERS.length} className="bg-muted/30 p-3">
                      {expandedRow ? expandedRow(item) : null}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** The wait: the real header over eight rows of nothing yet (spec §9.3). */
export function ResultsTableSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Loading the comparison"
      className="overflow-x-auto rounded-xl border"
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Comparison, loading</caption>
        <Header />
        <tbody className="divide-y">
          {Array.from({ length: 8 }, (_, row) => (
            <tr key={row}>
              {HEADERS.map((header) => (
                <td key={header} className={CELL}>
                  <Skeleton className="h-5 w-full" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
```

- [ ] **Step 8: GREEN — the route**

`src/routes/_app/p.$project/promote.tsx`:

```tsx
import { useMemo, useState } from 'react'
import { createFileRoute, getRouteApi, Link } from '@tanstack/react-router'
import { z } from 'zod'
import { errorMessage, isApiError } from '@/api/errors'
import { useCompare, type ScopeEntry } from '@/api/hooks/promotion'
import { CompareSummary } from '@/components/promote/compare-summary'
import {
  DEFAULT_FILTER,
  EVERYTHING,
  ResultsFilters,
  type SelectChoice,
  type StatusFilter,
} from '@/components/promote/results-filters'
import { ResultsTable, ResultsTableSkeleton } from '@/components/promote/results-table'
import { resolveFrom, ScopeForm } from '@/components/promote/scope-form'
import { useSelection } from '@/components/promote/use-selection'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'

const shell = getRouteApi('/_app/p/$project')

const scopeEntry = z.object({ prefix: z.string(), locales: z.array(z.string()).optional() })

/**
 * `env` as every project page has it; `from` the source; `scope` the folders
 * and locales — the whole compare request, so a compare is a link (spec
 * §9.2). `scope` absent is the screen before its first compare.
 */
const search = z.object({
  env: z.string().optional(),
  from: z.string().optional(),
  scope: z.array(scopeEntry).optional(),
})

export const Route = createFileRoute('/_app/p/$project/promote')({
  validateSearch: search,
  component: PromotePage,
})

/** Whether a compare's 422 was placed under the form's rows, or is about the page. */
function placedOnRows(error: unknown): boolean {
  return (
    isApiError(error) &&
    error.status === 422 &&
    Object.keys(error.fields).some((path) => /^scope\.\d+\./.test(path))
  )
}

/**
 * The Promote screen (spec §9.1): source, target and scope above the report,
 * and — in Task 5 — the footer that promotes a selection.
 *
 * Its own route rather than a settings panel because a results table with a
 * diff in it needs the whole content area. The environment switcher is the
 * target and nothing here changes environments behind the person's back
 * (§9.10): To *is* `?env=`, and every link out carries it.
 */
function PromotePage() {
  const { project, environments, env } = shell.useLoaderData()
  const { from: urlFrom, scope } = Route.useSearch()
  useBreadcrumb([{ label: 'Promote' }])

  const from = resolveFrom(urlFrom, environments, env)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold">Promote</h1>
        <p className="text-sm text-muted-foreground">
          Copy documents from one environment into another. Compare first; nothing changes until
          you promote.
        </p>
      </div>

      {from === undefined ? (
        <EmptyState
          title="Nothing to compare with"
          description="This project has one environment. Add another in Settings to promote between them."
          action={
            <Button asChild variant="outline">
              <Link to="/p/$project/settings/environments" params={{ project: project.slug }}>
                Open environments
              </Link>
            </Button>
          }
        />
      ) : (
        // Keyed by the direction: the form's rows and the selection below
        // belong to one pair of environments, and swapping them starts over.
        <Comparison key={`${env.key}:${from}`} from={from} scope={scope} />
      )}
    </div>
  )
}

function Comparison({ from, scope }: { from: string; scope: ScopeEntry[] | undefined }) {
  const { project, environments, env } = shell.useLoaderData()
  const request = useMemo(() => (scope ? { from, scope } : null), [from, scope])
  const compare = useCompare(project.slug, env.key, request)
  const selection = useSelection()
  const [filter, setFilter] = useState<StatusFilter>(DEFAULT_FILTER)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())

  const shown = useMemo(
    () => compare.items.filter((item) => filter[item.status] && item.key.includes(query.trim())),
    [compare.items, filter, query],
  )

  function select(choice: SelectChoice) {
    if (choice === 'clear') selection.clear()
    else if (choice === 'shown') selection.selectMany(shown.filter((item) => item.status !== 'removed'))
    else selection.selectMany(compare.items.filter((item) => item.status === choice))
  }

  function toggleExpanded(id: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const scopeRefused = placedOnRows(compare.error)

  return (
    <>
      <ScopeForm
        project={project}
        environments={environments}
        target={env}
        from={from}
        scope={scope}
        refusal={compare.error}
      />

      {/* Recent promotions: Task 6 */}

      {request === null || scopeRefused ? (
        <EmptyState
          title="Choose what to compare"
          description="Pick a source, a scope, and press Compare."
        />
      ) : compare.isError && isApiError(compare.error) && compare.error.status === 422 ? (
        // A refusal that names no row — the scope as a whole, the source —
        // is about the page, and the banner is where that goes (§9.2).
        <Banner tone="error" title="Could not compare the environments">
          {errorMessage(compare.error)}
        </Banner>
      ) : compare.isError ? (
        <ErrorState error={compare.error} onRetry={() => void compare.refetch()} />
      ) : (
        <>
          {compare.summary ? (
            <CompareSummary
              summary={compare.summary}
              to={env.key}
              from={from}
              loaded={compare.loaded}
              total={compare.total}
              draining={compare.isDraining}
              refetching={compare.isRefetching}
              onCompareAgain={() => void compare.refetch()}
            />
          ) : null}

          {compare.isPending ? (
            <ResultsTableSkeleton />
          ) : compare.items.length === 0 ? (
            <EmptyState
              title="Nothing to compare"
              description={`Neither ${from} nor ${env.key} has documents in these folders.`}
            />
          ) : (
            <>
              <ResultsFilters
                filter={filter}
                onFilter={setFilter}
                query={query}
                onQuery={setQuery}
                to={env.key}
                onSelect={select}
              />
              {shown.length === 0 ? (
                <EmptyState
                  title="No rows match"
                  description="Every row is hidden by the filters."
                  action={
                    <Button
                      variant="outline"
                      onClick={() => {
                        setFilter(EVERYTHING)
                        setQuery('')
                      }}
                    >
                      Show all
                    </Button>
                  }
                />
              ) : (
                <ResultsTable
                  items={shown}
                  isSelected={selection.isSelected}
                  onToggle={selection.toggle}
                  expanded={expanded}
                  onToggleExpanded={toggleExpanded}
                />
              )}
            </>
          )}

          {/* The footer: Task 5 */}
        </>
      )}
    </>
  )
}
```

The `useCompare` import line reads `import { useCompare, type ScopeEntry } from '@/api/hooks/promotion'` and there is no `entryId` import: nothing in this task's route needs either `CompareItem` or `entryId`, and an unused import fails `npm run lint`. The router plugin regenerates `src/routeTree.gen.ts` on the first `npm test` or `npm run dev`.

Run: `npm test -w apps/dashboard -- test/shell/project-nav test/promote` — PASS.

- [ ] **Step 9: Lint, the whole suite, and commit**

Run: `npm run lint` and `npm test -w apps/dashboard` — PASS. `test/routes/app-routes.test.ts` still agrees with the API's `APP_ROUTES`: `/p/…/promote` adds no top-level segment.

```bash
git add -A
git commit -m "feat(dashboard): the Promote screen — source, target, scope and the drained report

A route of its own, reached from the sidebar between Schemas and
Settings. The whole compare request lives in the address so a compare is
a link; the report is drained page by page like a history and drawn as a
table with a chip per status that is an icon and a word, filters,
select-by-status that never sweeps up a deletion, and the four states plus
the one before the first compare."
```

---

### Task 4: The row diff — two bodies side by side under a row, the metadata table, and the notes a row carries

**Files:**
- Create: `src/components/promote/row-diff.tsx`, `src/components/promote/row-notes.tsx`
- Modify: `src/components/promote/results-table.tsx`, `src/routes/_app/p.$project/promote.tsx`
- Test: `test/promote/row-diff.test.tsx`

**Interfaces:**
- Consumes: `BodyDiff`, `DiffSide` (Task 2); `useDocument`; `serialiseContent`; `isApiError`; `foldersOf`, `isTypeConflict` (Task 1); `ResultsTable` (Task 3).
- Produces: `RowDiff({ slug, from, to, item, onCompareAgain })` — the expanded row's content in its four states: `LoadingState` named `Loading both versions…`; `BodyDiff` (left `<to> · v<targetVersion>`, right `<from> · v<sourceVersion>`, a side's label alone when it has no version, `Nothing in <env>.` for a side that holds nothing) under a metadata table when `metadataDiffers`; `Could not load this document.` with `Retry`; `This document has changed since you compared; compare again.` with `Compare again` for a side the API answers 404 for.
- Produces: `sideLabel(env, version): string`; `MetadataTable({ from, to, source, target })` — a `table` captioned `Metadata` with rows Title, Order, Tags, Searchable, Schema and a `differs` mark on the ones that differ; `RowNotes({ item, to, onAddToScope })` — the sentences under a row's title, and `typeConflictSentence(item, to): string` (`json here, md in main — cannot be promoted`).
- Produces: `ResultsTable` gains `slug: string`, `to: string`, `from: string`, `onAddToScope: (folders: string[]) => void` and `onCompareAgain: () => void`, draws `RowNotes` under each row's title and `RowDiff` in the expanded row, and gives a type-conflict row's checkbox `aria-disabled` with the sentence as its description; the `expandedRow` prop is gone.

- [ ] **Step 1: RED — the four states, the metadata table and the notes**

`test/promote/row-diff.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { documentId, documentsIn } from '../msw/state'
import { EVERYTHING, LANDING } from './addresses'

const DOCUMENT = '/api/v1/projects/:project/envs/:env/documents/*'

const checkboxFor = (key: string, locale = 'en') =>
  screen.getByRole('checkbox', { name: `Select ${key} (${locale})` })
const rowFor = (key: string, locale = 'en') => checkboxFor(key, locale).closest('tr') as HTMLElement
const showAll = async () =>
  userEvent.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Unchanged' }))

async function expand(key: string, locale = 'en') {
  await userEvent.click(within(rowFor(key, locale)).getByRole('button', { name: 'Show diff' }))
  const button = within(rowFor(key, locale)).getByRole('button', { name: 'Show diff' })
  return document.getElementById(button.getAttribute('aria-controls') as string) as HTMLElement
}

describe('a row’s diff', () => {
  it('reads both environments and draws them side by side, the target on the left', async () => {
    const asked: string[] = []
    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url)
      if (url.pathname.includes('/documents/')) asked.push(url.pathname)
    })
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const details = await expand('landing/hero')

    const left = await within(details).findByRole('textbox', { name: 'main · v1 content, read-only' })
    expect(left).toHaveTextContent('"title": "Hello"')
    const right = within(details).getByRole('textbox', { name: 'staging · v7 content, read-only' })
    expect(right).toHaveTextContent('"title": "Hello from staging"')
    expect(asked).toEqual(
      expect.arrayContaining([
        '/api/v1/projects/acme/envs/main/documents/landing/hero',
        '/api/v1/projects/acme/envs/staging/documents/landing/hero',
      ]),
    )
    // No metadata table: the two heads differ only in their bodies.
    expect(within(details).queryByRole('table', { name: 'Metadata' })).toBeNull()
  })

  it('says a side holds nothing for an added row and a removed one, and asks the API for nothing there', async () => {
    const asked: string[] = []
    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url)
      if (url.pathname.includes('/documents/')) asked.push(url.pathname)
    })
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })

    const added = await expand('landing/spring')
    expect(await within(added).findByRole('textbox', { name: 'main content, read-only' })).toHaveTextContent(
      'Nothing in main.',
    )
    expect(within(added).getByRole('textbox', { name: 'staging · v1 content, read-only' })).toHaveTextContent(
      '"title": "Spring"',
    )

    const removed = await expand('notes/old_index')
    expect(await within(removed).findByRole('textbox', { name: 'main · v1 content, read-only' })).toHaveTextContent(
      '"title": "Old"',
    )
    expect(within(removed).getByRole('textbox', { name: 'staging content, read-only' })).toHaveTextContent(
      'Nothing in staging.',
    )
    expect(asked).not.toContain('/api/v1/projects/acme/envs/main/documents/landing/spring')
    expect(asked).not.toContain('/api/v1/projects/acme/envs/staging/documents/notes/old_index')
  })

  it('waits for both versions, saying so', async () => {
    const { held, release } = gate()
    server.use(
      http.get(DOCUMENT, async () => {
        await held
      }),
    )
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const details = await expand('landing/hero')
    expect(within(details).getByRole('status', { name: 'Loading both versions…' })).toBeInTheDocument()
    release()
    expect(await within(details).findByRole('textbox', { name: 'staging · v7 content, read-only' })).toBeInTheDocument()
  })

  it('says so when a document could not be read, and tries again on request', async () => {
    let fail = true
    server.use(
      http.get(DOCUMENT, ({ params }) => {
        if (fail && params.env === 'staging') {
          return HttpResponse.json({ error: 'internal', message: 'Boom.' }, { status: 500 })
        }
      }),
    )
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const details = await expand('landing/hero')
    expect(await within(details).findByRole('alert')).toHaveTextContent('Could not load this document.')
    fail = false
    await userEvent.click(within(details).getByRole('button', { name: 'Retry' }))
    expect(await within(details).findByRole('textbox', { name: 'staging · v7 content, read-only' })).toBeInTheDocument()
  })

  it('says the document has changed when a side is gone since the compare, and offers to compare again', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    documentsIn('staging').delete(documentId('landing/hero', 'en'))
    const details = await expand('landing/hero')
    expect(await within(details).findByRole('alert')).toHaveTextContent(
      'This document has changed since you compared; compare again.',
    )
    await userEvent.click(within(details).getByRole('button', { name: 'Compare again' }))
    // The re-read report has no `landing/hero@en` as changed any more: it is
    // removed now, and the row says so.
    await waitFor(() => expect(within(rowFor('landing/hero')).getByText('Removed')).toBeInTheDocument())
  })

  it('draws the metadata table above the bodies when the metadata differs, marking the rows that do', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await showAll()
    const details = await expand('landing/hero', 'de')
    const metadata = await within(details).findByRole('table', { name: 'Metadata' })
    expect(within(metadata).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['', 'main', 'staging'])
    const title = within(metadata).getByRole('row', { name: /^Title/ })
    expect(title).toHaveTextContent('Held')
    expect(title).toHaveTextContent('Held (neu)')
    expect(within(title).getByText('differs')).toBeInTheDocument()
    for (const name of ['Order', 'Tags', 'Searchable', 'Schema']) {
      expect(within(within(metadata).getByRole('row', { name: new RegExp(`^${name}`) })).queryByText('differs')).toBeNull()
    }
  })
})

describe('the notes under a row', () => {
  it('says when the metadata differs', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await showAll()
    expect(within(rowFor('landing/hero', 'de')).getByText('Metadata differs')).toBeInTheDocument()
    expect(within(rowFor('landing/hero', 'en')).queryByText('Metadata differs')).toBeNull()
  })

  it('counts the references a row makes outside the scope, and adds their folders to it', async () => {
    const { router } = await renderRoute(LANDING)
    await screen.findByRole('table', { name: 'Comparison' })
    const spring = rowFor('landing/spring')
    expect(within(spring).getByText('References 1 document outside this scope')).toBeInTheDocument()
    await userEvent.click(within(spring).getByRole('button', { name: 'Add to scope' }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        from: 'staging',
        scope: [{ prefix: 'landing/' }, { prefix: 'components/' }],
      }),
    )
    // Compared again under the wider scope: the component is in the report
    // and the page no longer references anything outside it.
    await screen.findByRole('checkbox', { name: 'Select components/hero (en)' })
    await waitFor(() =>
      expect(within(rowFor('landing/spring')).queryByText(/outside this scope/)).toBeNull(),
    )
    expect(screen.getByRole('group', { name: 'Folders' })).toHaveTextContent('components/')
  })

  it('says a row with a different type on each side cannot be promoted, and keeps its checkbox in reach', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const intro = rowFor('docs/intro')
    expect(within(intro).getByText('json here, md in main — cannot be promoted')).toBeInTheDocument()
    const checkbox = checkboxFor('docs/intro')
    expect(checkbox).toHaveAttribute('aria-disabled', 'true')
    expect(checkbox).not.toHaveAttribute('disabled')
    expect(checkbox).toHaveAccessibleDescription('json here, md in main — cannot be promoted')
    checkbox.focus()
    expect(checkbox).toHaveFocus()
  })
})
```

Run: `npm test -w apps/dashboard -- test/promote/row-diff` — FAIL (no diff in the row, no notes).

- [ ] **Step 2: GREEN — `row-diff.tsx` and `row-notes.tsx`**

`src/components/promote/row-diff.tsx`:

```tsx
import { isApiError } from '@/api/errors'
import { useDocument } from '@/api/hooks/documents'
import { serialiseContent } from '@/components/editor/use-document-draft'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { BodyDiff, type DiffSide } from '@/components/versions/body-diff'
import type { CompareItem } from '@/api/hooks/promotion'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/** `main · v3`, or the environment alone for a side that holds no version. */
export function sideLabel(env: string, version: number | null): string {
  return version === null ? env : `${env} · v${version}`
}

/** A 404: the document is not there any more, which is not a failure to read it. */
function isGone(error: unknown): boolean {
  return isApiError(error) && error.status === 404
}

interface RowDiffProps {
  slug: string
  from: string
  to: string
  item: CompareItem
  /** Re-runs the compare: the answer to a document that moved since it. */
  onCompareAgain: () => void
}

/**
 * What an expanded row shows (spec §9.4): the two bodies side by side, with
 * the target on the left — what is there now — and the source on the right —
 * what a promotion would put there.
 *
 * Both are read on expansion and not before (R18: a request is made when an
 * action reaches for it), through `useDocument`, so a body already open in
 * the editor is not read twice. A side the compare said holds nothing is not
 * asked for at all: an added row has no target and a removed one no source.
 *
 * A 404 on a side that should exist is not a read that failed — the document
 * was deleted after the compare — and it gets its own sentence and its own
 * remedy, because the report is what is stale, not the network.
 */
export function RowDiff({ slug, from, to, item, onCompareAgain }: RowDiffProps) {
  const wantSource = item.status !== 'removed'
  const wantTarget = item.status !== 'added'
  const source = useDocument(slug, from, item.key, item.locale, { enabled: wantSource })
  const target = useDocument(slug, to, item.key, item.locale, { enabled: wantTarget })

  const pending = (wantSource && source.isPending) || (wantTarget && target.isPending)
  const gone = (wantSource && isGone(source.error)) || (wantTarget && isGone(target.error))
  const failed =
    (wantSource && source.isError && !isGone(source.error)) ||
    (wantTarget && target.isError && !isGone(target.error))

  if (pending) return <LoadingState label="Loading both versions…" rows={3} />
  if (gone) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm">
          This document has changed since you compared; compare again.
        </p>
        <Button variant="outline" size="sm" onClick={onCompareAgain}>
          Compare again
        </Button>
      </div>
    )
  }
  if (failed) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm">
          Could not load this document.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (source.isError) void source.refetch()
            if (target.isError) void target.refetch()
          }}
        >
          Retry
        </Button>
      </div>
    )
  }

  const left: DiffSide = {
    label: sideLabel(to, item.targetVersion),
    value: target.data ? serialiseContent(target.data.type, target.data.content) : null,
    whenEmpty: `Nothing in ${to}.`,
  }
  const right: DiffSide = {
    label: sideLabel(from, item.sourceVersion),
    value: source.data ? serialiseContent(source.data.type, source.data.content) : null,
    whenEmpty: `Nothing in ${from}.`,
  }

  return (
    <div className="flex flex-col gap-3">
      {item.metadataDiffers && source.data && target.data ? (
        <MetadataTable from={from} to={to} source={source.data} target={target.data} />
      ) : null}
      <BodyDiff type={item.type} left={left} right={right} />
    </div>
  )
}

/** The five things a body's hash cannot see (spec §4.2), as one row each. */
const FIELDS: { name: string; read: (document: DocumentView) => string; same: (a: DocumentView, b: DocumentView) => boolean }[] = [
  { name: 'Title', read: (d) => d.title ?? '—', same: (a, b) => a.title === b.title },
  { name: 'Order', read: (d) => String(d.order), same: (a, b) => a.order === b.order },
  {
    name: 'Tags',
    read: (d) => (d.tags.length > 0 ? d.tags.join(', ') : '—'),
    same: (a, b) => JSON.stringify(a.tags) === JSON.stringify(b.tags),
  },
  {
    name: 'Searchable',
    read: (d) => `${d.searchable ? 'yes' : 'no'}${d.searchableSource === 'folder' ? ' (from the folder)' : ''}`,
    same: (a, b) => own(a) === own(b),
  },
  { name: 'Schema', read: (d) => d.schema ?? '—', same: (a, b) => a.schema === b.schema },
]

/** The document's own `searchable`, or `null` where the folder decides. */
function own(document: DocumentView): boolean | null {
  return document.searchableSource === 'document' ? document.searchable : null
}

interface MetadataTableProps {
  from: string
  to: string
  source: DocumentView
  target: DocumentView
}

/**
 * The metadata of the two heads, one row per field, marked where they differ —
 * the half of a promotion the diff below cannot show, and the whole of what
 * an `unchanged` row with `metadataDiffers` would change.
 */
export function MetadataTable({ from, to, source, target }: MetadataTableProps) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-background">
      <table className="w-full text-left text-xs">
        <caption className="sr-only">Metadata</caption>
        <thead className="border-b text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-1.5">
              <span className="sr-only">Field</span>
            </th>
            <th scope="col" className="px-3 py-1.5 font-mono font-medium">
              {to}
            </th>
            <th scope="col" className="px-3 py-1.5 font-mono font-medium">
              {from}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {FIELDS.map((field) => {
            const differs = !field.same(source, target)
            return (
              <tr key={field.name}>
                <th scope="row" className="px-3 py-1.5 font-medium">
                  <span className="flex items-center gap-2">
                    {field.name}
                    {differs ? <Badge variant="outline">differs</Badge> : null}
                  </span>
                </th>
                <td className="px-3 py-1.5">{field.read(target)}</td>
                <td className="px-3 py-1.5">{field.read(source)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
```

`src/components/promote/row-notes.tsx`:

```tsx
import { Button } from '@/components/ui/button'
import { documentNoun, foldersOf, isTypeConflict } from '@/lib/promotion'
import type { CompareItem } from '@/api/hooks/promotion'

/** `json here, md in main — cannot be promoted` (spec §9.3). */
export function typeConflictSentence(item: CompareItem, to: string): string {
  return `${item.type} here, ${item.targetType} in ${to} — cannot be promoted`
}

interface RowNotesProps {
  item: CompareItem
  to: string
  /** The id the type-conflict sentence carries, so the checkbox can be described by it. */
  conflictId: string
  onAddToScope: (folders: string[]) => void
}

/**
 * What a row has to say beyond its status (spec §9.3): metadata that a hash
 * cannot see, references the scope leaves out, and a type the target will
 * not take. Under the title, in words — never a tint on the row.
 */
export function RowNotes({ item, to, conflictId, onAddToScope }: RowNotesProps) {
  const refs = item.missingRefs.length
  return (
    <div className="mt-1 flex flex-col gap-1 text-xs text-muted-foreground">
      {item.metadataDiffers ? <p>Metadata differs</p> : null}
      {refs > 0 ? (
        <p className="flex flex-wrap items-center gap-2">
          References {documentNoun(refs)} outside this scope
          <Button
            type="button"
            variant="link"
            size="xs"
            className="h-auto p-0"
            onClick={() => onAddToScope(foldersOf(item.missingRefs))}
          >
            Add to scope
          </Button>
        </p>
      ) : null}
      {isTypeConflict(item) ? <p id={conflictId}>{typeConflictSentence(item, to)}</p> : null}
    </div>
  )
}
```

- [ ] **Step 3: GREEN — the table draws them, and the route wires them**

`src/components/promote/results-table.tsx`: the imports gain `RowDiff` and `RowNotes`, `isTypeConflict` and `typeConflictSentence`; the props gain

```tsx
  slug: string
  /** The two environments, named in the notes and handed to the diff. */
  to: string
  from: string
  /** Appends folders to the scope: the "Add to scope" link's whole effect. */
  onAddToScope: (folders: string[]) => void
  /** Re-runs the compare, for a row whose document moved since it. */
  onCompareAgain: () => void
```

and lose `expandedRow`. Inside the row, the checkbox becomes

```tsx
                  <td className={CELL}>
                    {/* `aria-disabled` with the reason as its description
                        (spec §9.3): a refused row is still reachable, and a
                        keyboard user hears why it does nothing. The click is
                        refused in `useSelection`, which never selects it. */}
                    <Checkbox
                      aria-label={`Select ${item.key} (${item.locale})`}
                      checked={isSelected(id)}
                      aria-disabled={conflict || undefined}
                      aria-describedby={conflict ? conflictId : undefined}
                      className="aria-disabled:opacity-50"
                      onCheckedChange={() => onToggle(item)}
                    />
                  </td>
```

with `const conflict = isTypeConflict(item)` and `const conflictId = \`${detailsId}-type\`` beside `detailsId`; the title cell becomes

```tsx
                  <td className={CELL}>
                    {item.title ?? <span className="text-muted-foreground">—</span>}
                    <RowNotes item={item} to={to} conflictId={conflictId} onAddToScope={onAddToScope} />
                  </td>
```

and the expanded row draws

```tsx
                    <td colSpan={HEADERS.length} className="bg-muted/30 p-3">
                      <RowDiff slug={slug} from={from} to={to} item={item} onCompareAgain={onCompareAgain} />
                    </td>
```

`src/routes/_app/p.$project/promote.tsx`: `Comparison` gains `const navigate = useNavigate()` (`useNavigate` joining the `@tanstack/react-router` import) and

```tsx
  /**
   * "Add to scope" (spec §9.3): the folders go into the address, which is
   * where the scope lives, and the compare re-runs under the wider scope.
   * Folders already named are not named twice.
   */
  function addToScope(folders: string[]) {
    void navigate({
      to: '.',
      search: (previous) => ({
        ...previous,
        scope: [
          ...(scope ?? []),
          ...folders
            .filter((folder) => !(scope ?? []).some((entry) => entry.prefix === folder))
            .map((folder) => ({ prefix: folder })),
        ],
      }),
    })
  }
```

and the `<ResultsTable …>` gains `slug={project.slug}`, `to={env.key}`, `from={from}`, `onAddToScope={addToScope}` and `onCompareAgain={() => void compare.refetch()}`.

Run: `npm test -w apps/dashboard -- test/promote` — PASS.

- [ ] **Step 4: Lint, the whole suite, and commit**

Run: `npm run lint` and `npm test -w apps/dashboard` — PASS.

```bash
git add -A
git commit -m "feat(dashboard): a diff under every row, and the notes a row carries

Expanding a row reads both environments' documents and draws them side
by side with the target on the left, under a metadata table when the two
heads differ in what a hash cannot see; four states, with a document
deleted since the compare told apart from a read that failed. Under a
row's title: metadata that differs, references the scope leaves out with
a way to widen it, and a type the target will not take — with the
checkbox kept in reach and the reason as its description."
```

---

### Task 5: The promote flow — the footer, the confirmation, chunks of 500 with progress, the result list, and every refusal of §9.6

**Files:**
- Create: `src/components/promote/{promote-footer,promote-dialog,promote-progress,promote-results,refusal-banner}.tsx`, `src/components/promote/{use-promote-run,marks}.ts`
- Modify: `src/components/promote/results-table.tsx`, `src/routes/_app/p.$project/promote.tsx`
- Test: `test/promote/promote-flow.test.tsx`, `test/promote/marks.test.ts`

**Interfaces:**
- Consumes: `usePromote`, `PromoteResult`, `PromoteEntry`, `CompareItem` (Task 1); `ApiError`, `Conflict`, `errorMessage`, `isApiError`; `chunk`, `byKeyThenLocale`, `documentNoun`, `entryId`, `entryField`, `selectionCounts`, `MAX_BATCH_ENTRIES`, `formatCount` (Task 1); `useSelection` (Task 3); `useMyRole`, `Role`; `documentPath`.
- Produces: `PromoteFooter({ count, to, publish, onPublishChange, onPromote, onClear, role })` — the button `Promote 14 documents into main` (`Promote into main` at zero, `aria-disabled`, described by `Select at least one document.`), the checkbox `Publish after promoting`, `Clear selection`; for a known viewer the sentence `Viewers can compare. Ask an editor to promote.` in place of the button and the checkbox.
- Produces: `describePlan(counts: SelectionCounts, deletions: { key; locale }[], to: string, publish: boolean): string[]` — the confirmation's sentences; `PromoteDialog({ open, onOpenChange, from, to, counts, deletions, publish, onConfirm })` with `onConfirm(message: string | undefined)`.
- Produces: `type RunStatus = 'idle' | 'running' | 'done' | 'stopped'`; `interface RunState { status; chunk; chunks; sent; total; results: PromoteResult[]; refusal: unknown; refusedEntries: CompareItem[]; publish }`; `usePromoteRun(slug, env) → { state: RunState; start(items, { from, scope, publish, message? }): Promise<void>; reset(): void }` — entries in key order, chunks of `MAX_BATCH_ENTRIES`, each entry `{ key, locale, baseHash: item.targetHash }`, stopping at the first refused chunk.
- Produces: `type RowMark = { kind: 'conflict'; version: number | null } | { kind: 'forbidden'; message: string } | { kind: 'refused'; problems: { field: string; message: string }[] }`; `marksFrom(refusal, sent): Map<string, RowMark>`.
- Produces: `PromoteProgress({ state })`, `PromoteResults({ results, to, onCompareAgain })` (`OUTCOME_WORDS`), `RefusalBanner({ refusal, to, slug, urlEnv, onCompareAgain, onDeselect, onRetry })`.
- Produces: `ResultsTable` gains `marks?: ReadonlyMap<string, RowMark>` and draws each mark under the row's notes: `Changed in main — now v4` / `Changed in main — now deleted`, the folder sentence, or a `Refused` badge with each problem as `<code>field</code> message`.

- [ ] **Step 1: RED — the marks**

`test/promote/marks.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/errors'
import { marksFrom } from '@/components/promote/marks'
import type { CompareItem } from '@/api/hooks/promotion'

const item = (key: string, locale = 'en'): CompareItem => ({
  key,
  locale,
  status: 'changed',
  type: 'json',
  targetType: 'json',
  title: null,
  sourceVersion: 2,
  sourceHash: 'aa',
  targetVersion: 1,
  targetHash: 'bb',
  metadataDiffers: false,
  missingRefs: [],
})
const sent = [item('landing/hero'), item('landing/hero', 'de'), item('landing/spring')]

describe('marksFrom', () => {
  it('marks every conflict of a 409 base_mismatch with the target’s version now', () => {
    const marks = marksFrom(
      new ApiError(409, 'base_mismatch', 'Another writer changed these documents; compare again and retry.', {}, [], [
        { key: 'landing/hero', locale: 'en', remoteVersion: 4, remoteHash: 'cc' },
        { key: 'landing/spring', locale: 'en', remoteVersion: null, remoteHash: null },
      ]),
      sent,
    )
    expect([...marks.entries()]).toEqual([
      ['landing/hero@en', { kind: 'conflict', version: 4 }],
      ['landing/spring@en', { kind: 'conflict', version: null }],
    ])
  })

  it('marks every locale of a key a 403 batch_forbidden names', () => {
    const marks = marksFrom(
      new ApiError(403, 'batch_forbidden', 'Some of these documents are in folders this actor may not change.', {
        'landing/hero': 'Folder landing/ accepts changes only from the CLI.',
      }),
      sent,
    )
    expect(marks.get('landing/hero@en')).toEqual({
      kind: 'forbidden',
      message: 'Folder landing/ accepts changes only from the CLI.',
    })
    expect(marks.get('landing/hero@de')).toEqual({
      kind: 'forbidden',
      message: 'Folder landing/ accepts changes only from the CLI.',
    })
    expect(marks.has('landing/spring@en')).toBe(false)
  })

  it('re-keys a 422’s entries.N.<field> onto the entry that was sent as N', () => {
    const marks = marksFrom(
      new ApiError(422, 'validation_failed', 'Could not promote.', {
        'entries.1.content.title': 'Missing `title`.',
        'entries.1.schema': 'No schema "hero" in main; promote _schemas/hero with it.',
        'entries.2.type': 'This document is md in main and json in staging. Delete it in main first.',
        entries: 'Send at most 500 entries in one call.',
      }),
      sent,
    )
    expect(marks.get('landing/hero@de')).toEqual({
      kind: 'refused',
      problems: [
        { field: 'content.title', message: 'Missing `title`.' },
        { field: 'schema', message: 'No schema "hero" in main; promote _schemas/hero with it.' },
      ],
    })
    expect(marks.get('landing/spring@en')).toEqual({
      kind: 'refused',
      problems: [
        { field: 'type', message: 'This document is md in main and json in staging. Delete it in main first.' },
      ],
    })
    expect(marks.has('landing/hero@en')).toBe(false)
  })

  it('marks nothing for a refusal that names no row', () => {
    expect(marksFrom(new ApiError(429, 'rate_limited', 'Too many attempts. Try again in a minute.', {}), sent).size).toBe(0)
    expect(marksFrom(new TypeError('Failed to fetch'), sent).size).toBe(0)
  })
})
```

Run: `npm test -w apps/dashboard -- test/promote/marks` — FAIL, module missing.

- [ ] **Step 2: RED — the flow on the screen**

`test/promote/promote-flow.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { gate } from '../msw/gate'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, documentsIn, state } from '../msw/state'
import { EVERYTHING } from './addresses'

const PROMOTE = '/api/v1/projects/:project/envs/:env/promote'

const checkboxFor = (key: string, locale = 'en') =>
  screen.getByRole('checkbox', { name: `Select ${key} (${locale})` })
const rowFor = (key: string, locale = 'en') => checkboxFor(key, locale).closest('tr') as HTMLElement
const promoteButton = () => screen.getByRole('button', { name: /^Promote (\d+ documents? )?into main$/ })

async function selectFromMenu(item: string) {
  await userEvent.click(screen.getByRole('button', { name: 'Select' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

/** The added rows and `landing/hero`: three writes, no deletion. */
async function chooseThree() {
  await selectFromMenu('Select all added')
  await userEvent.click(checkboxFor('landing/hero'))
}

/** Records what the dashboard sent, and lets the double answer it. */
function recordPromote(): { bodies: Record<string, unknown>[] } {
  const recorded: { bodies: Record<string, unknown>[] } = { bodies: [] }
  server.use(
    http.post(PROMOTE, async ({ request }) => {
      recorded.bodies.push((await request.clone().json()) as Record<string, unknown>)
    }),
  )
  return recorded
}

async function confirm(label = 'Promote') {
  const dialog = await screen.findByRole('dialog')
  await userEvent.click(within(dialog).getByRole('button', { name: label }))
  return dialog
}

describe('the footer', () => {
  it('counts the selection into the button, and refuses an empty one without taking it out of reach', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const button = promoteButton()
    expect(button).toHaveTextContent('Promote into main')
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription('Select at least one document.')
    button.focus()
    expect(button).toHaveFocus()
    await userEvent.click(button)
    expect(screen.queryByRole('dialog')).toBeNull()

    await userEvent.click(checkboxFor('landing/hero'))
    expect(promoteButton()).toHaveTextContent('Promote 1 document into main')
    await userEvent.click(checkboxFor('landing/spring'))
    expect(promoteButton()).toHaveTextContent('Promote 2 documents into main')
    expect(promoteButton()).not.toHaveAttribute('aria-disabled')

    await userEvent.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(checkboxFor('landing/hero')).not.toBeChecked()
    expect(promoteButton()).toHaveTextContent('Promote into main')
  })

  it('offers the publish checkbox with its help', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    const publish = screen.getByRole('checkbox', { name: 'Publish after promoting' })
    expect(publish).not.toBeChecked()
    expect(publish).toHaveAccessibleDescription(
      'Makes the promoted versions live in main in the same step.',
    )
  })

  it('tells a viewer to ask an editor, and offers nothing to press', async () => {
    state.role = 'viewer'
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    expect(screen.getByText('Viewers can compare. Ask an editor to promote.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Promote/ })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Publish after promoting' })).toBeNull()
  })
})

describe('the confirmation', () => {
  it('names the environments, the counts and every deletion, and says nothing is published', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await chooseThree()
    await userEvent.click(checkboxFor('notes/old_index'))
    await userEvent.click(promoteButton())

    const dialog = await screen.findByRole('dialog', { name: 'Promote 4 documents from staging to main?' })
    expect(dialog).toHaveTextContent('2 will be added and 1 changed in main.')
    expect(dialog).toHaveTextContent('1 will be deleted from main: notes/old_index (en).')
    expect(dialog).toHaveTextContent('New drafts are created in main; nothing is published.')
    expect(within(dialog).getByLabelText('Message')).toHaveAccessibleDescription(
      'Shown in each document’s history in main. Defaults to “Promoted from staging”.',
    )
    expect(within(dialog).getByRole('button', { name: 'Promote' })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Cancelling promoted nothing.
    expect(state.promotions).toHaveLength(2)
  })

  it('says the promoted versions go live when the checkbox is on, and the button says so too', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await userEvent.click(checkboxFor('landing/spring'))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Publish after promoting' }))
    await userEvent.click(promoteButton())
    const dialog = await screen.findByRole('dialog', { name: 'Promote 1 document from staging to main?' })
    expect(dialog).toHaveTextContent('1 will be added in main.')
    expect(dialog).toHaveTextContent('They are published in main as soon as the promotion finishes.')
    expect(within(dialog).getByRole('button', { name: 'Promote and publish' })).toBeInTheDocument()
  })

  it('names five deletions and counts the rest', async () => {
    for (let i = 0; i < 7; i++) {
      state.documents.set(documentId(`gone/${i}`, 'en'), fx.documentView({ key: `gone/${i}` }))
    }
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await selectFromMenu('Select all removed (deletes them in main)')
    await userEvent.click(promoteButton())
    const dialog = await screen.findByRole('dialog', { name: 'Promote 8 documents from staging to main?' })
    expect(dialog).toHaveTextContent(
      '8 will be deleted from main: gone/0 (en), gone/1 (en), gone/2 (en), gone/3 (en), gone/4 (en) and 3 more.',
    )
  })
})

describe('a promotion', () => {
  it('sends the selection with each row’s target hash, the scope, the message and the flag, and lists what happened', async () => {
    const recorded = recordPromote()
    // The head the compare saw, and the base the promotion must send back.
    const heroBase = state.documents.get(documentId('landing/hero', 'en'))!.contentHash
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await chooseThree()
    await userEvent.click(checkboxFor('notes/old_index'))
    await userEvent.click(promoteButton())
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Message'), 'Release 2026-09-12')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Promote' }))

    expect(await screen.findByRole('heading', { name: 'Promoted 4 documents into main.' })).toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Promotion results' })
    const rows = within(list).getAllByRole('listitem').map((row) => row.textContent)
    expect(rows).toEqual([
      expect.stringMatching(/^components\/hero.*en.*Created/),
      expect.stringMatching(/^landing\/hero.*en.*Updated/),
      expect.stringMatching(/^landing\/spring.*en.*Created/),
      expect.stringMatching(/^notes\/old_index.*en.*Deleted/),
    ])
    expect(screen.queryByRole('table', { name: 'Comparison' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Compare again' })).toBeInTheDocument()

    expect(recorded.bodies).toHaveLength(1)
    expect(recorded.bodies[0]).toEqual({
      from: 'staging',
      scope: [{ prefix: '' }],
      publish: false,
      message: 'Release 2026-09-12',
      entries: [
        { key: 'components/hero', locale: 'en', baseHash: null },
        { key: 'landing/hero', locale: 'en', baseHash: heroBase },
        { key: 'landing/spring', locale: 'en', baseHash: null },
        { key: 'notes/old_index', locale: 'en', baseHash: expect.any(String) },
      ],
    })
  })

  it('marks what was published, and leaves the message out when none was typed', async () => {
    const recorded = recordPromote()
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await userEvent.click(checkboxFor('landing/spring'))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Publish after promoting' }))
    await userEvent.click(promoteButton())
    await confirm('Promote and publish')
    const list = await screen.findByRole('list', { name: 'Promotion results' })
    expect(within(list).getByRole('listitem')).toHaveTextContent('Published')
    expect(recorded.bodies[0]).not.toHaveProperty('message')
    expect(recorded.bodies[0]).toMatchObject({ publish: true })
  })

  it('goes back to a fresh report on Compare again', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await userEvent.click(checkboxFor('landing/spring'))
    await userEvent.click(promoteButton())
    await confirm()
    await screen.findByRole('heading', { name: 'Promoted 1 document into main.' })
    await userEvent.click(screen.getByRole('button', { name: 'Compare again' }))
    await screen.findByRole('table', { name: 'Comparison' })
    // Promoted, so no longer added — and no longer selected.
    expect(screen.queryByRole('checkbox', { name: 'Select landing/spring (en)' })).toBeNull()
    expect(screen.queryByRole('checkbox', { checked: true })).toBeNull()
  })

  it('sends a large selection in chunks of 500, in key order, with a progress bar', async () => {
    for (let i = 0; i < 600; i++) {
      const key = `bulk/page-${String(i).padStart(3, '0')}`
      state.documents.set(documentId(key, 'en'), fx.documentView({ key, content: { title: 'old' } }))
      documentsIn('staging').set(documentId(key, 'en'), fx.documentView({ key, content: { title: 'new' } }))
    }
    const { held, release } = gate()
    const sent: unknown[][] = []
    server.use(
      http.post(PROMOTE, async ({ request }) => {
        const body = (await request.clone().json()) as { entries: unknown[] }
        sent.push(body.entries)
        if (sent.length === 2) await held
      }),
    )
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await selectFromMenu('Select all changed')
    // 600 bulk rows and landing/hero; docs/intro is a type conflict and never selected.
    expect(promoteButton()).toHaveTextContent('Promote 601 documents into main')
    await userEvent.click(promoteButton())
    await confirm()

    const bar = await screen.findByRole('progressbar', { name: 'Promoting 601 of 601…' })
    expect(bar).toHaveAttribute('aria-valuenow', '500')
    expect(bar).toHaveAttribute('aria-valuemax', '601')
    release()
    expect(await screen.findByRole('heading', { name: 'Promoted 601 documents into main.' })).toBeInTheDocument()
    expect(sent.map((entries) => entries.length)).toEqual([500, 101])
    expect((sent[0][0] as { key: string }).key).toBe('bulk/page-000')
    expect((sent[1].at(-1) as { key: string }).key).toBe('landing/hero')
  })

  it('stops at a refused chunk and says exactly how far it got', async () => {
    for (let i = 0; i < 600; i++) {
      const key = `bulk/page-${String(i).padStart(3, '0')}`
      state.documents.set(documentId(key, 'en'), fx.documentView({ key, content: { title: 'old' } }))
      documentsIn('staging').set(documentId(key, 'en'), fx.documentView({ key, content: { title: 'new' } }))
    }
    let calls = 0
    server.use(
      http.post(PROMOTE, () => {
        calls += 1
        if (calls === 2) {
          return HttpResponse.json(
            { error: 'conflict', message: 'Another writer changed these documents; retry the promotion.' },
            { status: 409 },
          )
        }
      }),
    )
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await selectFromMenu('Select all changed')
    await userEvent.click(promoteButton())
    await confirm()

    expect(await screen.findByText('Stopped at chunk 2 of 2. 500 documents were promoted; 101 were not.')).toBeInTheDocument()
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Another writer changed these documents; retry the promotion.')
    expect(alert).toHaveTextContent('Nothing was promoted.')
    // What landed is listed, and the rest is still in the table to try again.
    expect(within(screen.getByRole('list', { name: 'Promotion results' })).getAllByRole('listitem')).toHaveLength(500)
    expect(screen.getByRole('table', { name: 'Comparison' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})

describe('a refusal', () => {
  it('409 base_mismatch: marks the rows that moved, keeps the rest selected, and re-applies the selection after a compare', async () => {
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await chooseThree()
    // Somebody edits `landing/hero` in main between the compare and the promote.
    const hero = state.documents.get(documentId('landing/hero', 'en'))!
    state.documents.set(documentId('landing/hero', 'en'), { ...hero, version: 2, content: { title: 'Edited in main' }, contentHash: 'moved' })
    await userEvent.click(promoteButton())
    await confirm()

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('Changed in main since you compared')
    expect(banner).toHaveTextContent('Nothing was promoted.')
    expect(within(rowFor('landing/hero')).getByText('Changed in main — now v2')).toBeInTheDocument()
    expect(checkboxFor('landing/hero')).toBeChecked()
    expect(checkboxFor('landing/spring')).toBeChecked()
    expect(state.promotions).toHaveLength(2)

    await userEvent.click(screen.getByRole('button', { name: 'Compare again' }))
    await waitFor(() => expect(within(rowFor('landing/hero')).getByText('v7 → v2')).toBeInTheDocument())
    // The two rows whose target did not move are still chosen; the moved one is not.
    expect(checkboxFor('landing/spring')).toBeChecked()
    expect(checkboxFor('components/hero')).toBeChecked()
    expect(checkboxFor('landing/hero')).not.toBeChecked()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('409 in_use: names the documents still using a deletion, each a link into main', async () => {
    state.documents.set(
      documentId('pages/home', 'en'),
      fx.documentView({ key: 'pages/home', title: 'Home', content: { hero: { $ref: 'notes/old_index' } } }),
    )
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await userEvent.click(checkboxFor('notes/old_index'))
    await userEvent.click(promoteButton())
    await confirm()

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('Still in use in main')
    expect(banner).toHaveTextContent(
      'Deselect the deletion, or promote a version of these documents that no longer references it.',
    )
    expect(screen.getByRole('link', { name: 'pages/home (en)' })).toHaveAttribute(
      'href',
      '/p/acme/docs/pages/home?locale=en',
    )
    expect(checkboxFor('notes/old_index')).toBeChecked()
  })

  it('403 batch_forbidden: names the keys and their folders, and deselects them on request', async () => {
    state.cliFolders = ['landing/']
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await chooseThree()
    await userEvent.click(promoteButton())
    await confirm()

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('2 documents are in folders the dashboard may not change')
    expect(banner).toHaveTextContent('landing/hero')
    expect(banner).toHaveTextContent('landing/spring')
    expect(within(rowFor('landing/hero')).getByText('Folder landing/ accepts changes only from the CLI.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Deselect them' }))
    expect(checkboxFor('landing/hero')).not.toBeChecked()
    expect(checkboxFor('landing/spring')).not.toBeChecked()
    expect(checkboxFor('components/hero')).toBeChecked()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('422: puts each entry’s sentence on its row with the field in mono, and says nothing was promoted', async () => {
    server.use(
      http.post(PROMOTE, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not promote.',
            fields: {
              'entries.0.content.title': 'Missing `title`.',
              'entries.1.schema': 'No schema "hero" in main; promote _schemas/hero with it.',
              _form: 'Send the entries as an array.',
            },
          },
          { status: 422 },
        ),
      ),
    )
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await chooseThree()
    await userEvent.click(promoteButton())
    await confirm()

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('Nothing was promoted.')
    expect(banner).toHaveTextContent('Send the entries as an array.')
    // Entries were sent in key order: components/hero, landing/hero, landing/spring.
    const first = rowFor('components/hero')
    expect(within(first).getByText('Refused')).toBeInTheDocument()
    expect(within(first).getByText('content.title').tagName).toBe('CODE')
    expect(first).toHaveTextContent('Missing `title`.')
    expect(rowFor('landing/hero')).toHaveTextContent('No schema "hero" in main; promote _schemas/hero with it.')
    expect(within(rowFor('landing/spring')).queryByText('Refused')).toBeNull()
  })

  it('429: says to wait, and retries on request', async () => {
    state.promotionsUntilRateLimited = 1
    await renderRoute(EVERYTHING)
    await screen.findByRole('table', { name: 'Comparison' })
    await userEvent.click(checkboxFor('landing/spring'))
    await userEvent.click(promoteButton())
    await confirm()
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many promotions at once; try again in a minute.')
    state.promotionsUntilRateLimited = null
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { name: 'Promoted 1 document into main.' })).toBeInTheDocument()
  })
})
```

Note the compare in these tests spends one of the rate-limit budget too: `state.promotionsUntilRateLimited = 1` is set *after* the compare has run, so the promote is the call that spends it.

Run: `npm test -w apps/dashboard -- test/promote/promote-flow` — FAIL (no footer).

- [ ] **Step 3: GREEN — the marks and the run**

`src/components/promote/marks.ts`:

```ts
import { isApiError } from '@/api/errors'
import { entryField, entryId } from '@/lib/promotion'
import type { CompareItem } from '@/api/hooks/promotion'

/** What a refusal has to say about one row (spec §9.6). */
export type RowMark =
  | { kind: 'conflict'; version: number | null }
  | { kind: 'forbidden'; message: string }
  | { kind: 'refused'; problems: { field: string; message: string }[] }

/**
 * A refusal re-keyed onto the rows it is about.
 *
 * A 409 names `key@locale` pairs; a 403 names keys, which mark every locale
 * of that key in the batch; a 422 names `entries.N.<field>`, where `N` is the
 * position in the chunk that was *sent* — so the chunk's entries, in the
 * order they went, are what the index is resolved against. A refusal that
 * names no row (a 429, a lost race, a dropped connection) marks nothing and
 * is the banner's alone.
 */
export function marksFrom(refusal: unknown, sent: readonly CompareItem[]): Map<string, RowMark> {
  const marks = new Map<string, RowMark>()
  if (!isApiError(refusal)) return marks

  if (refusal.code === 'base_mismatch') {
    for (const conflict of refusal.conflicts) {
      marks.set(entryId(conflict), { kind: 'conflict', version: conflict.remoteVersion })
    }
    return marks
  }

  if (refusal.code === 'batch_forbidden') {
    for (const item of sent) {
      const message = refusal.fields[item.key]
      if (message !== undefined) marks.set(entryId(item), { kind: 'forbidden', message })
    }
    return marks
  }

  if (refusal.status === 422) {
    for (const [path, message] of Object.entries(refusal.fields)) {
      const at = entryField(path)
      const item = at === null ? undefined : sent[at.index]
      if (!item || at === null) continue
      const id = entryId(item)
      const held = marks.get(id)
      const problem = { field: at.field, message }
      if (held?.kind === 'refused') held.problems.push(problem)
      else marks.set(id, { kind: 'refused', problems: [problem] })
    }
  }
  return marks
}
```

`src/components/promote/use-promote-run.ts`:

```ts
import { useCallback, useState } from 'react'
import { usePromote, type CompareItem, type PromoteEntry, type PromoteResult, type ScopeEntry } from '@/api/hooks/promotion'
import { byKeyThenLocale, chunk, MAX_BATCH_ENTRIES } from '@/lib/promotion'

export type RunStatus = 'idle' | 'running' | 'done' | 'stopped'

export interface RunState {
  status: RunStatus
  /** The chunk in flight, or the one that was refused; 1-based. */
  chunk: number
  chunks: number
  /** Entries in the chunks that committed. */
  sent: number
  total: number
  results: PromoteResult[]
  /** What stopped the run, if anything did. */
  refusal: unknown
  /** The entries of the refused chunk, in the order they went: what `entries.N` counts. */
  refusedEntries: CompareItem[]
  publish: boolean
}

const IDLE: RunState = {
  status: 'idle',
  chunk: 0,
  chunks: 0,
  sent: 0,
  total: 0,
  results: [],
  refusal: null,
  refusedEntries: [],
  publish: false,
}

export interface RunOptions {
  from: string
  scope: ScopeEntry[]
  publish: boolean
  message?: string
}

/** What one row becomes on the wire: the target head it was selected against is its base. */
function toEntry(item: CompareItem): PromoteEntry {
  return { key: item.key, locale: item.locale, baseHash: item.targetHash }
}

/**
 * A promotion of a whole selection (spec §9.5): one request up to 500, and
 * past that chunks of 500 in key order, each a transaction of its own. A
 * refused chunk stops the run where it is — the chunks before it committed,
 * the ones after were never sent — and the state says exactly which, so the
 * screen can claim nothing that did not happen.
 *
 * `baseHash` is every row's `targetHash` from the compare: `null` for a row
 * the target did not have, so a document created there since is a conflict
 * rather than an overwrite (§5.1).
 */
export function usePromoteRun(slug: string, env: string) {
  const promote = usePromote(slug, env)
  const [state, setState] = useState<RunState>(IDLE)

  const start = useCallback(
    async (items: readonly CompareItem[], options: RunOptions) => {
      const ordered = [...items].sort(byKeyThenLocale)
      const chunks = chunk(ordered, MAX_BATCH_ENTRIES)
      setState({
        ...IDLE,
        status: 'running',
        chunk: 1,
        chunks: chunks.length,
        total: ordered.length,
        publish: options.publish,
      })
      const results: PromoteResult[] = []
      for (let index = 0; index < chunks.length; index += 1) {
        const entries = chunks[index]
        setState((current) => ({ ...current, chunk: index + 1 }))
        try {
          const response = await promote.mutateAsync({
            from: options.from,
            scope: options.scope,
            entries: entries.map(toEntry),
            publish: options.publish,
            ...(options.message ? { message: options.message } : {}),
          })
          results.push(...response.results)
          setState((current) => ({
            ...current,
            results: [...results],
            sent: current.sent + entries.length,
          }))
        } catch (refusal) {
          setState((current) => ({ ...current, status: 'stopped', refusal, refusedEntries: entries }))
          return
        }
      }
      setState((current) => ({ ...current, status: 'done' }))
    },
    [promote],
  )

  const reset = useCallback(() => setState(IDLE), [])

  return { state, start, reset }
}
```

(`promote` from `useMutation` is a stable object per render but not referentially stable across renders; `useCallback([promote])` is fine — `start` is called from a click, never from an effect.)

- [ ] **Step 4: GREEN — the footer, the dialog, the progress, the results and the banner**

`src/components/promote/promote-footer.tsx`:

```tsx
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { documentNoun } from '@/lib/promotion'
import type { Role } from '@/api/hooks/members'

const NOTHING_SELECTED = 'Select at least one document.'
const RUNNING = 'A promotion is running.'

interface PromoteFooterProps {
  count: number
  to: string
  publish: boolean
  onPublishChange: (next: boolean) => void
  onPromote: () => void
  onClear: () => void
  /** The caller's role, when the project has said; a known viewer gets a sentence. */
  role: Role | undefined
  /** Whether a run is in flight, during which a second press has nothing to do. */
  busy?: boolean
}

/**
 * The footer pinned under the table (spec §9.5): what pressing the button
 * does, in a number and a noun and the environment it does it to.
 *
 * At zero the button is `aria-disabled` and described by the reason, for the
 * trade Publish makes: a keyboard user still lands on it and hears why. A
 * viewer gets one sentence where the button and the checkbox would be — not
 * a disabled button, for the reason the Keys tab is absent rather than
 * greyed: there is nothing on the other side of it for them. While the role
 * is unknown the controls stay, and the API answers for itself.
 */
export function PromoteFooter({
  count,
  to,
  publish,
  onPublishChange,
  onPromote,
  onClear,
  role,
  busy = false,
}: PromoteFooterProps) {
  const hintId = useId()
  const publishId = useId()
  const helpId = useId()
  const empty = count === 0
  // Why the button does nothing right now, or `null` when it would.
  const blocked = busy ? RUNNING : empty ? NOTHING_SELECTED : null

  return (
    <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-4 border-t bg-background px-6 py-3">
      {role === 'viewer' ? (
        <p className="text-sm text-muted-foreground">Viewers can compare. Ask an editor to promote.</p>
      ) : (
        <>
          <Button
            aria-disabled={blocked !== null || undefined}
            aria-describedby={blocked === null ? undefined : hintId}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (blocked === null) onPromote()
            }}
          >
            {empty ? `Promote into ${to}` : `Promote ${documentNoun(count)} into ${to}`}
          </Button>
          {blocked === null ? null : (
            <span id={hintId} className="sr-only">
              {blocked}
            </span>
          )}
          <div className="flex items-start gap-2">
            <Checkbox
              id={publishId}
              checked={publish}
              aria-describedby={helpId}
              onCheckedChange={(next) => onPublishChange(next === true)}
              className="mt-0.5"
            />
            <div className="flex flex-col">
              <Label htmlFor={publishId}>Publish after promoting</Label>
              <p id={helpId} className="text-xs text-muted-foreground">
                Makes the promoted versions live in {to} in the same step.
              </p>
            </div>
          </div>
        </>
      )}
      <Button variant="ghost" size="sm" className="ml-auto" onClick={onClear}>
        Clear selection
      </Button>
    </div>
  )
}
```

`src/components/promote/promote-dialog.tsx`:

```tsx
import { useState } from 'react'
import { FieldLayout } from '@/components/form/field'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatCount } from '@/lib/format-count'
import { documentNoun, type SelectionCounts } from '@/lib/promotion'

/** How many deletions are named before the rest are counted (spec §9.5). */
const NAMED_DELETIONS = 5

/**
 * The confirmation's sentences (spec §9.5): what is added and changed, what is
 * deleted — named, up to five — and whether any of it goes live.
 */
export function describePlan(
  counts: SelectionCounts,
  deletions: readonly { key: string; locale: string }[],
  to: string,
  publish: boolean,
): string[] {
  const sentences: string[] = []
  const writes: string[] = []
  if (counts.added > 0) writes.push(`${formatCount(counts.added)} will be added`)
  if (counts.changed > 0) {
    writes.push(writes.length > 0 ? `${formatCount(counts.changed)} changed` : `${formatCount(counts.changed)} will be changed`)
  }
  if (writes.length > 0) sentences.push(`${writes.join(' and ')} in ${to}.`)
  if (counts.unchanged > 0) {
    sentences.push(`${documentNoun(counts.unchanged)} ${counts.unchanged === 1 ? 'is' : 'are'} unchanged; only the metadata is copied.`)
  }
  if (counts.removed > 0) {
    const named = deletions.slice(0, NAMED_DELETIONS).map((entry) => `${entry.key} (${entry.locale})`)
    const rest = deletions.length - named.length
    sentences.push(
      `${formatCount(counts.removed)} will be deleted from ${to}: ${named.join(', ')}${rest > 0 ? ` and ${formatCount(rest)} more` : ''}.`,
    )
  }
  sentences.push(
    publish
      ? `They are published in ${to} as soon as the promotion finishes.`
      : `New drafts are created in ${to}; nothing is published.`,
  )
  return sentences
}

interface PromoteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  from: string
  to: string
  counts: SelectionCounts
  deletions: readonly { key: string; locale: string }[]
  publish: boolean
  /** Confirms, with the message typed — or none, which the API defaults. */
  onConfirm: (message: string | undefined) => void
}

/**
 * The last stop before a promotion (spec §9.5): both environments named in
 * the title, the counts and every deletion in the body, and the one thing to
 * type — a message for the target's history.
 *
 * Its own dialog rather than `ConfirmDialog`, which has no field in it and
 * whose bold target is one string; here the target is a sentence with
 * numbers in it. The content is unmounted with the dialog, so a message typed
 * and abandoned is not waiting the next time it opens.
 */
export function PromoteDialog({ open, onOpenChange, from, to, counts, deletions, publish, onConfirm }: PromoteDialogProps) {
  const total = counts.added + counts.changed + counts.removed + counts.unchanged
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open ? (
          <PromoteForm
            title={`Promote ${documentNoun(total)} from ${from} to ${to}?`}
            sentences={describePlan(counts, deletions, to, publish)}
            from={from}
            to={to}
            confirmLabel={publish ? 'Promote and publish' : 'Promote'}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function PromoteForm({
  title,
  sentences,
  from,
  to,
  confirmLabel,
  onConfirm,
}: {
  title: string
  sentences: string[]
  from: string
  to: string
  confirmLabel: string
  onConfirm: (message: string | undefined) => void
}) {
  const [message, setMessage] = useState('')
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {sentences.map((sentence) => (
            <span key={sentence} className="block">
              {sentence}
            </span>
          ))}
        </DialogDescription>
      </DialogHeader>
      <FieldLayout
        label="Message"
        help={`Shown in each document’s history in ${to}. Defaults to “Promoted from ${from}”.`}
      >
        {(wiring) => (
          <Input
            {...wiring}
            value={message}
            maxLength={500}
            autoComplete="off"
            onChange={(event) => setMessage(event.target.value)}
          />
        )}
      </FieldLayout>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="button" onClick={() => onConfirm(message.trim() === '' ? undefined : message.trim())}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </>
  )
}
```

`src/components/promote/promote-progress.tsx`:

```tsx
import { formatCount } from '@/lib/format-count'
import { documentNoun, MAX_BATCH_ENTRIES } from '@/lib/promotion'
import type { RunState } from './use-promote-run'

/** `Stopped at chunk 3 of 4. 1 000 documents were promoted; 200 were not.` */
export function stoppedSentence(state: RunState): string {
  const verb = state.sent === 1 ? 'was' : 'were'
  return `Stopped at chunk ${state.chunk} of ${state.chunks}. ${documentNoun(state.sent)} ${verb} promoted; ${formatCount(state.total - state.sent)} ${state.total - state.sent === 1 ? 'was' : 'were'} not.`
}

/**
 * How far a promotion has got (spec §9.5): a progress bar while it runs,
 * and — for a run of more than one chunk that stopped — the sentence that
 * says which chunks landed. One chunk that was refused has nothing to count;
 * the refusal banner says what happened to it.
 */
export function PromoteProgress({ state }: { state: RunState }) {
  if (state.status === 'running') {
    const upTo = Math.min(state.chunk * MAX_BATCH_ENTRIES, state.total)
    const label = `Promoting ${formatCount(upTo)} of ${formatCount(state.total)}…`
    return (
      <div className="flex flex-col gap-1">
        <p className="text-sm">{label}</p>
        <div
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={state.total}
          aria-valuenow={state.sent}
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full bg-primary transition-[width]" style={{ width: `${(state.sent / Math.max(state.total, 1)) * 100}%` }} />
        </div>
      </div>
    )
  }
  if (state.status === 'stopped' && state.chunks > 1) {
    return <p className="text-sm">{stoppedSentence(state)}</p>
  }
  return null
}
```

`src/components/promote/promote-results.tsx`:

```tsx
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { documentNoun } from '@/lib/promotion'
import type { PromoteResult } from '@/api/hooks/promotion'

/** The outcome words (spec §9.5): one per status the API answers. */
export const OUTCOME_WORDS: Record<PromoteResult['status'], string> = {
  created: 'Created',
  updated: 'Updated',
  unchanged: 'Unchanged',
  deleted: 'Deleted',
  'not-found': 'Not found',
}

interface PromoteResultsProps {
  results: readonly PromoteResult[]
  to: string
  /** Absent while a stopped run still has its table on screen. */
  onCompareAgain?: () => void
}

/**
 * What a promotion did, entry by entry (spec §9.5). The heading is announced
 * — it is the news — and the list is a polite live region, so a run of
 * several chunks reads out as it lands rather than all at once at the end.
 */
export function PromoteResults({ results, to, onCompareAgain }: PromoteResultsProps) {
  return (
    <section className="flex flex-col gap-3">
      <div role="status" className="flex flex-wrap items-center gap-3">
        <h2 className="font-heading text-lg font-medium">
          Promoted {documentNoun(results.length)} into {to}.
        </h2>
        {onCompareAgain ? (
          <Button variant="outline" size="sm" onClick={onCompareAgain}>
            Compare again
          </Button>
        ) : null}
      </div>
      <ul aria-label="Promotion results" aria-live="polite" className="divide-y rounded-xl border">
        {results.map((result) => (
          <li key={`${result.key}@${result.locale}`} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
            <span className="font-mono text-xs">{result.key}</span>
            <span className="font-mono text-xs text-muted-foreground">{result.locale}</span>
            <span>{OUTCOME_WORDS[result.status]}</span>
            {result.version === null ? null : (
              <span className="font-mono text-xs text-muted-foreground">v{result.version}</span>
            )}
            {result.publishStatus === 'published' ? <Badge variant="secondary">Published</Badge> : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
```

`src/components/promote/refusal-banner.tsx`:

```tsx
import { Link } from '@tanstack/react-router'
import { errorMessage, isApiError, type ApiError } from '@/api/errors'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { documentPath } from '@/lib/tree'
import { documentNoun, entryId, entryField } from '@/lib/promotion'
import type { CompareItem } from '@/api/hooks/promotion'

const NOTHING_PROMOTED = 'Nothing was promoted.'
const TOO_MANY = 'Too many promotions at once; try again in a minute.'

interface RefusalBannerProps {
  refusal: unknown
  to: string
  slug: string
  urlEnv: string | undefined
  /** The entries of the refused chunk, for the keys a 403 names. */
  sent: readonly CompareItem[]
  onCompareAgain: () => void
  onDeselect: (ids: string[]) => void
  onRetry: () => void
}

/**
 * One banner per refusal of spec §9.6, over the table, each ending with the
 * one fact they share: nothing was applied.
 *
 * The rows say the rest — a conflict's new version, a folder's sentence, an
 * entry's field — because that is where the person will look; the banner
 * carries what is about the whole call, and the action that answers it.
 */
export function RefusalBanner({ refusal, to, slug, urlEnv, sent, onCompareAgain, onDeselect, onRetry }: RefusalBannerProps) {
  const retry = (
    <Button variant="outline" size="sm" onClick={onRetry}>
      Retry
    </Button>
  )
  if (!isApiError(refusal)) {
    return (
      <Banner tone="error" action={retry}>
        {errorMessage(refusal)} {NOTHING_PROMOTED}
      </Banner>
    )
  }

  if (refusal.code === 'base_mismatch') {
    return (
      <Banner
        tone="error"
        title={`Changed in ${to} since you compared`}
        action={
          <Button variant="outline" size="sm" onClick={onCompareAgain}>
            Compare again
          </Button>
        }
      >
        {documentNoun(refusal.conflicts.length)} {refusal.conflicts.length === 1 ? 'was' : 'were'} changed in {to} after this report was made; the rows say which. {NOTHING_PROMOTED}
      </Banner>
    )
  }

  if (refusal.code === 'in_use') {
    return (
      <Banner tone="error" title={`Still in use in ${to}`}>
        <span className="block">
          Deselect the deletion, or promote a version of these documents that no longer references it.
        </span>
        <ul className="mt-1 flex flex-wrap gap-2">
          {refusal.usedBy.map((use) => (
            <li key={`${use.key}@${use.locale}`}>
              <Link
                to={documentPath(slug, use.key)}
                search={{ env: urlEnv, locale: use.locale }}
                className="font-mono text-xs underline underline-offset-4"
              >
                {use.key} ({use.locale})
              </Link>
            </li>
          ))}
        </ul>
        <span className="mt-1 block">{NOTHING_PROMOTED}</span>
      </Banner>
    )
  }

  if (refusal.code === 'batch_forbidden') {
    const keys = Object.keys(refusal.fields)
    const ids = sent.filter((item) => keys.includes(item.key)).map(entryId)
    return (
      <Banner
        tone="error"
        title={
          keys.length === 1
            ? '1 document is in a folder the dashboard may not change'
            : `${documentNoun(keys.length)} are in folders the dashboard may not change`
        }
        action={
          <Button variant="outline" size="sm" onClick={() => onDeselect(ids)}>
            Deselect them
          </Button>
        }
      >
        <ul className="flex flex-col gap-1">
          {keys.map((key) => (
            <li key={key}>
              <span className="font-mono text-xs">{key}</span>
              <span className="block">{refusal.fields[key]}</span>
            </li>
          ))}
        </ul>
        <span className="mt-1 block">{NOTHING_PROMOTED}</span>
      </Banner>
    )
  }

  if (refusal.status === 422) {
    // What the rows cannot carry: `_form`, and anything not about one entry.
    const orphans = Object.entries(refusal.fields)
      .filter(([path]) => entryField(path) === null)
      .map(([, message]) => message)
    const onRows = Object.keys(refusal.fields).filter((path) => entryField(path) !== null).length
    return (
      <Banner tone="error" title={NOTHING_PROMOTED}>
        {onRows > 0 ? <span className="block">The reason is on each refused row.</span> : null}
        {orphans.map((message) => (
          <span key={message} className="block">
            {message}
          </span>
        ))}
        {onRows === 0 && orphans.length === 0 ? <span className="block">{refusal.message}</span> : null}
      </Banner>
    )
  }

  if (refusal.status === 429) {
    return (
      <Banner tone="error" action={retry}>
        {TOO_MANY} {NOTHING_PROMOTED}
      </Banner>
    )
  }

  // A lost race (409 conflict), a 403 forbidden, a 413, anything else the API
  // said in a sentence: the sentence, and a way to try again.
  return (
    <Banner tone="error" action={retry}>
      {refusal.message} {NOTHING_PROMOTED}
    </Banner>
  )
}
```

`src/components/promote/results-table.tsx`: the props gain `marks?: ReadonlyMap<string, RowMark>` (type imported from `./marks`), and the title cell, after `<RowNotes …/>`, draws

```tsx
                    {mark ? <RowMarkNote mark={mark} to={to} /> : null}
```

with `const mark = marks?.get(id)` beside `conflict`, and at the bottom of the file:

```tsx
/** What a refusal said about this row (spec §9.6), under its notes. */
function RowMarkNote({ mark, to }: { mark: RowMark; to: string }) {
  if (mark.kind === 'conflict') {
    return (
      <p className="mt-1 text-xs text-destructive">
        Changed in {to} — now {mark.version === null ? 'deleted' : `v${mark.version}`}
      </p>
    )
  }
  if (mark.kind === 'forbidden') return <p className="mt-1 text-xs text-destructive">{mark.message}</p>
  return (
    <div className="mt-1 flex flex-col gap-0.5 text-xs">
      <Badge variant="destructive">Refused</Badge>
      {mark.problems.map((problem) => (
        <p key={`${problem.field}:${problem.message}`}>
          <code className="font-mono">{problem.field}</code> {problem.message}
        </p>
      ))}
    </div>
  )
}
```

(`Badge` joins the imports.)

- [ ] **Step 5: GREEN — the route runs the flow**

`src/routes/_app/p.$project/promote.tsx` — `Comparison` gains, after the selection and filters:

```tsx
  const { env: urlEnv } = Route.useSearch()
  const { role } = useMyRole(project.slug)
  const run = usePromoteRun(project.slug, env.key)
  const [publish, setPublish] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const chosen = useMemo(
    () => compare.items.filter((item) => selection.isSelected(entryId(item))),
    [compare.items, selection],
  )
  const marks = useMemo(
    () => (run.state.status === 'stopped' ? marksFrom(run.state.refusal, run.state.refusedEntries) : undefined),
    [run.state],
  )

  /**
   * "Compare again" after a promotion or a refusal: the report is re-read,
   * the selection is re-applied to the rows whose target head is what it
   * was (§9.6) — so a conflict is dropped and the rest survive — and the
   * run's record of what happened is cleared, because the table is back.
   */
  async function compareAgain() {
    const { data } = await compare.refetch()
    selection.reconcile(data?.pages.flatMap((page) => page.items) ?? [])
    run.reset()
  }

  function promote(message: string | undefined) {
    setConfirming(false)
    void run.start(chosen, { from, scope: scope ?? [], publish, message })
  }
```

with `useMyRole` from `@/api/hooks/members`, `usePromoteRun` from `@/components/promote/use-promote-run`, `marksFrom` from `@/components/promote/marks`, `entryId` and `selectionCounts` from `@/lib/promotion`, and the five components imported. The results area's populated branch becomes:

```tsx
          {compare.isPending ? (
            <ResultsTableSkeleton />
          ) : compare.items.length === 0 ? (
            <EmptyState … />
          ) : run.state.status === 'done' ? (
            <PromoteResults results={run.state.results} to={env.key} onCompareAgain={() => void compareAgain()} />
          ) : (
            <>
              {run.state.status === 'stopped' ? (
                <RefusalBanner
                  refusal={run.state.refusal}
                  to={env.key}
                  slug={project.slug}
                  urlEnv={urlEnv}
                  sent={run.state.refusedEntries}
                  onCompareAgain={() => void compareAgain()}
                  onDeselect={(ids) => {
                    selection.deselectMany(ids)
                    run.reset()
                  }}
                  onRetry={() => {
                    selection.deselectMany(run.state.results.map(entryId))
                    void run.start(chosen, { from, scope: scope ?? [], publish })
                  }}
                />
              ) : null}
              <PromoteProgress state={run.state} />
              {run.state.status === 'stopped' && run.state.results.length > 0 ? (
                <PromoteResults results={run.state.results} to={env.key} />
              ) : null}
              <ResultsFilters … />
              {shown.length === 0 ? (
                <EmptyState … />
              ) : (
                <ResultsTable … marks={marks} />
              )}
            </>
          )}

          {compare.isPending || compare.items.length === 0 || run.state.status === 'done' ? null : (
            <>
              <PromoteFooter
                count={chosen.length}
                to={env.key}
                publish={publish}
                onPublishChange={setPublish}
                onPromote={() => setConfirming(true)}
                onClear={selection.clear}
                role={role}
                busy={run.state.status === 'running'}
              />
              <PromoteDialog
                open={confirming}
                onOpenChange={setConfirming}
                from={from}
                to={env.key}
                counts={selectionCounts(chosen)}
                deletions={chosen.filter((item) => item.status === 'removed')}
                publish={publish}
                onConfirm={promote}
              />
            </>
          )}
```

Every `…` in that block stands for the props the same element already carries in Task 3 step 8, unchanged. Two details in it: `onRetry` first drops the rows that already committed — `selection.deselectMany(run.state.results.map(entryId))` on the line before `run.start` — because a retry re-sends the *current* selection and the committed rows are only out of the report after a compare; and the footer is told when a run is in flight, `busy={run.state.status === 'running'}`, so a second press during a run has nothing to do.

Run: `npm test -w apps/dashboard -- test/promote` — PASS.

Run: `npm test -w apps/dashboard -- test/promote` — PASS.

- [ ] **Step 6: Lint, the whole suite, and commit**

Run: `npm run lint` and `npm test -w apps/dashboard` — PASS.

```bash
git add -A
git commit -m "feat(dashboard): promote a selection, in chunks, with every refusal landed where it belongs

A footer that names the count and the target, a confirmation that names
both environments, the counts and every deletion, and a run that sends
the selection in key order in chunks of 500 with a progress bar, stopping
where a chunk is refused and saying exactly how far it got. A 409 marks
the rows that moved and Compare again re-applies the selection to the
rows that did not; in_use names the referrers as links; batch_forbidden
names the keys with a way to drop them; a 422 puts each entry's sentence
on its row; and every banner says nothing was promoted."
```

---

### Task 6: The environments panel — Clone environment, "Promote into…", "Compare & promote" — and Recent promotions with its sheet

**Files:**
- Create: `src/components/settings/clone-environment-dialog.tsx`, `src/components/promote/recent-promotions.tsx`, `src/components/promote/format-when.ts`
- Modify: `src/components/settings/environments-panel.tsx`, `src/routes/_app/p.$project/settings/environments.tsx`, `src/routes/_app/p.$project/promote.tsx`
- Test: `test/promote/format-when.test.ts`, `test/settings/clone-environment.test.tsx`, `test/promote/recent-promotions.test.tsx`

**Interfaces:**
- Consumes: `useCreateEnvironment` (its body now carries `cloneFrom`/`includeDrafts`); `usePromotions`, `usePromotion`, `PromotionSummaryView`, `PromotionView` (Task 1); `describeCounts`, `documentNoun` (Task 1); `author` (Task 2); `OUTCOME_WORDS` (Task 5); `useApiForm`, `Field`; `useMe`.
- Produces: `formatWhen(iso): string` — `12 Sep 2026, 09:14` in local time, the input unchanged when it does not parse.
- Produces: `CloneEnvironmentDialog({ slug, source, onCloned })` — trigger `Clone` (named `Clone <key>`), title `Clone <key>`, the create form plus a read-only `From` line and the `Include unpublished drafts` checkbox, the pending sentence, 422s under their fields.
- Produces: `EnvironmentsPanel` gains `urlEnv: string | undefined` (the `?env=` the shell carries); a `Compare & promote` link in the header for everybody, `Promote into…` (named `Promote into <key>`) on every row, `Clone` on every row for an owner, and `Cloned from <source>` under a row cloned in this session.
- Produces: `promotionSentence(record: PromotionSummaryView, me: string | undefined): string` — `12 Sep 2026, 09:14 · you · from staging · 3 added, 10 changed, 1 deleted · published` or `12 Sep 2026, 08:00 · you · Cloned from main · 3 410 documents`; `RecentPromotions({ slug, env })` — the collapsible list (`aria-expanded`, open by default) in four states and the `PromotionSheet` a row opens.

- [ ] **Step 1: RED — the date, the panel and the list**

`test/promote/format-when.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { formatWhen } from '@/components/promote/format-when'

describe('formatWhen', () => {
  it('is the day, the month in three letters, the year and the time, in local time', () => {
    // Built locally, so the assertion holds in every time zone the suite runs in.
    expect(formatWhen(new Date(2026, 8, 12, 9, 14, 5).toISOString())).toBe('12 Sep 2026, 09:14')
    expect(formatWhen(new Date(2026, 0, 3, 23, 5).toISOString())).toBe('3 Jan 2026, 23:05')
  })

  it('hands back what it could not read', () => {
    expect(formatWhen('not a date')).toBe('not a date')
  })
})
```

`test/settings/clone-environment.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { documentsIn, state } from '../msw/state'

const ENVIRONMENTS = '/api/v1/projects/:project/environments'
const page = () => screen.getByRole('main')
const rowFor = (name: string) => within(page()).getByText(name, { exact: true }).closest('li') as HTMLElement

async function openClone(name: string) {
  await userEvent.click(within(rowFor(name)).getByRole('button', { name: `Clone ${name.toLowerCase()}` }))
  return screen.findByRole('dialog', { name: `Clone ${name.toLowerCase()}` })
}

describe('the environments panel', () => {
  it('offers Compare & promote into the current environment, and Promote into… on every row', async () => {
    await renderRoute('/p/acme/settings/environments?env=staging')
    await within(page()).findByText('Staging')
    expect(within(page()).getByRole('link', { name: 'Compare & promote' })).toHaveAttribute(
      'href',
      '/p/acme/promote?env=staging',
    )
    expect(within(rowFor('Main')).getByRole('link', { name: 'Promote into main' })).toHaveAttribute(
      'href',
      '/p/acme/promote',
    )
    expect(within(rowFor('Staging')).getByRole('link', { name: 'Promote into staging' })).toHaveAttribute(
      'href',
      '/p/acme/promote?env=staging',
    )
  })

  it('offers Clone to an owner and not to an editor, who can still compare', async () => {
    await renderRoute('/p/acme/settings/environments')
    await within(page()).findByText('Staging')
    expect(within(rowFor('Staging')).getByRole('button', { name: 'Clone staging' })).toHaveTextContent('Clone')

    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/environments')
    await within(page()).findAllByText('Staging')
    expect(screen.queryByRole('button', { name: /^Clone/ })).toBeNull()
    expect(screen.getAllByRole('link', { name: 'Compare & promote' }).length).toBeGreaterThan(0)
  })
})

describe('the clone dialog', () => {
  it('says what a clone is, names the source read-only, and offers the drafts', async () => {
    await renderRoute('/p/acme/settings/environments')
    await within(page()).findByText('Staging')
    const dialog = await openClone('Staging')
    expect(dialog).toHaveTextContent(
      'Every published document in staging is copied into the new environment. History is not copied: each document starts at version 1.',
    )
    const from = within(dialog).getByLabelText('From')
    expect(from).toHaveValue('staging')
    expect(from).toHaveAttribute('readonly')
    const drafts = within(dialog).getByRole('checkbox', { name: 'Include unpublished drafts' })
    expect(drafts).not.toBeChecked()
    expect(drafts).toHaveAccessibleDescription('Copies each document’s current draft as a second version.')
    expect(within(dialog).getByRole('button', { name: 'Clone environment' })).toBeInTheDocument()
  })

  it('clones, saying so while it runs, and marks the new row for the session', async () => {
    const { held, release } = gate()
    server.use(
      http.post(ENVIRONMENTS, async () => {
        await held
      }),
    )
    await renderRoute('/p/acme/settings/environments')
    await within(page()).findByText('Main')
    const dialog = await openClone('Main')
    await userEvent.type(within(dialog).getByLabelText('Key'), 'preview')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Preview')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Include unpublished drafts' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Clone environment' }))

    expect(await within(dialog).findByRole('status')).toHaveTextContent(
      'Cloning main… this can take a minute for a large environment.',
    )
    expect(within(dialog).getByRole('button', { name: 'Clone environment' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    release()

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const preview = await within(page()).findByText('Preview')
    expect(preview.closest('li')).toHaveTextContent('Cloned from main')
    expect(state.environments.map((environment) => environment.key)).toEqual(['main', 'staging', 'preview'])
    expect(documentsIn('preview').size).toBe(state.documents.size)
    expect(state.promotions[0]).toMatchObject({ kind: 'clone', from: 'main', to: 'preview' })
  })

  it('puts a refused key under Key, and a refused source under From', async () => {
    await renderRoute('/p/acme/settings/environments')
    await within(page()).findByText('Main')
    let dialog = await openClone('Main')
    await userEvent.type(within(dialog).getByLabelText('Key'), 'staging')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Staging again')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Clone environment' }))
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Key')).toHaveAccessibleDescription(
        /This project already has an environment with that key\./,
      ),
    )
    expect(within(dialog).queryByTestId('form-banner')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // The bound of §6.2, staged: the double does not count to 20 000.
    server.use(
      http.post(ENVIRONMENTS, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not create the environment.',
            fields: {
              cloneFrom:
                'main holds 23 410 documents; a clone copies at most 20 000. Create the environment empty and promote it in scopes.',
            },
          },
          { status: 422 },
        ),
      ),
    )
    dialog = await openClone('Main')
    await userEvent.type(within(dialog).getByLabelText('Key'), 'preview')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Preview')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Clone environment' }))
    await waitFor(() =>
      expect(within(dialog).getByLabelText('From')).toHaveAccessibleDescription(
        /main holds 23 410 documents; a clone copies at most 20 000\./,
      ),
    )
    expect(state.environments).toHaveLength(2)
  })
})
```

`test/promote/recent-promotions.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { formatWhen } from '@/components/promote/format-when'

const PROMOTIONS = '/api/v1/projects/:project/envs/:env/promotions'
const PROMOTION = '/api/v1/projects/:project/envs/:env/promotions/:id'
const BROKE = 'The audit log is unreachable.'

const toggle = () => screen.getByRole('button', { name: /^Recent promotions into/ })

describe('recent promotions', () => {
  it('lists the last promotions into the target, open by default, and folds away', async () => {
    await renderRoute('/p/acme/promote')
    const button = await screen.findByRole('button', { name: 'Recent promotions into main' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const list = screen.getByRole('list', { name: 'Recent promotions into main' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent(
      `${formatWhen('2026-09-09T09:14:05.000Z')} · you · from staging · 1 added, 1 changed · published`,
    )

    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('list', { name: 'Recent promotions into main' })).toBeNull()
  })

  it('reads a clone as one', async () => {
    await renderRoute('/p/acme/promote?env=staging')
    const list = await screen.findByRole('list', { name: 'Recent promotions into staging' })
    expect(within(list).getByRole('listitem')).toHaveTextContent(
      `${formatWhen('2026-09-09T08:00:00.000Z')} · you · Cloned from main · 8 documents`,
    )
  })

  it('has its three other states', async () => {
    const { held, release } = gate()
    server.use(
      http.get(PROMOTIONS, async () => {
        await held
      }),
    )
    await renderRoute('/p/acme/promote')
    expect(await screen.findByRole('status', { name: 'Loading recent promotions' })).toBeInTheDocument()
    release()
    await screen.findByRole('list', { name: 'Recent promotions into main' })
    // Each state on a tree of its own, so the last one's assertions cannot
    // find the previous one's list.
    cleanup()

    server.use(
      http.get(PROMOTIONS, () => HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })),
    )
    await renderRoute('/p/acme/promote')
    expect(await screen.findByRole('alert')).toHaveTextContent(BROKE)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    cleanup()

    server.resetHandlers()
    state.promotions = []
    await renderRoute('/p/acme/promote')
    expect(await screen.findByText('No promotions yet')).toBeInTheDocument()
    expect(screen.getByText('Promotions into main will be listed here.')).toBeInTheDocument()
  })

  it('opens a record in a sheet, with its entries listed like a result', async () => {
    await renderRoute('/p/acme/promote')
    const list = await screen.findByRole('list', { name: 'Recent promotions into main' })
    await userEvent.click(within(list).getByRole('button'))
    const sheet = await screen.findByRole('dialog', { name: 'Promoted 2 documents into main' })
    expect(sheet).toHaveTextContent('Release 2026-09-09')
    const entries = await within(sheet).findByRole('list', { name: 'Promoted documents' })
    const rows = within(entries).getAllByRole('listitem').map((row) => row.textContent)
    expect(rows).toEqual([
      expect.stringMatching(/^landing\/hero.*en.*Updated.*v1.*Published/),
      expect.stringMatching(/^landing\/summer.*en.*Created.*v1.*Published/),
    ])
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(toggle()).toBeInTheDocument()
  })

  it('waits for the record, and says so when it could not be read', async () => {
    const { held, release } = gate()
    server.use(
      http.get(PROMOTION, async () => {
        await held
      }),
    )
    await renderRoute('/p/acme/promote')
    const list = await screen.findByRole('list', { name: 'Recent promotions into main' })
    await userEvent.click(within(list).getByRole('button'))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByRole('status', { name: 'Loading the record' })).toBeInTheDocument()
    release()
    await within(sheet).findByRole('list', { name: 'Promoted documents' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    server.use(
      http.get(PROMOTION, () => HttpResponse.json({ error: 'internal', message: BROKE }, { status: 500 })),
    )
    await userEvent.click(within(list).getByRole('button'))
    const again = await screen.findByRole('dialog')
    expect(await within(again).findByRole('alert')).toHaveTextContent(BROKE)
    expect(within(again).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('says a clone lists no documents', async () => {
    await renderRoute('/p/acme/promote?env=staging')
    const list = await screen.findByRole('list', { name: 'Recent promotions into staging' })
    await userEvent.click(within(list).getByRole('button'))
    const sheet = await screen.findByRole('dialog', { name: 'Cloned from main' })
    expect(await within(sheet).findByText('A clone lists no documents; it copied 8.')).toBeInTheDocument()
  })
})
```

Run: `npm test -w apps/dashboard -- test/promote/format-when test/settings/clone-environment test/promote/recent-promotions` — FAIL (modules missing, no links, no list).

- [ ] **Step 2: GREEN — `formatWhen` and the clone dialog**

`src/components/promote/format-when.ts`:

```ts
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * `12 Sep 2026, 09:14` (spec §9.7), in the reader's own time.
 *
 * Spelled here rather than by `Intl.DateTimeFormat`, whose English short
 * month for September is `Sept` in some runtimes and `Sep` in others: a
 * listing row is asserted on, and a format that changes with the ICU
 * version is a test that changes with the machine.
 */
export function formatWhen(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
```

`src/components/settings/clone-environment-dialog.tsx`:

```tsx
import { useState } from 'react'
import { Copy } from 'lucide-react'
import { z } from 'zod'
import { useCreateEnvironment } from '@/api/hooks/environments'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

/** The API's slug grammar, as the create dialog spells it. */
const KEY = /^[a-z0-9][a-z0-9-]*$/

const schema = z.object({
  key: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters.')
    .max(64, 'Use at most 64 characters.')
    .regex(KEY, 'Use lowercase letters, numbers and hyphens, starting with a letter or number.'),
  name: z.string().trim().min(1, 'Give the environment a name.'),
  cloneFrom: z.string(),
  includeDrafts: z.boolean(),
})

interface CloneEnvironmentDialogProps {
  slug: string
  /** The environment the row is about: what the clone copies. */
  source: EnvironmentView
  /** Called with the new environment once the API has answered 201. */
  onCloned: (environment: EnvironmentView) => void
}

/**
 * A new environment as a copy of this one (spec §9.8).
 *
 * The create route with two more fields, which is what the API makes it: a
 * cloned environment is created the way any is, and the difference is what it
 * starts with. `cloneFrom` is a real field of the form — read-only, so it is
 * a line naming the source rather than a choice — because the API's own 422
 * for it (`No such environment.`, the 20 000 bound) has to land *under* that
 * line, and only a field has an under.
 *
 * The content is unmounted with the dialog, so a key refused and abandoned
 * is not in the box the next time it opens.
 */
export function CloneEnvironmentDialog({ slug, source, onCloned }: CloneEnvironmentDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Clone ${source.key}`}>
          <Copy aria-hidden="true" />
          Clone
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Clone {source.key}</DialogTitle>
          <DialogDescription>
            Every published document in {source.key} is copied into the new environment. History is
            not copied: each document starts at version 1.
          </DialogDescription>
        </DialogHeader>
        <CloneForm
          slug={slug}
          source={source}
          onDone={(environment) => {
            setOpen(false)
            onCloned(environment)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function CloneForm({
  slug,
  source,
  onDone,
}: {
  slug: string
  source: EnvironmentView
  onDone: (environment: EnvironmentView) => void
}) {
  const create = useCreateEnvironment(slug)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { key: '', name: '', cloneFrom: source.key, includeDrafts: false },
    mutate: (values) => create.mutateAsync(values),
    onSuccess: onDone,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="key"
        label="Key"
        help="Lowercase letters, numbers and hyphens; cannot be changed later."
      >
        {(field) => <Input autoComplete="off" spellCheck={false} disabled={pending} {...field} />}
      </Field>
      <Field control={form.control} name="name" label="Name">
        {(field) => <Input autoComplete="off" disabled={pending} {...field} />}
      </Field>
      <Field control={form.control} name="cloneFrom" label="From">
        {(field) => <Input readOnly className="font-mono" {...field} />}
      </Field>
      <Field
        control={form.control}
        name="includeDrafts"
        label="Include unpublished drafts"
        help="Copies each document’s current draft as a second version."
      >
        {({ value, onChange, onBlur, name, ref, ...wiring }) => (
          <Checkbox
            {...wiring}
            name={name}
            ref={ref}
            checked={value}
            disabled={pending}
            onBlur={onBlur}
            onCheckedChange={(next) => onChange(next === true)}
          />
        )}
      </Field>

      {/* While the copy runs. A status region, so the wait is announced;
          both buttons disabled, because a second submit would be a second
          environment and a cancel would close the dialog over a copy that
          keeps going without it. */}
      {pending ? (
        <p role="status" className="text-sm text-muted-foreground">
          Cloning {source.key}… this can take a minute for a large environment.
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          Clone environment
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
```

`Field` lays the checkbox out label-above-control like every field; the checkbox is small and the label sits over it, which is the house layout and what the axe audit in Task 7 measures. (If the visual reads wrong against §9.8 at review, the fix is a `FieldLayout` call with the checkbox and label in one row — the wiring is what matters, and both lay it out the same.)

- [ ] **Step 3: GREEN — the environments panel and its route**

`src/components/settings/environments-panel.tsx` — the props become:

```tsx
interface EnvironmentsPanelProps {
  slug: string
  /** Whether the person may add or clone one. Owners may; everybody else only reads. */
  canManage: boolean
  /**
   * The `?env=` the URL carries — the shell's environment, which is what
   * "Compare & promote" opens as the target — so a link out of here stays put.
   */
  urlEnv: string | undefined
}
```

The docblock's "There is no delete and no rename" paragraph gains: "There is a clone (spec §9.8), which is the create route with a source — and every row is a way into the Promote screen with that environment as the target, because the question 'what is in staging that is not in main' is asked from here as often as from there." The component keeps the environments a person cloned this session:

```tsx
export function EnvironmentsPanel({ slug, canManage, urlEnv }: EnvironmentsPanelProps) {
  const environments = useQuery(environmentsQuery(slug))
  // Which rows were cloned in this session, and from what: the API's view
  // carries no origin, and "Cloned from staging" under the new row is worth
  // saying exactly once — to the person who just did it (spec §9.8).
  const [clonedFrom, setClonedFrom] = useState<ReadonlyMap<string, string>>(() => new Map())

  if (environments.isPending) return <LoadingState label="Loading environments" />
  if (environments.isError) {
    return <ErrorState error={environments.error} onRetry={() => void environments.refetch()} />
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap justify-end gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to="/p/$project/promote" params={{ project: slug }} search={{ env: urlEnv }}>
            <ArrowRightLeft aria-hidden="true" />
            Compare &amp; promote
          </Link>
        </Button>
        {canManage ? <NewEnvironmentDialog slug={slug} /> : null}
      </div>

      {environments.data.length === 0 ? (
        <EmptyState … as today … />
      ) : (
        <ul className="divide-y rounded-xl border">
          {environments.data.map((environment) => (
            <li key={environment.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{environment.name}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">{environment.key}</p>
                {clonedFrom.has(environment.key) ? (
                  <p className="text-xs text-muted-foreground">Cloned from {clonedFrom.get(environment.key)}</p>
                ) : null}
              </div>
              {environment.isDefault ? <Badge variant="secondary">Default</Badge> : null}
              <div className="ml-auto flex items-center gap-2">
                <Button asChild variant="outline" size="sm">
                  <Link
                    to="/p/$project/promote"
                    params={{ project: slug }}
                    // The row's environment as the target — omitted when it is
                    // the default, as every link in the dashboard omits it.
                    search={{ env: environment.isDefault ? undefined : environment.key }}
                    aria-label={`Promote into ${environment.key}`}
                  >
                    Promote into…
                  </Link>
                </Button>
                {canManage ? (
                  <CloneEnvironmentDialog
                    slug={slug}
                    source={environment}
                    onCloned={(created) =>
                      setClonedFrom((current) => new Map(current).set(created.key, environment.key))
                    }
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
```

with `Link` from `@tanstack/react-router`, `ArrowRightLeft` from lucide and `CloneEnvironmentDialog` imported, and `useState` joining the `react` import. The `<EmptyState … as today … />` line is the existing empty state — title `No environments`, its description — unchanged.

`src/routes/_app/p.$project/settings/environments.tsx`:

```tsx
function EnvironmentsSettings() {
  const { project } = shell.useLoaderData()
  const { env: urlEnv } = Route.useSearch()
  const { canManage } = useMyRole(project.slug)
  return <EnvironmentsPanel slug={project.slug} canManage={canManage} urlEnv={urlEnv} />
}
```

The settings routes inherit the shell's `?env=`, so `Route.useSearch()` answers it here (and `shell.useSearch()` would answer the same value).

- [ ] **Step 4: GREEN — Recent promotions and the sheet**

`src/components/promote/recent-promotions.tsx`:

```tsx
import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from 'cn'
import { useMe } from '@/api/hooks/auth'
import { usePromotion, usePromotions, type PromotionSummaryView } from '@/api/hooks/promotion'
import { formatWhen } from './format-when'
import { OUTCOME_WORDS } from './promote-results'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { author } from '@/components/versions/version-list'
import { describeCounts, documentNoun } from '@/lib/promotion'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

/** One listing row as a sentence (spec §9.7). */
export function promotionSentence(record: PromotionSummaryView, me: string | undefined): string {
  const when = `${formatWhen(record.at)} · ${author(record.actor, me)}`
  if (record.kind === 'clone') {
    return `${when} · Cloned from ${record.from} · ${documentNoun(record.counts.created)}`
  }
  return `${when} · from ${record.from} · ${describeCounts(record.counts)}${record.publish ? ' · published' : ''}`
}

/** What the sheet is called: the record's own headline. */
function recordTitle(record: PromotionSummaryView): string {
  if (record.kind === 'clone') return `Cloned from ${record.from}`
  const total =
    record.counts.created + record.counts.updated + record.counts.unchanged + record.counts.deleted + record.counts.notFound
  return `Promoted ${documentNoun(total)} into ${record.to}`
}

interface RecentPromotionsProps {
  slug: string
  env: EnvironmentView
}

/**
 * The last ten promotions into the target (spec §9.7), under the setup and
 * folded away with one press: it is context for the report below, not the
 * report. Open by default because "did somebody already promote this" is the
 * first question on arriving.
 */
export function RecentPromotions({ slug, env }: RecentPromotionsProps) {
  const [open, setOpen] = useState(true)
  const [viewing, setViewing] = useState<PromotionSummaryView | null>(null)
  const listId = useId()
  const me = useMe()
  const promotions = usePromotions(slug, env.key)
  const title = `Recent promotions into ${env.key}`

  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-heading text-base font-medium">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((current) => !current)}
          className="flex items-center gap-1.5 rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ChevronDown aria-hidden="true" className={cn('size-4 transition-transform', !open && '-rotate-90')} />
          {title}
        </button>
      </h2>

      {open ? (
        <div id={listId}>
          {promotions.isPending ? (
            <LoadingState label="Loading recent promotions" rows={3} />
          ) : promotions.isError ? (
            <ErrorState error={promotions.error} onRetry={() => void promotions.refetch()} className="py-6" />
          ) : promotions.data.items.length === 0 ? (
            <EmptyState
              title="No promotions yet"
              description={`Promotions into ${env.key} will be listed here.`}
              className="py-6"
            />
          ) : (
            <ul aria-label={title} className="divide-y rounded-xl border">
              {promotions.data.items.map((record) => (
                <li key={record.id}>
                  <button
                    type="button"
                    onClick={() => setViewing(record)}
                    className="w-full px-4 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
                  >
                    {promotionSentence(record, me.data?.id)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <PromotionSheet slug={slug} env={env.key} record={viewing} onClose={() => setViewing(null)} />
    </section>
  )
}

interface PromotionSheetProps {
  slug: string
  env: string
  /** The record to show, or `null` for a closed sheet. */
  record: PromotionSummaryView | null
  onClose: () => void
}

/**
 * One record with its entries, from the one-record route (spec §9.7) — read
 * when the sheet opens, because a listing of ten costs ten small rows and
 * the entries are the part that is not small.
 */
function PromotionSheet({ slug, env, record, onClose }: PromotionSheetProps) {
  const me = useMe()
  const full = usePromotion(slug, env, record?.id ?? '', { enabled: record !== null })
  return (
    <Sheet open={record !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent side="right" className="gap-0 overflow-y-auto">
        {record === null ? null : (
          <>
            <SheetHeader>
              <SheetTitle>{recordTitle(record)}</SheetTitle>
              <SheetDescription>
                <span className="block">{promotionSentence(record, me.data?.id)}</span>
                <span className="mt-1 block text-foreground">{record.message}</span>
              </SheetDescription>
            </SheetHeader>
            {full.isPending ? (
              <LoadingState label="Loading the record" rows={3} className="p-4" />
            ) : full.isError ? (
              <ErrorState error={full.error} onRetry={() => void full.refetch()} className="m-4" />
            ) : full.data.entries.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                {record.kind === 'clone'
                  ? `A clone lists no documents; it copied ${full.data.counts.created}.`
                  : 'This promotion lists no documents.'}
              </p>
            ) : (
              <ul aria-label="Promoted documents" className="flex flex-col">
                {full.data.entries.map((entry) => (
                  <li
                    key={`${entry.key}@${entry.locale}`}
                    className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm last:border-b-0"
                  >
                    <span className="font-mono text-xs">{entry.key}</span>
                    <span className="font-mono text-xs text-muted-foreground">{entry.locale}</span>
                    <span>{OUTCOME_WORDS[entry.status]}</span>
                    {entry.version === null ? null : (
                      <span className="font-mono text-xs text-muted-foreground">v{entry.version}</span>
                    )}
                    {entry.published ? <Badge variant="secondary">Published</Badge> : null}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
```

`src/routes/_app/p.$project/promote.tsx`: the `{/* Recent promotions: Task 6 */}` comment becomes `<RecentPromotions slug={project.slug} env={env} />` (imported from `@/components/promote/recent-promotions`).

Run: `npm test -w apps/dashboard -- test/promote test/settings` — PASS.

- [ ] **Step 5: Lint, the whole suite, and commit**

Run: `npm run lint` and `npm test -w apps/dashboard` — PASS. `test/settings/environments.test.tsx` still passes: the four existing assertions read names, the Default badge and the New environment dialog, none of which moved.

```bash
git add -A
git commit -m "feat(dashboard): clone an environment, reach Promote from the environments panel, and list recent promotions

Clone is the create dialog with a read-only From line and an
include-drafts checkbox, saying so while the copy runs and landing the
API's refusals under their fields; every environment row opens the
Promote screen with itself as the target. The Promote screen lists the
last ten promotions into the target — a clone reading as one — each
opening a sheet with the record's entries, in four states."
```

---

### Task 7: The end-to-end flow in a real browser, every new screen in every state at both widths, axe, and the README

**Files:**
- Create: `e2e/promote.spec.ts`
- Modify: `e2e/helpers.ts` (`deleteDocument`, `cloneEnvironment`, `mintDeliveryKey`), `e2e/component-states.spec.ts`, `e2e/a11y.spec.ts`, `README.md`
- Run: `apps/dashboard/e2e` on both projects

**Interfaces:**
- Consumes: everything Tasks 2–6 produced; `shot`, `stall`, `serverError`, `settle`, `expectFitsWhenNarrow`, `expectBoxToFit`, `pathIs`, `tabUntil`, `activeElement`, `createProject`, `putDocument`, `publishDocuments`, `createEnvironment`, `signIn`, `registerAccount`, `unique` from `e2e/helpers.ts`.
- Produces, in `e2e/helpers.ts`: `deleteDocument(request, { slug, env?, key, locale? })`; `cloneEnvironment(request, slug, { key, name, cloneFrom, includeDrafts? })`; `mintDeliveryKey(request, slug, env): Promise<{ keyId: string; secret: string }>`.
- Produces, in `e2e/component-states.spec.ts`: `aProjectWithTwoEnvironments(request): Promise<string>` — `main` with three published documents, cloned to `staging` with drafts, then one changed, one added, one deleted and one retitled in `staging`.

- [ ] **Step 1: The helpers**

`e2e/helpers.ts` gains, after `createEnvironment`:

```ts
export async function deleteDocument(
  request: APIRequestContext,
  seed: { slug: string; env?: string; key: string; locale?: string },
): Promise<void> {
  const { slug, env = 'main', key, locale = 'en' } = seed
  const response = await request.delete(
    `/api/v1/projects/${slug}/envs/${env}/documents/${key}?locale=${locale}`,
  )
  expect(response.ok(), await detail(`delete ${key}`, response)).toBe(true)
}

/** A new environment as a copy of another (spec §6): the create route with a source. */
export async function cloneEnvironment(
  request: APIRequestContext,
  slug: string,
  seed: { key: string; name: string; cloneFrom: string; includeDrafts?: boolean },
): Promise<void> {
  const response = await request.post(`/api/v1/projects/${slug}/environments`, { data: seed })
  expect(response.ok(), await detail(`clone ${seed.cloneFrom} to ${seed.key}`, response)).toBe(true)
}

/** A delivery key for one environment, with the secret the API shows once. */
export async function mintDeliveryKey(
  request: APIRequestContext,
  slug: string,
  env: string,
): Promise<{ keyId: string; secret: string }> {
  const response = await request.post(`/api/v1/projects/${slug}/keys`, {
    data: { name: 'Reader', kind: 'delivery', scopes: ['content:read'], env },
  })
  expect(response.ok(), await detail('mint delivery key', response)).toBe(true)
  const minted = (await response.json()) as { keyId: string; secret: string }
  return { keyId: minted.keyId, secret: minted.secret }
}
```

- [ ] **Step 2: RED — the flow**

`e2e/promote.spec.ts`:

```ts
import {
  createProject,
  deleteDocument,
  expect,
  mintDeliveryKey,
  publishDocuments,
  putDocument,
  registerAccount,
  shot,
  signIn,
  test,
  unique,
} from './helpers'

/**
 * One person, two environments, and a promotion between them read back
 * through delivery (spec §11, criteria 2, 6, 7 and 8).
 *
 * One test rather than eight, for the reason `flow.spec.ts` gives: every step
 * is only meaningful on the state the one before it left behind. The
 * scaffolding — the account, the project, the first documents — goes through
 * the API; every screen this slice added goes through the browser; and the
 * last assertion before the conflict is a delivery read, which is the only
 * place the promotion's effect on readers is ever measured.
 */
test('a person clones main, edits staging, compares, promotes with publish, reads it back, and is refused a stale base', async ({
  page,
  request,
}) => {
  test.slow()
  const owner = await registerAccount(request)
  await signIn(request, owner)
  await signIn(page.request, owner)
  const slug = await createProject(request, { slug: `promo-${unique()}`, name: 'Promo' })

  // --- main: three published documents ---------------------------------
  await putDocument(request, { slug, key: 'landing/hero', type: 'json', content: { title: 'Hello' }, title: 'Hero' })
  await putDocument(request, { slug, key: 'landing/summer', type: 'json', content: { title: 'Summer' }, title: 'Summer' })
  await putDocument(request, { slug, key: 'notes/plain', type: 'md', content: '# Notes', title: 'Notes' })
  await publishDocuments(request, slug, [
    { key: 'landing/hero', locale: 'en' },
    { key: 'landing/summer', locale: 'en' },
    { key: 'notes/plain', locale: 'en' },
  ])

  // --- Clone main to staging, through the dialog -------------------------
  await page.goto(`/p/${slug}/settings/environments`)
  await page.getByRole('button', { name: 'Clone main' }).click()
  const clone = page.getByRole('dialog', { name: 'Clone main' })
  await clone.getByLabel('Key').fill('staging')
  await clone.getByLabel('Name').fill('Staging')
  await clone.getByRole('checkbox', { name: 'Include unpublished drafts' }).check()
  await clone.getByRole('button', { name: 'Clone environment' }).click()
  await expect(clone).toBeHidden()
  const stagingRow = page.getByRole('main').getByText('Staging', { exact: true }).locator('..')
  await expect(stagingRow).toContainText('Cloned from main')
  await shot(page, 'promote-flow-cloned')

  // --- staging moves on: one changed, one added, one deleted -------------
  await putDocument(request, { slug, env: 'staging', key: 'landing/hero', type: 'json', content: { title: 'Hello from staging' }, title: 'Hero' })
  await putDocument(request, { slug, env: 'staging', key: 'landing/autumn', type: 'json', content: { title: 'Autumn' }, title: 'Autumn' })
  await deleteDocument(request, { slug, env: 'staging', key: 'landing/summer' })

  // --- Compare into main, from the environments panel --------------------
  await page.getByRole('link', { name: 'Promote into main' }).click()
  await expect(page).toHaveURL(new RegExp(`/p/${slug}/promote$`))
  await expect(page.getByRole('combobox', { name: 'From' })).toHaveValue('staging')
  await expect(page.getByRole('combobox', { name: 'To' })).toHaveValue('main')
  await page.getByRole('button', { name: 'Compare' }).click()

  await expect(
    page.getByText('1 added · 1 changed · 1 removed · 1 unchanged in main, compared with staging just now.'),
  ).toBeVisible()
  const table = page.getByRole('table', { name: 'Comparison' })
  const hero = page.getByRole('checkbox', { name: 'Select landing/hero (en)' }).locator('xpath=ancestor::tr')
  await expect(hero).toContainText('Changed')
  await expect(hero).toContainText('v2 → v1')
  await expect(page.getByRole('checkbox', { name: 'Select landing/autumn (en)' }).locator('xpath=ancestor::tr')).toContainText('Added')
  await expect(page.getByRole('checkbox', { name: 'Select landing/summer (en)' }).locator('xpath=ancestor::tr')).toContainText('Removed')
  // Unchanged is off by default, so the note is not in the table.
  await expect(table.getByRole('checkbox', { name: 'Select notes/plain (en)' })).toHaveCount(0)
  await shot(page, 'promote-flow-compared')

  // --- A diff ------------------------------------------------------------
  await hero.getByRole('button', { name: 'Show diff' }).click()
  await expect(page.getByRole('textbox', { name: 'main · v1 content, read-only' })).toContainText('"title": "Hello"')
  await expect(page.getByRole('textbox', { name: 'staging · v2 content, read-only' })).toContainText('Hello from staging')
  await shot(page, 'promote-flow-diff')
  await hero.getByRole('button', { name: 'Show diff' }).click()

  // --- Promote the added and the changed, and publish --------------------
  await page.getByRole('button', { name: 'Select' }).click()
  await page.getByRole('menuitem', { name: 'Select all added' }).click()
  await page.getByRole('button', { name: 'Select' }).click()
  await page.getByRole('menuitem', { name: 'Select all changed' }).click()
  await page.getByRole('checkbox', { name: 'Publish after promoting' }).check()
  await page.getByRole('button', { name: 'Promote 2 documents into main' }).click()

  const confirmation = page.getByRole('dialog', { name: 'Promote 2 documents from staging to main?' })
  await expect(confirmation).toContainText('1 will be added and 1 changed in main.')
  await expect(confirmation).toContainText('They are published in main as soon as the promotion finishes.')
  await confirmation.getByLabel('Message').fill('Release one')
  await shot(page, 'promote-flow-confirm')
  await confirmation.getByRole('button', { name: 'Promote and publish' }).click()

  await expect(page.getByRole('heading', { name: 'Promoted 2 documents into main.' })).toBeVisible()
  const results = page.getByRole('list', { name: 'Promotion results' })
  await expect(results.getByRole('listitem')).toHaveCount(2)
  await expect(results.getByRole('listitem').filter({ hasText: 'landing/hero' })).toContainText('Updated')
  await expect(results.getByRole('listitem').filter({ hasText: 'landing/hero' })).toContainText('Published')
  await expect(results.getByRole('listitem').filter({ hasText: 'landing/autumn' })).toContainText('Created')
  await shot(page, 'promote-flow-results')

  // --- Readers of main get the promoted body -----------------------------
  const { keyId, secret } = await mintDeliveryKey(request, slug, 'main')
  const credentials = Buffer.from(`${keyId}:${secret}`).toString('base64')
  const delivered = await request.get(
    `http://localhost:3000/d/v1/${slug}/main/content/landing/hero?locale=en`,
    { headers: { authorization: `Basic ${credentials}` } },
  )
  expect(delivered.status(), await delivered.text()).toBe(200)
  expect(((await delivered.json()) as { content: unknown }).content).toEqual({ title: 'Hello from staging' })

  // --- It is in the audit trail, and in the document's history -----------
  const recent = page.getByRole('list', { name: 'Recent promotions into main' })
  await expect(recent.getByRole('listitem').first()).toContainText('from staging · 1 added, 1 changed · published')

  await page.goto(`/p/${slug}/docs/landing/hero`)
  await page.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'History' })
  await expect(history).toContainText('Release one')
  await expect(history).toContainText('Promoted from staging (v2)')
  await shot(page, 'promote-flow-history')
  await page.keyboard.press('Escape')

  // --- A stale base is refused, and Compare again recovers --------------
  await putDocument(request, { slug, env: 'staging', key: 'landing/hero', type: 'json', content: { title: 'Newer in staging' }, title: 'Hero' })
  await page.goto(`/p/${slug}/promote`)
  await page.getByRole('button', { name: 'Compare' }).click()
  const heroAgain = page.getByRole('checkbox', { name: 'Select landing/hero (en)' })
  await expect(heroAgain).toBeVisible()
  await heroAgain.check()
  // Between the compare and the promote, somebody edits main.
  await putDocument(request, { slug, key: 'landing/hero', type: 'json', content: { title: 'Edited in main' }, title: 'Hero' })
  await page.getByRole('button', { name: 'Promote 1 document into main' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Promote' }).click()

  const banner = page.getByRole('alert')
  await expect(banner).toContainText('Changed in main since you compared')
  await expect(banner).toContainText('Nothing was promoted.')
  await expect(heroAgain.locator('xpath=ancestor::tr')).toContainText('Changed in main — now v3')
  await shot(page, 'promote-flow-conflict')
  await page.getByRole('button', { name: 'Compare again' }).click()
  await expect(heroAgain.locator('xpath=ancestor::tr')).toContainText('v3 → v3')
  await expect(heroAgain).not.toBeChecked()
  await expect(banner).toHaveCount(0)
})
```

Run: `docker compose up -d`, `lsof -ti tcp:3000 -ti tcp:5173 | xargs -r kill`, then `npm run e2e -w apps/dashboard -- promote` — the point of the RED is the screens; anything that fails here is a bug in Tasks 2–6 and is fixed there before this step goes GREEN.

- [ ] **Step 3: RED — the states, photographed and audited**

`e2e/component-states.spec.ts` gains, with `cloneEnvironment`, `createEnvironment`, `deleteDocument` and `publishDocuments` added to the helpers import:

```ts
const compareInto = (slug: string, env = 'main') => pathIs(`/api/v1/projects/${slug}/envs/${env}/compare`)
const promotionsInto = (slug: string, env = 'main') => pathIs(`/api/v1/projects/${slug}/envs/${env}/promotions`)
const stagingDocument = (slug: string, key: string) =>
  pathIs(`/api/v1/projects/${slug}/envs/staging/documents/${key}`)

/** The compare of everything from staging into main, as an address. */
const everythingFromStaging = (slug: string) =>
  `/p/${slug}/promote?from=staging&scope=${encodeURIComponent('[{"prefix":""}]')}`

/**
 * Two environments that differ in every way a row can: `main` with three
 * published documents, cloned to `staging` with drafts, then one changed,
 * one added, one deleted and one retitled there. Its own project every time.
 */
async function aProjectWithTwoEnvironments(request: APIRequestContext): Promise<string> {
  const slug = await createProject(request, { slug: `promo-${unique()}`, name: 'Promo' })
  await putDocument(request, { slug, key: 'landing/hero', type: 'json', content: { title: 'Hello' }, title: 'Hero' })
  await putDocument(request, { slug, key: 'landing/summer', type: 'json', content: { title: 'Summer' }, title: 'Summer' })
  await putDocument(request, { slug, key: 'notes/plain', type: 'md', content: '# Notes', title: 'Notes' })
  await publishDocuments(request, slug, [
    { key: 'landing/hero', locale: 'en' },
    { key: 'landing/summer', locale: 'en' },
    { key: 'notes/plain', locale: 'en' },
  ])
  await cloneEnvironment(request, slug, { key: 'staging', name: 'Staging', cloneFrom: 'main', includeDrafts: true })
  await putDocument(request, { slug, env: 'staging', key: 'landing/hero', type: 'json', content: { title: 'Hello from staging' }, title: 'Hero' })
  await putDocument(request, { slug, env: 'staging', key: 'landing/autumn', type: 'json', content: { title: 'Autumn' }, title: 'Autumn' })
  await deleteDocument(request, { slug, env: 'staging', key: 'landing/summer' })
  // The same body under another title: unchanged, with the metadata differing.
  await putDocument(request, { slug, env: 'staging', key: 'notes/plain', type: 'md', content: '# Notes', title: 'Notes (renamed)' })
  return slug
}

// --- The Promote screen -----------------------------------------------------

test.describe('the promote screen', () => {
  test('before a compare', async ({ page, seed }) => {
    await page.goto(`/p/${seed.full}/promote`)
    await expect(page.getByText('Choose what to compare')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'From' })).toHaveValue('staging')
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-before')
    await axeIsClean(page)
  })

  test('with one environment', async ({ page, seed }) => {
    await page.goto(`/p/${seed.empty}/promote`)
    await expect(page.getByText('Nothing to compare with')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-one-environment')
    await axeIsClean(page)
  })

  test('loading', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    const loading = page.getByRole('status', { name: 'Loading the comparison' })
    await stall(page, compareInto(slug), { loading })
    await page.goto(everythingFromStaging(slug))
    await expect(loading).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-loading')
  })

  test('empty', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await page.goto(`/p/${slug}/promote?from=staging&scope=${encodeURIComponent('[{"prefix":"nowhere/"}]')}`)
    await expect(page.getByText('Nothing to compare')).toBeVisible()
    await expect(page.getByText('Neither staging nor main has documents in these folders.')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await serverError(page, compareInto(slug))
    await page.goto(everythingFromStaging(slug))
    await expect(page.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-error')
    await axeIsClean(page)
  })

  test('populated, with every status and the notes, then filtered to nothing', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await page.goto(everythingFromStaging(slug))
    await expect(
      page.getByText('1 added · 1 changed · 1 removed · 1 unchanged in main, compared with staging just now.'),
    ).toBeVisible()
    await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Unchanged' }).click()
    const table = page.getByRole('table', { name: 'Comparison' })
    await expect(table.getByRole('row')).toHaveCount(5)
    await expect(table).toContainText('Metadata differs')
    await page.getByRole('checkbox', { name: 'Select landing/autumn (en)' }).check()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-populated')
    await axeIsClean(page)

    await page.getByRole('searchbox', { name: 'Filter by key' }).fill('zzz')
    await expect(page.getByText('No rows match')).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-filter-empty')
    await axeIsClean(page)
  })
})

// --- A row's diff ---------------------------------------------------------

test.describe('a row diff', () => {
  const hero = (page: Page) =>
    page.getByRole('checkbox', { name: 'Select landing/hero (en)' }).locator('xpath=ancestor::tr')

  test('loading', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await page.goto(everythingFromStaging(slug))
    const loading = page.getByRole('status', { name: 'Loading both versions…' })
    await stall(page, stagingDocument(slug, 'landing/hero'), { loading })
    await hero(page).getByRole('button', { name: 'Show diff' }).click()
    await expect(loading).toBeVisible()
    await shot(page, 'row-diff-loading')
  })

  test('populated, side by side and stacked', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await page.goto(everythingFromStaging(slug))
    await hero(page).getByRole('button', { name: 'Show diff' }).click()
    await expect(page.getByRole('textbox', { name: 'staging · v2 content, read-only' })).toBeVisible()
    const diff = page.locator('[data-layout]')
    await expect(diff).toHaveAttribute('data-layout', test.info().project.name === 'narrow' ? 'stacked' : 'side-by-side')
    await expectFitsWhenNarrow(page)
    await shot(page, 'row-diff-populated')
    await axeIsClean(page)
  })

  test('error', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await page.goto(everythingFromStaging(slug))
    await serverError(page, stagingDocument(slug, 'landing/hero'))
    await hero(page).getByRole('button', { name: 'Show diff' }).click()
    await expect(page.getByRole('alert')).toHaveText('Could not load this document.')
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'row-diff-error')
    await axeIsClean(page)
  })

  test('gone since the compare', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await page.goto(everythingFromStaging(slug))
    await expect(hero(page)).toBeVisible()
    await deleteDocument(page.request, { slug, env: 'staging', key: 'landing/hero' })
    await hero(page).getByRole('button', { name: 'Show diff' }).click()
    await expect(page.getByRole('alert')).toHaveText('This document has changed since you compared; compare again.')
    await shot(page, 'row-diff-gone')
    await axeIsClean(page)
  })
})

// --- The confirmation, the results and the refusal ------------------------

test.describe('a promotion', () => {
  test('the confirmation', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await page.goto(everythingFromStaging(slug))
    await page.getByRole('button', { name: 'Select' }).click()
    await page.getByRole('menuitem', { name: 'Select all shown' }).click()
    await page.getByRole('button', { name: 'Select' }).click()
    await page.getByRole('menuitem', { name: 'Select all removed (deletes them in main)' }).click()
    await page.getByRole('button', { name: 'Promote 3 documents into main' }).click()
    const dialog = page.getByRole('dialog', { name: 'Promote 3 documents from staging to main?' })
    await expect(dialog).toContainText('1 will be deleted from main: landing/summer (en).')
    await expectBoxToFit(page, dialog)
    await shot(page, 'promote-confirm')
    await settle(dialog)
    await axeIsClean(page)
  })

  test('the results', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await page.goto(everythingFromStaging(slug))
    await page.getByRole('button', { name: 'Select' }).click()
    await page.getByRole('menuitem', { name: 'Select all shown' }).click()
    await page.getByRole('button', { name: 'Promote 2 documents into main' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Promote' }).click()
    await expect(page.getByRole('heading', { name: 'Promoted 2 documents into main.' })).toBeVisible()
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-results')
    await axeIsClean(page)
  })

  test('refused for a stale base', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await page.goto(everythingFromStaging(slug))
    const hero = page.getByRole('checkbox', { name: 'Select landing/hero (en)' })
    await hero.check()
    await putDocument(page.request, { slug, key: 'landing/hero', type: 'json', content: { title: 'Edited in main' }, title: 'Hero' })
    await page.getByRole('button', { name: 'Promote 1 document into main' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Promote' }).click()
    await expect(page.getByRole('alert')).toContainText('Changed in main since you compared')
    await expectFitsWhenNarrow(page)
    await shot(page, 'promote-conflict')
    await axeIsClean(page)
  })
})

// --- Recent promotions ------------------------------------------------------

test.describe('recent promotions', () => {
  test('loading', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    const loading = page.getByRole('status', { name: 'Loading recent promotions' })
    await stall(page, promotionsInto(slug), { loading })
    await page.goto(`/p/${slug}/promote`)
    await expect(loading).toBeVisible()
    await shot(page, 'recent-promotions-loading')
  })

  test('empty', async ({ page, seed }) => {
    // The shared project has two environments and has never promoted.
    await page.goto(`/p/${seed.full}/promote`)
    await expect(page.getByText('No promotions yet')).toBeVisible()
    await expect(page.getByText('Promotions into main will be listed here.')).toBeVisible()
    await shot(page, 'recent-promotions-empty')
    await axeIsClean(page)
  })

  test('error', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    await serverError(page, promotionsInto(slug))
    await page.goto(`/p/${slug}/promote`)
    await expect(page.getByRole('alert')).toContainText(SERVER_ERROR.message)
    await shot(page, 'recent-promotions-error')
    await axeIsClean(page)
  })

  test('populated, with the sheet', async ({ page }) => {
    const slug = await aProjectWithTwoEnvironments(page.request)
    // The clone is a promotion into staging.
    await page.goto(`/p/${slug}/promote?env=staging`)
    const list = page.getByRole('list', { name: 'Recent promotions into staging' })
    await expect(list.getByRole('listitem').first()).toContainText('Cloned from main · 3 documents')
    await shot(page, 'recent-promotions-populated')
    await axeIsClean(page)

    await list.getByRole('button').first().click()
    const sheet = page.getByRole('dialog', { name: 'Cloned from main' })
    await expect(sheet).toContainText('A clone lists no documents; it copied 3.')
    await expectBoxToFit(page, sheet)
    await shot(page, 'promotion-sheet')
    await settle(sheet)
    await axeIsClean(page)
  })
})

// --- The clone dialog -------------------------------------------------------

test.describe('the clone dialog', () => {
  test('open, pending, and refused', async ({ page }) => {
    // A project of its own: the pending clone writes an environment, and the
    // worker's shared seed is read-only.
    const slug = await createProject(page.request, { slug: `clone-${unique()}`, name: 'Clone' })
    await createEnvironment(page.request, slug, 'staging', 'Staging')
    await page.goto(`/p/${slug}/settings/environments`)
    await page.getByRole('button', { name: 'Clone main' }).click()
    const dialog = page.getByRole('dialog', { name: 'Clone main' })
    await expect(dialog.getByLabel('From')).toHaveValue('main')
    await expectBoxToFit(page, dialog)
    await shot(page, 'clone-dialog')
    await settle(dialog)
    await axeIsClean(page)

    // Refused: the key is taken.
    await dialog.getByLabel('Key').fill('staging')
    await dialog.getByLabel('Name').fill('Staging again')
    await dialog.getByRole('button', { name: 'Clone environment' }).click()
    await expect(dialog.getByLabel('Key')).toHaveAccessibleDescription(/already has an environment with that key/)
    await shot(page, 'clone-dialog-refused')
    await axeIsClean(page)

    // Pending: the copy held open long enough to photograph.
    const pending = dialog.getByRole('status')
    await stall(page, pathIs(`/api/v1/projects/${slug}/environments`), { loading: pending })
    await dialog.getByLabel('Key').fill(`preview-${unique()}`)
    await dialog.getByLabel('Name').fill('Preview')
    await dialog.getByRole('button', { name: 'Clone environment' }).click()
    await expect(pending).toContainText('Cloning main… this can take a minute for a large environment.')
    await shot(page, 'clone-dialog-pending')
    await expect(dialog).toBeHidden()
  })
})
```

(`Page` is already imported as a type in the file; `test.info().project.name` is Playwright's own.)

`e2e/a11y.spec.ts`'s `SCREENS` gains, after the schemas screen:

```ts
  {
    path: (seed) => `/p/${seed.full}/promote`,
    ready: (page) => page.getByRole('heading', { name: 'Promote' }),
    signedIn: true,
  },
```

and one more driven test inside the `signed in` describe:

```ts
/**
 * The keyboard path of spec §11: from the scope form, through a row's
 * checkbox, to the Promote button — the three controls this slice added that
 * a person promoting with no pointer has to reach in that order.
 */
test('the promote screen is walked from the scope form to the Promote button by keyboard', async ({ page }) => {
  const slug = await createProject(page.request, { slug: `a11y-promo-${unique()}`, name: 'A11y' })
  await putDocument(page.request, { slug, key: 'landing/hero', type: 'json', content: { title: 'Hello' }, title: 'Hero' })
  await publishDocuments(page.request, slug, [{ key: 'landing/hero', locale: 'en' }])
  await cloneEnvironment(page.request, slug, { key: 'staging', name: 'Staging', cloneFrom: 'main' })
  await putDocument(page.request, { slug, env: 'staging', key: 'landing/hero', type: 'json', content: { title: 'Newer' }, title: 'Hero' })

  await page.goto(`/p/${slug}/promote?from=staging&scope=${encodeURIComponent('[{"prefix":""}]')}`)
  await expect(page.getByRole('table', { name: 'Comparison' })).toBeVisible()

  await page.getByRole('group', { name: 'Folders' }).getByLabel('Folder').focus()
  await tabUntil(page, (active) => active.role === 'checkbox' && active.name === 'Select landing/hero (en)')
  await page.keyboard.press('Space')
  await expect(page.getByRole('checkbox', { name: 'Select landing/hero (en)' })).toBeChecked()
  await tabUntil(page, (active) => active.name === 'Promote 1 document into main')
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Promote 1 document from staging to main?' })
  await expect(dialog).toBeVisible()
  await settle(dialog)
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
})
```

(with `cloneEnvironment`, `createProject`, `publishDocuments`, `putDocument`, `tabUntil` and `unique` added to the helpers import).

Run: `npm run e2e -w apps/dashboard -- component-states a11y` — FAIL until the states are arranged as above (they should mostly pass on the first run; the point of the RED is the screens, not the code).

- [ ] **Step 4: GREEN — look at every screenshot**

`docker compose up -d`, kill :3000/:5173, then `npm run e2e -w apps/dashboard` in full. Open `apps/dashboard/screenshots/` and check, wide and narrow:

| Screen | States to see |
| --- | --- |
| Promote screen | before a compare (`Choose what to compare`), one environment (`Nothing to compare with`), loading (eight skeleton rows under the real header), empty (`Nothing to compare`), error (`Try again`), populated (chips with icon and word, `Metadata differs`, a selected row, the sticky footer naming the count and the target), filter-empty (`Show all`) |
| Row diff | loading (`Loading both versions…`), populated side by side at 1280 and stacked at 1024 with each pane's label bar, error (`Retry`), gone since the compare (`Compare again`) |
| Promotion | the confirmation naming both environments, the counts and the deletion; the result list with its heading; the conflict banner with the row marked `Changed in main — now v2` |
| Recent promotions | loading, empty, error, populated with a clone row; the sheet with a clone's sentence |
| Clone dialog | open with the read-only From line, refused with the key's sentence under Key, pending with the sentence and both buttons disabled |
| Environments panel | `Compare & promote` in the header, `Promote into…` and `Clone` on every row |
| Sidebar | Promote between Schemas and Settings, `aria-current` on it |
| Version viewer | `Compare with draft` pressed, the two panes labelled `v1` and `Draft v2` (`promote-flow-history` shows the history line; open a version by hand for the viewer) |

Anything that does not fit at 1024, is missing a state, or reads wrong is fixed here before the commit; the failure is recorded in the commit body.

- [ ] **Step 5: axe clean**

Run: `npm run e2e -w apps/dashboard -- a11y` for both projects. Expected: zero `wcag2a`/`wcag2aa` violations on every screen in `SCREENS` — the Promote screen included — and on the keyboard walk with the confirmation open.

- [ ] **Step 6: README**

Under **In the dashboard**, after the "Smaller ones, in the same release" paragraph, a **Promoting between environments** paragraph:

> The **Promote** page (`/p/<project>/promote`) copies documents from one environment into another. Pick the source (**From**), the target (**To** — it is the environment switcher's value), the folders and locales to compare, and press **Compare**: the whole setup is in the address, so a compare is a link. The report is one row per `key@locale` with a status that is an icon and a word — Added, Changed, Removed, Unchanged — the versions on both sides, and a diff under each row drawn from the two environments' documents side by side (stacked at 1024 px). A row says when its metadata differs, when it references documents outside the scope (with **Add to scope**), and when its type differs between the two environments, which cannot be promoted. Select rows from their checkboxes or from the **Select** menu — "Select all shown" never takes a deletion; "Select all removed (deletes them in main)" does — and the footer says what pressing it does: "Promote 14 documents into main". The confirmation names both environments, the counts, every deletion up to five, and whether the promoted versions go live (**Publish after promoting**), and takes a message for the target's history. A selection over 500 goes in chunks of 500 in key order with a progress bar; a refused chunk stops the run and the screen says exactly how far it got. Every refusal ends with "Nothing was promoted.": a document changed in the target since the compare marks its row and **Compare again** re-applies the selection to the rows that did not move; a deletion something still references names the referrers as links; a folder the CLI owns names its keys with **Deselect them**; a per-entry refusal is placed on its row with the field in mono. **Recent promotions into main** lists the last ten, a clone reading as one, each opening a sheet with the record's entries. A promoted version reads "Promoted from staging (v7)" in the document's history, and the version viewer's **Compare with draft** draws any version beside the current draft.
>
> On the environments panel, **Clone** creates a new environment as a copy of the row's — every published document, and its drafts as a second version with "Include unpublished drafts" — saying so while the copy runs; **Promote into…** opens the Promote page with that environment as the target, and **Compare & promote** opens it with the current one.

Under **Browser verification**, the table gains a row and the `component-states.spec.ts` row grows:

| File | What it proves |
| --- | --- |
| `promote.spec.ts` | One person clones `main` to `staging` through the dialog, edits staging through the API, compares into `main`, sees each status and a diff, promotes the added and changed rows with publish, reads the promoted body through delivery, finds the promotion under Recent promotions and "Promoted from staging" in the document's history — and, after an edit in `main` behind a fresh compare, is refused with "Changed in main since you compared" and recovers with Compare again. |
| `component-states.spec.ts` | …and the Promote screen, a row's diff, the confirmation, the result list, the conflict, Recent promotions with its sheet, and the clone dialog, in each state each has, at both widths, fitting 1024 px and axe-clean in every state but the wait. |

"The suite is nine files" becomes ten. `a11y.spec.ts`'s row gains "and the keyboard path from the scope form through a row's checkbox to the Promote button".

- [ ] **Step 7: Spec §9 confirmed**

Read spec §9.1–§9.10 once more against the screenshots and the suites. Where the built behaviour differs from a sentence, the difference is one of the rulings recorded in this plan's self-review below — and nothing else. If anything else differs, it is a bug in the implementation and is fixed here, not in the spec.

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "test(dashboard): the promotion flow in a browser, and every promotion screen in every state

One person clones main, edits staging, compares, promotes with publish,
reads the body back through delivery, finds the record and the history
line, and is refused a stale base. The Promote screen in seven states,
the row diff in four, the confirmation, the results and the conflict,
Recent promotions in four with its sheet, and the clone dialog in three,
at 1280 and 1024, fitting the narrow width and axe-clean in every state
but the wait; the Promote screen and the keyboard walk to the Promote
button join the accessibility baseline. The README says what the
dashboard now does between environments and how the browser suite
proves it."
```

---

## Self-review

**Spec §9 → task.** §9 preamble (four states, keyboard, axe, keys in mono) → every task's tests, T7 (axe at both widths, every state). §9.1 (`/p/:project/promote` with `?env=` and `?from=`; Promote in `ProjectNav` between Schemas and Settings with `ArrowRightLeft`; the environments panel's "Compare & promote" and "Promote into…"; `aria-current` by the prefix rule; breadcrumb "Promote"; viewers compare and get "Viewers can compare. Ask an editor to promote." in place of the footer; controls stay while the role is unknown) → T3 (route, nav, breadcrumb), T5 (the viewer's sentence), T6 (the panel's two ways in). §9.2 (From over every environment but the target defaulting to the project's default unless that is the target; To as the switcher's value changing `?env=`; the pair never equal, the source chosen as target swapping them; Folders rows with "Folder" and its help, "Locales" all on and "Choose at least one locale, or leave them all on."; "Add folder" up to 50 with the reason; one empty row to start; Compare submitting; 422s under their row; the summary line with "Compare again"; the whole setup in the URL) → T3. §9.3 (drained like `useVersions`, `aria-busy`, "Loading 1 200 of 3 400…"; the eight columns; chips with icon and word; `_schemas/` with the braces icon and "Schema", `_index` with "Folder settings"; "v7 → v3"; "Show diff" with `aria-expanded`; "Metadata differs"; "References 2 documents outside this scope" with "Add to scope"; "json here, md in main — cannot be promoted" with the checkbox `aria-disabled` and described; status toggles as a `group` with Unchanged off; "Filter by key"; the five Select items with removed rows never taken by "Select all shown"; the populated, empty, filter-empty, error, loading and pre-compare states with their sentences) → T3 (table, filters, selection, states), T4 (the three notes and the disabled checkbox). §9.4 (both bodies fetched through `qk.document`; `BodyDiff` in `components/versions/body-diff.tsx` on `MergeView`; "main · v3" and "staging · v7"; read-only; the json/markdown/text languages; chunks marked; "Nothing in main." / "Nothing in staging."; the metadata table with "differs" when `metadataDiffers`; the four states with "Loading both versions…", "Could not load this document." with Retry, "This document has changed since you compared; compare again."; the same component in the version viewer's "Compare with draft") → T2 (`BodyDiff`, the viewer), T4 (the row). §9.5 ("Promote 14 documents" with the environment named per §9.10; `aria-disabled` at zero with "Select at least one document."; "Publish after promoting" with its help; "Clear selection"; the confirmation's title, description with deletions named up to five and "and N more", the two publish sentences, the "Message" field with its help, "Promote" / "Promote and publish"; chunks of 500 in key order with a `progressbar` "Promoting 500 of 1 200…"; "Stopped at chunk 3 of 4. 1 000 documents were promoted; 200 were not."; the result list with the five outcome words and "Published", the heading "Promoted 14 documents into main." announced, "Compare again") → T5. §9.6 (every refusal, where it lands, "Nothing was promoted.", "Too many promotions at once; try again in a minute." with Retry) → T5. §9.7 ("Recent promotions into main" collapsible and open by default; the row sentence; a clone as "Cloned from main · 3 410 documents"; a `Sheet` with the record's entries; four states with their sentences) → T6. §9.8 ("Clone" on each row and "Compare & promote" in the header for an owner; the dialog's title, sentence, Key, Name, read-only From, "Include unpublished drafts" with its help, "Clone environment", the pending sentence with the buttons disabled, 422s under their fields, "Cloned from staging" under the new row for the session) → T6. §9.9 (`VersionList` drawing `promotedFrom`; `VersionViewer`'s "Compare with draft" with "Back to draft" and "Restore as new draft" unchanged) → T2. §9.10 (the table scrolling in its own box, no horizontal scroll, the diff stacked at 1024, every action naming its environments, every count a number and a noun, the switcher as the target) → T2 (stacking), T3 (the box), T5 (the footer's names), T7 (measured). §11 dashboard unit bullets → T1 (the double), T2–T6 (each named suite); §11 dashboard e2e bullets → T7 (`promote.spec.ts`, `component-states`, `a11y`). §15.7 and §15.8 → T5, T6, T7.

**Rulings recorded here (the only places the built behaviour reads differently from a §9 sentence):**
1. The footer's button reads `Promote 14 documents into main` — §9.5's count and noun with §9.10's rule that every action names the environment it is about — and `Promote into main` at zero, where there is no count to say.
2. `VersionView.promotedFrom` carries no `kind` (§3.3), so `VersionList` tells "Cloned from main (v3)" from "Promoted from staging (v7)" by the version's message: a clone's message is always exactly `Cloned from <env>` (§6.1) and nothing else ever writes that sentence. The API plan should add `kind` to `promotedFrom`; when it does, `originOf` reads it instead.
3. From and To are the platform's own `<select>` (`NativeSelect`), whose docblock names an environment picker as its case, rather than the Radix `Select` the sidebar's switcher uses; To still changes `?env=`, which is the switcher's value. Changing From or To while a scope is in the address re-runs the compare in the new direction, because the address *is* the request.
4. "Add to scope" appends the folders to the address rather than to the form alone, which re-runs the compare under the wider scope: the form is a view of the address, and a scope in the form that is not in the address would be a compare nobody can send as a link.
5. The row diff's error state uses a sentence with a `Retry` button as §9.4 spells it; the screen-level error states use `ErrorState`, whose button reads `Try again` (existing copy), as every other screen's does.
6. A run of one chunk that is refused shows the refusal banner and no "Stopped at chunk 1 of 1" sentence; a run of several chunks that stops keeps the table on screen for the rows that did not land, under the banner, the stopped sentence and the list of what did — §9.5's "the table is replaced by a result list" is the case where every chunk landed.
7. "Promote into…" and "Clone" keep §9.8's visible words and carry the environment in their accessible name (`Promote into staging`, `Clone staging`), so the list of buttons on the panel is the list of environments.
8. "Cloned from staging" under a new row is held in the panel's own state — for as long as the panel is mounted, which is the session §9.8 means — not in storage.
9. The double's 422 for an empty `entries` says `Send at least one entry.`; the dashboard never sends one (the footer refuses at zero), and the API plan's own sentence is the one that counts.
10. The compare query is never stale on its own (`staleTime: Infinity`): a report is re-read when "Compare again" is pressed, and not because a tab regained focus.

**Placeholder scan.** No "TBD", no "add appropriate error handling", no "similar to Task N". Every user-visible string is written out; every new symbol is named with its signature in the task that produces it. The two deliberately open instructions — the jsdom stand-in a `MergeView` might need (T2 step 3) and the fieldset label's axe outcome (T3 step 6) — each name the exact symptom, the exact file and where to record the outcome.

**Name consistency.** `useCompare(slug, env, request) → { items, summary, loaded, total, isPending, isDraining, isRefetching, isError, error, refetch }` (T1) is consumed by the page (T3) and `compareAgain` (T5). `usePromote` (T1) is consumed by `usePromoteRun` (T5), whose `{ state, start, reset }` and `RunState` are consumed by the page, `PromoteProgress` and `RefusalBanner` (T5). `useSelection → { selected, count, isSelected, toggle, selectMany, deselectMany, clear, reconcile }` (T3) is consumed by the page (T3, T5). `ResultsTable({ items, isSelected, onToggle, expanded, onToggleExpanded })` (T3) gains `slug, to, from, onAddToScope, onCompareAgain` (T4) and `marks` (T5). `BodyDiff({ type, left, right })` with `DiffSide { label, value, whenEmpty }` (T2) is consumed by `RowDiff` (T4) and `VersionViewer` (T2). `marksFrom(refusal, sent)` and `RowMark` (T5) are consumed by the page and the table (T5). `describeCounts`, `documentNoun`, `entryId`, `entryField`, `foldersOf`, `selectionCounts`, `chunk`, `byKeyThenLocale` (T1) are consumed by T3–T6 under those names. `OUTCOME_WORDS` (T5) is consumed by the sheet (T6); `author` (T2) by `promotionSentence` (T6); `formatWhen` (T6) by the listing and its test. `documentsIn(env)` (T1) is consumed by the handlers and by the tests of T1, T3, T4, T5 and T6.

## Not in this plan

- **The CLI's `quillet promote`** — deferred by the spec (§1, §13); the routes need nothing more for it.
- **Promoting between projects, scheduling a promotion, a per-field or three-way merge, a metadata-only promotion, renaming environments** — out of scope by spec §1.
- **`sourceHash` on an entry (§8.7)** — the CLI's; the dashboard sends `baseHash` only, as §8.7 says it does.
- **The 20 000-document bound, the save's per-field 422s re-keyed under `entries.N.content.<path>`, a folder policy read from an `_index`, version history for any environment but `main`, published bodies of a clone from any environment but `main`** — the double's documented gaps (T1 step 6); the API's own suite proves them, and the screens that show them are tested through `server.use`.
- **`PROMOTION_RATE_LIMIT` and its window, the `promotions` indexes, the migrate warning, the chart's values** — the API plan's (§10, §12).
- **A promotion's effect on delivery in the msw double** — the double serves no `/d/v1` route; `promote.spec.ts` reads the promoted body through the real one.
- **The environment-deletion sibling ticket's touches (§8.8)** — nothing here depends on it.

## Definition of done

`npm test -w apps/dashboard`, `npm run lint`, `npm run build -w apps/dashboard` and `npm run e2e -w apps/dashboard` (both projects) green; axe clean at 1280 and 1024 on every screen in `SCREENS`, on the keyboard walk with the confirmation open, and on every state in `component-states.spec.ts`; screenshots reviewed against §9 in every state; README updated; spec §9 confirmed against the built screens with the ten rulings above as the only differences; the Notion ticket for the environment-promotion dashboard moved to Done.

