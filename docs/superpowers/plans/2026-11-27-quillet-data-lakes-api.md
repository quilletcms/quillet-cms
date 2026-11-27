# Quillet Data Lakes (API) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The API stores data lakes as documents under the reserved folder `_lakes/`, serves a published lake resolved into one locale at `GET /d/v1/:project/:env/lake/:name` in a bounded number of queries, answers the dashboard's `GET …/lakes/:name/fields`, and emits a `Lakes` interface in the generated types.

**Architecture:** A lake is the document `_lakes/<name>` whose json body maps field names to bare `{ "$ref" }`s. That way versions, publish, `refs[]`/`publishedRefs[]`, `in_use`, webhooks, promotion and import cover lakes without extra code. The write rules are one pure function run from `prepareWrite`, and import staging reuses it. Delivery adds a batched read to `ResolverService` (`resolvePublishedMany`), which feeds every copy through the same `decide` merge the single-document route uses, so a lake costs the same few queries however many fields it holds. The answer is cached under the content key of `_lakes/<name>` (`refs=0`). That keeps the existing purge and referrer walk sound for lakes: a lake is one hop above its copies.

**Tech Stack:** NestJS 12 / Express 5, Mongoose 9, ioredis, zod 4, Jest 30 e2e against Mongo/Redis/MinIO from `docker compose`.

**Spec:** `docs/superpowers/specs/2026-11-27-quillet-data-lakes-design.md` (§5, §6, §7, §10, the API half of §12, §15). The dashboard, SDK and CLI plans are separate. This plan pins the HTTP shapes they consume (Tasks 4 and 6, **Interfaces**).

## Global Constraints

- Branch `feat/data-lakes` (already exists, holds the design). Local commits only: **no push and no pull request** until the whole feature (API, dashboard, SDK, CLI) is finished — a PR triggers the pipeline.
- Commit subjects `feat:` / `test:` / `docs:` / `chore:`; no `Co-Authored-By`, no session link, no AI attribution of any kind.
- Node 26 (`.nvmrc`); API commands may need `PATH="$HOME/.nvm/versions/node/v26.8.2/bin:$PATH"` (installed; `v26.13.0` is also present). Every command below writes it as `N26=…`; run single files with `N26 npm test -w apps/api -- test/<file>` from the repository root, which keeps the script's `NODE_OPTIONS`.
- Only one API Jest run on the machine at a time; a full `npm test -w apps/api` or any `*.e2e-spec.ts` run happens only when the controller has said the suite is free. `docker compose up -d` must be up (Mongo, Redis 6381, MinIO).
- Any route change: add the path to `ROUTES` in `apps/api/test/openapi.spec.ts`, run `npm run openapi` then `npm run api:types`, commit `openapi.json` and `apps/dashboard/src/api/schema.d.ts`.
- Locales in fixtures are region-qualified: `en-US`, `uk-UA`, `de-DE`.
- The spec's fixed values: reserved folder `_lakes`; field name `^[A-Za-z_][A-Za-z0-9_]*$`, max 64; `MAX_LAKE_FIELDS = 1000`; fields-route states `published` / `draft` / `inherited` / `missing`; preview excerpt 120 characters; reserved schema name `lakes`.
- Scratch files only inside a scratch directory the implementer creates; delete only paths you created; never glob the system temp directory.
- Refusal sentences (fixed by this plan, §13 leaves wording to the builder; exported from `apps/api/src/documents/lake-rules.ts` unless noted):
  - `'"_lakes" is a folder; a data lake lives at _lakes/<name>.'` (`key.util.ts`)
  - `BAD_LAKE_KEY = 'A data lake lives directly under _lakes/, one segment deep.'`
  - `LAKE_IS_JSON = 'A data lake is a json document.'`
  - `LAKE_DEFAULT_LOCALE_ONLY = 'A data lake exists only in the default locale.'`
  - `LAKE_HAS_NO_SCHEMA = 'A data lake has no schema.'`
  - `LAKE_IS_OBJECT = 'A data lake is an object of fields.'`
  - `TOO_MANY_LAKE_FIELDS = 'A data lake holds at most 1000 fields.'`
  - `BAD_FIELD_NAME = 'Start with a letter or an underscore, then use letters, numbers and underscores — at most 64 characters.'`
  - `LAKE_FIELD_IS_REFERENCE = 'A field points at one copy: { "$ref": "<key>" } and nothing else.'`
  - `lakeCannotHold(key) = \`"${key}" is not a copy; a data lake cannot hold it.\``
  - `BAD_LAKE_NAME = 'Use lowercase letters, numbers, dots, dashes and underscores, starting with a letter or number.'`
  - `LAKE_ONLY_PUBLISHED = 'A data lake is served as published only.'` (`delivery/inputs.ts`)
  - `COULD_NOT_READ_LAKE = 'Could not read the data lake.'` (`documents/lakes.service.ts`)
- Test fixtures use the design's own lake: `_lakes/checkout-errors` = `{ done → common/done, cardDeclined → errors/card-declined, expired → errors/expired }`, with `common/done` text `Done` / uk-UA `Готово`, `errors/card-declined` text `Card declined` (en-US only), `errors/expired` never created.

## Review Focus

These are inputs the spec implies but no task's tests would otherwise exercise. Each line's test is added to the task that owns the code.

1. **Unpublishing** a copy (not publishing one) must reach every published lake that holds it: the next read has `fields.done: null` and `_meta.fields.done: { key, missing: true }`. → Task 5.
2. Changing the `alt` of an asset inside a `json` copy held by a published lake must change the next lake read, as it changes the copy's own read. → Task 5.
3. Moving the project's default locale while a lake exists must be refused with 409 `in_use` naming `_lakes/<name>`. Otherwise every lake is stranded in a non-default locale, which the loader never reads, and delivery 404s for ever. → Task 2.
4. The same copy under two field names of one lake: both fields are filled, both `_meta.fields` entries name the same key, and the copy is read once. → Task 4.
5. A text copy whose 120th character is in the middle of an emoji: the fields-route `preview` is cut by code point and never ends in a lone surrogate. → Task 6.
6. `GET …/documents/_lakes/_index` in any project locale, where no such document exists, answers **404** and never 422: the CLI's pull asks for it in every locale when its scope is `_lakes/` and treats anything but a 404 as fatal. → Task 1 (add `it('answers 404 for the folder’s own _index, in every locale')` to `describe('writing a data lake')`, asserting 404 for `en-US` and for `uk-UA`).
7. A lake whose stored body differs from the previous version only in the order of its fields is the same content: `contentHash` sorts keys, so no new version is written and delivery's `ETag` does not move. → Task 4 (add `it('does not treat a reordering of fields as a change')`: publish `{a, b}`, read the lake's `ETag`, save and publish `{b, a}`, assert the `ETag` is the same; whether that save wrote a new version is whatever a hash-equal save of any document does today — assert that too, as observed).

---

### Task 1: The reserved folder `_lakes` and its write rules

**Files:**
- Modify: `apps/api/src/documents/key.util.ts` (`LAKES_SEGMENT`, `parseKey`'s reserved-root branch)
- Create: `apps/api/src/documents/lake-key.ts` (mirrors `schemas/schema-key.ts`'s key half; imports only `key.util`)
- Create: `apps/api/src/documents/lake-rules.ts` (constants, messages, the pure shape check and the tolerant reader)
- Modify: `apps/api/src/documents/inputs.ts` (`assertLakeDocument` beside `assertSingletonKey`; `isFolderPrefix`)
- Modify: `apps/api/src/documents/documents.service.ts:306-325` (`prepareWrite` calls `assertLakeDocument` after `assertSingletonKey`)
- Modify: `apps/api/src/documents/folders.service.ts:56-58` (`folderDefaultsApplyTo` is `false` for a lake key; docblock names the third folder)
- Modify: `apps/api/src/schemas/references.ts:213-217` (`refusedReference` refuses a `_lakes/` key with `RESERVED_REFERENCE`, so no document can inline a lake and a lake cannot hold one)
- Test: `apps/api/test/key.util.spec.ts`, `apps/api/test/lake-rules.spec.ts` (new), `apps/api/test/lakes.e2e-spec.ts` (new)

**Interfaces:**
- Produces, `key.util.ts`: `export const LAKES_SEGMENT = '_lakes'`. `parseKey` accepts it only as segment 0 of a longer key, like `_singletons`.
- Produces, `lake-key.ts`: `LAKES_PREFIX = '_lakes/'`; `isLakeKey(key: string): boolean` (prefix only, valid name or not); `lakeNameOf(key: string): string | null` (the one segment after the prefix, `null` for a nested key or `_lakes/_index`); `lakeKeyOf(name: string): string`; `isValidLakeName(name: string): boolean` (no `/`, not `_index`, and `isValidKey(LAKES_PREFIX + name)`).
- Produces, `lake-rules.ts`: `MAX_LAKE_FIELDS = 1000`, `FIELD_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/`, `MAX_FIELD_NAME_LENGTH = 64`, `isFieldName(name: string): boolean`, the messages in Global Constraints. Also:
  - `lakeShapeErrors(body: unknown): Record<string, string> | null`. The keys are paths relative to the body: `''` for the body itself (`LAKE_IS_OBJECT`, `TOO_MANY_LAKE_FIELDS`), otherwise the field name. It checks rules 5–7 of design §5.2: the name is a field name; the value is a bare `isReference`; the key passes `parseKey` (its `InvalidKeyError` message); and the key is not an `_index` (`indexFolderOf(key) !== null`), not `isSchemaKey`, not `isLakeKey` (`lakeCannotHold`).
  - `type LakeField = { name: string; key: string; usable: boolean }`.
  - `readLakeFields(body: unknown): LakeField[]` is the second layer of design §5.2 and never throws. It keeps body order and takes at most `MAX_LAKE_FIELDS` entries. It **drops** an entry with an invalid name or a non-reference value (there is no key to report). It keeps a reference whose key fails rule 7, with `usable: false`.
- Produces, `inputs.ts`: `assertLakeDocument(parsed: ParsedKey, locale: string, project: ProjectDocument, input: { type: string; content?: unknown; schema?: string | null }): void`. It is a no-op unless `isLakeKey` and not `parsed.isIndex`, and refuses in this order:
  - `key`: `BAD_LAKE_KEY`
  - `type`: `LAKE_IS_JSON`
  - `locale`: `LAKE_DEFAULT_LOCALE_ONLY`
  - `schema` (non-null): `LAKE_HAS_NO_SCHEMA`
  - every `lakeShapeErrors` entry, re-keyed with `referenceField(path)` (`content` / `content.<field>`)

  All refusals are a `FieldValidationException(…, COULD_NOT_SAVE)`.

- [ ] **Step 1: Write the failing unit tests.**

In `test/key.util.spec.ts`, next to the `_singletons` table:

```ts
it.each([
  ['_lakes/checkout-errors', true],
  ['_lakes', false],
  ['_lakes/a/b', true],      // the grammar allows it; assertLakeDocument refuses it
  ['_lakes/_index', true],
  ['pages/_lakes', false],
])('the grammar accepts %s: %s', (key, ok) => expect(isValidKey(key)).toBe(ok))
it('names the lakes folder in its refusal', () => {
  expect(() => parseKey('_lakes')).toThrow('"_lakes" is a folder; a data lake lives at _lakes/<name>.')
})
```

In `test/lake-rules.spec.ts`:

```ts
it.each([['done', true], ['_private', true], ['cardDeclined2', true], ['card-declined', false],
  ['2fa', false], ['', false], ['a'.repeat(64), true], ['a'.repeat(65), false]])(
  'isFieldName(%s) is %s', (name, ok) => expect(isFieldName(name)).toBe(ok))
it('accepts the design’s lake, a copy that does not exist yet and a singleton', () => {
  expect(lakeShapeErrors({ done: { $ref: 'common/done' }, gone: { $ref: 'errors/expired' },
    site: { $ref: '_singletons/settings' } })).toBeNull()
})
it('names every bad entry by its field', () => {
  expect(lakeShapeErrors({ 'card-declined': { $ref: 'a' }, done: 'Done', both: { $ref: 'a', x: 1 },
    idx: { $ref: 'docs/_index' }, sch: { $ref: '_schemas/hero' }, lak: { $ref: '_lakes/other' },
    bad: { $ref: 'Not A Key' } })).toEqual({
    'card-declined': BAD_FIELD_NAME, done: LAKE_FIELD_IS_REFERENCE, both: LAKE_FIELD_IS_REFERENCE,
    idx: lakeCannotHold('docs/_index'), sch: lakeCannotHold('_schemas/hero'),
    lak: lakeCannotHold('_lakes/other'), bad: expect.stringContaining('"Not A Key"') })
})
it('refuses a body that is not an object, and the 1001st field', () => {
  expect(lakeShapeErrors(['x'])).toEqual({ '': LAKE_IS_OBJECT })
  const many = Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`f${i}`, { $ref: `c/k${i}` }]))
  expect(lakeShapeErrors(many)).toEqual({ '': TOO_MANY_LAKE_FIELDS })
})
it('reads a stored body tolerantly, in body order', () => {
  expect(readLakeFields({ b: { $ref: 'x/b' }, 'Bad-Name': { $ref: 'x/c' }, text: 'Done',
    a: { $ref: '_schemas/hero' } })).toEqual([
    { name: 'b', key: 'x/b', usable: true }, { name: 'a', key: '_schemas/hero', usable: false }])
  expect(readLakeFields('nope')).toEqual([])
})
```

- [ ] **Step 2: Run them and watch them fail.** `N26 npm test -w apps/api -- test/key.util.spec.ts test/lake-rules.spec.ts`. Expected: FAIL. `_lakes/…` is not a valid key, and `lake-rules` does not exist.

- [ ] **Step 3: Write the failing e2e tests** in `test/lakes.e2e-spec.ts`, `describe('writing a data lake')`. The fixture is one project with `locales: ['en-US', 'uk-UA', 'de-DE']` and `defaultLocale: 'en-US'`, a `docs(…)` client and a `sync(…)` client. `_schemas/hero` is saved and published for the folder-default case.

```ts
it('saves the design’s lake, holding a copy that does not exist yet', async () => {
  await api.put('_lakes/checkout-errors', 'en-US', { type: 'json', title: 'Checkout errors',
    content: { done: { $ref: 'common/done' }, cardDeclined: { $ref: 'errors/card-declined' },
      expired: { $ref: 'errors/expired' } } }).expect(200)
  const listed = await api.list({ prefix: '_lakes/' }).expect(200)
  expect(listed.body.items.map((i: { key: string }) => i.key)).toEqual(['_lakes/checkout-errors'])
})
it.each([
  ['_lakes/a/b', 'en-US', { type: 'json', content: {} }, { key: BAD_LAKE_KEY }],
  ['_lakes/x', 'en-US', { type: 'text', content: 'x' }, { type: LAKE_IS_JSON }],
  ['_lakes/x', 'uk-UA', { type: 'json', content: {} }, { locale: LAKE_DEFAULT_LOCALE_ONLY }],
  ['_lakes/x', 'en-US', { type: 'json', content: {}, schema: 'hero' }, { schema: LAKE_HAS_NO_SCHEMA }],
  ['_lakes/x', 'en-US', { type: 'json', content: { done: 'Done' } }, { 'content.done': LAKE_FIELD_IS_REFERENCE }],
  ['_lakes/x', 'en-US', { type: 'json', content: { 'card-declined': { $ref: 'a/b' } } }, { 'content.card-declined': BAD_FIELD_NAME }],
  ['_lakes/x', 'en-US', { type: 'json', content: { s: { $ref: '_schemas/hero' } } }, { 'content.s': lakeCannotHold('_schemas/hero') }],
])('refuses %s in %s with a 422 naming the field', async (key, locale, body, fields) => {
  const res = await api.put(key, locale, body).expect(422)
  expect(res.body.fields).toEqual(fields)
})
it('refuses the 1001st field and accepts the 1000th', /* bodies built as in lake-rules.spec */)
it('applies the same rules to every entry of a push', async () => {
  const res = await pushing.bulk({ documents: [{ key: '_lakes/x', type: 'json', content: { done: 'Done' } }] }).expect(422)
  expect(res.body.fields).toEqual({ 'documents.0.content.done': LAKE_FIELD_IS_REFERENCE })
})
it('ignores a root defaultSchema: a folder default is inert under _lakes/', async () => {
  await api.put('_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } }).expect(200)
  const saved = await api.put('_lakes/buttons', 'en-US', { type: 'json', content: { ok: { $ref: 'common/done' } } }).expect(200)
  expect(saved.body.effectiveSchema).toBeNull()
})
it('refuses a document that references a lake', async () => {
  const res = await api.put('pages/home', 'en-US', { type: 'json', content: { l: { $ref: '_lakes/checkout-errors' } } }).expect(422)
  expect(res.body.fields).toEqual({ 'content.l': RESERVED_REFERENCE })
})
```

The bulk call uses whichever method name the `SyncClient` helper has for `sync/bulk`. Delete the root `_index` again in that test's cleanup so later tests are unaffected.

- [ ] **Step 4: Run them and watch them fail.** `N26 npm test -w apps/api -- test/lakes.e2e-spec.ts -t "writing a data lake"`, when the suite is free. Expected: FAIL. The 422s carry `key` grammar messages instead.

- [ ] **Step 5: Implement**, following the **Interfaces** block.
  - `parseKey`: extend the reserved-root condition to `LAKES_SEGMENT` with the new sentence.
  - `isFolderPrefix`: also accept `LAKES_PREFIX`. That carries the document listing, the sync scope, promotion scope and the delivery listing.
  - `folderDefaultsApplyTo`: `!isSchemaKey(key) && !isSingletonKey(key) && !isLakeKey(key)`.
  - `refusedReference`: also return `RESERVED_REFERENCE` for `isLakeKey(key)`.

  Nothing in `writeInSession` changes. The `schema` refusal is pure, so it lives in `prepareWrite`.

- [ ] **Step 6: Run Steps 2 and 4 again.** Expected: PASS. Also run `test/folders.spec.ts test/references.spec.ts test/schema-key.spec.ts` to be sure nothing else moved. Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/documents/{key.util,lake-key,lake-rules,inputs,documents.service,folders.service}.ts apps/api/src/schemas/references.ts apps/api/test/{key.util,lake-rules}.spec.ts apps/api/test/lakes.e2e-spec.ts
git commit -m "feat: _lakes is a reserved folder, and a lake is refused unless it is a map of field names to copies"
```

---

### Task 2: Where a lake is not, and the default-locale move

These are the exclusions of design §5.3, plus the one place outside §5 that would strand a lake. Every other place that special-cases `_schemas/` or `_singletons/` was looked at and is left alone on purpose:
- `documents/views.ts` (`isIndexOrSchemaKey`, `singletonNameOf`): a lake carries no schema anyway.
- `documents/derived-fields.ts`: a lake derives `refs` like any json document, and must.
- `documents/publishing.service.ts` and `schemas/schemas.service.ts`, `schema-validation.service.ts`: schema publishing and reading only.
- `documents/documents.service.ts` `assertSchemaBindable` / `assertUnderSingletons`: the lake refusal is already in `prepareWrite`.
- `import/import-commit.service.ts` `inWriteOrder`: a lake ranks with the default locale, which is right.
- `promotion/*`: handled in Task 8.

**Files:**
- Modify: `apps/api/src/delivery/inputs.ts:372-386` (`parseDeliveryKey`: a lake key is the same 404 as a schema)
- Modify: `apps/api/src/delivery/delivery-query.service.ts:83-87` (the listing drops lake keys, so `_lakes/` is neither an item nor a folder)
- Modify: `apps/api/src/search/search-index.service.ts:59-61` (`isIndexable` refuses a lake key)
- Modify: `apps/api/src/documents/work-queue.service.ts:41,173` (a `LAKE_DOCUMENT` regex beside `SCHEMA_DOCUMENT`, in the same `$and`)
- Modify: `apps/api/src/documents/translations.service.ts:115,370` (`translations` and `review` answer `NotFoundException(NO_SUCH_DOCUMENT)` for a lake key)
- Modify: `apps/api/src/projects/binding-move.ts:80-123` (a live `_lakes/` row is a binding read from the default locale, exactly as a `_schemas/` row is)
- Modify: route descriptions, one clause each: `delivery.controller.ts` `delivery.list` ("…while `_schemas/` and `_lakes/` never appear"), `documents.controller.ts` `documents.workQueue` and `documents.translations`
- Test: `apps/api/test/lakes.e2e-spec.ts`, `apps/api/test/search-index.spec.ts`

**Interfaces:**
- Consumes: `isLakeKey`, `LAKES_PREFIX` (Task 1).
- Produces: no new names. Behaviour only.

- [ ] **Step 1: Write the failing tests.** In `test/search-index.spec.ts`, extend `writes nothing for an _index or a schema key` with `await publish('_lakes/buttons', { ok: { $ref: 'common/done' } }, { type: 'json' })` and `indexDocument(…, '_lakes/buttons', 'en-US')`, still expecting 0 entries. In `test/lakes.e2e-spec.ts`, `describe('where a lake is not')`, with the design's lake and `common/done` both published and a delivery key for `prod`:

```ts
it('is never served as content, and never listed', async () => {
  await published.content('_lakes/checkout-errors').expect(404)
  const all = await published.list({ depth: 10 }).expect(200)
  expect(JSON.stringify(all.body)).not.toContain('_lakes')
  const under = await published.list({ prefix: '_lakes/' }).expect(200)
  expect(under.body.items).toEqual([])
})
it('is not unfinished work, and has no translations', async () => {
  const queue = await workQueue('missing')            // GET …/work-queue?view=missing, as work-queue.e2e-spec does
  expect(queue.body.items.map((i: { key: string }) => i.key)).not.toContain('_lakes/checkout-errors')
  await translations('_lakes/checkout-errors').expect(404)   // GET …/translations/_lakes/checkout-errors
})
it('refuses to move the default locale while a lake exists, naming it', async () => {   // Review Focus 3
  const res = await patchProject({ defaultLocale: 'uk-UA' }).expect(409)
  expect(res.body.error).toBe('in_use')
  expect(res.body.usedBy).toContainEqual(expect.objectContaining({ key: '_lakes/checkout-errors' }))
})
```

Use a fresh project for the default-locale test. It holds only `common/done` and the lake, so the lake is the only binding.

- [ ] **Step 2: Run them and watch them fail.** `N26 npm test -w apps/api -- test/search-index.spec.ts test/lakes.e2e-spec.ts -t "where a lake is not|an _index or a schema key"`. Expected: FAIL. The content read answers 200, the listing shows `_lakes/`, and the patch answers 200.

- [ ] **Step 3: Implement** the edits in **Files**. In `bindingsMovedBy`:
  - add `{ key: new RegExp(\`^${LAKES_PREFIX}\`) }` to the `$or`;
  - in `bindingOf`, answer `live ? row.key : null` for a lake row, as for a schema row.

  Leave the refusal sentence (`defaultLocaleMoveMessage`) as it is.

- [ ] **Step 4: Run Step 2's command again**, plus `test/work-queue.e2e-spec.ts test/translations.e2e-spec.ts test/delivery.e2e-spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: a data lake is not content: no delivery read, listing, search entry, work item or translation status"` (add the files in **Files**).

---

### Task 3: A bounded batch read in the resolver

**Files:**
- Modify: `apps/api/src/documents/resolver.service.ts` (inject `DocumentVersion`; add `resolvePublishedMany`; extract the JSON branch of `inlineAssets` into `inlineAssetPointers`)
- Create: `apps/api/test/helpers/queries.ts`
- Test: `apps/api/test/resolver.spec.ts`

**Interfaces:**
- Produces: `ResolverService.resolvePublishedMany(ctx: ResolveContext, keys: readonly string[], locale: string): Promise<Map<string, ResolvedDocument | null>>`.
  - The answer for each distinct key equals `resolve(ctx, key, locale, null, 0, 'published')` for a body with no `$asset`: the same `decide`, the same `deepMergeWithFallbacks` with the same shared paths, the same `_meta` (`refs: []`, `assets: []`, the same `contentHash`). Assets are left for the caller.
  - The queries are fixed:
    1. one `documents.find` (`key ∈ keys`, `locale ∈ {locale, default}`, `deletedAt: null`; `type`, `schemaName`, `boundSchema`, `publishedVersionId`);
    2. one `versions.find` by those `publishedVersionId`s;
    3. at most one `folders.effectiveSettingsFor` for the json keys with both locales whose rows name no schema;
    4. one `schemas.sharedPaths(…, 'published', { cache })` per distinct effective component.
  - The key binding passed to the shared-path rule is the default-locale row's `{ schemaName, boundSchema }`, as `read` passes `fallback`'s.
- Produces: `ResolverService.inlineAssetPointers(ctx: ResolveContext, content: unknown): Promise<{ content: unknown; assets: ResolvedAssetReference[]; truncated: boolean }>`. It is the existing JSON-branch body of `inlineAssets` (clone, one `assets.byIds`, `MAX_INLINED_ASSETS`, `urlFor`). `inlineAssets` now calls it and recomputes the hash as before.
- Produces, `test/helpers/queries.ts`: `countQueries(app: INestApplication, run: () => Promise<unknown>): Promise<number>`. It counts Mongo operations while `run` is pending, through `app.get<Connection>(getConnectionToken()).set('debug', (collection, method) => …)`, and resets the connection's `debug` to `false` in a `finally`.

- [ ] **Step 1: Write the failing tests** in `test/resolver.spec.ts`, `describe('resolving many keys at once')`. Reuse the file's `fixture()` and `live()`:
  - `landing/hero` (json, en-US and de-DE, partial);
  - `landing/de-only` (de-DE only);
  - `docs/intro` (md, en-US only);
  - `docs/mixed` (text in en-US, md in de-DE);
  - `components/shared` bound to a published component whose `sku` is `x-quillet.translatable: false`, in both locales;
  - `nothing/here` (never written).

```ts
it('answers each key exactly as resolve() does at refs=0', async () => {
  const keys = ['landing/hero', 'landing/de-only', 'docs/intro', 'docs/mixed', 'components/shared', 'nothing/here']
  for (const locale of ['en-US', 'de-DE']) {
    const many = await resolver.resolvePublishedMany(fx.ctx, keys, locale)
    for (const key of keys) {
      expect(many.get(key) ?? null).toEqual(await resolver.resolve(fx.ctx, key, locale, null, 0, 'published'))
    }
  }
})
it('asks Mongo the same number of times for 2 keys as for 50', async () => {
  // 50 published text copies `bulk/k0…k49` seeded through sync/bulk + one publish
  const two = await countQueries(app, () => resolver.resolvePublishedMany(fx.ctx, ['bulk/k0', 'bulk/k1'], 'de-DE'))
  const fifty = await countQueries(app, () => resolver.resolvePublishedMany(fx.ctx, fiftyKeys, 'de-DE'))
  expect(fifty).toBe(two)
  expect(two).toBeLessThanOrEqual(4)
})
it('reads a draft never', async () => {
  await fx.api.put('docs/intro', 'en-US', { type: 'md', content: '# Draft' }).expect(200)
  const many = await resolver.resolvePublishedMany(fx.ctx, ['docs/intro'], 'en-US')
  expect(many.get('docs/intro')?.content).not.toBe('# Draft')
})
```

The existing asset-inlining suites cover the `inlineAssetPointers` extraction unchanged: `test/assets-delivery.e2e-spec.ts` and `assets-private.e2e-spec.ts`.

- [ ] **Step 2: Run them and watch them fail.** `N26 npm test -w apps/api -- test/resolver.spec.ts -t "many keys"`. Expected: FAIL with `resolvePublishedMany is not a function`.

- [ ] **Step 3: Implement** both methods in `resolver.service.ts`. `candidateOf` and `decide` are reused as they are. Build `RowFacts` from the one row read instead of `rowsOf`, so the batch does not pay a third query. Duplicate keys in the input are read once.

- [ ] **Step 4: Run** `test/resolver.spec.ts test/assets-delivery.e2e-spec.ts test/assets-private.e2e-spec.ts test/delivery.e2e-spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: resolve many published keys in one locale from a fixed number of queries"`

---

### Task 4: `GET /d/v1/:project/:env/lake/:name`

**Files:**
- Create: `apps/api/src/delivery/lake-delivery.service.ts` (`LakeDeliveryService`, registered in `delivery.module.ts`)
- Modify: `apps/api/src/delivery/delivery.controller.ts` (handler `lake`, `@Get('lake/:name')`, same guards, `ApiRoute` id `delivery.lake`, `CACHE_HEADERS` and the 304 block copied from `content`)
- Modify: `apps/api/src/delivery/inputs.ts` (`lakeQuerySchema`, `parseLakeQuery`, `parseLakeName`, `LAKE_ONLY_PUBLISHED`)
- Modify: `apps/api/src/delivery/delivery-cache.service.ts` (`lakeKey`)
- Modify: `apps/api/src/delivery/views.ts`, `views.schema.ts`; `apps/api/src/openapi/components.ts` (`ResolvedLake`, `ResolvedLakeMeta`, `LakeFieldMeta`); `apps/api/src/openapi/parameters.ts` (`lake`)
- Modify: `apps/api/test/helpers/factory.ts` (`DeliveryClient.lake`)
- Modify: `apps/api/test/openapi.spec.ts` (`ROUTES` gains `'/d/v1/{project}/{env}/lake/{name}'` between `content/{key}` and `list`; the 304 count goes 6 → 7, delivery 4 → 5), `apps/api/test/views.e2e-spec.ts`
- Generated: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`
- Test: `apps/api/test/lake-delivery.e2e-spec.ts` (new)

**Interfaces:**
- Consumes: `readLakeFields`, `lakeKeyOf`, `isValidLakeName` (Task 1); `resolvePublishedMany`, `inlineAssetPointers` (Task 3); `PublishingService.versionAtByKey`.
- Produces: the HTTP shape the SDK and the dashboard consume. `GET /d/v1/{project}/{env}/lake/{name}?locale=` answers 200 `ResolvedLake`, with a weak `ETag`, `Cache-Control` and `Vary` as on `content`, and 304 on a matching `If-None-Match`:

```ts
// apps/api/src/delivery/views.ts
export type LakeFieldMeta =
  | { key: string; locale: string; version: number; fallbacks: string[] }  // fallbacks: `_meta.fallbacks`' encoding — [] or dotted paths, ['*'] for a whole-copy fallback
  | { key: string; missing: true }
export type ResolvedLake = {
  name: string
  locale: string                       // the locale asked for, after defaulting
  fields: Record<string, unknown>      // field → content of content/<key>?locale=&refs=0, or null; body order
  _meta: {
    version: number                    // the lake's published version
    publishedAt: string                // ISO 8601
    contentHash: string                // contentHash({ name, locale, fields }) after asset inlining
    fields: Record<string, LakeFieldMeta>
    assets: ResolvedAssetReference[]   // paths relative to `fields`: `hero.image`
    assetsTruncated?: true
  }
}
```

  `LakeFieldMeta.locale` is the copy's `_meta.resolvedLocale`. The name `locale` is the design's.
- Errors: an invalid name, an unknown name, or a lake with no published version answers 404 `NOT_FOUND`. A `locale` the project lacks answers 422 on `locale`. `preview` or `at` (non-empty) answers 422 `{ [name]: LAKE_ONLY_PUBLISHED }` under `COULD_NOT_READ`, before anything is parsed, as `parseSearchQuery` does.
- Produces: `parseLakeName(raw: string): string` (404 unless `isValidLakeName`); `parseLakeQuery(project: ProjectDocument, raw: unknown): { locale: string }`; `DeliveryCacheService.lakeKey(projectId, envId, name, locale, signPrivateAssets): string`, which equals `this.contentKey(projectId, envId, lakeKeyOf(name), locale, 0, signPrivateAssets)`. Task 5 relies on that equality.
- Produces: `LakeDeliveryService.read(ctx: ResolveContext, name: string, locale: string): Promise<ResolvedLake | null>`. Steps:
  1. The lake's published version at the default locale, or `null`.
  2. `readLakeFields`.
  3. `resolvePublishedMany` over the distinct usable keys.
  4. Assemble `fields` and `_meta.fields`: an unusable key or a `null` resolution is `null` with `{ key, missing: true }`.
  5. `inlineAssetPointers` over `fields`.
  6. The hash.

  Markdown copies are served as their string, and their asset URLs are not reported (design §6.2 names `{ "$asset" }` in json only).
- Produces, test helper: `DeliveryClient.lake(name: string, params?: { locale?: string; preview?: string; at?: string }): request.Test`.

- [ ] **Step 1: Write the failing tests** in `test/lake-delivery.e2e-spec.ts`. The fixture has locales `en-US`, `uk-UA`, `de-DE` and a delivery key for `prod`. It holds:
  - the design's lake, published;
  - `common/done`: en-US `Done` and uk-UA `Готово`, both published;
  - `errors/card-declined`: en-US `Card declined`, published;
  - `errors/expired`: never created;
  - `copy/hero`: json, en-US `{ title: 'Hello', sub: 'Small' }` and uk-UA `{ title: 'Привіт' }`, both published, held by a second lake `_lakes/landing` as `{ hero, again: copy/hero }`.

```ts
it('answers the design’s example in uk-UA', async () => {
  const res = await d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
  expect(res.body).toMatchObject({ name: 'checkout-errors', locale: 'uk-UA',
    fields: { done: 'Готово', cardDeclined: 'Card declined', expired: null } })
  expect(Object.keys(res.body.fields)).toEqual(['done', 'cardDeclined', 'expired'])
  expect(res.body._meta.fields).toEqual({
    done: { key: 'common/done', locale: 'uk-UA', version: 1, fallbacks: [] },
    cardDeclined: { key: 'errors/card-declined', locale: 'en-US', version: 1, fallbacks: ['*'] },
    expired: { key: 'errors/expired', missing: true } })
  expect(res.body._meta).toMatchObject({ version: 1, assets: [] })
})
it('defaults to the project’s default locale', /* fields.done === 'Done', locale 'en-US' */)
it('merges a json copy field by field, and fills two fields from one copy', async () => {   // Review Focus 4
  const res = await d.lake('landing', { locale: 'uk-UA' }).expect(200)
  expect(res.body.fields.hero).toEqual({ title: 'Привіт', sub: 'Small' })
  expect(res.body.fields.again).toEqual(res.body.fields.hero)
  expect(res.body._meta.fields.hero).toEqual({ key: 'copy/hero', locale: 'uk-UA', version: 1, fallbacks: ['sub'] })
  expect(res.body._meta.fields.again.key).toBe('copy/hero')
})
it('equals content/<key>?refs=0 for every field', /* for each field: d.content(key, { locale: 'uk-UA', refs: 0 }).body.content toEqual fields[name] */)
it('serves the published lake and published copies only, never a draft', async () => {
  await api.put('common/done', 'uk-UA', { type: 'text', content: 'Чернетка' }).expect(200)
  await api.put('_lakes/checkout-errors', 'en-US', { type: 'json', content: { done: { $ref: 'common/done' } } }).expect(200)
  const res = await d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
  expect(res.body.fields).toMatchObject({ done: 'Готово', cardDeclined: 'Card declined' })
})
it('answers 404 for an unknown, an unpublished and a malformed name', async () => {
  await d.lake('nope').expect(404)
  await api.put('_lakes/draft-only', 'en-US', { type: 'json', content: {} }).expect(200)
  await d.lake('draft-only').expect(404)
  for (const bad of ['Bad_Name', '_index', '.hidden']) await d.lake(bad).expect(404)
})
it('refuses preview and at with a 422, and a locale the project lacks', async () => {
  expect((await d.lake('checkout-errors', { preview: 'x' }).expect(422)).body.fields).toEqual({ preview: LAKE_ONLY_PUBLISHED })
  expect((await d.lake('checkout-errors', { at: '2026-01-01T00:00:00Z' }).expect(422)).body.fields).toEqual({ at: LAKE_ONLY_PUBLISHED })
  await d.lake('checkout-errors', { locale: 'fr-FR' }).expect(422)
})
it('tags the answer and answers 304 to a match', /* as delivery.e2e-spec "returns a stable ETag…": W/"…", 304 with ETag, Cache-Control, Vary: Authorization */)
it('serves a stored lake that breaks the rules with the bad entries left out, not a 500', async () => {
  // seedDocument _lakes/broken = { ok: {$ref:'common/done'}, 'Bad-Name': {$ref:'common/done'}, text: 'Done', reserved: {$ref:'_schemas/hero'} },
  // then documents.updateOne({ _id }, { publishedVersionId: versionId })
  const res = await d.lake('broken').expect(200)
  expect(res.body.fields).toEqual({ ok: 'Done', reserved: null })
  expect(res.body._meta.fields.reserved).toEqual({ key: '_schemas/hero', missing: true })
})
it('signs a private asset only for a key holding assets:private, cached apart', async () => {
  // copy/media json { image: { $asset: <private id> } } in a published lake `media`; set up the asset as assets-private.e2e-spec does
  // unscoped key → fields.media.image.url === null; scoped key → signed url; read each twice (second from cache), same answers
  // _meta.assets toEqual [{ path: 'media.image', id }]
})
```

In `test/views.e2e-spec.ts`, read one published lake through the file's `published` client and run `expectMatches(resolvedLakeSchema, res.body)`.

- [ ] **Step 2: Run them and watch them fail.** `N26 npm test -w apps/api -- test/lake-delivery.e2e-spec.ts`. Expected: FAIL, 404 on every read (no route).

- [ ] **Step 3: Implement** to the **Interfaces** block.
  - Handler order: `parseLakeQuery` → `parseLakeName` → `this.cache.remember(ctx.envId, this.cache.lakeKey(…), produce)`, where `produce` is `lakes.read(…)` cloned with `structuredClone`, as `content` does. Then a `null` answer is a 404, then `withCacheHeaders(req, res, lake._meta.contentHash, 'live')`.
  - The zod schemas are `strictObject`s in the style of `resolvedReferenceSchema`. `LakeFieldMeta` is one object with `locale`, `version`, `fallbacks` and `missing` optional, and a `.meta` description saying which pairs occur. Register them in `components.ts`.
  - The path parameter `lake` has wire name `name` and the description "A data lake’s name — the segment after `_lakes/`, never the whole key."
  - The route description states: the shape; field order; `null` for unpublished or missing; no draft; `preview`/`at` refused; refs not followed; the 1000-field bound.

- [ ] **Step 4: Run** `test/lake-delivery.e2e-spec.ts test/views.e2e-spec.ts`, then `npm run openapi && npm run api:types` and `test/openapi.spec.ts`. Expected: PASS, and the regenerated files are the only new diff.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/delivery apps/api/src/openapi apps/api/test/{lake-delivery,views}.e2e-spec.ts apps/api/test/openapi.spec.ts apps/api/test/helpers/factory.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat: GET /d/v1/:project/:env/lake/:name serves a published data lake resolved into one locale"
```

---

### Task 5: The cache invariant and the 1000-field bound

The mechanism is already chosen (design §6.4, §13): `lakeKey` is the `refs=0` content key of `_lakes/<name>`. A copy's publish or unpublish reaches the lake through `invalidateReferrers` (the lake's `publishedRefs` hold the copy; hop 1 of `REFERRER_HOPS`). The lake's own publish reaches it through `invalidate`. An asset change reaches it through `invalidateAssetReferrers`, and a locale change through `invalidateProject`. This task proves each of those, and proves the bound, before anything else depends on them.

**Files:**
- Test: `apps/api/test/lake-delivery.e2e-spec.ts`, `apps/api/test/delivery-cache.spec.ts`
- Modify only if a test fails: `apps/api/src/delivery/delivery-cache.service.ts`

**Interfaces:**
- Consumes: `DeliveryCacheService.lakeKey` (Task 4), `countQueries` (Task 3).

- [ ] **Step 1: Write the tests.** In `test/delivery-cache.spec.ts`:

```ts
it('keys a lake as the refs=0 content entry of its document', () => {
  expect(cache.lakeKey('p1', 'e1', 'checkout-errors', 'uk-UA', false)).toBe('c:p1:e1:_lakes/checkout-errors:uk-UA:0:0')
})
```

In `test/lake-delivery.e2e-spec.ts`, `describe('caching')`. Each test reads the lake once first so the answer is in Redis.

```ts
it('changes when a copy in it is published, with no action on the lake', async () => {
  await live('common/done', 'uk-UA', 'Гаразд')
  expect((await d.lake('checkout-errors', { locale: 'uk-UA' })).body.fields.done).toBe('Гаразд')
})
it('changes when a copy in it is unpublished', async () => {          // Review Focus 1
  await api.unpublish([{ key: 'errors/card-declined' }]).expect(200)
  const res = await d.lake('checkout-errors', { locale: 'uk-UA' }).expect(200)
  expect(res.body.fields.cardDeclined).toBeNull()
  expect(res.body._meta.fields.cardDeclined).toEqual({ key: 'errors/card-declined', missing: true })
})
it('changes when the lake itself is published again', /* add `extra → common/done`, publish the lake: fields.extra === 'Готово', _meta.version 2, ETag moved */)
it('changes when a copy that did not exist is created and published', /* errors/expired published 'Expired' → fields.expired === 'Expired' */)
it('changes when an asset inside a json copy is described differently', async () => {   // Review Focus 2
  // the `media` lake of Task 4; PATCH the asset's alt as assets.e2e-spec does
  expect((await d.lake('media')).body.fields.media.image.alt).toBe('<new alt>')
})
it('answers a 1000-field lake from as many queries as a 2-field one, and refuses a 1001st', async () => {
  // 1000 text copies bulk/k0…k999: two sync/bulk pushes of 500, five publishes of 200
  // _lakes/big = { f0 → bulk/k0, …, f999 → bulk/k999 } published; _lakes/small = { f0, f1 } published
  await d.lake('checkout-errors')                     // warm the key guard
  const small = await countQueries(app, () => d.lake('small', { locale: 'uk-UA' }).expect(200))
  const big = await countQueries(app, () => d.lake('big', { locale: 'uk-UA' }).expect(200))
  expect(big).toBe(small)
  const res = await d.lake('big', { locale: 'uk-UA' }).expect(200)
  expect(Object.keys(res.body.fields)).toHaveLength(1000)
  // one more field: api.put('_lakes/big', …1001 entries) → 422 { content: TOO_MANY_LAKE_FIELDS }
}, 180_000)
```

- [ ] **Step 2: Run them.** `N26 npm test -w apps/api -- test/delivery-cache.spec.ts test/lake-delivery.e2e-spec.ts -t "caching|lake as the refs=0"`. Expected: PASS. If one fails, fix it in `delivery-cache.service.ts`; the invariant is the requirement, not the mechanism. Re-run until PASS.

- [ ] **Step 3: Commit** — `git commit -m "test: a published copy, an unpublished copy, the lake itself and an asset each retire a cached lake; 1000 fields cost what 2 do"`

---

### Task 6: `GET /api/v1/projects/:project/envs/:env/lakes/:name/fields`

**Files:**
- Create: `apps/api/src/documents/lakes.service.ts` (`LakesService`), `apps/api/src/documents/lakes.controller.ts` (`LakesController`, `@Controller('api/v1/projects/:project/envs/:env')`, the guards and `@ApiResource('documents')` of `DocumentsController`); register both in `documents.module.ts`
- Modify: `apps/api/src/schemas/preview.ts` (extract `excerptOf(text: string): string | null`, trim and cut to `PREVIEW_LIMIT` code points; `previewOf` calls it)
- Modify: `apps/api/src/documents/views.ts`, `views.schema.ts`; `apps/api/src/openapi/components.ts` (`LakeFieldsView`, `LakeFieldView`, `LakeFieldLocale`)
- Modify: `apps/api/test/helpers/factory.ts` (`DocumentsClient.lakeFields`), `apps/api/test/openapi.spec.ts` (`'/api/v1/projects/{project}/envs/{env}/lakes/{name}/fields'` after `documents/{key}`), `apps/api/test/views.e2e-spec.ts`
- Generated: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`
- Test: `apps/api/test/lakes.e2e-spec.ts`, `apps/api/test/preview.spec.ts`

**Interfaces:**
- Consumes: `readLakeFields`, `isValidLakeName`, `lakeKeyOf` (Task 1); `TranslationsService.rowsFor`, `versionsFor`.
- Produces: the HTTP shape the dashboard consumes. `GET /api/v1/projects/{project}/envs/{env}/lakes/{name}/fields`, `@RequireRole('viewer')`, `@RequireScope('content:read')`, `connectedApp: true`, session or key auth, id `documents.lakeFields`:

```ts
// apps/api/src/documents/views.ts
export type LakeFieldState = 'published' | 'draft' | 'inherited' | 'missing'
export type LakeFieldLocale = { state: LakeFieldState; preview?: string }   // preview absent for json, and wherever delivery would answer null
export type LakeFieldView = {
  name: string; key: string; exists: boolean
  type: 'json' | 'md' | 'text' | null; title: string | null
  locales: Record<string, LakeFieldLocale>          // every project locale when exists; {} when not
}
export type LakeFieldsView = { name: string; version: number; publishedVersion: number | null; fields: LakeFieldView[] }  // the lake's CURRENT version; fields in body order
```

  The state per locale `L`, with default `D`:
  - `published` if `L`'s row has a published version;
  - else `draft` if `L` has a row;
  - else `inherited` if `L ≠ D` and `D`'s row is published;
  - else `missing`.

  `preview` is `excerptOf` of the string delivery would serve in `L`: `L`'s published body for `published`, `D`'s published body for `draft`/`inherited` when `D` is published. It is absent for a `json` copy and for `missing`.

  `exists` means any live row. `type`/`title` come from `D`'s row, otherwise the first row. An unusable key (Task 1's `usable: false`) gives `exists: false`.
- Errors: a name failing `isValidLakeName` answers 422 `{ name: BAD_LAKE_NAME }` under `COULD_NOT_READ_LAKE`. No live `_lakes/<name>` row at the default locale answers 404 `NO_SUCH_DOCUMENT`.
- Produces: `LakesService.fields(ctx: ContentContext, name: string): Promise<LakeFieldsView>`. The queries are fixed: the lake row, its two versions (one `find`), `rowsFor`, `versionsFor`.
- Produces, test helper: `DocumentsClient.lakeFields(name: string): request.Test`.

- [ ] **Step 1: Write the failing tests.** In `test/preview.spec.ts`:

```ts
it('cuts an excerpt by code point', () => {                    // Review Focus 5
  const text = 'a'.repeat(119) + '😀' + 'tail'
  expect(excerptOf(text)).toBe('a'.repeat(119) + '😀')
  expect(excerptOf('   ')).toBeNull()
})
```

In `test/lakes.e2e-spec.ts`, `describe('the fields route')`. It uses the Task 4 fixture, plus `errors/expired` saved in en-US as a draft only, plus a 150-character text copy `long/one` in the lake.

```ts
it('answers each field’s four states, per project locale', async () => {
  const res = await api.lakeFields('checkout-errors').expect(200)
  expect(res.body).toMatchObject({ name: 'checkout-errors', version: 1, publishedVersion: 1 })
  const [done, card, expired] = res.body.fields
  expect(done).toEqual({ name: 'done', key: 'common/done', exists: true, type: 'text', title: null, locales: {
    'en-US': { state: 'published', preview: 'Done' }, 'uk-UA': { state: 'published', preview: 'Готово' },
    'de-DE': { state: 'inherited', preview: 'Done' } } })
  expect(card.locales['uk-UA']).toEqual({ state: 'inherited', preview: 'Card declined' })
  expect(expired.locales).toEqual({ 'en-US': { state: 'draft' }, 'uk-UA': { state: 'missing' }, 'de-DE': { state: 'missing' } })
})
it('says draft for a translation saved but not published, previewing what delivery serves', async () => {
  await api.put('errors/card-declined', 'uk-UA', { type: 'text', content: 'Картку відхилено' }).expect(200)
  const card = (await api.lakeFields('checkout-errors').expect(200)).body.fields[1]
  expect(card.locales['uk-UA']).toEqual({ state: 'draft', preview: 'Card declined' })
})
it('reads the draft head of the lake, and marks a copy that does not exist', async () => {
  await api.put('_lakes/checkout-errors', 'en-US', { type: 'json', content: { gone: { $ref: 'no/such' } } }).expect(200)
  const res = await api.lakeFields('checkout-errors').expect(200)
  expect(res.body).toMatchObject({ version: 2, publishedVersion: 1 })
  expect(res.body.fields).toEqual([{ name: 'gone', key: 'no/such', exists: false, type: null, title: null, locales: {} }])
})
it('omits the preview of a json copy and cuts a long one to 120', /* landing lake: hero locales have no preview; long/one preview length 120 */)
it('answers 404 for an unknown lake and 422 for a bad name', async () => {
  await api.lakeFields('nope').expect(404)
  expect((await api.lakeFields('Bad_Name').expect(422)).body.fields).toEqual({ name: BAD_LAKE_NAME })
})
it('is readable by a viewer and a cli key, and by no delivery key', /* as types.e2e-spec "lets a CLI key read the types…" */)
```

In `test/views.e2e-spec.ts`, run `expectMatches(lakeFieldsViewSchema, …)` on one answer.

- [ ] **Step 2: Run them and watch them fail.** `N26 npm test -w apps/api -- test/preview.spec.ts test/lakes.e2e-spec.ts -t "fields route|code point"`. Expected: FAIL, 404 and a missing export.

- [ ] **Step 3: Implement** to the **Interfaces** block. The route description says it reads the current version, gives the state table in one sentence each, and that `preview` is cut at 120 characters.

- [ ] **Step 4: Run Step 2's command again**, plus `test/views.e2e-spec.ts`, `npm run openapi && npm run api:types`, and `test/openapi.spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: GET …/lakes/:name/fields reports each field’s copy and its state in every locale"` (add the files in **Files** and the two generated files).

---

### Task 7: `Lakes` in the generated types

**Files:**
- Modify: `apps/api/src/schemas/schema-key.ts` (`RESERVED_SCHEMA_NAMES` gains `'lakes'`; the docblock names the `Lakes` map)
- Modify: `apps/api/src/schemas/types.generator.ts` (`LakeTypeInput`; `generateTypes` third parameter; `Lakes` emitted after `Schemas`; `'Lakes'` in the `taken` set)
- Modify: `apps/api/src/documents/lakes.service.ts` (`typeInputs`)
- Modify: `apps/api/src/schemas/types.controller.ts` (`read` folds lakes into the file and the ETag; the description gains one sentence on `Lakes`); move its registration from `schemas.module.ts` to `documents.module.ts` `controllers`, the precedent `SchemasController` already sets (`SchemasModule` cannot import `DocumentsModule`). Update the `schemas.module.ts` docblock that explains where `TypesController` lives.
- Modify: `apps/api/test/fixtures/component-types.d.ts` (golden file gains `\n\nexport interface Lakes {}`)
- Test: `apps/api/test/types.spec.ts`, `apps/api/test/types.e2e-spec.ts`

**Interfaces:**
- Produces: `export type LakeTypeInput = { name: string; fields: { name: string; type: DocumentType | null; schema: string | null }[] }`. Then `generateTypes(schemas: readonly SchemaBody[], origin: TypesOrigin, lakes: readonly LakeTypeInput[] = []): Promise<string>`.
- The emitted block always follows `Schemas`, lakes in name order and fields in body order:

```ts
export interface Lakes {
  'checkout-errors': {
    done: string | null              // text or md
    hero: Schemas['hero'] | null     // json bound to a component present in this file
    raw: unknown | null              // json, unbound or bound to a component not in this file
    expired: null                    // no live row
  }
}
```

  It is `export interface Lakes {}` when there are none. When a schema's type name is `Lakes` (an environment that held a `lakes` component before this change), the map is named `unique('Lakes', taken)`, which is `Lakes2`: the generator's existing rule for taken names.
- Produces: `LakesService.typeInputs(ctx: ContentContext, mode: SchemaMode): Promise<{ lakes: LakeTypeInput[]; fingerprint: string }>`.
  - `published` takes lakes with a published version, from that version. `current` takes every live lake's current version.
  - A field's `type` is `D`'s row type (else any row, else `null`). Its `schema` is `TranslationsService.schemasForKeys(…).effectiveSchema`.
  - `fingerprint` concatenates `\nlake:<name>:<versionId>` and `\n<field>=<key>:<type|->:<schema|->` in output order. `TypesController.read` feeds it into the existing hash.

- [ ] **Step 1: Write the failing tests.**
  - In `test/types.spec.ts`: change `writes a usable module for an environment with no schemas at all` to expect `…export interface Schemas {}\n\nexport interface Lakes {}\n`, and update the golden fixture.
  - Add `types each field of a lake by its copy`: the four lines above for a `hero` schema and a lake input with those four fields, asserted with `toContain` on the exact block.
  - Add `names the lakes map Lakes2 beside a component of its own called lakes`: schemas `[{ name: 'lakes', content: … }]` gives `export interface Lakes {` (the component) and `export interface Lakes2 {` (the map).
  - Add a lake input to `produces a .d.ts TypeScript compiles without a single complaint`.

  In `test/types.e2e-spec.ts`:

```ts
it('refuses `lakes` as a schema name', async () => {
  const res = await it.api.put('_schemas/lakes', 'en-US', { type: 'json', content: CTA }).expect(422)
  expect(res.body.fields).toEqual({ key: '"lakes" is reserved for the generated types.' })
})
it('types the published lakes, and the drafts only when asked', async () => {
  // published(): hero + cta; text copy common/done published; json copy copy/hero bound to hero; lake `checkout-errors` { done, hero, expired } published; lake `draft-only` saved
  const live = await types(it).expect(200)
  expect(live.text).toContain("export interface Lakes {\n  'checkout-errors': {\n    done: string | null\n    hero: Schemas['hero'] | null\n    expired: null\n  }\n}")
  expect(live.text).not.toContain('draft-only')
  expect((await types(it, true).expect(200)).text).toContain("'draft-only': {}")
})
it('moves the tag when a lake is published, and when a field’s copy comes into being', /* ETag before; publish lake v2 → differs; create errors/expired text → differs again */)
```

  The test answering an environment with no schemas changes to expect `…export interface Schemas {}\n\nexport interface Lakes {}\n`.

- [ ] **Step 2: Run them and watch them fail.** `N26 npm test -w apps/api -- test/types.spec.ts test/types.e2e-spec.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** to the **Interfaces** block. An empty lake (`{}`) emits `'<name>': {}`. Lake names are quoted by the existing `propertyName`.

- [ ] **Step 4: Run Step 2's command again.** Then `npm run openapi && npm run api:types` (the description changed) and `test/openapi.spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: the generated types gain a Lakes map, and lakes is a reserved schema name"`

---

### Task 8: Import staging and promotion know the folder

`promotion.service.ts` already measures every promoted entry with `prepareWrite` (`promotion.service.ts:780`), so it applies Task 1's rules. Its scope goes through `isFolderPrefix`, which Task 1 widened. Neither file needs code. What remains is the write order and the proofs.

**Files:**
- Modify: `apps/api/src/import/imports.service.ts` (`checkLakes`, called in `stage` beside `checkDocuments`, before the first throw)
- Modify: `apps/api/src/promotion/compare.ts:183-192` (`promotionOrder`: a fourth bucket, lakes, after `rest`, so a lake is written after the copies the same promotion carries); `apps/api/src/promotion/key-shapes.ts` (`isLakeKey` re-exported beside `isIndexKey`)
- Test: `apps/api/test/import.e2e-spec.ts`, `apps/api/test/promotion-compare.spec.ts`, `apps/api/test/promotion.e2e-spec.ts`

**Interfaces:**
- Consumes: `lakeNameOf`, `isLakeKey` (Task 1); `lakeShapeErrors` and the messages (Task 1).
- Produces: `private checkLakes(ctx: ImportContext, input: StageImportInput, fields: FieldErrors): void`. For each archived `_lakes/` entry, with `at = documents.<env>.<key>.<locale>`:
  - `${at}.key`: `BAD_LAKE_KEY` when `lakeNameOf` is `null`;
  - `${at}.type`: `LAKE_IS_JSON`;
  - `${at}.locale`: `LAKE_DEFAULT_LOCALE_ONLY`;
  - `${at}.schema`: `LAKE_HAS_NO_SCHEMA` when `document.schema !== null`;
  - for **every** version, each `lakeShapeErrors(bodyOf(version))` entry at `${at}.versions.<n>` plus `.<field>` when the path is not `''`.

  Every check uses `??=`, as the neighbours do.

- [ ] **Step 1: Write the failing tests.**
  - `test/promotion-compare.spec.ts`: `promotionOrder` of `_lakes/a`, `common/done`, `_schemas/hero`, `docs/_index` (all en-US) gives `['docs/_index', '_schemas/hero', 'common/done', '_lakes/a']`.
  - `test/import.e2e-spec.ts`, in the staging `describe`: `refuses a data lake that breaks the rules in any version of its history`. Take the file's `makeSource()` archive and add an entry `_lakes/broken`, shaped like the `landing/spring` entry. Its version 1 is `{ 'Bad-Name': { $ref: 'landing/spring' } }` and its version 2 is `{ ok: { $ref: 'landing/spring' } }`, each with `contentHash(body)`. Expect 422 with `fields['documents.prod._lakes/broken.en-US.versions.1.Bad-Name'] === BAD_FIELD_NAME`.
  - In the same file's commit `describe`: `restores a data lake that delivery then serves`. The source holds `common/done` and the design's lake (minus `expired`, which the archive would lack), both published. Back it up, import it into an empty project, and `GET …/lake/checkout-errors` answers `fields.done === 'Done'`.
  - `test/promotion.e2e-spec.ts`:

```ts
it('names the copies a promoted lake would leave dangling', async () => {
  // staging: common/done and _lakes/checkout-errors { done, cardDeclined → errors/card-declined (staging only) }
  const res = await pair.client.compare({ from: 'staging', scope: [{ prefix: '_lakes/' }] }).expect(200)
  expect(res.body.items.find((i: Item) => i.key === '_lakes/checkout-errors')?.missingRefs).toEqual(['common/done', 'errors/card-declined'])
})
it('promotes a lake with its copies, and refuses one that breaks the rules', async () => {
  // promote scope [{ prefix: 'common/' }, { prefix: 'errors/' }, { prefix: '_lakes/' }] with publish: true → 200; prod delivery lake read answers fields.done
  // seedDocument _lakes/broken in staging with { done: 'Done' }; promote it → 422 fields['entries.0.content.done'] === LAKE_FIELD_IS_REFERENCE
})
```

- [ ] **Step 2: Run them and watch them fail.** `N26 npm test -w apps/api -- test/promotion-compare.spec.ts test/import.e2e-spec.ts test/promotion.e2e-spec.ts -t "lake"`. Expected: the order test and the import refusal FAIL. The promotion tests may already pass, which is the proof the design asks for (§10). Keep them.

- [ ] **Step 3: Implement** `checkLakes` and the bucket.

- [ ] **Step 4: Run** the three files in full. Expected: PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat: import refuses a malformed data lake at staging, and promotion writes lakes after their copies"`

---

### Task 9: What travels for free, proved once each

**Files:**
- Test: `apps/api/test/lakes.e2e-spec.ts` (`describe('what travels for free')`), `apps/api/test/webhook-outbox.e2e-spec.ts`

**Interfaces:**
- Consumes: the routes of Tasks 1–6. No production code is expected. A failing test here is a bug to fix in the task that owns it.

- [ ] **Step 1: Write the tests.**

```ts
it('refuses to delete a copy a draft lake holds, naming the lake', async () => {
  await api.put('_lakes/draft-holder', 'en-US', { type: 'json', content: { x: { $ref: 'common/done' } } }).expect(200)
  const res = await api.del('common/done').expect(409)
  expect(res.body).toMatchObject({ error: 'in_use', usedBy: expect.arrayContaining([{ key: '_lakes/draft-holder', locale: 'en-US' }]) })
  await api.put('_lakes/draft-holder', 'en-US', { type: 'json', content: {} }).expect(200)
  // with every other holder emptied too, the delete now answers 204
})
it('lists a lake as a referrer, with the field name as the path', async () => {
  const res = await refs('common/done').expect(200)          // GET …/references/common/done
  expect(res.body.usedBy).toContainEqual(expect.objectContaining({ key: '_lakes/checkout-errors', path: 'done' }))
})
it('names the published lakes a copy’s publish will change', async () => {
  const res = await impact('common/done', 'uk-UA').expect(200)   // GET …/publish-impact/common/done?locale=uk-UA
  expect(res.body.affects).toContainEqual({ key: '_lakes/checkout-errors', locale: 'uk-UA' })
})
it('serves one copy in two lakes under two names, and still on its own', async () => {   // success criterion 3
  // _lakes/buttons { ok → common/done } published beside checkout-errors { done → common/done }
  expect((await d.lake('buttons', { locale: 'uk-UA' })).body.fields.ok).toBe('Готово')
  expect((await d.lake('checkout-errors', { locale: 'uk-UA' })).body.fields.done).toBe('Готово')
  expect((await d.content('common/done', { locale: 'uk-UA' })).body.content).toBe('Готово')
})
```

In `test/webhook-outbox.e2e-spec.ts`, add `writes content.published and content.deleted rows for a data lake like any document`. Save and publish `_lakes/buttons`, then delete it. Assert one `content.published` row and one `content.deleted` row whose items name `_lakes/buttons`, read the way the file's first test reads items.

- [ ] **Step 2: Run them.** `N26 npm test -w apps/api -- test/lakes.e2e-spec.ts test/webhook-outbox.e2e-spec.ts -t "travels for free|data lake"`. Expected: PASS. If any fails, fix the owning code and re-run.

- [ ] **Step 3: Commit** — `git commit -m "test: delete protection, Used by, publish impact, webhooks and reuse across lakes work for data lakes as for any document"`

---

### Task 10: Status, changelog and the whole suite

**Files:**
- Modify: `docs/feature-status.md` (a new row after "Components in content (inline and referenced)")
- Modify: `CHANGELOG.md` (`## [Unreleased]` → `### Added`)
- README: no change. Its route table (`README.md:38-46`) lists only the `/d/v1/:project/:env` prefix, which already covers `lake/:name`. The README's feature walkthrough belongs to the release that ships the SDK half.

- [ ] **Step 1: Write the row** exactly:

```markdown
| Data lakes | Load a named set of copies for one locale in one request | implemented | designed | [Data lakes design](superpowers/specs/2026-11-27-quillet-data-lakes-design.md), [API plan](superpowers/plans/2026-11-27-quillet-data-lakes-api.md) | `apps/api/test/lake-rules.spec.ts`, `lakes.e2e-spec.ts` (write rules, exclusions, the fields route's four states, the §10 proofs), `lake-delivery.e2e-spec.ts` (resolution, fallback, 404s and 422s, ETag/304, private assets, invalidation, the 1000-field bound), `resolver.spec.ts`, `types.spec.ts`, `types.e2e-spec.ts`, `import.e2e-spec.ts`, `promotion.e2e-spec.ts`, `openapi.spec.ts`, `views.e2e-spec.ts` | Dashboard screens, SDK `lake()` and the CLI key grammar (their own plans); no `preview`/`at` on a lake; a copy's own references are not followed; Markdown copies' asset URLs are not listed in `_meta.assets`; webhooks do not name the lakes a copy changed |
```

Add the CHANGELOG bullet:

> **Data lakes.** A document under `_lakes/<name>` maps field names to copies. `GET /d/v1/:project/:env/lake/:name?locale=` serves it published and resolved into one locale. `GET …/lakes/:name/fields` reports each field's state per locale. The generated types gain `Lakes`, and `lakes` is a reserved component name.

Then run `npm run format` on the two files.

- [ ] **Step 2: The whole gate, once the controller says the suite is free.**

```bash
npm run lint
N26 npm test -w apps/api
npm run openapi && npm run api:types && git diff --exit-code -- openapi.json apps/dashboard/src/api/schema.d.ts
```

Expected: lint clean, the API suite all green, and no diff on the contract files.

- [ ] **Step 3: Commit** — `git commit -m "docs: data lakes in the feature status and the changelog"`. Do not push.

---

## Self-review notes

- **Spec coverage:**
  - §5.1 → Tasks 1 and 9 (refs, `in_use`, path).
  - §5.2 → Task 1 (rules 1–7, every write path through `prepareWrite`; sync in Task 1, promotion in Task 8) and Task 8 (import staging, every version). The second layer is `readLakeFields`, in Tasks 4 and 6.
  - §5.3 → Task 2. §5.4 → Tasks 4, 5 and 9.
  - §6.1–6.3 → Tasks 3 and 4. §6.4 → Tasks 4 and 5.
  - §7 fields route → Task 6. `Lakes`, the reserved name and the ETag → Task 7.
  - §10 → Tasks 8 and 9.
  - §12 API → each task's tests.
  - §15: 1 → Task 4; 2 → Task 5; 3 → Task 9; 4 is the SDK plan's (the shape is pinned in Task 4); 5 → Tasks 3 and 4; 6 → Task 5.
- **Names used across tasks:**
  - `LAKES_PREFIX`, `isLakeKey`, `lakeNameOf`, `lakeKeyOf`, `isValidLakeName`: Task 1 → 2, 4, 6, 7, 8.
  - `lakeShapeErrors`, `readLakeFields`, `LakeField`: Task 1 → 4, 6, 7, 8.
  - `resolvePublishedMany`, `inlineAssetPointers`, `countQueries`: Task 3 → 4, 5.
  - `lakeKey`: Task 4 → 5.
  - `LakesService`: Task 6 → 7.
  - `ResolvedLake`, `LakeFieldMeta`: Task 4. `LakeFieldsView`, `LakeFieldView`, `LakeFieldLocale`: Task 6.
- **Review Focus** lines 1–5 are pinned in Tasks 5, 5, 2, 4 and 6 respectively.
- **Decisions this plan makes where the design is silent or cannot be followed literally:**
  - A malformed stored entry with no reference is dropped rather than served as a "missing field", since `_meta.fields[name]` needs a `key`.
  - `fallbacks` uses the single-document encoding `['*']`, not the design's illustrative `["$"]`.
  - `_meta.fields[name].locale` keeps the design's name rather than `resolvedLocale`.
  - A document may not reference a lake.
  - The translations and review routes answer 404 for a lake key.
  - Moving the default locale is refused while a lake exists.
  - `export interface Lakes {}` is always emitted, which changes the empty-environment output.
