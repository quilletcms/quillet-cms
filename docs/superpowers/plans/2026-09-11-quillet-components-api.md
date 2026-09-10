# Quillet Components & Schemas — API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything server-side in the components & schemas design: schema documents in `_schemas/` with meta-validation, per-document/folder schema binding, ajv validation on save and publish with dotted-path 422s, `$ref` references extracted, checked and guarded (`in_use`), delivery inlining with `_meta.refs` and cache invalidation through references, and a `.d.ts` types endpoint — all in `apps/api`, with OpenAPI, the dashboard's generated types and the spec kept current. The dashboard half is a separate plan.

**Architecture:** A new `schemas` module owns the ajv instance (2020-12, `strict`, the `x-quillet` vocabulary), the meta-validation of schema documents, a per-environment compile cache keyed by version, and the humanised error mapping; the documents module calls it from `writeInSession` (save) and `PublishingService.apply` (publish). References are a pure walker (`references.ts`) used at save time to fill `documents.refs[]` (indexed) and by the resolver at delivery time to inline targets recursively. Cache invalidation follows the reverse index (`refs ∋ key`). Types come from `json-schema-to-typescript` over the environment's schema set, ETagged by the version ids. No new collection; schemas are documents and share every existing guard, sync path and version history.

**Tech Stack:** NestJS 12, Mongoose 9, zod 4.6, `ajv` 8.20 + `ajv-formats` 3.0 (verify with `npm view` at Task 1), `json-schema-to-typescript` 16.0 (verify), Jest 30 + supertest (existing harness: `test/helpers/factory.ts`, `withTestApp`), Node 26, Redis on 6381.

**Spec:** `docs/superpowers/specs/2026-09-11-quillet-components-design.md` (binding) over `2026-09-09-quillet-cms-design.md` (v1). Rulings from earlier plans in `docs/superpowers/plans/*-rulings.md` — in particular: `_index` settings are read from the **current** version (api R8); `_index` writes by an owner bypass `syncSource`; error envelopes carry one machine code per shape; 422 `fields` use dotted request paths.

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/components-api` from `main`. Never push. Merge locally when the final review is clean (standing authorisation).
- **Node 26**, `docker compose up -d` (Redis 6381), `npm test -w apps/api` (Jest, ~490 tests at base), `npm run lint`, `npm run openapi && npm run api:types` after any route/schema/view change — the drift test is byte-for-byte; commit `openapi.json` and `apps/dashboard/src/api/schema.d.ts` in the same commit.
- **Dependencies:** add `ajv`, `ajv-formats`, `json-schema-to-typescript` to `apps/api` at their current registry versions (`npm view <pkg> version`, never recalled). Zero other new dependencies.
- **Error envelopes:** 422 `validation_failed` with `fields` keyed by dotted request path (`content.faq.2.answer`, `documents.3.content.title`, `schema`, `key`, `locale`); 409 `in_use` `{ error, message, usedBy: [{ key, locale }] }` (new, one shape); 404 for reserved keys on delivery. Messages are sentences a person reads; never raw ajv output.
- **Reserved keys:** `_index` (existing) and the folder `_schemas/` (new): never served by delivery `content`, never in delivery `list` items, always on the management API. A `$ref` to either, or to the document's own key, is refused.
- **Schema names:** `_schemas/<name>`, one segment, `^[a-z0-9][a-z0-9-]*$`; PascalCase collision refused (`faq-item` vs `faqItem`).
- **Limits:** schema ≤ 64 KB serialised; `pattern` ≤ 256 chars and must compile under `unicodeRegExp`; ajv `allErrors` capped at 50 reported paths; reference inline depth default 3, max 5; `usedBy` capped at 50 in the 409 and 200 on the references endpoint; `validate` action capped at 500 documents.
- **Events:** `SCHEMA_CHANGED { projectId, envId, name }` emitted after a schema document is saved or published; `PUBLISH_CHANGED` unchanged; the invalidation listener also follows `refs`.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`; comment voice matches the surrounding code (short "why" docblocks).
- **Commits:** conventional prefix, imperative subject, why-body; **no AI/Claude attribution or session trailers — ever.** Spec paragraphs amended in the same commit as the code they describe.

---

## File Structure

```
apps/api/src/schemas/
  schemas.module.ts              provides SchemasService + AjvFactory; imported by documents, delivery, sync
  ajv.ts                         one configured Ajv2020 instance factory (+ ajv-formats, the x-quillet vocabulary)
  x-quillet.ts                   keyword definition + zod schema of its object forms
  schema-key.ts                  SCHEMAS_PREFIX = '_schemas/', isSchemaKey, schemaNameOf, typeNameOf (PascalCase), collision check
  meta-validation.ts             validateSchemaDocument(content): FieldErrors | null (meta-schema, $ref rule, size, pattern)
  schemas.service.ts             schemaOf(ctx, name, 'current'|'published') → { version, content } | null; compiled(ctx, name, mode) with cache; namesIn(ctx); onSchemaChanged
  humanise.ts                    ajvErrorToField(error) → { path, message }
  validate.ts                    validateContent(ctx, schemaName, mode, content) → FieldErrors | null (dotted `content.` paths)
  schemas.events.ts              SCHEMA_CHANGED
  references.ts                  isReference(value), collectReferences(content) → { path, key }[], REF_KEY = '$ref'
  types.generator.ts             generateTypes(schemas: { name, content }[]) → string (.d.ts)
  types.controller.ts            GET /projects/:p/envs/:e/types?draft=1  (ETag, 304)
  schemas.controller.ts          GET /projects/:p/envs/:e/schemas ; POST …/schemas/:name/validate
  views.schema.ts / views.ts     SchemaSummary, ValidateResult, ReferencesView, InUse envelope
apps/api/src/documents/
  schemas/document.schema.ts     + schema: string|null, refs: string[] (+ index projectId/envId/refs)
  folder-settings.ts             + defaultSchema
  folders.service.ts             EffectiveFolderSettings + defaultSchema (nullable)
  documents.service.ts           writeInSession: schema rules → validate → refs; removeInSession: in_use guard; headOf unchanged
  documents.controller.ts        + GET documents/*key/references
  inputs.ts                      documentBodySchema + schema; reserved-folder rules
  views.ts / views.schema.ts     + schema, effectiveSchema, schemaSource
  publishing.service.ts          publish validates against published schemas; in_use on unpublish? (no — unpublish is allowed; delivery answers null for the ref)
  resolver.service.ts            inline references (depth), _meta.refs
apps/api/src/delivery/
  inputs.ts                      + refs query (0..5)
  delivery.controller.ts         passes depth; _index/_schemas 404
  delivery-query.service.ts      excludes _schemas/ from items; items gain schema
  delivery-invalidation.listener.ts  follows refs (one hop + generation bump)
apps/api/src/sync/sync.service.ts  bulk: schema validation + in_use for deletions (whole batch refused)
apps/api/src/openapi/errors.ts     InUse envelope + `inUse` key
apps/api/test/schemas.e2e-spec.ts, references.e2e-spec.ts, types.e2e-spec.ts (+ cases in documents/delivery/sync specs)
docs/superpowers/specs/2026-09-09-quillet-cms-design.md  §4.5, §4.8, §5.1, §5.2 pointers to the components spec
README.md  "Schemas and references" section
```

---

### Task 1: Schema documents — reserved folder, meta-validation, the ajv instance

**Files:**
- Create: `apps/api/src/schemas/{schemas.module.ts, ajv.ts, x-quillet.ts, schema-key.ts, meta-validation.ts, schemas.events.ts}`
- Modify: `apps/api/package.json` (deps), `apps/api/src/documents/inputs.ts` (reserved-folder + locale rules), `apps/api/src/documents/documents.service.ts` (`writeInSession`: meta-validate a schema document; emit `SCHEMA_CHANGED`), `apps/api/src/documents/documents.module.ts` (import SchemasModule), `apps/api/src/delivery/inputs.ts` + `delivery-query.service.ts` (reserved folder hidden), spec §4.8
- Test: `apps/api/test/schemas.e2e-spec.ts` (new), `apps/api/test/schema-key.spec.ts` (unit)

**Interfaces:**
- Produces: `SCHEMAS_PREFIX = '_schemas/'`; `isSchemaKey(key): boolean`; `schemaNameOf(key): string | null` (only for exactly one segment after the prefix); `typeNameOf(name): string` (PascalCase: `faq-item` → `FaqItem`); `createAjv(): Ajv2020` (strict, allErrors, unicodeRegExp, formats, `x-quillet` keyword); `validateSchemaDocument(content: unknown): FieldErrors | null` (fields keyed `content.<path>`); `SCHEMA_CHANGED = 'schema.changed'`, `SchemaChangedEvent { projectId; envId; name }`; `xQuilletSchema` (zod): `{ ref?: string ('*' or a schema name), widget?: 'textarea'|'markdown', label?: string, help?: string }`.

- [ ] **Step 1: Failing tests**

`apps/api/test/schema-key.spec.ts`:
```ts
import { isSchemaKey, schemaNameOf, typeNameOf } from '../src/schemas/schema-key'

describe('schema keys', () => {
  it.each([
    ['_schemas/hero', true, 'hero'],
    ['_schemas/faq-item', true, 'faq-item'],
    ['_schemas/nested/hero', true, null],
    ['_schemas/_index', true, null],
    ['landing/hero', false, null],
    ['_schemas', false, null],
  ])('%s → isSchemaKey %s, name %s', (key, isSchema, name) => {
    expect(isSchemaKey(key)).toBe(isSchema)
    expect(schemaNameOf(key)).toBe(name)
  })

  it.each([
    ['hero', 'Hero'],
    ['faq-item', 'FaqItem'],
    ['2col-layout', 'N2colLayout'],
  ])('typeNameOf(%s) = %s', (name, expected) => {
    expect(typeNameOf(name)).toBe(expected)
  })
})
```

`apps/api/test/schemas.e2e-spec.ts` — fixture like `sync.e2e-spec.ts`'s (`registerAndLogin`, `createProject` with locales `['en','de']`, `docs(app, cookie, slug, 'main')`):
```ts
const HERO = {
  type: 'object',
  properties: { title: { type: 'string', minLength: 1 }, cta: { type: 'string' } },
  required: ['title'],
  additionalProperties: false,
}

describe('schema documents', () => {
  it('stores a JSON Schema under _schemas/<name> in the default locale', async () => {
    const res = await api.put('_schemas/hero', 'en', { type: 'json', content: HERO }).expect(200)
    expect(res.body).toMatchObject({ key: '_schemas/hero', type: 'json', version: 1 })
  })

  it('refuses a schema in a non-default locale', async () => {
    const res = await api.put('_schemas/hero', 'de', { type: 'json', content: HERO }).expect(422)
    expect(res.body.fields).toEqual({ locale: 'A schema exists only in the default locale.' })
  })

  it('refuses a nested schema key and a non-json type', async () => {
    let res = await api.put('_schemas/a/b', 'en', { type: 'json', content: HERO }).expect(422)
    expect(res.body.fields).toEqual({ key: 'A schema lives directly under _schemas/, one segment deep.' })
    res = await api.put('_schemas/prose', 'en', { type: 'md', content: '# no' }).expect(422)
    expect(res.body.fields).toEqual({ type: 'A schema is a json document.' })
  })

  it('refuses a schema that is not an object schema, names the path', async () => {
    let res = await api.put('_schemas/bad', 'en', { type: 'json', content: { type: 'string' } }).expect(422)
    expect(res.body.fields).toEqual({ 'content.type': 'The root of a schema must be an object.' })
    res = await api.put('_schemas/bad', 'en', { type: 'json', content: { ...HERO, properties: { x: { type: 'nope' } } } }).expect(422)
    expect(Object.keys(res.body.fields)).toEqual(['content.properties.x.type'])
  })

  it('refuses remote $ref, long or invalid patterns, and oversized schemas', async () => {
    let res = await api.put('_schemas/bad', 'en', { type: 'json', content: { ...HERO, properties: { x: { $ref: 'https://example.com/x.json' } } } }).expect(422)
    expect(res.body.fields).toEqual({ 'content.properties.x.$ref': 'Reference another schema by name, such as "cta".' })
    res = await api.put('_schemas/bad', 'en', { type: 'json', content: { ...HERO, properties: { x: { type: 'string', pattern: '(' } } } }).expect(422)
    expect(res.body.fields).toEqual({ 'content.properties.x.pattern': 'This pattern does not compile.' })
    res = await api.put('_schemas/bad', 'en', { type: 'json', content: { ...HERO, properties: { x: { type: 'string', pattern: 'a'.repeat(257) } } } }).expect(422)
    expect(res.body.fields).toEqual({ 'content.properties.x.pattern': 'Use at most 256 characters in a pattern.' })
    const big = { ...HERO, description: 'x'.repeat(65 * 1024) }
    res = await api.put('_schemas/bad', 'en', { type: 'json', content: big }).expect(422)
    expect(res.body.fields).toEqual({ content: 'A schema is at most 64 KB.' })
  })

  it('accepts a bare-name $ref and the x-quillet keyword; refuses unknown x-quillet shapes', async () => {
    await api.put('_schemas/cta', 'en', { type: 'json', content: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] } }).expect(200)
    await api.put('_schemas/page', 'en', { type: 'json', content: { type: 'object', properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' } }, cta: { $ref: 'cta' }, body: { type: 'string', 'x-quillet': { widget: 'markdown' } } } } }).expect(200)
    const res = await api.put('_schemas/page', 'en', { type: 'json', content: { type: 'object', properties: { hero: { type: 'string', 'x-quillet': { ref: 'hero' } } } } }).expect(422)
    expect(res.body.fields).toEqual({ 'content.properties.hero.x-quillet': 'A reference property must have type "object".' })
  })

  it('refuses a name whose type name collides with another schema', async () => {
    await api.put('_schemas/faq-item', 'en', { type: 'json', content: HERO }).expect(200)
    const res = await api.put('_schemas/faqitem', 'en', { type: 'json', content: HERO }).expect(422)
    expect(res.body.fields).toEqual({ key: '"faqitem" and "faq-item" would generate the same type name FaqItem.' })
  })

  it('is hidden from delivery', async () => {
    await api.put('_schemas/hero', 'en', { type: 'json', content: HERO }).expect(200)
    await publish([{ key: '_schemas/hero', locale: 'en' }])
    const key = await deliveryKey()
    await request(app.getHttpServer()).get(`/d/v1/${slug}/main/content/_schemas/hero`).set('Authorization', key).expect(404)
    const list = await request(app.getHttpServer()).get(`/d/v1/${slug}/main/list`).set('Authorization', key).expect(200)
    expect(list.body.items.some((i: { key: string }) => i.key.startsWith('_schemas/'))).toBe(false)
    expect(list.body.folders.some((f: { path: string }) => f.path === '_schemas/')).toBe(false)
  })
})
```
(Use the file's own helpers for `publish` and `deliveryKey` — mirror `delivery.e2e-spec.ts`.)

- [ ] **Step 2: Run to verify failure** — `npm test -w apps/api -- schema-key schemas.e2e`.

- [ ] **Step 3: Implement**

`schema-key.ts`:
```ts
import { isValidKey } from '../documents/key.util'

export const SCHEMAS_PREFIX = '_schemas/'
const NAME = /^[a-z0-9][a-z0-9-]*$/

export function isSchemaKey(key: string): boolean {
  return key.startsWith(SCHEMAS_PREFIX)
}

/** The schema's name for `_schemas/<name>`; `null` for anything else under the folder. */
export function schemaNameOf(key: string): string | null {
  if (!isSchemaKey(key)) return null
  const name = key.slice(SCHEMAS_PREFIX.length)
  return NAME.test(name) && !name.includes('/') && name !== '_index' ? name : null
}

/** `faq-item` → `FaqItem`; a leading digit gets an `N` so the identifier is legal. */
export function typeNameOf(name: string): string {
  const pascal = name.split('-').map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join('')
  return /^[0-9]/.test(pascal) ? `N${pascal}` : pascal
}

export const BAD_SCHEMA_KEY = 'A schema lives directly under _schemas/, one segment deep.'
export const SCHEMA_IS_JSON = 'A schema is a json document.'
export const SCHEMA_DEFAULT_LOCALE_ONLY = 'A schema exists only in the default locale.'
export const isValidSchemaName = (name: string): boolean => NAME.test(name) && isValidKey(SCHEMAS_PREFIX + name)
```

`x-quillet.ts`:
```ts
import { z } from 'zod'
import type { KeywordDefinition } from 'ajv'

export const xQuilletSchema = z
  .object({
    ref: z.string().regex(/^(\*|[a-z0-9][a-z0-9-]*)$/).optional(),
    widget: z.enum(['textarea', 'markdown']).optional(),
    label: z.string().max(80).optional(),
    help: z.string().max(200).optional(),
  })
  .strict()

/**
 * Accepted everywhere, validated nowhere at run time: the keyword is a
 * message to the dashboard and the type generator. Its *shape* is checked by
 * the meta-validation, which is also where `ref` requires `type: "object"`.
 */
export const xQuilletKeyword: KeywordDefinition = {
  keyword: 'x-quillet',
  metaSchema: {
    type: 'object',
    properties: {
      ref: { type: 'string', pattern: '^(\\*|[a-z0-9][a-z0-9-]*)$' },
      widget: { enum: ['textarea', 'markdown'] },
      label: { type: 'string', maxLength: 80 },
      help: { type: 'string', maxLength: 200 },
    },
    additionalProperties: false,
  },
}
```

`ajv.ts`:
```ts
import Ajv2020 from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { xQuilletKeyword } from './x-quillet'

/** One instance per environment cache; never shared across projects (schema ids are names). */
export function createAjv(): Ajv2020 {
  const ajv = new Ajv2020({ strict: true, allErrors: true, unicodeRegExp: true, allowUnionTypes: true })
  addFormats(ajv, ['date-time', 'date', 'time', 'uri', 'email', 'uuid'])
  ajv.addKeyword(xQuilletKeyword)
  return ajv
}
```
(ESM import shape of `ajv/dist/2020` under NodeNext may need `import { Ajv2020 } from 'ajv/dist/2020.js'` — the implementer confirms against the installed package and records it.)

`meta-validation.ts`: `validateSchemaDocument(content)`:
1. serialised size > 64 KB → `{ content: 'A schema is at most 64 KB.' }`.
2. not an object or `type !== 'object'` at the root → `{ 'content.type': 'The root of a schema must be an object.' }`.
3. `ajv.validateSchema(content)` false → map each error's `instancePath` to `content.<dotted>` with a short message (`ajv.errorsText` per error is acceptable here — it's the schema author's tooling, not an end user).
4. Walk the schema: every `$ref` must be `#/…` or a bare name matching `^[a-z0-9][a-z0-9-]*$` else `'Reference another schema by name, such as "cta".'`; every `pattern` ≤ 256 chars else `'Use at most 256 characters in a pattern.'`, and `new RegExp(pattern, 'u')` must not throw else `'This pattern does not compile.'`; every `x-quillet` must parse with `xQuilletSchema` (else its zod message) and when it has `ref` the sibling `type` must be `'object'` else `'A reference property must have type "object".'`.
Return `null` when clean; keys are dotted paths (`content.properties.x.pattern`).

`documents/inputs.ts`: in `prepareWrite` / the PUT path — if `isSchemaKey(parsed.key)`: `schemaNameOf` null → 422 `key: BAD_SCHEMA_KEY`; `input.type !== 'json'` → 422 `type: SCHEMA_IS_JSON`; `locale !== project.defaultLocale` → 422 `locale: SCHEMA_DEFAULT_LOCALE_ONLY`; type-name collision: `SchemasService.namesIn(ctx)` contains a different name with the same `typeNameOf` → 422 `key`. Then `validateSchemaDocument(content)` errors → 422. All under `COULD_NOT_SAVE`. (Do the DB-dependent collision check in `writeInSession` where the session is available; the pure checks in `prepareWrite`.)

`writeInSession`: after a schema document is saved, `this.events.emit(SCHEMA_CHANGED, { projectId, envId, name })` (fire-and-forget is fine — the compile cache is process-local and the listener is in Task 3).

Delivery: `parseDeliveryKey` → `isSchemaKey` ⇒ 404 like `_index`; `DeliveryQueryService.list` filters out keys under `_schemas/` and the folder itself from `folders`.

Spec §4.8: add a paragraph "Reserved folders: `_schemas/` (schema documents; see the components spec) behaves like `_index` toward delivery."

- [ ] **Step 4: Regen, run, commit** — `npm run openapi && npm run api:types && npm test -w apps/api && npm run lint`.
```bash
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts docs/superpowers/specs package-lock.json
git commit -m "feat(api): schema documents under _schemas with meta-validation

A schema is a json document in a reserved folder, versioned and synced
like any other, kept in the default locale only, validated against the
2020-12 meta-schema plus the rules that keep ajv safe on untrusted input:
size, pattern length and compilability, and no remote references."
```

---

### Task 2: Binding — `schema` on documents, `defaultSchema` on folders, effective schema in views

**Files:**
- Modify: `apps/api/src/documents/schemas/document.schema.ts` (+`schema: string | null`), `folder-settings.ts` (+`defaultSchema`), `folders.service.ts` (`EffectiveFolderSettings.defaultSchema: string | null`, `FOLDER_DEFAULTS.defaultSchema = null`), `documents.service.ts` (`UpsertInput.schema?: string | null`, `applyMetadata`, view parts), `inputs.ts` (`documentBodySchema.schema`), `views.ts`/`views.schema.ts` (+`schema`, `effectiveSchema`, `schemaSource: 'document' | 'folder' | null`), `documents-query.service.ts` (list views carry them), `delivery-query.service.ts` (+`schema` on `DeliveryItem` = effective), spec §4.5, §4.8 table
- Test: cases in `apps/api/test/documents.e2e-spec.ts` + `folders.spec.ts`

**Interfaces:**
- Produces: `DocumentView.schema: string | null`, `DocumentView.effectiveSchema: string | null`, `DocumentView.schemaSource`; `EffectiveFolderSettings.defaultSchema`; `DeliveryItem.schema` (effective); `SchemasService.effectiveSchemaOf(ctx, parsed, document)`.

- [ ] **Step 1: Failing tests** (documents.e2e-spec):
```ts
  it('binds a json document to a schema directly or through its folder', async () => {
    await api.put('_schemas/hero', 'en', { type: 'json', content: HERO }).expect(200)
    await api.put('landing/_index', 'en', { type: 'json', content: { defaultSchema: 'hero' } }).expect(200)
    let res = await api.put('landing/a', 'en', { type: 'json', content: { title: 'A' } }).expect(200)
    expect(res.body).toMatchObject({ schema: null, effectiveSchema: 'hero', schemaSource: 'folder' })
    res = await api.put('landing/b', 'en', { type: 'json', content: { title: 'B' }, schema: 'hero' }).expect(200)
    expect(res.body).toMatchObject({ schema: 'hero', effectiveSchema: 'hero', schemaSource: 'document' })
    res = await api.put('blog/c', 'en', { type: 'json', content: {} }).expect(200)
    expect(res.body).toMatchObject({ schema: null, effectiveSchema: null, schemaSource: null })
  })

  it('refuses a schema on md/text documents and an unknown schema name', async () => {
    let res = await api.put('blog/post', 'en', { type: 'md', content: '# x', schema: 'hero' }).expect(422)
    expect(res.body.fields).toEqual({ schema: 'Only json documents can have a schema.' })
    res = await api.put('landing/x', 'en', { type: 'json', content: {}, schema: 'nope' }).expect(422)
    expect(res.body.fields).toEqual({ schema: 'This project has no schema named "nope".' })
  })

  it('clears a document schema with null and falls back to the folder', async () => {
    const res = await api.put('landing/b', 'en', { type: 'json', content: { title: 'B' }, schema: null }).expect(200)
    expect(res.body).toMatchObject({ schema: null, effectiveSchema: 'hero', schemaSource: 'folder' })
  })
```
And in `folders.spec.ts` a unit case that `defaultSchema` inherits down and a child `_index` overrides it.

- [ ] **Step 2: RED**, **Step 3: implement** (`schema: z.string().regex(NAME).nullable().optional()` in `documentBodySchema`; `applyMetadata` copies it; `writeInSession` refuses `schema` on non-json (`'Only json documents can have a schema.'`) and an unknown name (checked against `_schemas/<name>` existing & not deleted in the env: `'This project has no schema named "<n>".'`); `effectiveSchema = document.schema ?? effective.defaultSchema`; views built from those). Note: an *unknown* `defaultSchema` on a folder is accepted (it may arrive in the same push) — the effective schema is then unknown at validation time and Task 3 treats "schema named but missing" as a 422 on save with `schema: 'This project has no schema named "x".'`.
- [ ] **Step 4: regen, run, commit** — `feat(api): bind documents to schemas directly or by folder`.

---

### Task 3: Validation on save and publish

**Files:**
- Create: `apps/api/src/schemas/{schemas.service.ts, humanise.ts, validate.ts}`, `apps/api/src/schemas/schemas.controller.ts` (the `validate` action), `views*.ts`
- Modify: `documents.service.ts` (`writeInSession` validates when an effective schema exists), `publishing.service.ts` (`apply`: validate each json target against the schema's published version; schema targets: bare `$ref`s published), `sync.service.ts` (writes validated through `writeInSession` already — ensure 422 paths are `documents.N.content.<path>`), `openapi/components.ts`, spec
- Test: `schemas.e2e-spec.ts` (validation block), `publishing.e2e-spec.ts` cases, `sync.e2e-spec.ts` one case, `humanise.spec.ts` (unit table)

**Interfaces:**
- Produces: `SchemasService.schemaOf(ctx, name, mode: 'current' | 'published'): Promise<{ versionId: string; content: object } | null>`; `SchemasService.compiled(ctx, name, mode): Promise<ValidateFunction | null>` (cache key `${envId}:${name}:${versionId}`; drops env entries on `SCHEMA_CHANGED`); `validateContent(ctx, name, mode, content): Promise<FieldErrors | null>` (keys `content.<dotted>`, ≤ 50); `humanise(error: ErrorObject): string`; `POST /projects/:p/envs/:e/schemas/:name/validate` → `{ results: [{ key, locale, valid, fields }] }` (session or key with `content:read`; ≤ 500 docs, `mode=current|published` query, default `current`).

- [ ] **Step 1: Failing tests** (schemas.e2e-spec, `describe('validation')`):
```ts
  it('refuses an invalid save with one message per path', async () => {
    const res = await api.put('landing/a', 'en', { type: 'json', content: { cta: 5, extra: true } }).expect(422)
    expect(res.body).toMatchObject({ error: 'validation_failed', message: 'Could not save the document.' })
    expect(res.body.fields).toEqual({
      'content.title': 'Missing `title`.',
      'content.cta': 'Must be a string.',
      'content.extra': 'Unknown field `extra`.',
    })
  })

  it('validates drafts against the schema draft, and publishes against the published schema', async () => {
    // Schema draft v2 adds a required `subtitle`; published is still v1.
    await publish([{ key: '_schemas/hero', locale: 'en' }])
    await api.put('_schemas/hero', 'en', { type: 'json', content: { ...HERO, required: ['title', 'subtitle'], properties: { ...HERO.properties, subtitle: { type: 'string' } } } }).expect(200)
    let res = await api.put('landing/a', 'en', { type: 'json', content: { title: 'A' } }).expect(422)
    expect(res.body.fields).toEqual({ 'content.subtitle': 'Missing `subtitle`.' })
    await api.put('landing/a', 'en', { type: 'json', content: { title: 'A', subtitle: 'S' } }).expect(200)
    // Publishing checks against the *published* schema (v1), which forbids `subtitle`… so refuse with the path.
    res = await request(app.getHttpServer()).post(`/api/v1/projects/${slug}/envs/main/publish`).set('Cookie', cookie)
      .send({ documents: [{ key: 'landing/a', locale: 'en' }] }).expect(422)
    expect(res.body.fields).toEqual({ 'documents.0.content.subtitle': 'Unknown field `subtitle`.' })
  })

  it('refuses publishing a document whose schema has no published version', async () => {
    await api.put('_schemas/fresh', 'en', { type: 'json', content: HERO }).expect(200)
    await api.put('landing/f', 'en', { type: 'json', content: { title: 'F' }, schema: 'fresh' }).expect(200)
    const res = await publishRaw([{ key: 'landing/f', locale: 'en' }]).expect(422)
    expect(res.body.fields).toEqual({ 'documents.0.schema': 'Publish the schema "fresh" first.' })
  })

  it('refuses publishing a schema whose bare $ref is unpublished', async () => {
    await api.put('_schemas/uses-cta', 'en', { type: 'json', content: { type: 'object', properties: { cta: { $ref: 'cta' } } } }).expect(200)
    const res = await publishRaw([{ key: '_schemas/uses-cta', locale: 'en' }]).expect(422)
    expect(res.body.fields).toEqual({ 'documents.0.content.properties.cta.$ref': 'Publish the schema "cta" first.' })
  })

  it('validates all documents of a schema without changing anything', async () => {
    const res = await request(app.getHttpServer()).post(`/api/v1/projects/${slug}/envs/main/schemas/hero/validate`).set('Cookie', cookie).expect(200)
    expect(res.body.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'landing/a', locale: 'en', valid: true }),
    ]))
  })
```
`humanise.spec.ts` table: `required`→"Missing `x`."; `type`→"Must be a number." (from `params.type`); `enum`→"Use one of: a, b."; `minLength`/`maxLength`→"Use at least/most N characters."; `minimum`/`maximum`→"Must be at least/most N."; `pattern`→"Does not match the expected format."; `additionalProperties`→"Unknown field `x`." (path = instancePath + `.x`); `format`→"Must be a valid <format>."; `minItems`/`maxItems`→"Use at least/most N items."; default → "Invalid value." Paths: `instancePath` `/faq/2/answer` → `content.faq.2.answer`; root → `content`.
`sync.e2e-spec.ts`: a bulk write violating a schema → 422 `documents.N.content.<path>`, nothing applied.

- [ ] **Step 2: RED**, **Step 3: implement** (`SchemasService` reads `_schemas/<name>` via the documents/versions models with `.session(session)` when given; `compiled` adds referenced schemas (`ajv.addSchema(content, name)` for bare `$ref`s, resolving recursively, mode-consistent) then `ajv.compile`; cache `Map<string, ValidateFunction>` + `Set` per env for dropping; `validate.ts` runs it and maps errors through `humanise`, capping at 50 distinct paths; `writeInSession` calls it after the type check and folder policy, before hashing, for json documents whose effective schema is non-null — a named-but-missing schema → 422 `schema`; `PublishingService.apply` runs the published-mode validation per json target inside `load` (before the transaction commits — read the version content in the session), and for schema targets checks every bare `$ref` is published; message headings `COULD_NOT_SAVE` / `'Could not publish.'`).
- [ ] **Step 4: regen, run, commit** — `feat(api): validate json documents against their schema on save and publish`.

---

### Task 4: References — extraction, target checks, `in_use`, the references endpoint

**Files:**
- Create: `apps/api/src/schemas/references.ts`, `apps/api/src/common/errors/in-use.ts`
- Modify: `document.schema.ts` (+`refs: string[]`, index `{ projectId: 1, envId: 1, refs: 1 }`), `documents.service.ts` (`writeInSession` fills `refs`; target checks for `x-quillet.ref` properties; `removeInSession` guard), `documents.controller.ts` (+`GET documents/*key/references`), `sync.service.ts` (deletions guarded as one refusal), `openapi/errors.ts` (+`InUse`), spec
- Test: `apps/api/test/references.e2e-spec.ts`, `references.spec.ts` (unit walker)

**Interfaces:**
- Produces: `isReference(v): v is { $ref: string }` (exactly one key `$ref`, string); `collectReferences(content): { path: string; key: string }[]` (paths dotted, root-relative, no `content.` prefix); `InUseException(usedBy: { key; locale }[])` → 409 `{ error: 'in_use', message: 'This document is referenced by other documents; remove those references first.', usedBy }`; `GET …/documents/{key}/references?locale=` → `{ usedBy: [{ key, locale, path }] }`.

- [ ] **Step 1: Failing tests**
`references.spec.ts`: walker over nested objects/arrays; `{ $ref: 'a', extra: 1 }` is not a reference; duplicates deduped in `refs[]` but every path reported; `$ref` non-string ignored.
`references.e2e-spec.ts`:
```ts
  it('extracts refs on save and lists who uses a document', async () => {
    await api.put('components/hero-a', 'en', { type: 'json', content: { title: 'A' }, schema: 'hero' }).expect(200)
    await api.put('_schemas/page', 'en', { type: 'json', content: PAGE_SCHEMA }).expect(200) // hero: x-quillet ref hero
    await api.put('pages/home', 'en', { type: 'json', content: { hero: { $ref: 'components/hero-a' } }, schema: 'page' }).expect(200)
    const res = await request(app.getHttpServer()).get(`/api/v1/projects/${slug}/envs/main/documents/components/hero-a/references`).set('Cookie', cookie).expect(200)
    expect(res.body).toEqual({ usedBy: [{ key: 'pages/home', locale: 'en', path: 'hero' }] })
  })

  it('checks a typed reference target on save', async () => {
    let res = await api.put('pages/bad', 'en', { type: 'json', content: { hero: { $ref: 'components/missing' } }, schema: 'page' }).expect(422)
    expect(res.body.fields).toEqual({ 'content.hero': 'No document at "components/missing".' })
    await api.put('components/not-a-hero', 'en', { type: 'json', content: {} }).expect(200)
    res = await api.put('pages/bad', 'en', { type: 'json', content: { hero: { $ref: 'components/not-a-hero' } }, schema: 'page' }).expect(422)
    expect(res.body.fields).toEqual({ 'content.hero': '"components/not-a-hero" is not a "hero" document.' })
    res = await api.put('pages/bad', 'en', { type: 'json', content: { hero: { $ref: 'pages/bad' } }, schema: 'page' }).expect(422)
    expect(res.body.fields).toEqual({ 'content.hero': 'A document cannot reference itself.' })
    res = await api.put('pages/bad', 'en', { type: 'json', content: { hero: { $ref: '_schemas/hero' } }, schema: 'page' }).expect(422)
    expect(res.body.fields).toEqual({ 'content.hero': 'Reserved documents cannot be referenced.' })
  })

  it('refuses deleting a referenced document, in every channel', async () => {
    let res = await api.delete('components/hero-a', 'en').expect(409)
    expect(res.body).toEqual({ error: 'in_use', message: 'This document is referenced by other documents; remove those references first.', usedBy: [{ key: 'pages/home', locale: 'en' }] })
    res = await cli.bulk({ deletions: [{ key: 'components/hero-a', locale: 'en' }], documents: [{ key: 'pages/other', locale: 'en', type: 'json', content: {} }] }).expect(409)
    expect(res.body.error).toBe('in_use')
    await api.get('pages/other', 'en').expect(404) // nothing applied
  })

  it('publishing a typed reference requires a published target', async () => {
    const res = await publishRaw([{ key: 'pages/home', locale: 'en' }]).expect(422)
    expect(res.body.fields).toEqual({ 'documents.0.content.hero': 'Publish "components/hero-a" first.' })
  })

  it('an untyped $ref is extracted but not checked', async () => {
    await api.put('free/a', 'en', { type: 'json', content: { any: { $ref: 'components/missing' } } }).expect(200)
    const res = await request(app.getHttpServer()).get(`/api/v1/projects/${slug}/envs/main/documents/components/missing/references`).set('Cookie', cookie).expect(200)
    expect(res.body.usedBy).toEqual([{ key: 'free/a', locale: 'en', path: 'any' }])
  })
```
- [ ] **Step 2: RED**, **Step 3: implement** (walker; `writeInSession`: collect → refuse self/reserved (422 at the path) → for each `x-quillet.ref` property path in the effective schema (a schema walker that yields `(dottedPath, refName)` for properties incl. nested objects/arrays with `items`), find the reference at that path in the content and check the target row `(key, any locale? — the requesting locale then default)`: exists+json+effective schema; set `document.refs`; `removeInSession`: `documents.exists({ projectId, envId, refs: key, deletedAt: null })` → `InUseException` with the first 50 referrers (session-consistent); `sync/bulk`: run the guard for all deletions inside the transaction before applying (like `assertBases`) — one 409 for the batch; publish: for typed refs the target's `publishedVersionId` must be set; references endpoint reads referrers' current version content to find paths (cap 200)).
- [ ] **Step 4: regen, run, commit** — `feat(api): extract and guard document references`.

---

### Task 5: Delivery — inline references, `_meta.refs`, invalidation through references

**Files:**
- Modify: `resolver.service.ts` (`resolve(ctx, key, locale, at, depth)` inlines), `documents/resolved.ts` (`_meta.refs`), `delivery/inputs.ts` (`refs` query 0..5, default 3), `delivery.controller.ts`, `delivery-cache.service.ts` (`referrersOf`), `delivery-invalidation.listener.ts`, `delivery-query.service.ts` (item `schema`), `openapi` views, spec §5.2/§6
- Test: `delivery.e2e-spec.ts` (`describe('references')`), `delivery-cache.spec.ts`

**Interfaces:**
- Produces: `ResolvedMeta.refs: ({ path; key; resolvedLocale; version } | { path; key; missing: true })[]`; query `refs` (integer 0–5); `DeliveryCacheService.invalidateReferrers(projectId, envId, key)`.

- [ ] **Step 1: Failing tests** (delivery.e2e-spec):
```ts
  it('inlines a published reference and reports it', async () => {
    // hero-a published v1 = { title: 'A' }; home published = { hero: { $ref: 'components/hero-a' } }
    const res = await read('pages/home').expect(200)
    expect(res.body.content).toEqual({ hero: { title: 'A' } })
    expect(res.body._meta.refs).toEqual([{ path: 'hero', key: 'components/hero-a', resolvedLocale: 'en', version: 1 }])
  })
  it('answers null for a missing or unpublished target and says so', …)   // { hero: null }, refs: [{ path: 'hero', key, missing: true }]
  it('stops at the depth limit and honours refs=0', …)                       // chain a→b→c→d with refs=1 → b inlined, c stays { $ref }; refs=0 → { $ref } untouched, _meta.refs []
  it('changes the ETag and the body when the referenced component is republished', async () => {
    const before = await read('pages/home').expect(200)
    await api.put('components/hero-a', 'en', { type: 'json', content: { title: 'A2' }, schema: 'hero' })
    await publish([{ key: 'components/hero-a', locale: 'en' }])
    const after = await read('pages/home').expect(200)
    expect(after.headers.etag).not.toBe(before.headers.etag)
    expect(after.body.content.hero.title).toBe('A2')
  })
  it('a de reader gets the de component with fallbacks reported per document', …) // resolvedLocale in refs entry
  it('list items carry the effective schema', …)
```
- [ ] **Step 2: RED**, **Step 3: implement** (resolver: after `decide`, `inline(content, depth, path)` — for each reference object, `await this.resolve(ctx, target, locale, at, depth - 1)` (no caching of inner reads; the outer page is what the cache stores), replace with `.content` or `null`, append meta; cycle protection by depth only; contentHash over the inlined payload; `_meta.refs` ordered by path. Listener: on `PUBLISH_CHANGED` for key K → `invalidate(K)` (existing) + `invalidateReferrers(K)` = find `documents.find({ projectId, envId, refs: K })` distinct keys → `invalidate` each (all locales) → and one more hop for those keys; then `bumpGeneration` (already). Query `refs=` parsed in `parseContentQuery`; a pinned `at` read inlines at the same instant).
- [ ] **Step 4: regen, run, commit** — `feat(api): inline references on delivery and invalidate through them`.

---

### Task 6: Types endpoint

**Files:**
- Create: `apps/api/src/schemas/types.generator.ts`, `types.controller.ts`
- Test: `apps/api/test/types.e2e-spec.ts` (+ a `tsc --noEmit` check of the output written to a temp file — `typescript` is a devDependency; use `ts.transpileModule`? No — use `ts.createProgram` on the temp file with `noEmit` and assert zero diagnostics)

**Interfaces:**
- Produces: `GET /projects/:p/envs/:e/types?draft=1` → `text/plain; charset=utf-8`, `ETag: W/"<sha256 of name:versionId pairs>"`, 304 on match; `generateTypes(schemas: { name: string; content: object }[]): Promise<string>`.

- [ ] **Step 1: Failing tests**: the golden shape from the design §5 (header comment, `Ref<T>`, one interface per published schema in name order, `Schemas` map); `x-quillet.ref` properties typed `Ref<Target>` (`Ref<unknown>` for `*`); bare `$ref` composed as the target interface; draft vs published (`?draft=1` sees a v2 field); ETag changes when a schema is published; 304 with `If-None-Match`; the emitted file passes `tsc --noEmit` (ESM `.d.ts`); auth: key with `content:read` OK, delivery key 403, anonymous 401.
- [ ] **Step 2: RED**, **Step 3: implement** (`json-schema-to-typescript`'s `compile(schema, name, { bannerComment: '', additionalProperties: false, declareExternallyReferenced: false, $refOptions: { resolve: { quillet: { canRead: /^[a-z0-9-]+$/, read: name → schema } } } })` — or pre-resolve bare `$ref`s into `$ref: '#/$defs/<name>'` with all schemas under `$defs`, which is simpler and deterministic: build one root schema `{ $defs: { hero: …, cta: … } }`, rewrite bare refs, compile each name with `declareExternallyReferenced: true` once via a wrapper `{ type: 'object', properties: { hero: {$ref:'#/$defs/hero'}, … }, required: [...] }` named `Schemas`, then post-process: `x-quillet.ref` properties are emitted by pre-rewriting them to `{ $ref: '#/$defs/<target>' }` wrapped as `Ref<>` — do this by emitting `Ref<T>` manually: replace those properties in the pre-processed schema with `{ tsType: 'Ref<Target>' }` (json-schema-to-typescript honours `tsType`). Record the chosen route.)
- [ ] **Step 4: regen, run, commit** — `feat(api): generate TypeScript types from published schemas`.

---

### Task 7: Spec, README, follow-through

**Files:**
- Modify: `docs/superpowers/specs/2026-09-09-quillet-cms-design.md` (§4.5 fields `schema`, `refs`; §4.8 `defaultSchema`; §5.1 new routes; §5.2 `refs` query + `_meta.refs`; §6 invalidation through refs; §13 slice 2 marked done with a pointer), `README.md` ("Schemas and references" walkthrough in the transcript style of the existing sections), `apps/api/.env.example` (nothing new — confirm), Notion pointers (controller)
- Test: `npm test` whole repo, `npm run openapi` no drift

- [ ] Steps: write the amendments; run everything; commit `docs: describe schemas, references and types in the spec and README`.

---

## Self-review

**Spec coverage:** §2.1 schema documents → T1; §2.2 binding → T2; §3 validation (save/publish/meta/`validate` action/engine/messages) → T1+T3; §4 references (shape, extraction, target checks, `in_use`, endpoint) → T4; §4.4 delivery (inline, depth, `_meta.refs`, invalidation, list `schema`) → T5; §5 types → T6; §7 security → T1 limits + T3 strict + T5 depth; §8 API tests → each task; §9 criteria 1–5 (server halves) → T1–T6. Dashboard (§6, criterion 6) → the dashboard plan.

**Placeholder scan:** T5/T6 tests are described by intent for the second and later cases (`…`) — the implementer writes them to the same assertion depth as the first case; every message string and path is fixed here. T6 leaves the generator's `$ref` strategy as a documented choice between two concrete routes.

**Type consistency:** `schemaNameOf`/`typeNameOf` (T1) are used by T2 (`schema` validation), T3 (compile cache keys), T6 (interface names); `collectReferences` paths (T4) are the `_meta.refs.path` and the references endpoint's `path` (T5/T4); `InUse` shape matches `base_mismatch`'s style (one code, a list); `EffectiveFolderSettings.defaultSchema` (T2) feeds `effectiveSchema` used in T3/T4/T5.

## Definition of done

- `npm test -w apps/api` green with the new suites; `npm run lint`; OpenAPI current; spec + README amended; Notion **Quillet 20** (Components & schemas — API) Done. The dashboard plan (Quillet 21) follows.
