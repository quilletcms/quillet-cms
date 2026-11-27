# Quillet Data Lakes — Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dashboard half of data lakes: a Data lakes section (list, one lake's page with its field table, publish and history), an Add copies picker, and the copy-side "In data lakes" group with Add to data lake, all over the API half's contract.

**Architecture:** A lake is the document `_lakes/<name>`, so the dashboard reads and writes it through the existing document hooks (`useDocument`, `usePutDocument`, `useDeleteDocument`, `usePublish`) and lists lakes with `useAllDocuments(…, '_lakes/')`. The one new read is `GET …/lakes/:name/fields`, which draws the table's Value and Translations columns. Field edits live in a local draft (`useLakeDraft`) until Save. The publish confirmation, the history sheet, version mode and the conflict comparison are reused as they are; the content tree, the content index, quick open and the reference picker stop listing `_lakes/`.

**Tech Stack:** React 19, TanStack Router (file routes, generated `routeTree.gen.ts`) and TanStack Query, react-hook-form + zod 4, Tailwind 4, shadcn/Radix primitives in `src/components/ui`, Lucide icons; Vitest + Testing Library + msw 2 (`apps/dashboard/test/`); Playwright + axe (`apps/dashboard/e2e/`).

**Spec:** `docs/superpowers/specs/2026-11-27-quillet-data-lakes-design.md`. This plan covers §8, the dashboard rows of §5.3 and §12, and §15 criteria 1 and 3 as the dashboard proves them. The API half (its own plan) is merged into this branch first. This plan uses only its HTTP contract: §7's fields route, the existing document routes under `_lakes/`, the references route and the `in_use` 409.

## Global Constraints

- Branch `feat/data-lakes`, continuing after the API plan's commits. Local commits only: **no push and no pull request** until the whole feature (API, dashboard, SDK, CLI) is finished — a PR triggers the pipeline.
- Commit subjects `feat:` / `test:` / `docs:` / `chore:`; no `Co-Authored-By`, no session link, no AI attribution of any kind.
- Node 26 (`.nvmrc`); commands may need the Node 26 directory under `~/.nvm/versions/node/` on PATH (check which is installed and write it). Installed today: `v26.13.0` and `v26.8.2`. `.nvmrc` says `26`, which resolves to the newest one, so prefix commands with `PATH="$HOME/.nvm/versions/node/v26.13.0/bin:$PATH"` (written `PATH=…` below).
- Run the API suite and the dashboard suite one after the other, never at the same time. Before `npm run e2e -w apps/dashboard`, nothing may be listening on :3000 or :5173 (`lsof -nP -iTCP:3000 -sTCP:LISTEN -t`); only one Playwright run on the machine at a time, and only when the controller has said it is free.
- Every new screen and dialog state is added to `e2e/component-states.spec.ts` and `e2e/a11y.spec.ts` at 1280 and 1024.
- Locales in fixtures are region-qualified: `en-US`, `uk-UA`, `de-DE`.
- Scratch files only inside a scratch directory the implementer creates; delete only paths you created; never glob the system temp directory.
- No API change, no new dependency. The fields route's types come from `apps/dashboard/src/api/schema.d.ts` as the API plan generated it. Never hand-edit that file.
- Every UI string below is exact. Strings used in more than one place, and every sentence of the lake screens, go in `apps/dashboard/src/lib/copy.ts` under a new `copy.lakes` group. Single-use labels may sit in the component, as the dashboard's other screens do.
- Field name rule `^[A-Za-z_][A-Za-z0-9_]*$`, at most 64 characters, unique within a lake and case-sensitive. A lake holds at most 1000 fields. A lake name is one key segment (`^[a-z0-9][a-z0-9._-]*$`).
- A translation mark always carries a text label (visible locale code plus screen-reader text), never colour alone (spec §8.2).
- The per-task gate: the task's own tests, then `cd apps/dashboard && PATH=… npx tsc -p tsconfig.json --noEmit` and `PATH=… npm run lint` from the repository root. The whole `npm test -w apps/dashboard` runs at the end of Tasks 4, 7 and 9. `test/markdown/speed.test.ts` and `test/settings/webhook-deliveries.test.tsx` are known flakes under load, so rerun one alone before believing it failed.

## Review Focus

Inputs the spec implies that no task's tests would otherwise exercise. Each line's test is added to the task named.

1. **Two rows swap names.** Rename `done` → `retry` while `retry` exists. Both rows show the duplicate error. Then rename the other row away, and both errors clear: uniqueness is re-checked across every row on every edit, not only on the row being typed in. → Task 4.
2. **One batch of picks whose last segments collide.** With `done` already in the lake, picking `common/done` and `buttons/done` in one Add copies batch prefills `done2` and `done3`. Unchecking the first does not rename the second. → Task 6.
3. **A save refused for one field.** A 422 whose `fields` holds `content.cardDeclined` shows the message under the `cardDeclined` row's input, not only in a banner. Any other path goes to the banner, led by its path. → Task 4.
4. **A key segment that is not a JavaScript identifier.** `errors/404` prefills `_404`. A 70-character segment prefills a 64-character name, and a 64-character name that is taken gets its suffix inside the 64 (`…2`, still 64 long). → Task 6 (`suggestFieldName` unit tests in Task 1 too).
5. **Switching environment with unsaved field edits.** The lake page remounts on `?env=` (the draft is keyed by environment and name), so an edit made on staging never saves into main, and the unsaved guard still asks before leaving. → Task 4.

---

### Task 1: Key grammar, the lake model, the API hooks and the test double

**Files:**
- Modify: `apps/dashboard/src/lib/key.ts` (third reserved root folder)
- Create: `apps/dashboard/src/lib/lakes.ts`
- Create: `apps/dashboard/src/api/hooks/lakes.ts`
- Modify: `apps/dashboard/src/api/keys.ts` (`lakeFields`)
- Modify: `apps/dashboard/src/api/hooks/documents.ts` (`invalidateDocument`, `useRenameDocument`'s `onSettled`), `apps/dashboard/src/api/hooks/publishing.ts` (`usePublishing`'s `onSuccess`)
- Modify: `apps/dashboard/src/lib/copy.ts` (start `copy.lakes`)
- Modify: `apps/dashboard/test/msw/fixtures.ts`, `test/msw/state.ts`, `test/msw/handlers.ts`
- Test: `apps/dashboard/test/lib/key.test.ts`, `test/lib/lakes.test.ts` (new), `test/api/lakes.test.ts` (new)

**Interfaces:**
- Consumes: the API branch's `schema.d.ts` path `'/api/v1/projects/{project}/envs/{env}/lakes/{name}/fields'`.
- Produces (`lib/key.ts`): `LAKES_SEGMENT = '_lakes'`; `isLakeKey(key: string): boolean`; `lakeKeyOf(name: string): string`; `lakeNameOf(key: string): string | null`; `isValidLakeName(name: string): boolean`; `isCopyKey(key: string): boolean` (valid, not `_index`, not under `_schemas/`, not under `_lakes/`).
- Produces (`lib/lakes.ts`): `FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/`; `MAX_FIELD_NAME = 64`; `MAX_LAKE_FIELDS = 1000`; `interface LakeEntry { name: string; key: string }`; `readLakeBody(content: unknown): LakeEntry[]`; `writeLakeBody(entries: readonly LakeEntry[]): Record<string, { $ref: string }>`; `fieldNameProblem(name: string, others: readonly string[]): string | null`; `suggestFieldName(key: string, taken: ReadonlySet<string>): string`; `type LocaleState = 'published' | 'draft' | 'inherited' | 'missing'`; `LOCALE_STATE_MARK: Record<LocaleState, string>`; `localeStateLabel(state: LocaleState, locale: string, defaultLocale: string): string`; `servedFromDefault(state: LocaleState | undefined, hasPreview: boolean, locale: string, defaultLocale: string): boolean`; `unpublishedFields(fields: readonly LakeField[], defaultLocale: string): LakeField[]`; `lakeLoadSnippet(name: string, locale: string): string`; `lakePath(slug: string, name: string): string`.
- Produces (`api/hooks/lakes.ts`): `type LakeFieldsView` (the route's 200 body, read off `paths[…]['get']['responses'][200]['content']['application/json']`); `type LakeField = LakeFieldsView['fields'][number]`; `interface LakeSummary { name: string; title: string | null; version: number | null; publishedVersion: number | null; updatedAt: string }`; `useLakes(slug: string, env: string): { items: LakeSummary[]; isPending: boolean; isError: boolean; error: unknown; refetch: () => void }`; `lakeFieldsQuery(slug, env, name)`; `useLakeFields(slug: string, env: string, name: string, options?: { enabled?: boolean })`.
- Produces (`api/keys.ts`): `qk.lakeFields(slug, env, name) = ['lake-fields', slug, env, name]`.
- Produces (test double): `LAKES_PREFIX = '_lakes/'` in `fixtures.ts`; `seedLakeWorld(): void` in `state.ts` (see Step 7); the handler `GET /api/v1/projects/:project/envs/:env/lakes/:name/fields`.

- [ ] **Step 1: Check the starting point.** Run `git log --oneline main..HEAD` (it lists the API plan's commits after `docs: data lakes design`) and `grep -c "lakes/{name}/fields" apps/dashboard/src/api/schema.d.ts`. Expected: a number ≥ 1. If it prints `0`, stop and tell the controller: the API branch has not regenerated the types yet.

- [ ] **Step 2: Write the failing tests.**

In `test/lib/key.test.ts`, beside the `_singletons` cases:

```ts
it('takes _lakes as a third reserved root, exactly one segment deep', () => {
  expect(isValidKey('_lakes/checkout-errors')).toBe(true)
  expect(isValidKey('_lakes')).toBe(false)
  expect(isValidKey('_lakes/a/b')).toBe(false)
  expect(isValidKey('docs/_lakes/a')).toBe(false)
  expect(isValidPrefix('_lakes/')).toBe(true)
  expect(isLakeKey('_lakes/checkout-errors')).toBe(true)
  expect(isLakeKey('_lakes')).toBe(false)
  expect(lakeNameOf('_lakes/checkout-errors')).toBe('checkout-errors')
  expect(lakeNameOf('errors/expired')).toBeNull()
  expect(lakeKeyOf('onboarding')).toBe('_lakes/onboarding')
})
it('knows a lake name is one segment', () => {
  expect(isValidLakeName('checkout-errors')).toBe(true)
  for (const bad of ['', 'Checkout', '-x', '_x', 'a/b', '.hidden']) expect(isValidLakeName(bad)).toBe(false)
})
it('calls a copy anything delivery serves under content/', () => {
  expect(isCopyKey('common/done')).toBe(true)
  expect(isCopyKey('_singletons/settings')).toBe(true)
  for (const not of ['docs/_index', '_schemas/hero', '_lakes/x']) expect(isCopyKey(not)).toBe(false)
})
```

In `test/lib/lakes.test.ts`:

```ts
it('reads a body into entries in stored order, dropping anything that is not a named bare reference', () => {
  expect(readLakeBody({ done: { $ref: 'common/done' }, 'bad-name': { $ref: 'x' }, extra: { $ref: 'a', more: 1 }, n: 'text', cardDeclined: { $ref: 'errors/card-declined' } }))
    .toEqual([{ name: 'done', key: 'common/done' }, { name: 'cardDeclined', key: 'errors/card-declined' }])
  expect(readLakeBody(null)).toEqual([])
  expect(readLakeBody(['x'])).toEqual([])
})
it('writes entries back in order', () => {
  expect(Object.keys(writeLakeBody([{ name: 'b', key: 'x/b' }, { name: 'a', key: 'x/a' }]))).toEqual(['b', 'a'])
  expect(writeLakeBody([{ name: 'done', key: 'common/done' }])).toEqual({ done: { $ref: 'common/done' } })
})
it('names what is wrong with a field name', () => {
  expect(fieldNameProblem('', [])).toBe(copy.lakes.fieldNameEmpty)
  expect(fieldNameProblem('card-declined', [])).toBe(copy.lakes.fieldNameGrammar)
  expect(fieldNameProblem('9lives', [])).toBe(copy.lakes.fieldNameGrammar)
  expect(fieldNameProblem('a'.repeat(65), [])).toBe(copy.lakes.fieldNameLong)
  expect(fieldNameProblem('done', ['done'])).toBe(copy.lakes.fieldNameTaken)
  expect(fieldNameProblem('Done', ['done'])).toBeNull()      // case-sensitive
  expect(fieldNameProblem('_private', [])).toBeNull()
})
it('suggests a camelCase name from the key, with a numeric suffix when taken', () => {
  expect(suggestFieldName('errors/card-declined', new Set())).toBe('cardDeclined')
  expect(suggestFieldName('a/card.declined_now', new Set())).toBe('cardDeclinedNow')
  expect(suggestFieldName('common/done', new Set(['done']))).toBe('done2')
  expect(suggestFieldName('common/done', new Set(['done', 'done2']))).toBe('done3')
  expect(suggestFieldName('errors/404', new Set())).toBe('_404')                 // Review Focus 4
  const long = suggestFieldName(`x/${'a'.repeat(70)}`, new Set())
  expect(long).toHaveLength(64)
  const suffixed = suggestFieldName(`x/${'a'.repeat(70)}`, new Set([long]))
  expect(suffixed).toHaveLength(64)
  expect(suffixed.endsWith('2')).toBe(true)
})
it('labels every locale state in words', () => {
  expect(localeStateLabel('published', 'uk-UA', 'en-US')).toBe('uk-UA: published')
  expect(localeStateLabel('inherited', 'de-DE', 'en-US')).toBe('de-DE: inherited from en-US')
  expect(localeStateLabel('draft', 'uk-UA', 'en-US')).toBe('uk-UA: draft, not published')
  expect(localeStateLabel('missing', 'uk-UA', 'en-US')).toBe('uk-UA: nothing published')
})
it('lists the fields a publish would deliver empty: no copy, or nothing published in the default locale', () => { … })
it('spells the SDK call', () => {
  expect(lakeLoadSnippet('checkout-errors', 'uk-UA')).toBe("await q.lake('checkout-errors', { locale: 'uk-UA' })")
})
```

In `test/api/lakes.test.ts` (with `renderHookWithProviders` and `seedLakeWorld()`):

```ts
it('lists lakes from the _lakes/ listing, one per name, sorted by name', …)   // items.map(i => i.name) = ['checkout-errors','common-buttons','onboarding']; checkout-errors title 'Checkout errors', version 2, publishedVersion 1
it('reads a lake’s fields through the fields route', …)                        // data.fields.map(f => f.name) = ['done','cardDeclined','expired','retry']; done.locales['uk-UA'] = { state:'published', preview:'Готово' }
it('refreshes the fields after a copy is saved', …)                            // usePutDocument on common/done@uk-UA content 'Гаразд' → refetched fields show preview 'Гаразд'
```

- [ ] **Step 3: Run them to verify they fail.** `cd apps/dashboard && PATH=… npx vitest run test/lib/key.test.ts test/lib/lakes.test.ts test/api/lakes.test.ts`. Expected: FAIL with imports not found (`isLakeKey`, `../../src/lib/lakes`, `seedLakeWorld`).

- [ ] **Step 4: Extend `lib/key.ts`.** `LAKES_SEGMENT` sits beside `SINGLETONS_SEGMENT` and follows its rules: allowed at index 0 and never last in `isValidSegment`, and exactly two segments in `isValidKey`. `isValidLakeName(name)` is the module's `SEGMENT` test plus `lakeKeyOf(name).length <= MAX_LENGTH`. Add a docblock that says a lake is structure, not content, and lives one segment deep as a singleton does. Add `LAKE_NAME_MESSAGE` and `LAKE_NAME_TAKEN_MESSAGE` to `copy.lakes` (Step 5), not here.

- [ ] **Step 5: Write `lib/lakes.ts` and start `copy.lakes`.** These strings go into `copy.lakes`:

```ts
lakes: {
  fieldNameEmpty: 'Name the field.',
  fieldNameGrammar: 'Start with a letter or _, then use only letters, numbers and _ — cardDeclined.',
  fieldNameLong: 'Use at most 64 characters.',
  fieldNameTaken: 'Another field in this data lake already has this name.',
  lakeName: 'Use lowercase letters, numbers, dots, dashes and underscores, starting with a letter or a number — checkout-errors.',
  lakeNameTaken: 'A data lake with this name already exists in this environment.',
  tooManyFields: 'A data lake holds at most 1000 fields.',
},
```

The `suggestFieldName` algorithm:

```
segment = last segment of key
parts   = segment.split(/[-._]+/).filter(Boolean)
base    = parts[0] + parts.slice(1).map(p => p[0].toUpperCase() + p.slice(1)).join('')
if base === '' or /^[0-9]/.test(base): base = '_' + base
base    = base.slice(0, 64)
if !taken.has(base): return base
for n = 2…: s = String(n); candidate = base.slice(0, 64 - s.length) + s; if !taken.has(candidate) return candidate
```

`LOCALE_STATE_MARK = { published: '✓', inherited: '↩', draft: '✎', missing: '✗' }`. `servedFromDefault(…)` is true when `locale !== defaultLocale` and either the state is `inherited`, or it is `draft` and a preview exists (delivery falls back). `unpublishedFields` keeps a field when `!field.exists` or `field.locales[defaultLocale]?.state !== 'published'`. `lakePath(slug, name)` returns `/p/${slug}/lakes/${encodeURIComponent(name)}`, a string for the reason `documentPath` is one in `lib/tree.ts`.

- [ ] **Step 6: Write `api/hooks/lakes.ts`, the key, and the invalidations.** `useLakes` is `useAllDocuments(slug, env, `${LAKES_SEGMENT}/`)` reduced to one `LakeSummary` per key. It prefers the default-locale row, but takes whichever row exists, since a lake has no translations and the listing has no locale filter worth sending. It keeps only `isLakeKey` keys and sorts by name. `lakeFieldsQuery` GETs the fields path with `{ project, env, name }`. In `invalidateDocument` and in `useRenameDocument`'s `onSettled`, add `invalidateQueries({ queryKey: ['lake-fields', slug, env] })`, and in `usePublishing`'s `onSuccess` too. Every copy's save or publish moves a preview or a state in some lake's table, and the copy does not know which lakes hold it.

- [ ] **Step 7: The test double.**
  - `fixtures.ts`: `LAKES_PREFIX = '_lakes/'`; `isReservedKey` also answers true under `LAKES_PREFIX`, so a lake has no schema binding; `export type LakeFieldsView` from `paths`.
  - `state.ts`: `seedLakeWorld()` sets `state.projects[0].locales = ['en-US', 'uk-UA', 'de-DE']` and writes rows with matching `versions` entries, using `fx.documentView`/`fx.versionView` the way `seed()` does:
    - `common/done` (text): en-US published `Done`, uk-UA published `Готово`
    - `errors/card-declined` (text): en-US published `Card declined`
    - `errors/retry` (text): en-US draft `Try again`, `publishedVersion: null`
    - `_lakes/checkout-errors` (json, en-US, title `Checkout errors`, version 2, publishedVersion 1): `{ done → common/done, cardDeclined → errors/card-declined, expired → errors/expired (no such copy), retry → errors/retry }`
    - `_lakes/common-buttons` (json, title `Shared buttons`, v1 published 1): `{ done → common/done }`
    - `_lakes/onboarding` (json, title `null`, v1, never published): `{}`
  - `handlers.ts`: `GET …/lakes/:name/fields` answers 404 `not_found` "No data lake called ‹name›." when `_lakes/<name>` has no default-locale row. Otherwise it answers §7's shape for the row's current content. Read the entries with `readLakeBody`, so a malformed entry is left out. For each entry: `exists` means any row has the key; `type` and `title` come from the default-locale row, or the first row; `locales` has one entry per project locale. A row in that locale with a published version is `published`, with a preview from its published body. A row without one is `draft`, with the default locale's published preview when there is one. No row is `inherited` when the default locale has a published version (its preview), and `missing` otherwise. The preview is the published body for `text`/`md`, cut to 120 characters, and absent for `json`. A non-existent copy is `{ exists: false, type: null, title: null, locales: {} }`. `referencesIn` already counts a lake's `$ref`s, because a lake is json outside `_schemas/`, so the references route and the 409 on delete name lakes with no change. Assert that in Task 7, not here.

- [ ] **Step 8: Run the tests to verify they pass.** The Step 3 command. Expected: PASS. Then `npx vitest run test/api test/lib` (nothing else moved) and `npx tsc -p tsconfig.json --noEmit`.

- [ ] **Step 9: Commit.**

```bash
git add apps/dashboard/src/lib/key.ts apps/dashboard/src/lib/lakes.ts apps/dashboard/src/lib/copy.ts apps/dashboard/src/api apps/dashboard/test/lib apps/dashboard/test/api/lakes.test.ts apps/dashboard/test/msw
git commit -m "feat: the dashboard knows _lakes/, the field-name rules and the lake fields route"
```

---

### Task 2: Lakes stay out of the content tree, the index, quick open and the reference picker

**Files:**
- Modify: `apps/dashboard/src/components/content/content-rows.ts` (`contentRows` skips lake keys; this also covers quick open, which builds its rows with it at `quick-open.tsx:232`)
- Modify: `apps/dashboard/src/components/docs/tree.tsx` (the `mine` filter)
- Modify: `apps/dashboard/src/lib/tree.ts` (`isReservedFolder` includes `_lakes/`, which covers the folder summary's count in `content/index.tsx:113` and the new-instance folder choices)
- Modify: `apps/dashboard/src/components/schema-form/ref-candidates.ts` (skip `isLakeKey`)
- Modify: `apps/dashboard/src/routes/_app/p.$project/content.$.tsx` (a lake key redirects to its own page)
- Test: `test/content/content-rows.test.ts`, `test/docs/tree.test.tsx`, `test/content/index.test.tsx`, `test/shell/quick-open.test.tsx`, `test/schema-form/ref-picker.test.tsx`, `test/routes/document.test.tsx`

**Interfaces:**
- Consumes: `isLakeKey`, `lakeNameOf`, `LAKES_SEGMENT` (Task 1); `seedLakeWorld()`.
- Produces: no new names. After this task the only places a `_lakes/` key appears are the Data lakes screens (Tasks 3–6) and the copy-side group (Task 7).

- [ ] **Step 1: Write the failing tests.** Each test calls `seedLakeWorld()` first.

```ts
// content-rows.test.ts
it('leaves lakes out: a lake is structure, not content (spec §5.3)', …)   // contentRows(items incl. _lakes/checkout-errors) has no row whose key starts '_lakes/'
// tree.test.tsx
it('files no lake under any section and draws no _lakes folder', …)       // renderRoute('/p/acme/content'); no treeitem named '_lakes' or 'checkout-errors' in any of the four trees
// index.test.tsx
it('neither lists nor counts lakes', …)                                    // '/p/acme/content?view=all'; no row whose key starts '_lakes/'; the root folder summary's count equals the number of distinct non-reserved keys in state (the three lakes not among them)
// quick-open.test.tsx
it('does not offer a lake as a document', …)                               // type 'checkout' → 'Nothing matches.'
// ref-picker.test.tsx
it('never offers a lake as a reference target', …)                         // ANY target; no option with key '_lakes/checkout-errors'
// document.test.tsx
it('opens a lake key on its own page rather than in the editor', …)        // renderRoute('/p/acme/content/_lakes/checkout-errors?env=staging') → router.state.location.pathname '/p/acme/lakes/checkout-errors', search.env 'staging'
```

- [ ] **Step 2: Run them to verify they fail.** `PATH=… npx vitest run test/content test/docs/tree.test.tsx test/shell/quick-open.test.tsx test/schema-form/ref-picker.test.tsx test/routes/document.test.tsx`. Expected: the new cases FAIL: lake rows appear, and the redirect test lands on the editor.

- [ ] **Step 3: Implement the four filters and the redirect.** The redirect is a `beforeLoad` on the `content/$` route: `if (isLakeKey(params._splat ?? '')) throw redirect({ href: `${lakePath(params.project, lakeNameOf(…)!)}${search.env ? `?env=${search.env}` : ''}` })`, read from `location.search`. Each filter carries a one-line docblock citing spec §5.3.

- [ ] **Step 4: Run the tests to verify they pass.** Same command. Expected: PASS, and the existing cases in those files unchanged.

- [ ] **Step 5: Commit.** `git commit -m "feat: lakes stay out of the content tree, the index, quick open and the reference picker"`

---

### Task 3: The Data lakes section, its list and New data lake

**Files:**
- Modify: `apps/dashboard/src/components/shell/section-tabs.tsx` (a sixth tab, `Database` icon, directly after Content; update the "five things" docblock)
- Modify: `apps/dashboard/src/components/shell/quick-open.tsx` (`SECTIONS` gains `{ label: 'Data lakes', to: '/p/$project/lakes', icon: Database }` after Content)
- Create: `apps/dashboard/src/routes/_app/p.$project/lakes.tsx` (layout, `<Outlet/>` only, as `components.tsx`)
- Create: `apps/dashboard/src/routes/_app/p.$project/lakes/index.tsx` (`LakesPage`)
- Create: `apps/dashboard/src/components/lakes/lakes-table.tsx`, `apps/dashboard/src/components/lakes/new-lake-dialog.tsx`
- Modify: `apps/dashboard/src/lib/copy.ts` (`copy.lakes` list strings), `apps/dashboard/src/routeTree.gen.ts` (regenerated by the router plugin. Commit it, never edit it)
- Test: `test/shell/section-tabs.test.tsx`, `test/shell/quick-open.test.tsx`, `test/lakes/lakes-list.test.tsx` (new), `test/lakes/new-lake.test.tsx` (new)

**Interfaces:**
- Consumes: `useLakes`, `LakeSummary`, `lakePath`, `isValidLakeName`, `lakeKeyOf` (Task 1); `PageHeader`, `TableCard`/`TableHead`/`WIDE_CELL`, `ContentStatus`/`contentStatus`, `EmptyState`/`ErrorState`/`LoadingState`, `useBreadcrumb`, `relativeTime`, `useApiForm`/`ApiForm`/`Field`, `Dialog*`, `usePutDocument`.
- Produces: route `/_app/p/$project/lakes/`; `LakesTable({ slug: string; urlEnv: string | undefined; items: LakeSummary[] })`; `NewLakeButton({ project: ProjectView; env: string; urlEnv: string | undefined; taken: ReadonlySet<string>; ready: boolean })`. The button owns its `Dialog`, as `NewDocumentDialog` does.
- Placement call: spec §8 says "between Content and Components", but Media sits between those two today (`section-tabs.tsx:75-92`). The tab goes directly after Content, beside what it is made of.

Copy (`copy.lakes`):

| Key | Text |
|---|---|
| `title` | `Data lakes` |
| `listDescription` | `Sets of copies a site loads as one file, in one request.` |
| `emptyTitle` | `No data lakes yet` |
| `emptyDescription` | `A data lake is a named set of copies — button labels, error messages — that a site loads for one locale in one request. Each copy is still written, translated and published on its own.` |
| `newLake` | `New data lake` |
| `loadingList` | `Loading data lakes` |
| `changed` | `Unpublished changes` (pass it as `ContentStatus`'s `label` for the `changed` state; it is `copy.unpublishedChanges`, so reference that) |
| `newLakeDescription` | `An empty data lake, saved as a draft. Add copies to it next.` |
| `nameHelp` | `Sites load it by this name. It cannot be changed later.` |
| `titleHelp` | `Optional — what this data lake is called in the dashboard.` |
| `createLake` | `Create data lake` |

- [ ] **Step 1: Write the failing tests.**

```ts
// section-tabs.test.tsx — update the order assertion
expect(links.map((l) => l.textContent)).toEqual(['Content', 'Data lakes', 'Media', 'Components', 'Promote', 'Settings'])
// and the hrefs: '/p/acme/lakes?env=staging' second
it('marks Data lakes current on a lake’s own page', …)          // '/p/acme/lakes/checkout-errors' → only 'Data lakes' has aria-current="page"

// quick-open.test.tsx
it('offers the Data lakes section', …)                            // type 'lakes' → option 'Data lakes'; Enter → pathname '/p/acme/lakes'

// lakes-list.test.tsx (seedLakeWorld)
it('lists every lake with its title, status and when it changed', …)
  // table 'Data lakes'; columnheaders Name, Title, Status, Updated
  // row checkout-errors: link 'checkout-errors' → href '/p/acme/lakes/checkout-errors', 'Checkout errors', 'Unpublished changes'
  // row common-buttons: 'Shared buttons', 'Published'; row onboarding: '—', 'Draft'
it('says what a lake is for when there are none', …)              // no seed → text copy.lakes.emptyTitle and emptyDescription; one 'New data lake' button in main
it('shows the listing’s failure with a Try again', …)             // listing 500 → alert + 'Try again'
it('keeps ?env= on every row link', …)                            // '/p/acme/lakes?env=staging' → hrefs end '?env=staging'

// new-lake.test.tsx (seedLakeWorld)
it('creates an empty draft lake and opens it', …)
  // click 'New data lake'; Name 'faq-labels', Title 'FAQ labels'; 'Create data lake'
  // PUT recorded: key '_lakes/faq-labels', locale 'en-US', body { type:'json', content:{}, title:'FAQ labels', message:'Created' }
  // router pathname '/p/acme/lakes/faq-labels'
it('refuses a name outside the segment grammar, as typed', …)     // 'Checkout Errors' → copy.lakes.lakeName under Name; no PUT
it('refuses a name already taken', …)                             // 'checkout-errors' → copy.lakes.lakeNameTaken
it('will not submit before it knows which names are taken', …)    // lakes listing held → Create disabled
```

- [ ] **Step 2: Run them to verify they fail.** `PATH=… npx vitest run test/shell test/lakes`. Expected: FAIL. No such tab, and `/p/acme/lakes` is not a route.

- [ ] **Step 3: Implement.** `LakesPage` follows `components/index.tsx` exactly: `useBreadcrumb([{ label: 'Data lakes' }])`, no panel, `mx-auto max-w-5xl`, the four states in the same order, and `PageHeader` actions only over a populated table. `LakesTable` copies `components-table.tsx`'s table markup (`aria-label="Data lakes"`, `TableHead`, `WIDE_CELL` for Title/Status/Updated so it stacks below 640 px). Name is a mono `Link` to `lakePath`, and Updated is `relativeTime(updatedAt)`. `NewLakeButton` is `NewInstanceForm`'s pattern: a zod schema with `isValidLakeName` → `copy.lakes.lakeName`, `!ready` → `KEYS_UNCHECKED_MESSAGE`, `taken.has` → `copy.lakes.lakeNameTaken`. The PUT is in the project's default locale. `onSuccess` closes and navigates to `lakePath` with `search: { env: urlEnv }`. The trigger is the default `Button` with a `Plus` icon. Let the plugin regenerate `routeTree.gen.ts` (it does on `vitest`/`vite`).

- [ ] **Step 4: Run the tests to verify they pass.** Same command, plus `test/shell/app-shell.test.tsx test/routes/app-routes.test.ts` (the top-level segment is still `p`). Expected: PASS.

- [ ] **Step 5: Commit.** `git add` the files above, including `src/routeTree.gen.ts`. `git commit -m "feat: a Data lakes section with its list and New data lake"`

---

### Task 4: One lake's page: the field table, the locale, rename, remove, save, history and delete

**Files:**
- Create: `apps/dashboard/src/routes/_app/p.$project/lakes/$name.tsx`
- Create: `apps/dashboard/src/components/lakes/lake-page.tsx`, `field-table.tsx`, `translation-marks.tsx`, `use-lake-draft.ts`, `delete-lake.tsx`
- Modify: `apps/dashboard/src/lib/copy.ts` (`copy.lakes` page strings)
- Test: `test/lakes/lake-page.test.tsx` (new), `test/lakes/lake-save.test.tsx` (new), `test/lakes/use-lake-draft.test.ts` (new)

**Interfaces:**
- Consumes: Task 1's model and hooks; `useDocument`, `usePutDocument`, `useDeleteDocument`, `readDocument`; `CONFLICT_CODE` from `editor/use-document-draft.ts`; `ConflictRecovery` (with `draft`/`baseline` = `JSON.stringify(body, null, 2)` and `conflictMetadata={null}`); `HistorySheet` (`quiet`); `VersionMode`; `DocumentStatus` in `PageBarMeta`; `TopBarActions`; `PublishControls` with Save as its child, as `component-builder.tsx:223-252` does (Task 5 adds the notice); `UnsavedGuard` (`what="content"`, `target={lakeKeyOf(name)}`); `ConfirmDialog`; `Banner`; `NativeSelect`; `DropdownMenu`; `bodyErrorMessage`, `pathLedMessage`.
- Produces:
  - Route `/_app/p/$project/lakes/$name` with `validateSearch: z.object({ locale: z.custom<string | undefined>().optional().transform((v) => (typeof v === 'string' && v !== '' ? v : undefined)), version: z.number().int().optional() })`. This uses `content.tsx`'s `z.custom` pattern, for its reason. A locale the project does not have is read as the default by the page.
  - `interface DraftField { id: string; name: string; key: string }` (an `id` that is stable across renames).
  - `useLakeDraft(slug: string, env: string, doc: DocumentView): LakeDraft` where `LakeDraft = { fields: DraftField[]; dirty: boolean; problems: ReadonlyMap<string, string>; refusal: string | null; saving: boolean; conflict: boolean; serialized: string; baseline: string; full: boolean; rename(id: string, name: string): void; remove(id: string): void; add(entries: LakeEntry[]): void; save(): Promise<void>; reload(): Promise<void>; resolved(saved: DocumentView): void }`. `problems` merges the client's `fieldNameProblem` for every row (each row against every other row's current name) with the last save's 422 entries whose path is `content.<name>`. `full` means `fields.length >= MAX_LAKE_FIELDS`. `save()` sends `{ type: 'json', content: writeLakeBody(fields), title: doc.title, order: doc.order, tags: doc.tags, message: null }` with `ifMatch: doc.contentHash`, and refuses to send while `problems.size > 0`.
  - `LakePage({ project, env, urlEnv, name, locale, doc, refetch })`.
  - `FieldTable({ slug: string; urlEnv: string | undefined; locales: string[]; defaultLocale: string; locale: string; fields: DraftField[]; info: ReadonlyMap<string, LakeField> | null; infoError: unknown; problems: ReadonlyMap<string, string>; onRename(id: string, name: string): void; onRemove(id: string): void })`. `info` is keyed by copy key, so a renamed field keeps its row data. `null` means the fields read is still in flight.
  - `TranslationMarks({ field: LakeField; locales: string[]; defaultLocale: string })`.
  - `DeleteLake({ slug: string; env: string; name: string; open: boolean; onOpenChange(open: boolean): void; onDeleted(): void })`.

Copy (`copy.lakes`):

| Key | Text |
|---|---|
| `loadingLake` | `Loading the data lake` |
| `noSuchLake` | `(name) => \`There is no data lake called ${name} in this environment.\`` |
| `backToList` | `Back to Data lakes` |
| `locale` | `Locale` (the `NativeSelect`'s label) |
| `addCopies` | `Add copies` |
| `columns` | `Field`, `Copy`, `Value (‹locale›)`, `Translations`, and a visually hidden `Actions` |
| `missingCopy` | `Missing` (a `Badge variant="outline"` beside the key) |
| `noSuchCopy` | `This copy does not exist.` (Value cell) |
| `notPublished` | `not published` (Value cell, muted) |
| `jsonValue` | `JSON — open the copy to see it` |
| `notSavedYet` | `Save to see its translations.` (Value and Translations of a field the saved version does not have yet) |
| `inheritedValue` | `(locale) => \`inherited from ${locale}\`` (sr-only beside the visible `↩`) |
| `rowActions` | `(field) => \`Actions for ${field}\`` |
| `openCopy` | `Open copy` |
| `removeField` | `Remove field` |
| `fieldInput` | `(key) => \`Field name for ${key}\`` (the inline input's accessible name) |
| `emptyLakeTitle` | `No copies in this data lake yet` |
| `emptyLakeDescription` | `Add copies and give each a field name, then save and publish. A site then loads them all for one locale in one request.` |
| `howToLoad` | `How to load` |
| `fixNamesFirst` | `Fix the field names first` (Save's description while `problems` is not empty) |
| `conflictTitle` | `This data lake moved on` |
| `conflictBody` | `Someone saved this data lake after you opened it. Compare and resolve keeps both; Reload keeps theirs.` |
| `lakeActions` | `Data lake actions` (ghost icon menu in the page bar, `MoreHorizontal`) |
| `deleteLake` | `Delete data lake` |
| `deleteTitle` | `Delete this data lake?` |
| `deleteDescription` | `Sites loading it get a 404 from then on. The copies stay as they are, and its history is kept.` |

- [ ] **Step 1: Write the failing tests.** All of them run on `seedLakeWorld()` (locales `en-US`, `uk-UA`, `de-DE`).

```ts
// lake-page.test.tsx
it('draws one row per field in stored order, with the copy, the value and a mark per locale', …)
  // renderRoute('/p/acme/lakes/checkout-errors?locale=uk-UA'); heading 'checkout-errors', description 'Checkout errors'
  // table 'Fields' rows: done | common/done (link → '/p/acme/content/common/done?…') | 'Готово' | marks
  // done marks: list 'Translations of done' items with names 'en-US: published', 'uk-UA: published', 'de-DE: inherited from en-US'; visible text 'en-US ✓', 'de-DE ↩'
  // cardDeclined Value 'Card declined' + sr text 'inherited from en-US'
  // expired: 'Missing' badge, Value 'This copy does not exist.'
  // retry Value 'not published'; marks 'en-US: draft, not published', 'uk-UA: nothing published'
it('changes the Value column with the locale, and says so in the column name', …)  // select Locale 'de-DE' → columnheader 'Value (de-DE)'; ?locale=de-DE in the URL; done Value 'Done' with ↩
it('reads an unknown ?locale= as the default locale', …)                           // ?locale=fr-FR → 'Value (en-US)'
it('shows how to load it, for the locale on screen', …)                            // text "await q.lake('checkout-errors', { locale: 'uk-UA' })"
it('renames a field in place and checks it as typed', …)
  // type 'card-declined' into 'Field name for errors/card-declined' → copy.lakes.fieldNameGrammar, input aria-invalid, Save aria-disabled with description copy.lakes.fixNamesFirst
  // Review Focus 1: rename done → 'retry' → both 'done' row and 'retry' row show fieldNameTaken; rename the second to 'retryLater' → neither shows an error
it('removes a field from the draft only', …)          // Actions for expired › Remove field → row gone, Save enabled, no PUT yet
it('says a lake with no fields is empty, and offers Add copies', …)              // onboarding → emptyLakeTitle, 'Add copies' button
it('says a lake that is not there is not there', …)                              // /lakes/nope → noSuchLake('nope'), link 'Back to Data lakes'
it('shows the fields read failing without hiding the field names', …)           // fields 500 → names and keys still drawn; alert in the table card with 'Try again'
it('opens the history and a past version', …)                                    // History → sheet; View v1 → VersionMode with its Restore
it('deletes the lake after asking, and goes back to the list', …)                 // Data lake actions › Delete data lake → dialog title 'Delete this data lake?', target '_lakes/checkout-errors'; confirm → DELETE en-US; pathname '/p/acme/lakes'
it('keeps an unsaved edit out of another environment', …)                        // Review Focus 5: rename on ?env=main, switch the header's Environment to staging → page remounted from staging's data; the unsaved-guard dialog asked first ('Leave'), no PUT to staging

// lake-save.test.tsx
it('saves the field map as a new version, conditionally', …)
  // rename cardDeclined→declined, remove expired, Save → PUT _lakes/checkout-errors@en-US, If-Match W/"<contentHash>", body.content = { done:{$ref:'common/done'}, declined:{$ref:'errors/card-declined'}, retry:{$ref:'errors/retry'} } in that order, title 'Checkout errors'
  // afterwards Save is aria-disabled again and the fields are refetched
it('puts a 422 about one field under that field', …)        // Review Focus 3: PUT answers 422 fields { 'content.cardDeclined': 'Points at a schema.' } → that text under cardDeclined's input; a second path 'content' → banner 'content: …'
it('offers Compare and resolve or Reload when someone else saved first', …)
  // PUT 409 conflict → Banner 'This data lake moved on' + conflictBody; 'Compare and resolve' → ConflictRecovery region shows both JSON bodies; resolving saves with the newer hash and the table shows the resolved fields
  // 'Reload' with unsaved edits asks 'Discard your changes?' first

// use-lake-draft.test.ts (renderHookWithProviders)
it('is clean when the fields are back to where they started', …)   // rename then rename back → dirty false
it('keeps a row’s identity across a rename', …)                     // id unchanged, order unchanged
it('is full at 1000 fields', …)                                     // seeded with 1000 entries → full true
```

- [ ] **Step 2: Run them to verify they fail.** `PATH=… npx vitest run test/lakes`. Expected: FAIL. `/p/acme/lakes/checkout-errors` matches no route.

- [ ] **Step 3: Implement the route.** It mirrors `components/$name.tsx`: `useDocument(slug, env.key, lakeKeyOf(name), project.defaultLocale)`; loading → `LoadingState label={copy.lakes.loadingLake}`; a 404 → `EmptyState` with `noSuchLake` and the back link; any other error → `ErrorState`. `?version=` → `VersionMode` (no draft mounted), otherwise `<LakePage key={`${env.key}/${name}`} …/>`. Breadcrumb `[{ label: 'Data lakes', link: lakes list }, { label: name }]`.

- [ ] **Step 4: Implement `useLakeDraft`.** It follows `use-document-draft.ts`'s conflict contract: a 409 with `code === CONFLICT_CODE` sets `conflict`; `reload()` refetches and reseeds; `resolved(saved)` reseeds from `saved.content`. A 422 maps `fields` paths `content.<name>` to the row whose current name is `<name>`. Everything else becomes `refusal` through `bodyErrorMessage`.

- [ ] **Step 5: Implement `LakePage`, `FieldTable`, `TranslationMarks`, `DeleteLake`.**
  - Page bar: `PageBarMeta` holds `DocumentStatus`. `TopBarActions` holds `HistorySheet quiet`, the `Data lake actions` menu (Delete data lake), then `PublishControls` with `status={false}` and Save as its child. Save is `aria-disabled` when `!dirty || problems.size > 0`, with the reason as its description, as the editor's Save does. Ctrl+S is not added.
  - Body: `PageHeader title={name} description={doc.title ?? undefined}`. A row with the Locale `NativeSelect` (writes `?locale=` with `replace: true`) and, on the right, the outline `Add copies` button (opens Task 6's dialog. Until Task 6 lands it is rendered `disabled`). Then the conflict `Banner`, the `refusal` banner and the table (in `TableCard`, `aria-label="Fields"`). Below it, the `How to load` line: a `<p>` with a visible label and the snippet in `<code>`.
  - Field cell: an `Input` of 64 characters at most (`maxLength={64}` is not enough on its own, so the problem message still applies to pasted text) with `aria-label={copy.lakes.fieldInput(key)}`, `aria-invalid` and `aria-describedby` pointing at the message under it.
  - Translations cell: a `<ul aria-label={`Translations of ${name}`}>`. Each `<li>` holds `<span aria-hidden>` with `{locale} {LOCALE_STATE_MARK[state]}`, a `sr-only` `localeStateLabel(…)`, and `title={localeStateLabel(…)}`. A missing copy draws `—` with sr-only `copy.lakes.noSuchCopy`.
  - Row menu: `DropdownMenu modal={false}` with the trigger `Actions for ‹field›`. **Open copy** is a link to `documentPath(slug, key)` with `prefix: folderOf(key)`. **Remove field** calls `onRemove`. A missing copy has no Open copy.
  - `DeleteLake` is `ConfirmDialog` (destructive, `confirmLabel={copy.lakes.deleteLake}`) over `useDeleteDocument` in the default locale. Its error goes through `errorMessage`.

- [ ] **Step 6: Run the tests to verify they pass.** `PATH=… npx vitest run test/lakes`, then the whole dashboard suite, alone: `PATH=… npm test -w apps/dashboard`. Expected: PASS. Typecheck clean.

- [ ] **Step 7: Commit.** `git commit -m "feat: a data lake's page — fields by locale, rename, remove, save, history and delete"`

---

### Task 5: Publishing a lake says which fields will be delivered empty

**Files:**
- Modify: `apps/dashboard/src/components/versions/publish-dialog.tsx` (props `title?`, `notice?`, `fallbacks?`)
- Modify: `apps/dashboard/src/components/versions/publish-controls.tsx` (pass-through `publishTitle?`, `publishNotice?`, `publishFallbacks?`)
- Create: `apps/dashboard/src/components/lakes/unpublished-notice.tsx`
- Modify: `apps/dashboard/src/components/lakes/lake-page.tsx` (wire publish/unpublish and the notice)
- Test: `test/versions/publish-dialog.test.tsx`, `test/lakes/lake-publish.test.tsx` (new)

**Interfaces:**
- Consumes: `unpublishedFields`, `useLakeFields` (Task 1); `usePublish`/`useUnpublish`; `isApiError`. Map publish errors the way `document-editor.tsx:67` and `component-builder.tsx:34` do: each has a private `readMessage(error)`. Copy that three-line helper into the lake page rather than moving it, so neither of those files changes.
- Produces: `PublishDialog` gains `title?: string` (default `'Publish this document?'`); `notice?: ReactNode` (drawn first in `body`, inside the same `role="status"` region as `Lists`); and `fallbacks?: boolean` (default `true`. When `false`, `Summary` leaves out the "Readers in … get this version too" sentence). `PublishControls` passes `publishTitle`, `publishNotice` and `publishFallbacks` through. `UnpublishedNotice({ fields: LakeField[] | null; failed: boolean; defaultLocale: string })`.
- Why `fallbacks={false}`: the publish-impact answer for `_lakes/<name>` in the default locale is expected to carry `fallbackLocales` (every other locale has no row), and for a lake, which has no translations, that sentence would be false.

Copy (`copy.lakes`):

| Key | Text |
|---|---|
| `publishTitle` | `Publish this data lake?` |
| `emptyOnDelivery` | `(n) => \`${n} field${n === 1 ? '' : 's'} will be delivered empty:\`` |
| `emptyBecause` | `(name, key, exists) => \`${name} — ${key}, ${exists ? 'not published in the default locale' : 'no such copy'}\`` |
| `emptyFix` | `Sites get null for these until the copies are published. Publishing the data lake now is still allowed.` |
| `checkingCopies` | `Checking which copies are published…` |
| `couldNotCheck` | `Could not check which copies are published. Publishing is still allowed.` |

- [ ] **Step 1: Write the failing tests.**

```ts
// publish-dialog.test.tsx
it('takes a title, a notice and leaves out the fallback sentence when asked', …)  // render with title 'Publish this data lake?', notice <p>N</p>, fallbacks false, impact with fallbackLocales ['de-DE'] → heading text, 'N' inside role=status, no 'Readers in de-DE'
// lake-publish.test.tsx (seedLakeWorld; checkout-errors saved, not dirty)
it('lists the fields that will be delivered empty before publishing', …)
  // Publish → dialog 'Publish this data lake?'; text '2 fields will be delivered empty:'; items 'expired — errors/expired, no such copy', 'retry — errors/retry, not published in the default locale'; emptyFix
  // confirm → POST publish [{ key:'_lakes/checkout-errors', locale:'en-US', version: 2 }]; status pill 'Published'
it('says nothing about empty fields when every copy is published', …)   // common-buttons → no 'delivered empty'
it('is not offered while the draft has unsaved edits', …)               // rename a field → Publish has description 'Save first'
it('unpublishes from the publishing menu', …)                           // POST unpublish [{ key:'_lakes/common-buttons', locale:'en-US' }]
```

- [ ] **Step 2: Run them to verify they fail.** `PATH=… npx vitest run test/versions/publish-dialog.test.tsx test/lakes/lake-publish.test.tsx`. Expected: FAIL. The dialog says "Publish this document?" and lists nothing.

- [ ] **Step 3: Implement.** In the lake page, `onPublish={(version) => publish.mutateAsync([{ key: lakeKeyOf(name), locale: defaultLocale, version }])}` and unpublish with `[{ key, locale: defaultLocale }]`. Pass `publishTitle={copy.lakes.publishTitle}`, `publishFallbacks={false}` and `publishNotice={<UnpublishedNotice fields={fields.data ? unpublishedFields(fields.data.fields, defaultLocale) : null} failed={fields.isError} … />}`. The notice draws nothing for an empty list. Use spans for any part inside the description, as `Summary`'s docblock explains.

- [ ] **Step 4: Run the tests to verify they pass.** The same command plus `test/versions test/routes/document-versions.test.tsx test/builder/versions.test.tsx`. Expected: PASS (the defaults keep every other caller unchanged).

- [ ] **Step 5: Commit.** `git commit -m "feat: publishing a data lake names the fields it will deliver empty"`

---

### Task 6: Add copies, with field names filled in

**Files:**
- Create: `apps/dashboard/src/components/lakes/copy-candidates.ts`, `apps/dashboard/src/components/lakes/add-copies-dialog.tsx`
- Modify: `apps/dashboard/src/components/lakes/lake-page.tsx` (enable the button, `onAdd` → `draft.add`)
- Test: `test/lakes/add-copies.test.tsx` (new)

**Interfaces:**
- Consumes: `Candidate`, `matching`, `nameOf` from `schema-form/ref-candidates.ts` (reused as they are); `useAllDocuments(slug, env, '')`; `isCopyKey`, `suggestFieldName`, `fieldNameProblem`, `MAX_LAKE_FIELDS`, `LakeEntry` (Task 1); `DraftField` (Task 4); `Dialog*`, `Checkbox`, `Input`, `LoadingState`, `ErrorState`.
- Produces: `useCopyCandidates(slug: string, env: string, defaultLocale: string): { candidates: Candidate[]; isPending: boolean; isError: boolean; error: unknown; refetch: () => void }`. It keeps one per key, any type, only `isCopyKey`, titled from the default locale as `useRefCandidates` does, and sorted by title then key. `AddCopiesDialog({ slug: string; env: string; defaultLocale: string; fields: DraftField[]; open: boolean; onOpenChange(open: boolean): void; onAdd(entries: LakeEntry[]): void })`.

Copy (`copy.lakes`):

| Key | Text |
|---|---|
| `addCopiesDescription` | `Choose copies from any folder. Each becomes a field named after its key; change a name before adding it if you like.` |
| `searchCopies` | `Search copies` (the input's label) |
| `copiesList` | `Copies` (the checkbox group's `aria-label`) |
| `loadingCopies` | `Loading copies` |
| `noCopies` | `There are no copies in this environment yet.` |
| `noCopyMatches` | `No copies match.` |
| `showingFirst` | `(shown, total) => \`Showing ${shown} of ${total}. Type to narrow the list.\`` |
| `alreadyIn` | `(names) => \`In this data lake as ${names.join(', ')}\`` |
| `fieldNames` | `Field names` (the heading over the chosen copies) |
| `addN` | `(n) => \`Add ${n} cop${n === 1 ? 'y' : 'ies'}\`` (`Add copies` when `n === 0`, disabled) |
| `roomFor` | `(n) => \`A data lake holds at most 1000 fields; ${n} more fit.\`` |

- [ ] **Step 1: Write the failing tests** (`seedLakeWorld()`, plus `buttons/done` (text, en-US published `OK`) and `errors/404` (text, en-US published `Not found`) added in the test):

```ts
it('offers every copy by title and key, and none of the rules or lakes', …)
  // open checkout-errors → 'Add copies'; group 'Copies' has 'common/done', 'buttons/done', 'errors/card-declined', 'errors/retry', 'errors/404', and none of '_lakes/…', '_schemas/…'
it('narrows by title or key as typed', …)               // 'declined' → only errors/card-declined
it('marks a copy already in the lake, and still lets it be added again', …)  // common/done shows 'In this data lake as done'; checkable
it('prefills camelCase names and numbers a collision', …)
  // Review Focus 2: tick common/done → 'Field name for common/done' = 'done2'; tick buttons/done → 'done3'; untick common/done → buttons/done keeps 'done3'
  // Review Focus 4: tick errors/404 → '_404'
it('checks the names before adding, against the lake and the batch', …)  // set buttons/done's name to 'retry' → fieldNameTaken; Add disabled
it('adds the picks to the draft, not to the server', …)                  // Add 2 copies → two new rows at the end, Value 'Save to see its translations.'; no PUT; Save enabled
it('stops at 1000 fields', …)                                            // a lake seeded with 999 fields → after one tick the rest are disabled and roomFor(0) is shown; with 1000, the page's Add copies is aria-disabled with copy.lakes.tooManyFields
it('shows the first 100 matches and says there are more', …)             // 150 copies seeded → 100 options + showingFirst(100, 150)
it('shows the listing loading and failing', …)                           // held → status 'Loading copies'; 500 → alert + Try again
```

- [ ] **Step 2: Run them to verify they fail.** `PATH=… npx vitest run test/lakes/add-copies.test.tsx`. Expected: FAIL. Add copies is disabled.

- [ ] **Step 3: Implement.** Selection is an ordered list `{ key, name }[]` in dialog state. A tick appends `{ key, name: suggestFieldName(key, taken) }`, where `taken` is the draft's names plus the names already in the selection. Problems are `fieldNameProblem(name, [...draftNames, ...otherSelectionNames])` per pick. Options render `matching(candidates, typed).slice(0, 100)`. Once the selection reaches `MAX_LAKE_FIELDS - fields.length`, the unticked boxes are disabled. The dialog unmounts its form on close, so every opening starts empty (the `NewInstanceDialog` pattern).

- [ ] **Step 4: Run the tests to verify they pass.** `PATH=… npx vitest run test/lakes`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat: Add copies picks copies from any folder and names their fields"`

---

### Task 7: On a copy — In data lakes, Add to data lake, and the refusals that name lakes

**Files:**
- Modify: `apps/dashboard/src/api/errors.ts` (`inUseRefusal`; `inUseMessage` uses it)
- Modify: `apps/dashboard/src/components/docs/use-referrers.ts` (reason and refusal split by lakes)
- Modify: `apps/dashboard/src/components/editor/used-by-panel.tsx` (the lake group, the action, a prop)
- Modify: `apps/dashboard/src/components/editor/document-editor.tsx:155,795-803` (offer the panel for every copy)
- Create: `apps/dashboard/src/components/lakes/add-to-lake-dialog.tsx`
- Test: `test/api/errors.test.ts`, `test/editor/used-by-panel.test.tsx`, `test/docs/delete.test.tsx`, `test/docs/rename.test.tsx`, `test/lakes/add-to-lake.test.tsx` (new)

**Interfaces:**
- Consumes: `isLakeKey`, `lakeNameOf`, `isCopyKey`, `lakeKeyOf` (Task 1); `useLakes`, `readLakeBody`, `writeLakeBody`, `suggestFieldName`, `fieldNameProblem`, `MAX_LAKE_FIELDS`, `lakePath`; `readDocument`, `usePutDocument`; `nameKeys`.
- Produces:
  - `inUseRefusal(keys: readonly string[], documentsSentence: string): string` in `api/errors.ts`. Keys under `_lakes/` are named by lake name in the lake sentence. The others keep `documentsSentence` followed by `nameKeys(…)`. With both present, the documents sentence comes first. `inUseMessage(error)` becomes `inUseRefusal(unique usedBy keys, error.message)`, so the delete dialog (`delete-document.tsx:213`) and the rename dialog (`rename-dialog.tsx:282`, which also covers its own pre-check at `:180`) say it with no change of their own.
  - `useReferrers` keeps `count` (referring keys, lakes included) and `blocked`. `reason` becomes `copy.lakes.usedByReason(documents, lakes)`, and `refusal` becomes `inUseRefusal(keys, IN_USE_MESSAGE)`.
  - `UsedByPanel` gains `lakes: boolean`. When true (the document is a copy), the card is drawn even with no referrers and holds two groups: **In data lakes** (always), then **In documents** (only when there are any). When false, it behaves as today.
  - `AddToLakeDialog({ project: ProjectView; env: string; urlEnv: string | undefined; copyKey: string; open: boolean; onOpenChange(open: boolean): void })`.
- Editor change: `referable` stays what it was (json, not `_index`, not schema). The panel renders when `referable || isCopyKey(doc.key)`, with `lakes={isCopyKey(doc.key)}`. A `text` or `md` copy, the commonest thing in a lake, gets the card for the first time.

Copy (`copy.lakes`):

| Key | Text |
|---|---|
| `inLakes` | `In data lakes` |
| `inDocuments` | `In documents` |
| `notInLake` | `Not in any data lake.` |
| `asField` | `(field) => \`as ${field}\`` (mono, after the lake link) |
| `addToLake` | `Add to data lake` |
| `addToLakeDescription` | `(key) => \`${key} becomes a field of the data lake you choose, saved as a draft of that data lake.\`` |
| `lakeSelect` | `Data lake` |
| `noLakesYet` | `There are no data lakes in this environment yet.` (with a link `New data lake` to the list) |
| `alreadyInLake` | `(names) => \`Already in this data lake as ${names.join(', ')}. It can be added again under another name.\`` |
| `addedToLake` | `(lake, field) => \`Added to ${lake} as ${field}. The data lake has to be published before sites get it.\`` |
| `openLake` | `(lake) => \`Open ${lake}\`` |
| `lakeMovedOn` | `This data lake changed while you were adding to it. Try again.` |
| `usedByReason` | `(d, l) => d && l ? \`Used by ${d} document${s(d)} and ${l} data lake${s(l)}\` : l ? \`In ${l} data lake${s(l)}\` : \`Used by ${d} document${s(d)}\`` |
| `inLakesRefusal` | `(names) => names.length === 1 ? \`This copy is in the data lake ${names[0]}. Remove it from that data lake first.\` : \`This copy is in the data lakes ${nameKeys(names)}. Remove it from these data lakes first.\`` |

- [ ] **Step 1: Write the failing tests.**

```ts
// errors.test.ts
it('names lakes by name, apart from documents', () => {
  const docs = 'This document is referenced by other documents; remove those references first.'
  expect(inUseRefusal(['_lakes/checkout-errors'], docs)).toBe('This copy is in the data lake checkout-errors. Remove it from that data lake first.')
  expect(inUseRefusal(['_lakes/a', '_lakes/b'], docs)).toBe('This copy is in the data lakes a, b. Remove it from these data lakes first.')
  expect(inUseRefusal(['pages/home', '_lakes/a'], docs)).toBe(`${docs} pages/home. This copy is in the data lake a. Remove it from that data lake first.`)
  expect(inUseRefusal(['pages/home'], docs)).toBe(`${docs} pages/home.`)   // unchanged
})

// used-by-panel.test.tsx — rewrite 'draws nothing once it knows nothing points at the document'
it('for a copy nothing points at, shows only In data lakes, empty, with Add to data lake', …)  // landing/hero → region 'Used by'; 'In data lakes'; 'Not in any data lake.'; button 'Add to data lake'; no 'In documents'
it('lists each lake holding the copy with its field name, linking to the lake', …)            // seedLakeWorld; /content/common/done → links 'checkout-errors', 'common-buttons' (href '/p/acme/lakes/checkout-errors'), each followed by 'as done'; lakes not in 'In documents'
it('is offered on a text copy', …)                                                            // errors/card-declined (text) → region 'Used by' with 'checkout-errors' 'as cardDeclined'
// keep 'is not offered for a schema or for folder settings'; add '_lakes/' is never an editor (Task 2 redirects)

// delete.test.tsx / rename.test.tsx (seedLakeWorld)
it('refuses to delete a copy a lake holds, naming the lakes', …)   // row menu on common/done: item reason 'In 2 data lakes'; dialog error 'This copy is in the data lakes checkout-errors, common-buttons. Remove it from these data lakes first.'; Delete disabled
it('names the lake when the API refuses the delete', …)            // state lakes seeded after the dialog opened (references answered empty) → 409 → the same sentence
it('refuses to rename a copy a lake holds, naming the lake', …)    // errors/card-declined → banner 'This copy is in the data lake checkout-errors. Remove it from that data lake first.'; no PUT to the new key

// add-to-lake.test.tsx (seedLakeWorld)
it('adds the copy to the chosen lake under a prefilled name, as a draft', …)
  // /content/errors/retry → Add to data lake; select 'Data lake' common-buttons; 'Field name' = 'retry'; Add → GET _lakes/common-buttons fresh, PUT with If-Match its hash and content { done, retry } in that order
  // success text addedToLake('common-buttons', 'retry') and link 'Open common-buttons'
it('prefills past names the lake already holds', …)     // common/done into common-buttons → 'done2' and alreadyInLake(['done'])
it('checks the name against the chosen lake', …)        // type 'done' for common-buttons → fieldNameTaken; Add disabled
it('says when there is no lake to add to', …)           // no lakes → noLakesYet + link 'New data lake' to '/p/acme/lakes'
it('refuses past 1000 fields', …)                       // lake with 1000 fields → tooManyFields, Add disabled
it('says the lake moved on when the conditional save is refused', …)   // PUT 409 conflict → lakeMovedOn, dialog stays open
```

- [ ] **Step 2: Run them to verify they fail.** `PATH=… npx vitest run test/api/errors.test.ts test/editor/used-by-panel.test.tsx test/docs/delete.test.tsx test/docs/rename.test.tsx test/lakes/add-to-lake.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement `inUseRefusal`, `useReferrers` and the panel.** In `group()`, partition `usedBy` into lake uses (key under `_lakes/`, one entry per lake and path) and the rest. The `MAX_PLACES` cap applies to the documents group only. A lake entry is `<Link to={lakePath(slug, lakeNameOf(key)!)} search={{ env: … }}>` followed by `asField(path)`. The groups are `<section aria-labelledby>`, each with an `h3` styled like the panel's own small headings. The Add to data lake button is `variant="outline" size="sm"` at the end of the lake group.

- [ ] **Step 4: Implement `AddToLakeDialog`.** It has a `NativeSelect` over `useLakes` names, and the selected lake's body comes from `useDocument(…, lakeKeyOf(lake), defaultLocale)` → `readLakeBody`. The Field name `Input` is reseeded with `suggestFieldName(copyKey, names)` whenever the lake changes, and checked with `fieldNameProblem`. On submit: `readDocument` the lake fresh, append `{ name, key: copyKey }` (refuse past `MAX_LAKE_FIELDS`), then `usePutDocument` with `ifMatch: fresh.contentHash`, `title`/`order`/`tags` from `fresh`, `message: null`. On success it shows the `Banner tone="success"` with `addedToLake` and the `Open ‹lake›` link, and the footer offers only **Close**. A 409 `conflict` gives `lakeMovedOn`.

- [ ] **Step 5: Run the tests to verify they pass.** The Step 2 command, then the whole dashboard suite alone: `PATH=… npm test -w apps/dashboard`. Expected: PASS.

- [ ] **Step 6: Commit.** `git commit -m "feat: a copy shows the data lakes holding it, joins one, and its refusals name them"`

---

### Task 8: Every state in the browser, the accessibility sweep, and the end-to-end flow

**Files:**
- Modify: `apps/dashboard/e2e/seeders.ts` (`seedLakeProject`)
- Modify: `apps/dashboard/e2e/helpers.ts` (`readLake`, `DeliveredLake`)
- Modify: `apps/dashboard/e2e/component-states.spec.ts`, `apps/dashboard/e2e/a11y.spec.ts`
- Create: `apps/dashboard/e2e/lakes.spec.ts`

**Interfaces:**
- Consumes: `createProject`, `putDocument`, `publishDocuments`, `createDeliveryKey`, `signIn`, `stall`, `serverError`, `pathIs`, `expectFitsWhenNarrow`, `shot`, `settle`, `openRowMenu`, `unique` from `e2e/helpers.ts`; the worker `seed` (owner sign-in only, because the seed is read-only).
- Produces: `seedLakeProject(request: APIRequestContext): Promise<string>`. It creates a project `lakes-<unique>` with locales `['en-US', 'uk-UA', 'de-DE']` and the same world as Task 1's `seedLakeWorld`: `common/done` (en-US `Done`, uk-UA `Готово`, both published), `errors/card-declined` (en-US published), `errors/retry` (en-US draft), and `_lakes/checkout-errors` (title `Checkout errors`, fields `done`, `cardDeclined`, `expired`, `retry`, published, then saved once more so it reads Unpublished changes). It returns the slug. Also `readLake(request, key: DeliveryKey, slug: string, name: string, locale?: string, env = 'prod'): Promise<DeliveredLake>`, which GETs `http://localhost:3000/d/v1/${slug}/${env}/lake/${name}`, has `readDelivery`'s shape, and expects 200. `interface DeliveredLake { name: string; locale: string; fields: Record<string, unknown>; _meta: { version: number; fields: Record<string, { key: string; locale?: string; missing?: true }> } }`.

- [ ] **Step 1: Write the states** in `component-states.spec.ts`, under a `// --- Data lakes ---` heading, each with `expectFitsWhenNarrow`, `shot(page, 'lakes-…')` and `axeIsClean`:
  - `test.describe('the data lakes list')`: `loading` (stall `pathIs(/api/v1/projects/<slug>/envs/prod/documents)` with `{ loading: status 'Loading data lakes' }`), `empty` (`seed.empty`, `No data lakes yet`, one `New data lake`), `error` (serverError on the listing), `populated` (`seedLakeProject`: row `checkout-errors` contains `Unpublished changes`).
  - `test('the new-data-lake dialog, empty and refused')`: open it, shot. Type `checkout-errors`, Create, then the `lakeNameTaken` message under Name, shot.
  - `test.describe('a data lake')`: `loading` (stall the document GET), `error` (500 on the fields route: names drawn, alert in the card), `not found` (`/lakes/nope`), `empty` (a lake created with `{}`), `populated in uk-UA` (`?locale=uk-UA`. Assert the visible marks `uk-UA ✓` and the accessible names `de-DE: inherited from en-US`), `an invalid name, unsaved` (Save described `Fix the field names first`), `conflict` (save from the page after a `putDocument` of the same lake through `page.request`. Assert the banner, then `Compare and resolve` and the comparison), `the history sheet`.
  - `test.describe('adding copies')`: `the picker, with two picks named` (tick two, shot), `no match`, and `loading` (stall the root listing).
  - `test('the publish confirmation, naming the fields delivered empty')`.
  - `test('the delete confirmation for a data lake')`.
  - `test.describe('a copy in data lakes')`: `the Used by card with its lake` (`/content/common/done`), `Add to data lake, filled and added` (both states), `the delete refused, naming the lake` (row menu on `common/done` in the tree).

- [ ] **Step 2: Write the accessibility checks** in `a11y.spec.ts`'s `signed in` describe, each building its project with `seedLakeProject(page.request)` after `signIn`. The checks: `the data lakes list has no WCAG A/AA violations`; `a data lake has no WCAG A/AA violations` (ready: `table 'Fields'`); `the new-data-lake dialog …`; `the Add copies picker with picks …`; `the data lake publish confirmation …`; `Add to data lake …`. Also add one check that `exactly one project section is marked as the current page` on `/p/<slug>/lakes/checkout-errors`.

- [ ] **Step 3: Write the flow** `e2e/lakes.spec.ts`. One test, `an editor builds a data lake from two copies, publishes it, and delivery serves it in Ukrainian`:
  1. Sign in as `seed.owner`, then `createProject` with locales `['en-US', 'uk-UA', 'de-DE']`, then `putDocument` `common/done` (en-US `Done`, uk-UA `Готово`) and `errors/card-declined` (en-US `Card declined`), then `publishDocuments` all three rows.
  2. In the browser: the `Data lakes` tab → `New data lake` → Name `checkout-errors`, Title `Checkout errors` → Create. The URL ends `/lakes/checkout-errors`.
  3. `Add copies` → tick `common/done` and `errors/card-declined` → the names read `done`, `cardDeclined` → `Add 2 copies` → Save → `Publish` → confirm. The status pill reads `Published`.
  4. `createDeliveryKey`, then `readLake(…, 'uk-UA')`: `fields` equals `{ done: 'Готово', cardDeclined: 'Card declined' }` and `Object.keys(fields)` equals `['done', 'cardDeclined']` (§15.1).
  5. `readDelivery(…, 'common/done', 'uk-UA')` still answers `Готово` (§15.3, the copy is still served alone).
  6. Open `common/done` in the editor. `Used by` shows `checkout-errors` `as done`.
  7. From the tree's row menu, Delete on `common/done` is described `In 1 data lake`, and the dialog says `This copy is in the data lake checkout-errors. Remove it from that data lake first.`

- [ ] **Step 4: Typecheck the browser suite.** `cd apps/dashboard && PATH=… npx tsc -p tsconfig.e2e.json --noEmit`. Expected: clean.

- [ ] **Step 5: Run the browser suite, only when the controller says the machine is free.** First `lsof -nP -iTCP:3000 -sTCP:LISTEN -t; lsof -nP -iTCP:5173 -sTCP:LISTEN -t`. Expected: no output. If anything prints, stop and report, and do not kill it. Then `PATH=… npm run e2e -w apps/dashboard -- e2e/lakes.spec.ts e2e/component-states.spec.ts e2e/a11y.spec.ts`. Expected: every test passes in both `wide` (1280) and `narrow` (1024). Then run the whole `npm run e2e -w apps/dashboard` once. Expected: all green.

- [ ] **Step 6: Commit.** `git commit -m "test: data lakes in every state at 1280 and 1024, audited, and end to end through delivery"`

---

### Task 9: Feature status, and the whole gate

**Files:**
- Modify: `docs/feature-status.md` (the "Data lakes" row)

**Interfaces:**
- Consumes: the test files named in Tasks 1–8.
- Produces: nothing new in code.

- [ ] **Step 1: Update the row.** The API plan adds a "Data lakes" row (API implemented, Dashboard designed). If it is missing, add it after the "Components in content" row with the API cell `designed`. Set **Dashboard** to `implemented`. Add to **Evidence**: `apps/dashboard/test/lakes/` (list, new lake, the page, save and conflict, publish warning, Add copies, Add to data lake), `test/lib/lakes.test.ts`, `test/lib/key.test.ts`, `test/api/lakes.test.ts`, `test/editor/used-by-panel.test.tsx`, `test/docs/delete.test.tsx`, `test/docs/rename.test.tsx`; `apps/dashboard/e2e/lakes.spec.ts` (create, add two copies, publish, read through delivery in uk-UA), and every lake screen and dialog at 1280 and 1024 in `e2e/component-states.spec.ts` and `e2e/a11y.spec.ts`. Append to **Remaining**: `no field count on the list (§7); a field added but not yet saved shows its translations only after Save; no site preview of a lake draft; field renames are not tracked`. Run `npm run format` on the file.

- [ ] **Step 2: The gate, one suite at a time.**

```bash
PATH=… npm run lint
cd apps/dashboard && PATH=… npx tsc -p tsconfig.json --noEmit && PATH=… npx tsc -p tsconfig.e2e.json --noEmit
PATH=… npm test -w apps/dashboard
```

Expected: lint clean, both typechecks clean, and the dashboard suite all green (rerun a known flake alone before believing it). The API suite is the API plan's to run. Do not start it while the dashboard suite runs.

- [ ] **Step 3: Contract check.** `git diff --exit-code main -- openapi.json` must show only the API plan's commits (`git log --oneline main..HEAD -- openapi.json apps/dashboard/src/api/schema.d.ts` lists no commit of this plan's).

- [ ] **Step 4: Commit, locally only.** `git add docs/feature-status.md && git commit -m "docs: data lakes in the dashboard are implemented"`. No push and no PR.

---

## Self-review notes

- **Spec coverage.**
  - §8 entry point and routes → Task 3.
  - §8.1 list, New data lake and empty state → Task 3.
  - §8.2 field table, Copy link, missing copy, Value with ↩, Translations with text labels, row menu, locale above the table, How to load → Task 4. Add copies with camelCase prefill and numeric suffix, the excluded folders, already-in shown and re-addable → Task 6. Edits local until Save, conflict → Task 4. Publish with the empty-fields warning → Task 5. History and delete in the header menu → Task 4.
  - §8.3 In data lakes group, Add to data lake with its draft confirmation, and the refusals naming lakes for delete and rename → Task 7.
  - §8.4 states and sweeps at 1280/1024 → Task 8.
  - §5.3 tree and index (plus quick open and the reference picker, as a schema is excluded there) → Task 2.
  - The dashboard's `lib/key.ts` → Task 1.
  - §12 dashboard list → Tasks 3–8. The browser test → Task 8 Step 3.
  - §15.1 and §15.3 as the dashboard proves them → Task 8 Step 3. §11's feature-status row → Task 9.
- **Names used across tasks:** `isLakeKey`, `lakeKeyOf`, `lakeNameOf`, `isCopyKey`, `isValidLakeName` (1 → 2, 3, 4, 7); `readLakeBody`/`writeLakeBody`/`suggestFieldName`/`fieldNameProblem`/`MAX_LAKE_FIELDS`/`LakeEntry` (1 → 4, 6, 7); `unpublishedFields` (1 → 5); `lakePath` (1 → 2, 3, 7); `useLakes`/`LakeSummary` (1 → 3, 7); `useLakeFields`/`LakeField` (1 → 4, 5); `DraftField`/`useLakeDraft` (4 → 5, 6); `PublishDialog` `title`/`notice`/`fallbacks` and `PublishControls` `publishTitle`/`publishNotice`/`publishFallbacks` (5); `inUseRefusal` (7); `seedLakeWorld` (1 → 2–7); `seedLakeProject`/`readLake` (8).
- **Review Focus** lines 1–5 are pinned in Tasks 4, 6, 4, 6 (and 1), and 4.
- **Proportion:** the code blocks are test names and assertions, the one algorithm (`suggestFieldName`) and the copy tables; no component bodies.
