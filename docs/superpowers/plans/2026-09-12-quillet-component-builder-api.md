# Quillet Component Builder — API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every API delta in §8 of the component builder design — the `x-quillet` keys a builder writes (`preview`, `order`, `singleton`, `translatable`, the `richtext`/`code`/`video`/`link` widgets, `language`) with the `_component` refusal, the block-list shape, the embed depth cap and the no-cycle rule; `_component` injected as a `const` when a schema is compiled; rich text sanitised on save and links validated; shared (non-translatable) fields refused in a translation and taken from the base in every merge; a derived `documents.preview`; the `_singletons/` folder with its two uniqueness refusals; a 409 `in_use` on deleting a bound component; and a types generator that emits a named interface per component, discriminated block-list unions, `Link` and the doc comment — all in `apps/api`, with `openapi.json`, the dashboard's generated types, the README and the spec kept current. The dashboard half (§3, §6, §6.7) is a separate plan.

**Architecture:** No new collection and no new module. The `schemas` module gains four pure files — one schema descent (`schema-paths.ts`) that answers every per-property question the write path asks (is this a reference, a rich text field, a link, a shared field), the composition rules (`composition.ts`), the sanitiser (`sanitise.ts`) and the preview extractor (`preview.ts`) — and `SchemasService` gains the environment-wide reads those rules need (`bodiesIn`) plus the three path lookups the write path and delivery call (`richtextPaths`, `linkPaths`, `sharedPaths`). `DocumentsService.writeInSession` grows three steps in the order the existing ones already run: sanitise before the body is validated, refuse a shared path in a translation, and derive `preview` beside `refs[]`. Shared paths reach delivery by giving `deepMergeWithFallbacks` a set of paths the base always wins at, which the resolver resolves from the published schema; that is the only change on the delivery surface besides serving `_singletons/`. `_singletons` joins `_index` and `_schemas` as a reserved key segment, and its implicit binding lands in the one `effectiveSchemaOf`. The types generator injects the same `_component` const the validator does, so the compiled copy and the `.d.ts` cannot disagree about the discriminant.

**Tech Stack:** NestJS 12 (ESM), Mongoose 9, ioredis 6, zod 4, ajv 8 + ajv-formats, `json-schema-to-typescript`, Jest 30 with `--experimental-vm-modules`, supertest, TypeScript 6.0.3; Node 26 via `source ~/.nvm/nvm.sh && nvm use 26`; Mongo (single-node replica set) and Redis on host 6381 from `docker compose up -d`. One new dependency: `sanitize-html` + `@types/sanitize-html`.

**Spec:** `docs/superpowers/specs/2026-09-12-quillet-component-builder-design.md` — §8 in full (this plan is §8), with §3–§5 and §7 as the statement of what the API must accept and emit and §9 as the test list. It extends `2026-09-11-quillet-components-design.md` (slice 2, built) and `2026-09-12-quillet-file-storage-design.md` (assets). Rulings from the slice this continues: `docs/superpowers/plans/2026-09-11-quillet-components-api-rulings.md` — in particular **R11** (the schema *binding* is read from the current folder settings on every surface, delivery included; only the schema *version* follows the surface), **R18/R19-I2** (no `$id` anywhere, stripped defensively before `addSchema`), **R19-I3** (`SCHEMA_CHANGED` post-commit, a per-environment generation checked at cache read), **R20** (409 `in_use.usedBy` is `{ key, locale }`; paths come from the references route), **R12** (`SchemaBatchCache` threaded through publish; the positional `documents.N` index is the *request's*), **R15** (`_meta.refs` budget, `refsTruncated`). House style: `docs/superpowers/plans/2026-09-11-quillet-components-api.md` and `2026-09-12-quillet-environment-promotion-api.md`.

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-cms`, branch `feat/component-builder-api` from `main`. No remote — **never push.** Merge locally when the final review is clean (standing authorisation).
- **Ordered after two slices, not flagged.** `feat/file-storage-api` and the locales/environments work are merged into `main` **before** this branch starts. Spec §3.5 and §11 say so in writing ("the plans are ordered, no flag is read"). From file storage this plan inherits `x-quillet.widget: image | file` with `accept`/`maxBytes`, `{ "$asset": id }`, `documents.assets[]`, `_meta.assets`, the `Asset`/`ResolvedAsset` declarations in the types generator, and the reserved schema names `asset` and `resolved-asset`; from locales/environments it inherits region-qualified locales. A task that widens one of those enums or sentences says so where it does.
- **Node 26**, every command after `source ~/.nvm/nvm.sh && nvm use 26`; `docker compose up -d` first (Mongo replica set on 27017, Redis on **6381**).
- **TypeScript 6.0.3** across the workspace (the root `devDependencies` and the `openapi-typescript` override both pin it). Do not raise it here.
- **One new dependency, verified at install:** `sanitize-html` 2.17.7 and `@types/sanitize-html` 2.16.1 in `apps/api`. Run `npm view sanitize-html version` and `npm view @types/sanitize-html version` and use what they print, never what this line recalls; if either has moved, use the printed version and say so in the commit body. **Nothing else is added** — no `jsdom`, no DOMPurify, no drag-and-drop or editor package (those are the dashboard's).
- **Suites:** `npm test -w apps/api` (Jest; the count the first run prints is the base — it stays green and grows, and no case is removed to make another pass), `npm run lint` at the root (eslint per package **and** `prettier --check`), `npm run openapi` regenerating `openapi.json` **committed with every contract change** (the drift test in `test/openapi.spec.ts` is byte-for-byte), `npm run api:types` for `apps/dashboard/src/api/schema.d.ts` in the last task. **Never two Jest runs at once** — each worker owns a Redis database and a parallel run would flush another's.
- **OpenAPI descriptions are part of the behaviour.** A task that changes what a route does amends that route's `description` in the same commit. A behaviour the document does not describe is a behaviour clients cannot rely on.
- **Error envelopes:** 422 `validation_failed` with `fields` keyed by dotted request path (`content.properties.headline.x-quillet.language`, `documents.3.content.blurb`, `schema`, `key`, `locale`, `_form`); 409 `in_use` `{ error, message, usedBy: [{ key, locale }] }` — **one envelope, two sentences** after this plan (`IN_USE` for a document, `COMPONENT_IN_USE` for a component). No new machine code. Messages are sentences a person reads; never raw ajv output.
- **Every sentence the spec quotes is the copy.** The 422 strings in §8.1, §8.2, §8.4, §8.5, §8.6 and §4.2–§4.3 are written here verbatim and are asserted character for character in the tests. Where the spec is silent (a root `title`/`description` bound) this plan fixes the copy and the self-review says so.
- **Region-qualified locales in every fixture:** `en-US` and `de-DE`, never `en`/`de`. `createProject(app, cookie, { defaultLocale: 'en-US', locales: ['en-US', 'de-DE'] })`.
- **One home per shared answer:** `documentFilter`/`identityOf`/`SLUG_PATTERN`/`CONTENT_HASH_PATTERN`/`effectiveSchemaOf` have one definition each and this plan adds none beside them. `fields._form` is where a refusal with no input goes.
- **Events are post-commit and awaited:** `SCHEMA_CHANGED`, `PUBLISH_CHANGED` and `FOLDER_SETTINGS_CHANGED` are raised with `emitAsync` after the transaction commits, through the existing `announceSchema` / `announceSettings` helpers. Nothing in this plan raises an event inside a transaction.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`; comment voice matches the surrounding code — short docblocks that say *why*.
- **Commits:** conventional prefix, imperative subject, a body that says why. **No AI/Claude attribution, no `Co-Authored-By`, no session trailers — ever.**
- **The spec is binding; keep it true.** A task that decides something the spec left open amends the spec paragraph in the same commit, and Task 7 writes the §11 confirmations.

## What the dashboard plan is promised

`docs/superpowers/plans/2026-09-12-quillet-component-builder-dashboard.md` recorded nine places where the spec and the code needed the API half settled. Each is settled here, and each has a task and a test:

| The dashboard's point | The API's half | Where |
|---|---|---|
| 1. Native date controls were refused, so the storage format has to be stated | `format: "date"` stores `YYYY-MM-DD`; `format: "date-time"` stores RFC 3339 **with an offset** — ajv-formats refuses a local time with no zone, and delivery serves the string exactly as stored | Task 1, `SCHEMA_FORMATS`' docblock and its e2e case; Task 7's README |
| 2. `format` is an allow-list | The API's six, now refused **at the gate** with `FORMAT_CHOICES` rather than at compile as "This schema does not compile" | Task 1, Steps 5 and 1 |
| 3. `x-quillet` keys are an allow-list, not wholesale | `.strict()` on the zod shape and `additionalProperties: false` on the keyword meta-schema, both asserted | Task 1, Step 10 |
| 4. Embedding is capped at five `$ref` levels, not one | `MAX_EMBED_DEPTH = 5` along `$ref` edges, measured in both directions; inline object nesting is bounded only by `MAX_NESTING_DEPTH` (64) and its drawability is the form rule's business, not a refusal | Task 1, `composition.ts` and Step 10 |
| 5. A block list is `items.oneOf` of bare `$ref`s | `BLOCKS_BY_NAME` at `content.<path>.items.oneOf.<n>` | Task 1, Step 5 |
| 6. The browser's compile must mirror the `_component` injection | The rule is published in `schemas.list` and `documents.put`: added to the compiled copy's `properties` as `{ "const": "<own name>" }`, first, never in `required`, on every schema loaded, never stored | Task 2, Step 6 |
| 7. `default` before `const`/`enum[0]` when seeding | The API seeds **nothing** and applies no default anywhere: it validates one at the gate, and delivery serves a body as stored (§3.6). Seeding is the dashboard's, from `quillet/schemas/*.json` — the one place defaults live | Task 1, Step 10; Task 7's README |
| 8. A bound component's 409 carries its own sentence | `COMPONENT_IN_USE = 'This component is in use.'` under the existing `in_use` code, same envelope | Task 6, Step 5 |
| 9. A group and an embedded component are both objects in the body | The marker distinguishes them: an embedded component's body may carry `_component`, and a group's may not — a group is not a registered schema, so `additionalProperties: false` refuses it as an unknown field | Task 2, Step 5's case; Task 7's README |

---

## File Structure

```
apps/api/src/schemas/
  x-quillet.ts                    zod + keyword meta-schema gain order, preview, singleton, translatable,
                                  language and the richtext/code/video/link widgets; WIDGETS, CODE_LANGUAGES
  meta-validation.ts              root title/description; checkXQuillet takes the node; order/preview/
                                  singleton placement; language; default; _component; the block-list oneOf
  composition.ts                  NEW — COMPONENT_KEY, MAX_EMBED_DEPTH, withComponent(), embedGraphOf(),
                                  cycleFrom(), depthOf(), deepestEmbedder(), the two sentences
  schema-paths.ts                 NEW — one descent: propertyPathsOf(schema, resolve) → SchemaPath[]
                                  (path pattern, ref, widget, translatable); referencePropertiesOf re-expressed over it
  sanitise.ts                     NEW — RICH_TEXT_TAGS/ATTRIBUTES/SCHEMES, sanitiseRichText(), sanitiseAt()
  links.ts                        NEW — LINK_SCHEMES, validateLink(), linkRefsOf(), the four sentences
  preview.ts                      NEW — PREVIEW_LIMIT, previewFieldOf(), previewOf()
  singletons.ts                   NEW — SINGLETONS_PREFIX, singletonNameOf(), isSingletonKey(), the sentences
  schema-key.ts                   RESERVED_SCHEMA_NAMES gains 'link'
  schema-walk.ts                  forEachSchemaNode visitor gains the node's parent keyword (block-list checks)
  ajv.ts                          createAjv({ verbose: true }) so a oneOf failure can name the components
  humanise.ts                     oneOf → "Must be one of: …  — say which with `_component`."
  schemas.service.ts              ContentScope reads; bodiesIn(); richtextPaths(); linkPaths(); sharedPaths();
                                  assertComposable(); withComponent() in compile()
  schema-validation.service.ts    SchemaSummary title/fields/embeds/singleton; ValidateResult.preview;
                                  shared paths in the merge; MAX_SCANNED exported
  types.generator.ts              _component literal first; Link; the doc comment pinned
  views.ts / views.schema.ts      SchemaSummary + title/fields/embeds/singleton; ValidateResult + preview
apps/api/src/documents/
  key.util.ts                     SINGLETONS_SEGMENT, the grammar exemption, singletonFolderOf()
  inputs.ts                       isFolderPrefix accepts _singletons/; assertSchemaDocument keeps the pure half
  context.ts                      ContentScope, scopeOf(), documentFilterIn()
  merge.ts                        deepMergeWithFallbacks(base, override, path, shared)
  bound.ts                        NEW — boundTo(): the one bounded scan, MAX_SCANNED, BoundRow
  bases.ts                        mergedBody(hasBase, base, content, shared)
  documents.service.ts            sanitise → shared-path refusal → preview; singleton rules; component in_use
  documents-query.service.ts      listing + references carry preview; references reports link paths
  publishing.service.ts           shared paths in the published merge
  resolver.service.ts             ResolveContext = ContentScope; shared paths in the delivery merge
  views.ts / views.schema.ts      SCHEMA_SOURCES + 'singleton'; effectiveSchemaOf takes the key;
                                  DocumentView.preview; ReferenceUse.preview
  schemas/document.schema.ts      + preview: string | null
  documents.controller.ts         put/delete/references descriptions
apps/api/src/common/errors/in-use.ts   InUseException(usedBy, message); COMPONENT_IN_USE
apps/api/src/sync/sync.service.ts      the component deletion guard for a batch
apps/api/src/delivery/inputs.ts        the delivery-side note that _singletons/ is served
apps/api/test/
  composition.spec.ts, schema-paths.spec.ts, sanitise.spec.ts, preview.spec.ts   NEW (unit)
  components.e2e-spec.ts                                                        NEW (§8.1–§8.7)
  fixtures/component-types.d.ts                                                 NEW (the types golden file)
  meta-validation.spec.ts, humanise.spec.ts, merge.spec.ts, key.util.spec.ts,
  references.spec.ts, types.spec.ts, schemas.e2e-spec.ts, documents.e2e-spec.ts,
  references.e2e-spec.ts, delivery.e2e-spec.ts, sync.e2e-spec.ts, types.e2e-spec.ts,
  views.e2e-spec.ts, openapi.spec.ts                                            cases
openapi.json, apps/dashboard/src/api/schema.d.ts                                regenerated per task
README.md                                                                       "Components" section
docs/superpowers/specs/2026-09-12-quillet-component-builder-design.md            §8.6, §11 confirmations
```

---

### Task 1: What a component may say — `x-quillet`, the block list, depth and cycles

Everything a builder writes, refused or accepted at the gate. The pure rules go in `meta-validation.ts` and are unit-tested there; the two that have to read the environment — the embed depth and the cycle — go in `SchemasService.assertComposable`, called from `writeInSession` right after the schema has been compiled, because both read the environment's other schema bodies and must see the batch's own entries first (§4.3).

**Files:**
- Create: `apps/api/src/schemas/composition.ts`
- Modify: `apps/api/src/schemas/x-quillet.ts`, `apps/api/src/schemas/meta-validation.ts`, `apps/api/src/schemas/schema-walk.ts`, `apps/api/src/schemas/schema-key.ts`, `apps/api/src/schemas/schemas.service.ts`, `apps/api/src/documents/context.ts`, `apps/api/src/documents/documents.service.ts`
- Test: `apps/api/test/meta-validation.spec.ts`, `apps/api/test/composition.spec.ts` (new), `apps/api/test/schemas.e2e-spec.ts`, `apps/api/test/components.e2e-spec.ts` (new)

**Interfaces:**
- Produces: `FORMAT_CHOICES`, `SCHEMA_FORMATS` (moved out of `ajv.ts` so the gate and the engine read one list); `WIDGETS = ['textarea','markdown','richtext','code','image','video','file','link'] as const`, `Widget`, `STRING_WIDGETS`, `OBJECT_WIDGETS`, `CODE_LANGUAGES = ['plain','javascript','typescript','jsx','tsx','json','html','css','markdown','yaml','python','sql','shell'] as const`, `CodeLanguage`; `xQuilletSchema` gaining `order`, `preview`, `singleton`, `translatable`, `language`; `MAX_ORDER_ENTRIES = 100`, `MAX_TITLE_LENGTH = 80`, `MAX_DESCRIPTION_LENGTH = 500`; the sentences `PREVIEW_IS_ROOT`, `notAField`, `PREVIEW_MUST_BE_TEXT`, `notAFieldOfObject`, `listedTwice`, `missingFromOrder`, `ORDER_NEEDS_PROPERTIES`, `SINGLETON_IS_ROOT`, `WIDGET_CHOICES`, `CODE_NEEDS_LANGUAGE`, `LANGUAGE_CHOICES`, `LANGUAGE_NEEDS_CODE`, `WIDGET_NEEDS_OBJECT`, `BAD_DEFAULT`, `NO_DEFAULT_HERE`, `COMPONENT_RESERVED`, `BLOCKS_BY_NAME`, `TITLE_TOO_LONG`, `EMPTY_TITLE`, `DESCRIPTION_TOO_LONG`; `COMPONENT_KEY = '_component'`, `MAX_EMBED_DEPTH = 5`, `withComponent(body, name)`, `EmbedGraph`, `embedGraphOf(bodies)`, `cycleFrom(name, graph)`, `depthOf(name, graph)`, `deepestEmbedder(name, graph)`, `wouldCycle(self, through)`, `wouldNest(name, depth)`; `ContentScope`, `scopeOf(ctx)`, `documentFilterIn(scope, key, locale)`; `SchemasService.bodiesIn(scope, mode, options)`, `SchemasService.assertComposable(ctx, name, content, session, cache?)`; `SchemaVisitor` gaining a third argument.
- Consumes: nothing from other tasks.

- [ ] **Step 1: Write the failing unit tests**

`apps/api/test/meta-validation.spec.ts` — add the imports and a new top-level `describe` at the end of the file:

```ts
import {
  BAD_DEFAULT,
  BLOCKS_BY_NAME,
  CODE_NEEDS_LANGUAGE,
  COMPONENT_RESERVED,
  DESCRIPTION_TOO_LONG,
  EMPTY_TITLE,
  LANGUAGE_CHOICES,
  LANGUAGE_NEEDS_CODE,
  NO_DEFAULT_HERE,
  ORDER_NEEDS_PROPERTIES,
  PREVIEW_IS_ROOT,
  PREVIEW_MUST_BE_TEXT,
  SINGLETON_IS_ROOT,
  TITLE_TOO_LONG,
  WIDGET_CHOICES,
  WIDGET_NEEDS_OBJECT,
  listedTwice,
  missingFromOrder,
  notAField,
  notAFieldOfObject,
} from '../src/schemas/meta-validation'

/** A component with two text fields, which most cases below bend one rule of. */
function component(extra: Record<string, unknown> = {}): unknown {
  return {
    type: 'object',
    title: 'Hero',
    properties: { headline: { type: 'string' }, blurb: { type: 'string' } },
    required: ['headline'],
    additionalProperties: false,
    'x-quillet': { order: ['headline', 'blurb'] },
    ...extra,
  }
}

describe('the component settings', () => {
  it('accepts everything the builder writes', () => {
    expect(
      validateSchemaDocument(
        component({
          description: 'The block at the top of a landing page.',
          'x-quillet': { preview: 'headline', order: ['headline', 'blurb'], singleton: true },
        }),
      ),
    ).toBeNull()
  })

  it('bounds the root title and description', () => {
    expect(validateSchemaDocument(component({ title: 'x'.repeat(81) }))).toEqual({
      'content.title': TITLE_TOO_LONG,
    })
    expect(validateSchemaDocument(component({ title: '' }))).toEqual({
      'content.title': EMPTY_TITLE,
    })
    expect(validateSchemaDocument(component({ description: 'x'.repeat(501) }))).toEqual({
      'content.description': DESCRIPTION_TOO_LONG,
    })
  })

  it('checks the preview field names a root text field, at the root', () => {
    expect(
      validateSchemaDocument(component({ 'x-quillet': { order: ['headline', 'blurb'], preview: 'foo' } })),
    ).toEqual({ 'content.x-quillet.preview': notAField('foo') })

    const notText = {
      type: 'object',
      properties: { count: { type: 'number' } },
      'x-quillet': { order: ['count'], preview: 'count' },
    }
    expect(validateSchemaDocument(notText)).toEqual({
      'content.x-quillet.preview': PREVIEW_MUST_BE_TEXT,
    })

    const nested = {
      type: 'object',
      properties: {
        address: {
          type: 'object',
          properties: { city: { type: 'string' } },
          'x-quillet': { order: ['city'], preview: 'city' },
        },
      },
      'x-quillet': { order: ['address'] },
    }
    expect(validateSchemaDocument(nested)).toEqual({
      'content.properties.address.x-quillet.preview': PREVIEW_IS_ROOT,
    })
  })

  it('checks order names every property of its own object, once', () => {
    expect(
      validateSchemaDocument(component({ 'x-quillet': { order: ['headline', 'foo'] } })),
    ).toEqual({ 'content.x-quillet.order.1': notAFieldOfObject('foo') })
    expect(
      validateSchemaDocument(component({ 'x-quillet': { order: ['headline', 'headline'] } })),
    ).toEqual({ 'content.x-quillet.order.1': listedTwice('headline') })
    expect(validateSchemaDocument(component({ 'x-quillet': { order: ['headline'] } }))).toEqual({
      'content.x-quillet.order': missingFromOrder('blurb'),
    })
    // A property has no properties of its own, so it has no order either.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { order: ['a'] } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.order': ORDER_NEEDS_PROPERTIES })
  })

  it('keeps singleton at the root', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { singleton: true } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.singleton': SINGLETON_IS_ROOT })
  })

  it('names the widgets it knows, and what each one needs', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { body: { type: 'string', 'x-quillet': { widget: 'wysiwyg' } } },
      }),
    ).toEqual({ 'content.properties.body.x-quillet.widget': WIDGET_CHOICES })

    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { snippet: { type: 'string', 'x-quillet': { widget: 'code' } } },
      }),
    ).toEqual({ 'content.properties.snippet.x-quillet.widget': CODE_NEEDS_LANGUAGE })

    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { snippet: { type: 'string', 'x-quillet': { widget: 'code', language: 'cobol' } } },
      }),
    ).toEqual({ 'content.properties.snippet.x-quillet.language': LANGUAGE_CHOICES })

    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { body: { type: 'string', 'x-quillet': { widget: 'markdown', language: 'json' } } },
      }),
    ).toEqual({ 'content.properties.body.x-quillet.language': LANGUAGE_NEEDS_CODE })

    // `video` and `link` join `image` and `file` under the object rule.
    for (const widget of ['video', 'link'] as const) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { slot: { type: 'string', 'x-quillet': { widget } } },
        }),
      ).toEqual({ [`content.properties.slot.x-quillet`]: WIDGET_NEEDS_OBJECT })
    }
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          clip: { type: 'object', 'x-quillet': { widget: 'video' } },
          more: { type: 'object', 'x-quillet': { widget: 'link' } },
          prose: { type: 'string', 'x-quillet': { widget: 'richtext' } },
        },
      }),
    ).toBeNull()
  })

  it('names the formats it knows, and says what each one stores', () => {
    // The allow-list the engine registers, refused at the *gate* now rather
    // than at compile: a format nothing validates is a rule that silently
    // never runs, and the author is the person holding it.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          on: { type: 'string', format: 'date' },
          at: { type: 'string', format: 'date-time' },
          site: { type: 'string', format: 'uri' },
          mail: { type: 'string', format: 'email' },
          // Accepted by the API and not written by the builder: they make a
          // schema form-editable but not buildable (§3.7).
          clock: { type: 'string', format: 'time' },
          id: { type: 'string', format: 'uuid' },
        },
      }),
    ).toBeNull()
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { host: { type: 'string', format: 'hostname' } },
      }),
    ).toEqual({ 'content.properties.host.format': FORMAT_CHOICES })
  })

  it('accepts translatable on any property and inside an array', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sku: { type: 'string', 'x-quillet': { translatable: false } },
          sizes: {
            type: 'array',
            items: { type: 'string', 'x-quillet': { translatable: false } },
          },
        },
      }),
    ).toBeNull()
  })

  it('measures a default against the property that carries it', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', maxLength: 3, default: 'toolong' } },
      }),
    ).toEqual({ 'content.properties.headline.default': BAD_DEFAULT })
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', maxLength: 30, default: 'Hello' } },
      }),
    ).toBeNull()
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' }, default: {} } },
      }),
    ).toEqual({ 'content.properties.hero.default': NO_DEFAULT_HERE })
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] }, default: [] },
        },
      }),
    ).toEqual({ 'content.properties.sections.default': NO_DEFAULT_HERE })
  })

  it('reserves `_component` as an author’s property, at any depth', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { _component: { type: 'string' } },
      }),
    ).toEqual({ 'content.properties._component': COMPONENT_RESERVED })
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          address: { type: 'object', properties: { _component: { type: 'string' } } },
        },
      }),
    ).toEqual({
      'content.properties.address.properties._component': COMPONENT_RESERVED,
    })
  })

  it('lets a block list name components and nothing else', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sections: {
            type: 'array',
            items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
            maxItems: 20,
          },
        },
      }),
    ).toBeNull()
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sections: {
            type: 'array',
            items: { oneOf: [{ $ref: 'hero' }, { type: 'object', properties: {} }] },
          },
        },
      }),
    ).toEqual({ 'content.properties.sections.items.oneOf.1': BLOCKS_BY_NAME })
    // A pointer is not a component name, and neither is a `$ref` with siblings.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sections: { type: 'array', items: { oneOf: [{ $ref: '#/$defs/x' }] }, $defs: {} },
        },
      }),
    ).toEqual({ 'content.properties.sections.items.oneOf.0': BLOCKS_BY_NAME })
  })
})
```

`apps/api/test/composition.spec.ts` (new):

```ts
import {
  COMPONENT_KEY,
  MAX_EMBED_DEPTH,
  cycleFrom,
  depthOf,
  deepestEmbedder,
  embedGraphOf,
  withComponent,
  wouldCycle,
  wouldNest,
} from '../src/schemas/composition'

/** `page → section → card`, as three stored bodies. */
const CHAIN = new Map<string, Record<string, unknown>>([
  ['page', { type: 'object', properties: { s: { $ref: 'section' } } }],
  ['section', { type: 'object', properties: { c: { $ref: 'card' } } }],
  ['card', { type: 'object', properties: { label: { type: 'string' } } }],
])

describe('withComponent', () => {
  it('adds an optional `_component` const and leaves everything else alone', () => {
    const body = {
      type: 'object',
      properties: { label: { type: 'string' } },
      required: ['label'],
      additionalProperties: false,
    }
    const compiled = withComponent(body, 'cta') as Record<string, unknown>

    expect(compiled.properties).toEqual({
      [COMPONENT_KEY]: { const: 'cta' },
      label: { type: 'string' },
    })
    // First, so the generated interface leads with the discriminant.
    expect(Object.keys(compiled.properties as object)).toEqual([COMPONENT_KEY, 'label'])
    expect(compiled.required).toEqual(['label'])
    expect(compiled.additionalProperties).toBe(false)
    // A copy: the stored body is never touched.
    expect(body.properties).toEqual({ label: { type: 'string' } })
  })

  it('leaves a body that is not an object schema with properties as it is', () => {
    expect(withComponent({ type: 'string' }, 'odd')).toEqual({ type: 'string' })
  })
})

describe('the embed graph', () => {
  it('reads every bare $ref as an edge, block lists included', () => {
    const graph = embedGraphOf(
      new Map([
        [
          'page',
          {
            type: 'object',
            properties: {
              hero: { $ref: 'hero' },
              sections: { type: 'array', items: { oneOf: [{ $ref: 'cta' }, { $ref: 'faq' }] } },
              related: { type: 'object', 'x-quillet': { ref: 'page' } },
            },
          },
        ],
      ]),
    )
    // The reference property is a pointer, not an embedding (§4.3).
    expect(graph.get('page')?.map((edge) => edge.name)).toEqual(['hero', 'cta', 'faq'])
    expect(graph.get('page')?.[1]).toEqual({
      name: 'cta',
      path: ['properties', 'sections', 'items', 'oneOf', '0', '$ref'],
    })
  })

  it('measures a chain from its root and finds its deepest embedder', () => {
    const graph = embedGraphOf(CHAIN)
    expect(depthOf('page', graph)).toBe(2)
    expect(depthOf('card', graph)).toBe(0)
    expect(deepestEmbedder('card', graph)).toBe(2)
    expect(deepestEmbedder('page', graph)).toBe(0)
  })

  it('stops at a cycle rather than counting round it', () => {
    const graph = embedGraphOf(
      new Map([
        ['page', { type: 'object', properties: { s: { $ref: 'section' } } }],
        ['section', { type: 'object', properties: { p: { $ref: 'page' } } }],
      ]),
    )
    expect(cycleFrom('page', graph)).toEqual({ through: 'section', path: ['properties', 's', '$ref'] })
    expect(cycleFrom('section', graph)).toEqual({ through: 'page', path: ['properties', 'p', '$ref'] })
    expect(depthOf('page', graph)).toBe(Number.POSITIVE_INFINITY)
  })

  it('says nothing about a graph with no cycle', () => {
    expect(cycleFrom('page', embedGraphOf(CHAIN))).toBeNull()
  })

  it('words the two refusals', () => {
    expect(wouldCycle('page', 'section')).toBe('`page` would contain itself through `section`.')
    expect(wouldNest('card', MAX_EMBED_DEPTH + 1)).toBe(
      'Embedding `card` here would nest components 6 levels deep; the limit is 5.',
    )
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && docker compose up -d && npm test -w apps/api -- meta-validation composition.spec`
Expected: FAIL — `composition` has no module; `WIDGET_CHOICES` and the rest are not exported; `validateSchemaDocument` accepts `order: ['headline']` and `_component`.

- [ ] **Step 3: Widen the keyword**

`apps/api/src/schemas/x-quillet.ts` — replace the file's two declarations with these (the docblocks that are already there stay; only the shapes below change):

```ts
/**
 * Every widget a property may ask for.
 *
 * One list rather than one per type, with the two halves named separately: the
 * `widget` a string may carry and the `widget` an object may carry are disjoint
 * sets, and that is a rule about two keywords at once — which is why it lives
 * in `meta-validation` and only the union lives here.
 *
 * `image` and `file` arrived with file storage (§8.2 there); `richtext`,
 * `code`, `video` and `link` are this slice's.
 */
export const WIDGETS = [
  'textarea',
  'markdown',
  'richtext',
  'code',
  'image',
  'video',
  'file',
  'link',
] as const

export type Widget = (typeof WIDGETS)[number]

/** The widgets that describe a string body. */
export const STRING_WIDGETS: readonly Widget[] = ['textarea', 'markdown', 'richtext', 'code']

/** The widgets that describe an object body: an asset, or a link. */
export const OBJECT_WIDGETS: readonly Widget[] = ['image', 'video', 'file', 'link']

/**
 * The languages a `code` field may declare.
 *
 * A fixed list because the dashboard loads a CodeMirror language package per
 * entry (§8.2) and the generated types say `string` whichever it is: a language
 * nothing can highlight is a field that silently loses its only feature.
 */
export const CODE_LANGUAGES = [
  'plain',
  'javascript',
  'typescript',
  'jsx',
  'tsx',
  'json',
  'html',
  'css',
  'markdown',
  'yaml',
  'python',
  'sql',
  'shell',
] as const

export type CodeLanguage = (typeof CODE_LANGUAGES)[number]

/** What a `widget` outside the list is told. */
export const WIDGET_CHOICES = `Choose one of: ${WIDGETS.join(', ')}.`

/** What a `language` outside the list is told. */
export const LANGUAGE_CHOICES = `Choose one of: ${CODE_LANGUAGES.join(', ')}.`

/** The one extension keyword a schema may carry, and everything it may say. */
export const xQuilletSchema = z
  .object({
    ref: z
      .string()
      .regex(/^(\*|[a-z0-9][a-z0-9-]*)$/, 'Name a schema, or "*" for any document.')
      .optional(),
    widget: z.enum(WIDGETS, WIDGET_CHOICES).optional(),
    language: z.enum(CODE_LANGUAGES, LANGUAGE_CHOICES).optional(),
    label: z.string().max(80, 'Use at most 80 characters.').optional(),
    help: z.string().max(200, 'Use at most 200 characters.').optional(),
    // `true` is the default and may be written, so the flag is a boolean rather
    // than the literal `false`: a builder that writes what it means is easier
    // to read than one that writes a field's absence.
    translatable: z.boolean('Choose yes or no.').optional(),
    // Content, not presentation: `contentHash` canonicalises objects by sorted
    // key, so a reorder that lived in key position would hash equal to the head
    // and be dropped as a no-op (§2.2).
    order: z
      .array(z.string('Name a field.'), 'List the fields in display order.')
      .min(1, 'List at least one field.')
      .max(MAX_ORDER_ENTRIES, `List at most ${MAX_ORDER_ENTRIES} fields.`)
      .optional(),
    preview: z.string('Name a field.').optional(),
    // Only `true` is meaningful: a component that is not a singleton simply
    // does not carry the key, and `false` would be a second way to say nothing.
    singleton: z.literal(true, 'Leave singleton out unless it is true.').optional(),
    // From file storage §8.2, unchanged here and listed so `strict()` keeps
    // accepting them.
    accept: z.array(z.string()).optional(),
    maxBytes: z.number().int().positive().optional(),
  })
  .strict()
```

and the keyword meta-schema below it:

```ts
export const xQuilletKeyword: KeywordDefinition = {
  keyword: 'x-quillet',
  metaSchema: {
    type: 'object',
    properties: {
      ref: { type: 'string', pattern: '^(\\*|[a-z0-9][a-z0-9-]*)$' },
      widget: { enum: [...WIDGETS] },
      language: { enum: [...CODE_LANGUAGES] },
      label: { type: 'string', maxLength: 80 },
      help: { type: 'string', maxLength: 200 },
      translatable: { type: 'boolean' },
      order: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        maxItems: MAX_ORDER_ENTRIES,
      },
      preview: { type: 'string' },
      singleton: { const: true },
      accept: { type: 'array', items: { type: 'string' } },
      maxBytes: { type: 'integer', exclusiveMinimum: 0 },
    },
    additionalProperties: false,
  },
}
```

with `MAX_ORDER_ENTRIES` declared at the top of the file:

```ts
/**
 * How many fields one object's `order` may name.
 *
 * The builder's own bound (§3.3: 100 at the root, 50 in a group), stated here
 * because the API is the one that has to hold it — a form cannot be the limit
 * on what a `sync/bulk` may push.
 */
export const MAX_ORDER_ENTRIES = 100
```

- [ ] **Step 4: Teach the walk which keyword it is under**

`apps/api/src/schemas/schema-walk.ts` — the block-list check has to know that a `oneOf` entry is in `items` position, and the `_component` check has to know a node is a member of `properties`. Both are one fact: which keyword reached this node. Change the visitor's contract and thread it:

```ts
/** What one visit is told: the node, the dotted path of keys, and the keyword above it. */
export type SchemaVisitor = (
  node: Record<string, unknown>,
  path: string[],
  parent: string | null,
) => void
```

```ts
export function forEachSchemaNode(
  node: unknown,
  visit: SchemaVisitor,
  path: string[] = [],
  parent: string | null = null,
): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => forEachSchemaNode(item, visit, [...path, String(index)], parent))
    return
  }
  if (node === null || typeof node !== 'object') return
  const object = node as Record<string, unknown>

  visit(object, path, parent)

  for (const [keyword, value] of Object.entries(object)) {
    if (DATA_KEYWORDS.has(keyword)) continue
    if (SCHEMA_MAPS.has(keyword)) {
      walkMap(value, visit, [...path, keyword], keyword)
      continue
    }
    forEachSchemaNode(value, visit, [...path, keyword], keyword)
  }
}
```

`walkMap` takes and passes the keyword the same way; `bareRefsIn`'s visitor ignores the third argument. An array member keeps its container's keyword — `oneOf`'s entries are reached as `parent === 'oneOf'`, which is what the block-list rule asks about together with the path.

- [ ] **Step 5: Write the pure rules**

`apps/api/src/schemas/meta-validation.ts` — add the bounds and sentences beside the existing ones:

```ts
/** The longest a component's title may be (§2.1: 1–80 characters). */
export const MAX_TITLE_LENGTH = 80

/** The longest a component's description may be (§2.1: 0–500 characters). */
export const MAX_DESCRIPTION_LENGTH = 500

export const TITLE_TOO_LONG = `Use at most ${MAX_TITLE_LENGTH} characters.`
export const DESCRIPTION_TOO_LONG = `Use at most ${MAX_DESCRIPTION_LENGTH} characters.`

/**
 * What an empty root `title` is told.
 *
 * The spec bounds the title at 1–80 characters and does not word the lower
 * end, so this plan does: absent is a component the dashboard labels by its
 * name, and an empty string is a title somebody deleted half of.
 */
export const EMPTY_TITLE = 'Enter a title, or leave it out.'

export const PREVIEW_IS_ROOT = "preview is a setting of the component's root."
export const PREVIEW_MUST_BE_TEXT = 'The preview field must be a text field.'
export const notAField = (name: string): string => `"${name}" is not a field of this component.`
export const notAFieldOfObject = (name: string): string =>
  `"${name}" is not a field of this object.`
export const listedTwice = (name: string): string => `"${name}" is listed twice.`
export const missingFromOrder = (name: string): string => `List every field: "${name}" is missing.`
export const ORDER_NEEDS_PROPERTIES = 'order belongs on an object with properties.'
export const SINGLETON_IS_ROOT = "singleton is a setting of the component's root."
export const CODE_NEEDS_LANGUAGE = 'code needs a language.'
export const LANGUAGE_NEEDS_CODE = 'language needs widget "code".'

/** The object rule file storage stated, widened by `video` and `link` (§8.1). */
export const WIDGET_NEEDS_OBJECT =
  'An image, video, file or link property must have type "object".'

export const BAD_DEFAULT = "The default must satisfy the field's own rules."
export const NO_DEFAULT_HERE = 'This kind of field cannot have a default.'
export const COMPONENT_RESERVED = '`_component` is reserved for block lists.'
export const BLOCKS_BY_NAME = 'A block list may only list components by name.'

/**
 * What a `format` outside the engine's allow-list is told.
 *
 * Refused here rather than at compile, which is where `strict` bit before: an
 * unregistered format is a perfectly valid *document* by the meta-schema, so it
 * was stored and then turned every save of every document under the schema into
 * "This schema does not compile" — a sentence about ajv, shown to whoever
 * referenced it. The rule is the same six formats §8.1 keeps; only the moment
 * and the wording move.
 */
export const FORMAT_CHOICES = `Choose one of: ${SCHEMA_FORMATS.join(', ')}.`
```

`SCHEMA_FORMATS` moves out of `ajv.ts` (where it is the private `FORMATS`) into `x-quillet.ts` and is imported by both, so the gate and the engine cannot disagree about the list:

```ts
/**
 * The formats a schema author may name.
 *
 * An allow-list rather than all of `ajv-formats`: every format is one more
 * regular expression run against untrusted data. The builder writes four of
 * them — `date` stores `YYYY-MM-DD`, `date-time` stores RFC 3339 **with an
 * offset** (`2026-09-12T08:30:00Z`, `2026-09-12T10:30:00+02:00`; ajv-formats'
 * `date-time` refuses a local time with no zone, and delivery serves the
 * string exactly as stored, so the offset is the author's statement and not
 * the server's), `uri` an absolute URI and `email` an address. `time` and
 * `uuid` are accepted and never written by the builder: a schema carrying one
 * is form-editable but not buildable (§3.7).
 */
export const SCHEMA_FORMATS = ['date-time', 'date', 'time', 'uri', 'email', 'uuid'] as const
```

Then, in `validateSchemaDocument`, between the dialect check and the ajv call, add the root bounds — before ajv because they are about two named keywords and read better first, and after the root-object check because a body that is not an object has no title:

```ts
  const root = content as Record<string, unknown>
  const rootFields: FieldErrors = {}
  if (typeof root.title === 'string') {
    if (root.title.length === 0) rootFields['content.title'] = EMPTY_TITLE
    else if (root.title.length > MAX_TITLE_LENGTH) rootFields['content.title'] = TITLE_TOO_LONG
  }
  if (typeof root.description === 'string' && root.description.length > MAX_DESCRIPTION_LENGTH) {
    rootFields['content.description'] = DESCRIPTION_TOO_LONG
  }
  if (Object.keys(rootFields).length > 0) return rootFields
```

and extend `checkEverySchemaNode`'s visitor:

```ts
function checkEverySchemaNode(content: unknown, fields: FieldErrors): void {
  forEachSchemaNode(content, (object, path, parent) => {
    if (object.$id !== undefined) at(fields, [...path, '$id'], SCHEMA_ID)

    const ref = object.$ref
    if (typeof ref === 'string' && !isLocalRef(ref) && !SCHEMA_NAME_PATTERN.test(ref)) {
      at(fields, [...path, '$ref'], BAD_REF)
    }

    if (typeof object.pattern === 'string') {
      checkPattern(object.pattern, [...path, 'pattern'], fields)
    }
    const patternProperties = object.patternProperties
    if (patternProperties !== null && typeof patternProperties === 'object') {
      for (const pattern of Object.keys(patternProperties)) {
        checkPattern(pattern, [...path, 'patternProperties', pattern], fields)
      }
    }

    // `_component` is the API's, injected into the compiled copy (§4.2), so an
    // author's property of that name would be a field every block-list item
    // silently overwrites. Refused by *name* rather than by position: it is
    // reserved on every embedded object, not only inside a block list.
    if (isPropertyMap(object.properties) && COMPONENT_KEY in object.properties) {
      at(fields, [...path, 'properties', COMPONENT_KEY], COMPONENT_RESERVED)
    }

    // A `oneOf` in `items` is the one place an applicator is form-editable, and
    // only as bare component names (§4.2). Checked here rather than in the
    // form rule because the dashboard's verdict is advisory and this is a
    // refusal: an inline object there is a body no form can draw and no
    // `_component` can decide between.
    if (parent === 'items' && Array.isArray(object.oneOf)) {
      object.oneOf.forEach((entry, index) => {
        if (!isBareComponentRef(entry)) at(fields, [...path, 'oneOf', String(index)], BLOCKS_BY_NAME)
      })
    }

    // A `format` the engine does not register would be a rule that never runs
    // (and, under `strict`, a compile failure blamed on the wrong person).
    if (typeof object.format === 'string' && !SCHEMA_FORMATS.includes(object.format)) {
      at(fields, [...path, 'format'], FORMAT_CHOICES)
    }

    checkDefault(object, [...path], fields)

    if (object['x-quillet'] !== undefined) {
      checkXQuillet(object['x-quillet'], object, [...path, 'x-quillet'], fields, path.length === 0)
    }
  })
}

/** A map from a name the author chose to a subschema, as `properties` is. */
function isPropertyMap(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** `{ "$ref": "hero" }` and nothing else: what a block list may list. */
function isBareComponentRef(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  const ref = (value as { $ref?: unknown }).$ref
  return keys.length === 1 && typeof ref === 'string' && SCHEMA_NAME_PATTERN.test(ref)
}
```

and the two new checkers at the foot of the file:

```ts
/**
 * A `default` has to be a value the field would accept (§8.1).
 *
 * Compiled on the spot, from the property alone: the default is the seed the
 * New-instance dialog and the form view put in a body, and one outside the
 * field's own rules is a body the very next save refuses for a value nobody
 * typed.
 *
 * Refused outright on the three kinds whose value is a pointer rather than
 * content — a reference, an asset, a link — and on a block list, whose default
 * would be a list of bodies with no component named. Those are the shapes §3.5
 * offers no default control for, and a `$ref` anywhere below is the same case
 * seen from the other side: the property's schema is not compilable on its own.
 */
function checkDefault(
  object: Record<string, unknown>,
  path: string[],
  fields: FieldErrors,
): void {
  if (!('default' in object)) return
  // The root's own `default` is not a field's default and is refused by nothing
  // here: a schema that declares one describes a whole body, which the builder
  // never writes and the seeds never read.
  if (path.length === 0) return

  const keyword = object['x-quillet']
  const widget = isPropertyMap(keyword) ? keyword.widget : undefined
  const isPointer =
    (isPropertyMap(keyword) && typeof keyword.ref === 'string') ||
    (typeof widget === 'string' && OBJECT_WIDGETS.includes(widget as Widget))
  const carriesRef = bareRefsIn(object).length > 0 || hasLocalRef(object)
  if (isPointer || carriesRef) {
    at(fields, [...path, 'default'], NO_DEFAULT_HERE)
    return
  }

  const ajv = metaValidator()
  try {
    // A fresh copy without the default itself: a schema validating its own
    // default is the question being asked, not part of the rule.
    const { default: value, ...rule } = object
    if (!ajv.validate(rule, value)) at(fields, [...path, 'default'], BAD_DEFAULT)
  } catch {
    // A property the engine will not build is already reported by the compile
    // step on the schema itself; this is not the place to say it twice.
  }
}

/** Whether any node below this one resolves through a `#/…` pointer. */
function hasLocalRef(object: Record<string, unknown>): boolean {
  let found = false
  forEachSchemaNode(object, (node) => {
    if (typeof node.$ref === 'string' && isLocalRef(node.$ref)) found = true
  })
  return found
}

/** The extension keyword's shape, and the rules that span two keywords. */
function checkXQuillet(
  value: unknown,
  object: Record<string, unknown>,
  path: string[],
  fields: FieldErrors,
  isRoot: boolean,
): void {
  const parsed = xQuilletSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    at(fields, [...path, ...issue.path.map(String)], issue.message)
    return
  }
  const keyword = parsed.data
  const type = object.type

  if (keyword.ref !== undefined && type !== 'object') at(fields, path, REF_NEEDS_OBJECT)
  if (keyword.widget !== undefined) {
    if (OBJECT_WIDGETS.includes(keyword.widget) && type !== 'object') {
      at(fields, path, WIDGET_NEEDS_OBJECT)
    }
    if (keyword.widget === 'code' && keyword.language === undefined) {
      at(fields, [...path, 'widget'], CODE_NEEDS_LANGUAGE)
    }
  }
  if (keyword.language !== undefined && keyword.widget !== 'code') {
    at(fields, [...path, 'language'], LANGUAGE_NEEDS_CODE)
  }

  // Two settings of the component itself. Placed rather than validated
  // everywhere: a `preview` on a group would name a field the listing cannot
  // read, and a `singleton` below the root would be a rule about a property.
  if (keyword.singleton !== undefined && !isRoot) {
    at(fields, [...path, 'singleton'], SINGLETON_IS_ROOT)
  }
  if (keyword.preview !== undefined) {
    if (!isRoot) at(fields, [...path, 'preview'], PREVIEW_IS_ROOT)
    else checkPreview(keyword.preview, object.properties, [...path, 'preview'], fields)
  }
  if (keyword.order !== undefined) checkOrder(keyword.order, object.properties, path, fields)
}

/** The preview names a root property, and that property holds text. */
function checkPreview(
  name: string,
  properties: unknown,
  path: string[],
  fields: FieldErrors,
): void {
  if (!isPropertyMap(properties) || !(name in properties)) {
    at(fields, path, notAField(name))
    return
  }
  const property = properties[name]
  const type = isPropertyMap(property) ? property.type : undefined
  if (type !== 'string') at(fields, path, PREVIEW_MUST_BE_TEXT)
}

/**
 * Every entry names a property of this object, each exactly once, all of them.
 *
 * All three, because the order is content (§2.2) and the form view sorts by it:
 * an entry naming nothing draws no field, a duplicate draws one twice, and a
 * property left out draws nowhere at all.
 */
function checkOrder(
  order: string[],
  properties: unknown,
  path: string[],
  fields: FieldErrors,
): void {
  if (!isPropertyMap(properties)) {
    at(fields, [...path, 'order'], ORDER_NEEDS_PROPERTIES)
    return
  }
  const seen = new Set<string>()
  for (const [index, name] of order.entries()) {
    const entry = [...path, 'order', String(index)]
    if (!(name in properties)) {
      at(fields, entry, notAFieldOfObject(name))
      continue
    }
    if (seen.has(name)) at(fields, entry, listedTwice(name))
    seen.add(name)
  }
  for (const name of Object.keys(properties)) {
    // `_component` is refused as an author's property, so it is never in
    // `properties` at this point and never has to be listed.
    if (!seen.has(name)) {
      at(fields, [...path, 'order'], missingFromOrder(name))
      return
    }
  }
}
```

`metaValidator()` already exists; `ajv.validate(rule, value)` uses it as a validator rather than a schema checker, which it also is. Add the imports: `COMPONENT_KEY` from `./composition`, `bareRefsIn` from `./schema-walk`, and `OBJECT_WIDGETS`, `Widget`, `xQuilletSchema`, `REF_NEEDS_OBJECT` from `./x-quillet`.

- [ ] **Step 6: Write the composition rules**

`apps/api/src/schemas/composition.ts` (new):

```ts
import { bareRefsIn } from './schema-walk'

/**
 * The property every block-list item says which component it is with.
 *
 * Reserved rather than declared: the API adds it to the compiled copy of every
 * schema as `{ "const": "<own name>" }` (§4.2), so a stored body may carry it
 * and `additionalProperties: false` still holds about everything else. That is
 * what makes a `oneOf` of components decidable — two components that both look
 * like `{ label, href }` are told apart by name rather than by ajv failing
 * "must match exactly one" — and what gives the generated types a
 * discriminant to `switch` on.
 */
export const COMPONENT_KEY = '_component'

/**
 * How many `$ref` edges deep components may nest (§4.3).
 *
 * Root is level 0, a component field on it is 1, a block-list item is 1.
 * Groups are inline and do not count. The bound is what the form view can draw
 * and what a translator can navigate to the bottom of; deeper than this, the
 * way to nest is a reference, which delivery cuts by depth instead.
 */
export const MAX_EMBED_DEPTH = 5

/** What a save that would embed one component too deep is told. */
export const wouldNest = (name: string, depth: number): string =>
  `Embedding \`${name}\` here would nest components ${depth} levels deep; the limit is ${MAX_EMBED_DEPTH}.`

/** What a save that would close a cycle is told. */
export const wouldCycle = (self: string, through: string): string =>
  `\`${self}\` would contain itself through \`${through}\`.`

/**
 * A copy of `body` that also accepts `_component`, naming itself.
 *
 * A copy, and the property first: the caller is holding a body read from the
 * database — or, on a save, the very object about to be written — and the
 * generated interface leads with the discriminant (§8.7), which is the order
 * `properties` is written in. Optional, so a body that does not carry it is
 * still valid; `const` rather than `enum`, so a body that carries the wrong
 * name is refused by the schema it claims to be.
 *
 * A body that is not an object schema with properties is returned untouched:
 * `_component` on it would describe nothing.
 */
export function withComponent(body: unknown, name: string): unknown {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return body
  const copy = body as Record<string, unknown>
  const properties = copy.properties
  if (properties === null || typeof properties !== 'object' || Array.isArray(properties)) return copy
  return {
    ...copy,
    properties: { [COMPONENT_KEY]: { const: name }, ...(properties as object) },
  }
}

/** One component naming another, and the path in the schema that names it. */
export type EmbedEdge = { name: string; path: string[] }

/** Which components each component embeds, by name. */
export type EmbedGraph = Map<string, EmbedEdge[]>

/**
 * The embedding graph of a set of schema bodies.
 *
 * Every bare `$ref` is an edge, wherever it sits: a component field, a block
 * list's `oneOf`, a `$defs` entry the schema points into. An `x-quillet.ref` is
 * *not* — that is a pointer at an instance, which delivery inlines and cuts by
 * depth, so a page may reference a page (§4.3).
 *
 * `bareRefsIn` is the reader, so "what does this schema name" has one answer
 * here, in the compiler and in the publish check.
 */
export function embedGraphOf(bodies: ReadonlyMap<string, Record<string, unknown>>): EmbedGraph {
  const graph: EmbedGraph = new Map()
  for (const [name, body] of bodies) {
    graph.set(
      name,
      bareRefsIn(body).map((ref) => ({ name: ref.name, path: ref.path })),
    )
  }
  return graph
}

/** A cycle found from one component: which neighbour closes it, and where. */
export type EmbedCycle = { through: string; path: string[] }

/**
 * The first cycle reachable from `name`, or `null`.
 *
 * Depth-first over the graph, reporting the *outgoing* edge of `name` that the
 * cycle came back through: the author is holding `name`, and the edge they can
 * delete is one of their own. A component that embeds itself directly is the
 * same answer with `through === name`.
 */
export function cycleFrom(name: string, graph: EmbedGraph): EmbedCycle | null {
  for (const edge of graph.get(name) ?? []) {
    if (edge.name === name || reaches(edge.name, name, graph, new Set([name]))) {
      return { through: edge.name, path: edge.path }
    }
  }
  return null
}

/** Whether `from` can reach `target` along embedding edges. */
function reaches(
  from: string,
  target: string,
  graph: EmbedGraph,
  seen: Set<string>,
): boolean {
  if (from === target) return true
  if (seen.has(from)) return false
  seen.add(from)
  return (graph.get(from) ?? []).some((edge) => reaches(edge.name, target, graph, seen))
}

/**
 * How many levels of components hang below `name`.
 *
 * `Infinity` for a name on a cycle, which is the honest answer and is never
 * the one reported: the cycle check runs first and its sentence names the
 * shape, which is the reason.
 */
export function depthOf(name: string, graph: EmbedGraph): number {
  return measure(name, graph, new Set())
}

function measure(name: string, graph: EmbedGraph, onPath: Set<string>): number {
  if (onPath.has(name)) return Number.POSITIVE_INFINITY
  const edges = graph.get(name) ?? []
  if (edges.length === 0) return 0
  const below = new Set([...onPath, name])
  return 1 + Math.max(...edges.map((edge) => measure(edge.name, graph, below)))
}

/**
 * How deep `name` already sits below the deepest component that embeds it.
 *
 * The other direction of the same bound (§4.3): saving `page` measures its
 * subtree, and saving `card` measures every component that embeds it. Without
 * this, a five-level tree could be deepened from the bottom, one save at a
 * time, and nothing would ever refuse it.
 *
 * The longest path *into* `name`, walked over the reversed edges — which is
 * the same question `depthOf` asks, pointing the other way. Cycles are cut by
 * what is already on the path; a name on one has no depth in either direction
 * and is refused by `cycleFrom` before this is ever asked.
 */
export function deepestEmbedder(name: string, graph: EmbedGraph): number {
  const parents = new Map<string, string[]>()
  for (const [from, edges] of graph) {
    for (const edge of edges) {
      parents.set(edge.name, [...(parents.get(edge.name) ?? []), from])
    }
  }

  const up = (at: string, onPath: Set<string>): number => {
    if (onPath.has(at)) return 0
    const above = new Set([...onPath, at])
    let deepest = 0
    for (const parent of parents.get(at) ?? []) {
      const levels = 1 + up(parent, above)
      if (levels > deepest) deepest = levels
    }
    return deepest
  }
  return up(name, new Set())
}
```

The two measurements are the same walk in opposite directions, which is what makes the bound hold from either end: `depthOf('page', CHAIN)` is 2 and `deepestEmbedder('card', CHAIN)` is 2, and a save of `card` that added an edge would be measured as `2 + 1 + depthOf(<the new target>)`. The test above pins both for the three-component chain, because arithmetic in two directions is exactly the kind of thing that is right once and wrong after the next edit.

- [ ] **Step 7: Read the environment's schemas, once**

`apps/api/src/documents/context.ts` — the scope every schema read actually needs, so a surface holding no `ContentContext` (delivery, Task 4) can ask the same questions:

```ts
/**
 * Where to look for content: the project, the environment and the locale a
 * default-locale-only document lives in.
 *
 * The whole of what a *read* needs, as opposed to the actor and role a write
 * needs. `ResolveContext` in `resolver.service` is this type under its older
 * name, and delivery holds one of those rather than a `ContentContext` — which
 * is why the schema reads take a scope and the management surfaces convert.
 */
export type ContentScope = {
  projectId: IdLike
  envId: IdLike
  defaultLocale: string
}

/** A request's context as a scope. */
export function scopeOf(ctx: ContentContext): ContentScope {
  return {
    projectId: ctx.project._id,
    envId: ctx.environment._id,
    defaultLocale: ctx.project.defaultLocale,
  }
}

/** `documentFilter`, for a caller that holds a scope rather than a context. */
export function documentFilterIn(
  scope: ContentScope,
  key: string,
  locale: string,
): QueryFilter<DocumentDocument> {
  return {
    projectId: scope.projectId,
    envId: scope.envId,
    key,
    locale,
    deletedAt: null,
  }
}
```

with `documentFilter` reduced to `documentFilterIn(scopeOf(ctx), key, locale)` and `IdLike` imported from `../common/id` (the type `FoldersService` already uses; if it is declared locally there, export it from `key.util.ts` and import both places from one home).

`apps/api/src/schemas/schemas.service.ts` — the private read chain moves to the scope, the public methods convert once, and the environment-wide read arrives:

```ts
  /**
   * Every schema body of the environment in one mode, by name.
   *
   * Two queries for the whole set: the rows over the reserved folder's key
   * range, and their versions in one `$in`. Three callers need it and all
   * three need *all* of them — the composition rules measure a subtree and
   * every component above it (§4.3), the delete guard asks which schemas name
   * this one (§8.5), and the listing reports each one's title and field count
   * (§8.3) — so a read per name would be a fan-out on the write path.
   *
   * Bounded by what an environment holds: a handful of schemas, the same set
   * `namesIn` scans. In the caller's session where there is one, so a push that
   * writes `page` and `section` together measures them against each other.
   */
  async bodiesIn(
    scope: ContentScope,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<Map<string, Record<string, unknown>>> {
    const rows = await this.documents
      .find({
        projectId: scope.projectId,
        envId: scope.envId,
        deletedAt: null,
        locale: scope.defaultLocale,
        key: { $gte: SCHEMAS_PREFIX, $lt: SCHEMAS_PREFIX + ABOVE_EVERY_KEY },
      })
      .select({ key: 1, currentVersionId: 1, publishedVersionId: 1 })
      .session(options.session ?? null)
      .lean<
        {
          key: string
          currentVersionId?: Types.ObjectId | null
          publishedVersionId?: Types.ObjectId | null
        }[]
      >()
      .exec()

    const wanted = new Map<string, Types.ObjectId>()
    for (const row of rows) {
      const name = schemaNameOf(row.key)
      if (name === null) continue
      const id = this.modeFor(name, mode, options) === 'published'
        ? row.publishedVersionId
        : row.currentVersionId
      if (id) wanted.set(name, id)
    }
    if (wanted.size === 0) return new Map()

    const versions = await this.versions
      .find({ _id: { $in: [...wanted.values()] } })
      .select({ content: 1 })
      .session(options.session ?? null)
      .lean<{ _id: Types.ObjectId; content?: unknown }[]>()
      .exec()
    const contentById = new Map(versions.map((version) => [String(version._id), version.content]))

    const bodies = new Map<string, Record<string, unknown>>()
    for (const [name, id] of wanted) {
      const content = contentById.get(String(id))
      if (content === null || typeof content !== 'object' || Array.isArray(content)) continue
      bodies.set(name, content as Record<string, unknown>)
    }
    return bodies
  }

  /**
   * Refuses a schema whose embeddings would nest too deep or close a cycle.
   *
   * Read from the environment with the body being written substituted in, so
   * both directions of §4.3 are one measurement: saving `page` measures its own
   * subtree, and saving `card` measures every component that embeds it. The
   * batch's own entries come first because `bodiesIn` reads in the session —
   * a push carrying `page` and `section` together measures them against each
   * other rather than against what the environment held before it.
   *
   * The cycle first: a name on a cycle has no depth, so measuring one would
   * report a number instead of the shape that produced it.
   */
  async assertComposable(
    ctx: ContentContext,
    name: string,
    content: unknown,
    session: ClientSession,
    cache?: SchemaBatchCache,
  ): Promise<FieldErrors | null> {
    const bodies = await this.bodiesIn(scopeOf(ctx), 'current', { session, cache })
    if (content !== null && typeof content === 'object' && !Array.isArray(content)) {
      bodies.set(name, content as Record<string, unknown>)
    } else {
      bodies.delete(name)
    }
    const graph = embedGraphOf(bodies)

    const cycle = cycleFrom(name, graph)
    if (cycle) {
      return { [`content.${[...cycle.path].join('.')}`]: wouldCycle(name, cycle.through) }
    }

    const above = deepestEmbedder(name, graph)
    for (const edge of graph.get(name) ?? []) {
      const depth = above + 1 + depthOf(edge.name, graph)
      if (depth <= MAX_EMBED_DEPTH) continue
      return { [`content.${edge.path.join('.')}`]: wouldNest(edge.name, depth) }
    }
    return null
  }
```

`readSchema`, `resolveRefs`, `compile`, `compileNamed` take a `ContentScope` instead of a `ContentContext` (they only ever read `project._id`, `environment._id` and `defaultLocale`); the public `namesIn`, `schemaOf`, `compiled`, `check`, `referenceProperties` and `compileDraft` keep their `ContentContext` signatures and call `scopeOf(ctx)` once at the top. `compileNamed`'s cache key uses `String(scope.envId)`.

- [ ] **Step 8: Call it from the write path**

`apps/api/src/documents/documents.service.ts` — in `assertBodyValid`, after the compile succeeds and before it returns:

```ts
    if (binding.definesSchema !== null) {
      const compiled = await this.schemas.compileDraft(
        ctx,
        binding.definesSchema,
        input.content,
        session,
      )
      if (!compiled.ok) {
        throw new FieldValidationException(
          { content: schemaWillNotCompile(compiled.reason) },
          COULD_NOT_SAVE,
        )
      }
      // After the compile, because a schema ajv will not build has nothing to
      // measure: the depth and the cycle are facts about a graph of schemas
      // that each individually work.
      const composition = await this.schemas.assertComposable(
        ctx,
        binding.definesSchema,
        input.content,
        session,
        binding.cache,
      )
      if (composition) throw new FieldValidationException(composition, COULD_NOT_SAVE)
      return
    }
```

- [ ] **Step 9: Write the end-to-end cases**

`apps/api/test/components.e2e-spec.ts` (new) — the fixture is `schemas.e2e-spec.ts`'s, so start by copying its imports, `Fixture` type, `beforeAll`/`afterAll` and `fixture()` verbatim, then:

```ts
/** A component the builder would write, with an order and a preview. */
const CTA = {
  type: 'object',
  title: 'CTA',
  properties: {
    label: { type: 'string' },
    link: { type: 'object', 'x-quillet': { widget: 'link' } },
  },
  required: ['label', 'link'],
  additionalProperties: false,
  'x-quillet': { preview: 'label', order: ['label', 'link'] },
}

/** A component that embeds `cta`. */
const HERO = {
  type: 'object',
  title: 'Hero',
  description: 'The block at the top of a landing page.',
  properties: {
    headline: { type: 'string' },
    cta: { $ref: 'cta' },
  },
  required: ['headline'],
  additionalProperties: false,
  'x-quillet': { preview: 'headline', order: ['headline', 'cta'] },
}

/** A page: a title and a block list of the two above. */
const PAGE = {
  type: 'object',
  title: 'Page',
  properties: {
    title: { type: 'string' },
    sections: {
      type: 'array',
      items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
      maxItems: 20,
    },
  },
  required: ['title'],
  additionalProperties: false,
  'x-quillet': { preview: 'title', order: ['title', 'sections'] },
}

/** A chain of `n` components, each embedding the next. `depth(3)` nests 3 deep. */
function chain(n: number): { name: string; content: unknown }[] {
  return Array.from({ length: n + 1 }, (_, level) => ({
    name: `level${level}`,
    content:
      level === n
        ? { type: 'object', properties: { leaf: { type: 'string' } } }
        : { type: 'object', properties: { next: { $ref: `level${level + 1}` } } },
  }))
}

describe('component settings, end to end', () => {
  it('stores everything the builder writes and gives each refusal its path', async () => {
    const { api } = await fixture()
    await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    await api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)

    const res = await api
      .put('_schemas/bad', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string' } },
          'x-quillet': { order: ['headline'], preview: 'nope' },
        },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.x-quillet.preview': '"nope" is not a field of this component.',
    })
  })

  it('refuses `link` as a component name', async () => {
    const { api } = await fixture()
    const res = await api.put('_schemas/link', 'en-US', { type: 'json', content: CTA }).expect(422)
    expect(res.body.fields).toEqual({ key: '"link" is reserved for the generated types.' })
  })

  it('accepts five levels of embedding and refuses the sixth, from either end', async () => {
    const { api } = await fixture()
    // Bottom up, so each schema's own subtree is legal as it lands.
    for (const { name, content } of chain(5).reverse()) {
      await api.put(`_schemas/${name}`, 'en-US', { type: 'json', content }).expect(200)
    }

    // A second edge at the same depth changes nothing: the bound is about how
    // deep the tree is, not how wide.
    const fromAbove = await api
      .put('_schemas/level0', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { next: { $ref: 'level1' }, also: { $ref: 'level1' } },
        },
      })
      .expect(200)
    expect(fromAbove.body.version).toBe(2)

    // Deepening from the bottom: level5 embedding a sixth.
    await api
      .put('_schemas/level6', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { leaf: { type: 'string' } } },
      })
      .expect(200)
    const fromBelow = await api
      .put('_schemas/level5', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { deeper: { $ref: 'level6' } } },
      })
      .expect(422)
    expect(fromBelow.body.fields).toEqual({
      'content.properties.deeper.$ref':
        'Embedding `level6` here would nest components 6 levels deep; the limit is 5.',
    })
  })

  it('refuses a cycle, directly and through another component', async () => {
    const { api } = await fixture()
    const direct = await api
      .put('_schemas/page', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { self: { $ref: 'page' } } },
      })
      .expect(422)
    expect(direct.body.fields).toEqual({
      'content.properties.self.$ref': '`page` would contain itself through `page`.',
    })

    await api
      .put('_schemas/section', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { p: { $ref: 'page' } } },
      })
      .expect(200)
    const through = await api
      .put('_schemas/page', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { s: { $ref: 'section' } } },
      })
      .expect(422)
    expect(through.body.fields).toEqual({
      'content.properties.s.$ref': '`page` would contain itself through `section`.',
    })
  })

  it('measures a batch against its own entries', async () => {
    const { api, cli } = await fixture()
    // A cycle spread over two entries of one push is one push's refusal.
    const res = await cli
      .bulk({
        documents: [
          {
            key: '_schemas/page',
            locale: 'en-US',
            type: 'json',
            content: { type: 'object', properties: { s: { $ref: 'section' } } },
          },
          {
            key: '_schemas/section',
            locale: 'en-US',
            type: 'json',
            content: { type: 'object', properties: { p: { $ref: 'page' } } },
          },
        ],
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'documents.1.content.properties.p.$ref': '`section` would contain itself through `page`.',
    })
    // Nothing applied.
    await api.get('_schemas/page', 'en-US').expect(404)
  })
})
```

- [ ] **Step 10: Prove the three bounds this task does *not* widen**

Three things a reader of §8.1 could reasonably expect and which stay exactly as they are. Each gets a case, because "unchanged" is a promise the dashboard plan is written against.

`apps/api/test/components.e2e-spec.ts`, in the settings `describe`:

```ts
  it('accepts only the x-quillet keys it knows, wholesale for nothing', async () => {
    const { api } = await fixture()
    const res = await api
      .put('_schemas/bad', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { headline: { type: 'string', 'x-quillet': { placeholder: 'Type here' } } },
        },
      })
      .expect(422)
    // `.strict()` on the zod shape and `additionalProperties: false` on the
    // keyword meta-schema: an `x-quillet` the API has never heard of is a hint
    // the dashboard will silently not honour, and a typo in one is worth a 422
    // while the author still has the schema open.
    expect(Object.keys(res.body.fields)).toEqual(['content.properties.headline.x-quillet'])
  })

  it('bounds embedding at five `$ref` levels and inline objects at 64, separately', async () => {
    const { api } = await fixture()
    // Inline nesting is *not* the embed cap: the API's only bound on it is
    // `MAX_NESTING_DEPTH`, which is about what a walk can survive. Whether a
    // schema is *drawable* past one inline level is the form rule (§3.7) and
    // the dashboard's verdict, not a refusal.
    let node: Record<string, unknown> = { type: 'string' }
    for (let level = 0; level < 6; level++) {
      node = { type: 'object', properties: { inner: node }, additionalProperties: false }
    }
    await api.put('_schemas/deep', 'en-US', { type: 'json', content: node }).expect(200)
  })

  it('applies no defaults: a body is stored and served as sent', async () => {
    const { api, d } = await fixture()
    await api
      .put('_schemas/greeting', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { hello: { type: 'string', default: 'Hi' } },
          additionalProperties: false,
          'x-quillet': { order: ['hello'] },
        },
      })
      .expect(200)
    const saved = await api
      .put('notes/a', 'en-US', { type: 'json', schema: 'greeting', content: {} })
      .expect(200)
    // The default is validated at the gate (§8.1) and applied by the *seeds* —
    // the New-instance dialog and the form view, both the dashboard's. The API
    // seeds nothing, and delivery serves a body as stored (§3.6), which is why
    // a consumer that wants defaults applied reads `quillet/schemas/*.json`.
    expect(saved.body.content).toEqual({})
    await api.publish([{ key: '_schemas/greeting' }, { key: 'notes/a' }]).expect(200)
    expect((await d.content('notes/a').expect(200)).body.content).toEqual({})
  })
```

- [ ] **Step 11: Regenerate, run everything, commit**

Run: `npm run openapi && npm test -w apps/api -- meta-validation composition.spec schemas.e2e components.e2e delivery.e2e openapi.spec` then `npm test -w apps/api && npm run lint`.
Expected: PASS. `openapi.json` moves only where a request schema's published `x-quillet` shape did.

```bash
git add apps/api openapi.json
git commit -m "feat(api): accept the component builder's schema vocabulary

A builder writes a root title and description, an explicit field order, a
preview field, a singleton flag, per-field translatable and the rich text,
code, video and link widgets; every one of them is refused with a message
under the control that wrote it. _component is reserved as an author's
property because the compiler injects it, a block list may only list
components by name, and embedding is bounded at five levels with no cycles —
measured in both directions and against the batch's own entries, because a
form and a translator both have to be able to reach the bottom."
```

---

### Task 2: `_component`, injected on compile

The discriminator, in the one place a schema becomes a validator. Stored bodies are untouched and `additionalProperties: false` is unaffected, because the property is added to the compiled copy's `properties` — which is exactly what `additionalProperties: false` consults. Proved through a save, a publish and the validate action, and through the humanised `oneOf` failure that names the components.

**Files:**
- Modify: `apps/api/src/schemas/ajv.ts`, `apps/api/src/schemas/schemas.service.ts`, `apps/api/src/schemas/humanise.ts`
- Test: `apps/api/test/humanise.spec.ts`, `apps/api/test/components.e2e-spec.ts`

**Interfaces:**
- Consumes: `COMPONENT_KEY`, `withComponent` (Task 1).
- Produces: `createAjv()` with `verbose: true`; `humanise` answering `oneOf`; `SAY_WHICH`, `mustBeOneOf(names)`.

- [ ] **Step 1: Write the failing tests**

`apps/api/test/humanise.spec.ts` — add a case to the existing table-driven suite:

```ts
  it('names the components a block list allows, and how to say which', () => {
    // What ajv reports for a `oneOf` in `items` position, with `verbose: true`:
    // `parentSchema` is the node that holds the `oneOf`, so the names are there.
    const error = {
      keyword: 'oneOf',
      instancePath: '/sections/0',
      schemaPath: '#/properties/sections/items/oneOf',
      params: { passingSchemas: null },
      message: 'must match exactly one schema in oneOf',
      parentSchema: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }, { $ref: 'faq' }] },
    } as unknown as ErrorObject

    expect(fieldOf(error)).toBe('content.sections.0')
    expect(humanise(error)).toBe('Must be one of: hero, cta, faq — say which with `_component`.')
  })

  it('falls back to a plain sentence when the branches are not bare names', () => {
    const error = {
      keyword: 'oneOf',
      instancePath: '/sections/0',
      schemaPath: '#/properties/sections/items/oneOf',
      params: { passingSchemas: null },
      message: 'must match exactly one schema in oneOf',
      parentSchema: { oneOf: [{ type: 'string' }, { type: 'number' }] },
    } as unknown as ErrorObject

    expect(humanise(error)).toBe('This value does not match any of the allowed shapes.')
  })
```

`apps/api/test/components.e2e-spec.ts` — a new `describe`:

```ts
describe('_component', () => {
  /** `cta`, `hero` and `page` saved and published, plus a folder bound to `page`. */
  async function pages(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    await it.api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
    await it.api
      .put('landing/_index', 'en-US', { type: 'json', content: { defaultSchema: 'page' } })
      .expect(200)
    return it
  }

  const SPRING = {
    title: 'Spring sale',
    sections: [
      {
        _component: 'hero',
        headline: 'Everything is 20% off',
        cta: { label: 'Shop now', link: { href: 'https://shop.example/sale' } },
      },
      { _component: 'cta', label: 'Questions?', link: { href: 'mailto:hi@example.test' } },
    ],
  }

  it('accepts a body that names each block and stores it exactly as sent', async () => {
    const { api } = await pages()
    const res = await api.put('landing/spring', 'en-US', { type: 'json', content: SPRING }).expect(200)
    expect(res.body.content).toEqual(SPRING)
    // The property is the compiler's, never the stored schema's.
    const schema = await api.get('_schemas/page', 'en-US').expect(200)
    expect(Object.keys(schema.body.content.properties)).toEqual(['title', 'sections'])
  })

  it('refuses a block that claims to be a component it is not', async () => {
    const { api } = await pages()
    const res = await api
      .put('landing/wrong', 'en-US', {
        type: 'json',
        content: { title: 'x', sections: [{ _component: 'cta', headline: 'not a cta' }] },
      })
      .expect(422)
    // `cta` is what the block says it is, so `cta`'s own rules are what refuse it.
    expect(res.body.fields).toMatchObject({
      'content.sections.0.label': 'Missing `label`.',
      'content.sections.0.headline': 'Unknown field `headline`.',
    })
  })

  it('tells two overlapping components apart by name, and says so when nothing does', async () => {
    const { api } = await fixture()
    const shape = {
      type: 'object',
      properties: { label: { type: 'string' }, href: { type: 'string' } },
      required: ['label', 'href'],
      additionalProperties: false,
    }
    await api.put('_schemas/cta', 'en-US', { type: 'json', content: shape }).expect(200)
    await api.put('_schemas/button', 'en-US', { type: 'json', content: shape }).expect(200)
    await api
      .put('_schemas/row', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: {
            blocks: { type: 'array', items: { oneOf: [{ $ref: 'cta' }, { $ref: 'button' }] } },
          },
          additionalProperties: false,
        },
      })
      .expect(200)

    const named = await api
      .put('rows/a', 'en-US', {
        type: 'json',
        schema: 'row',
        content: { blocks: [{ _component: 'button', label: 'Go', href: '/go' }] },
      })
      .expect(200)
    expect(named.body.content.blocks[0]._component).toBe('button')

    const unnamed = await api
      .put('rows/b', 'en-US', {
        type: 'json',
        schema: 'row',
        content: { blocks: [{ label: 'Go', href: '/go' }] },
      })
      .expect(422)
    expect(unnamed.body.fields).toEqual({
      'content.blocks.0': 'Must be one of: cta, button — say which with `_component`.',
    })
  })

  it('lets a block list of one component accept an item with no name', async () => {
    const { api } = await fixture()
    await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    await api
      .put('_schemas/row', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { blocks: { type: 'array', items: { oneOf: [{ $ref: 'cta' }] } } },
          additionalProperties: false,
        },
      })
      .expect(200)
    await api
      .put('rows/one', 'en-US', {
        type: 'json',
        schema: 'row',
        content: { blocks: [{ label: 'Go', link: { href: 'https://example.test' } }] },
      })
      .expect(200)
  })

  it('marks an embedded component and not a group, which is how a reader tells them apart', async () => {
    const { api } = await fixture()
    await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    await api
      .put('_schemas/card', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: {
            // A group: an inline object, one level of nesting inside *this*
            // schema, which is not a component and has no name to be the
            // `const` of.
            address: {
              type: 'object',
              properties: { city: { type: 'string' } },
              additionalProperties: false,
            },
            // An embedded component: its own schema, its own `_component`.
            cta: { $ref: 'cta' },
          },
          additionalProperties: false,
        },
      })
      .expect(200)

    // Both are objects in the body, and only one may say what it is.
    await api
      .put('cards/a', 'en-US', {
        type: 'json',
        schema: 'card',
        content: {
          address: { city: 'Berlin' },
          cta: { _component: 'cta', label: 'Go', link: { href: 'https://x.test' } },
        },
      })
      .expect(200)
    const res = await api
      .put('cards/b', 'en-US', {
        type: 'json',
        schema: 'card',
        content: { address: { _component: 'address', city: 'Berlin' } },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.address._component': 'Unknown field `_component`.',
    })
  })

  it('holds through a publish and through the validate action', async () => {
    const { api, cookie, slug } = await pages()
    await api.put('landing/spring', 'en-US', { type: 'json', content: SPRING }).expect(200)
    await api
      .publish([
        { key: '_schemas/cta' },
        { key: '_schemas/hero' },
        { key: '_schemas/page' },
        { key: 'landing/spring' },
      ])
      .expect(200)

    const report = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/schemas/page/validate?mode=published`)
      .set('Cookie', cookie)
      .expect(200)
    expect(report.body.results).toEqual([
      expect.objectContaining({ key: 'landing/spring', locale: 'en-US', valid: true, fields: {} }),
    ])
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- humanise components.e2e`
Expected: FAIL — `humanise` answers `'Invalid value.'` for `oneOf`; the block bodies are refused as `Unknown field \`_component\``.

- [ ] **Step 3: Turn on the one ajv option the sentence needs**

`apps/api/src/schemas/ajv.ts` — add to the constructor options, with its reason:

```ts
    // The block-list sentence (§4.2) has to name the components a `oneOf`
    // allowed, and `params.passingSchemas` does not carry them. `verbose`
    // attaches the failing node itself to each error, so `parentSchema.oneOf`
    // is where `humanise` reads the names from. The cost is three references
    // per error object on a body that was going to be refused anyway, and
    // `validate.ts` caps what is reported at 50 paths.
    verbose: true,
```

- [ ] **Step 4: Inject the property**

`apps/api/src/schemas/schemas.service.ts` — in `compile`, wrap each registration and the compile target:

```ts
  private async compile(
    scope: ContentScope,
    content: unknown,
    mode: SchemaMode,
    options: SchemaReadOptions,
    self?: string,
  ): Promise<CompiledSchema> {
    const referenced = await this.resolveRefs(scope, content, mode, options, self)
    const ajv = createAjv()
    try {
      // `_component` on every schema in the registry, not only on the one being
      // compiled: the property is what makes a `oneOf` of components decidable,
      // and the schemas it decides between are the *referenced* ones (§4.2).
      for (const [name, body] of referenced) {
        ajv.addSchema(withComponent(withoutIds(body), name) as object, name)
      }
      const own = self ? (withComponent(withoutIds(content), self) as object) : withoutIds(content)
      if (self) ajv.addSchema(own, self)
      return { ok: true, validate: ajv.compile(own) }
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) }
    }
  }
```

A schema compiled with no `self` — which does not happen on any current path, since both `compileDraft` and `compileNamed` pass a name — gets no `_component` of its own, which is right: a body with no name has nothing to be the `const` of.

- [ ] **Step 5: Word the failure**

`apps/api/src/schemas/humanise.ts` — add the case and the two helpers:

```ts
/** What a body that matched none of a `oneOf`'s branches is told. */
export const NO_SHAPE_MATCHED = 'This value does not match any of the allowed shapes.'

/** What a block that could be any of several components is told. */
export const mustBeOneOf = (names: string[]): string =>
  `Must be one of: ${names.join(', ')} — say which with \`${COMPONENT_KEY}\`.`
```

```ts
    case 'oneOf': {
      // A block list is the one place a `oneOf` is legal (§4.2), so its
      // branches are bare component names and the sentence can name them —
      // which is also the fix: the item has to say which one it is. `verbose`
      // is what puts the node on the error; anything else falls back.
      const names = blockNamesOf(error)
      return names.length > 0 ? mustBeOneOf(names) : NO_SHAPE_MATCHED
    }
```

```ts
/**
 * The components a failed `oneOf` was choosing between, or nothing.
 *
 * Read from the schema node ajv attached rather than from `params`, which
 * carries only which branches passed. Every branch has to be a bare name for
 * the list to mean anything: a `oneOf` of inline objects is refused on save
 * (§4.2) but a body stored before that rule existed still has to produce a
 * sentence rather than a half-written one.
 */
function blockNamesOf(error: ErrorObject): string[] {
  const branches = (error as { parentSchema?: { oneOf?: unknown } }).parentSchema?.oneOf
  if (!Array.isArray(branches)) return []
  const names = branches.map((branch) =>
    branch !== null && typeof branch === 'object' && !Array.isArray(branch)
      ? (branch as { $ref?: unknown }).$ref
      : undefined,
  )
  return names.every((name): name is string => typeof name === 'string')
    ? names.map((name) => name.replace(/^#\/\$defs\//, ''))
    : []
}
```

The `#/$defs/` strip is for the generator's rewritten form, which shares this reader: the names in a stored schema are bare, and the ones in the wrapper the types generator builds are pointers.

- [ ] **Step 6: Publish the rule, because another compiler has to mirror it**

The dashboard compiles the same schemas in the browser to validate a draft as it is typed, so the injection is a *contract* rather than an implementation detail: two spellings of the discriminant would be a type TypeScript narrowed on and ajv did not. Write the rule out, in full, in `schemas.list`'s and `documents.put`'s `description`:

```
'`_component` is reserved. When the API compiles a schema it adds ' +
'`properties._component: { "const": "<the schema’s own name>" }` to the compiled ' +
'copy — first, so the generated interface leads with it; never in `required`, so a ' +
'body may omit it; on every schema it loads, not only the one being compiled. ' +
'Stored bodies are untouched and `additionalProperties: false` is unaffected, ' +
'because the property is in `properties`. A body that carries it must name the ' +
'schema it is being checked against. That is what makes a block list’s `oneOf` ' +
'decidable where two components have the same shape, and what gives the generated ' +
'types a discriminant. An embedded component’s body may carry it; a *group* — an ' +
'inline object with `properties` of its own — may not, because a group is not a ' +
'component and has no name, which is how a reader tells the two apart.'
```

- [ ] **Step 7: Run and commit**

Run: `npm run openapi && npm test -w apps/api -- humanise validate.spec components.e2e schemas.e2e publishing.e2e openapi.spec` then `npm test -w apps/api && npm run lint`.
Expected: PASS, with `openapi.json` moving for the two descriptions and nothing else.

```bash
git add apps/api openapi.json
git commit -m "feat(api): decide a block list by the component it names

Compiling a schema adds _component to the copy as a const of the schema's own
name: optional, so a stored body may omit it and additionalProperties stays
about everything else, and enough to make a oneOf of components decidable
where two of them have the same shape. A body that names nothing is told which
components were allowed and how to say which, read off the failing node."
```

---

### Task 3: One schema descent, rich text sanitised, links validated

Three questions the write path asks of the same schema — where the rich text fields are, where the links are, where the references are — become one descent. `referencePropertiesOf` is re-expressed over it rather than sitting beside it: "is this property a reference" and "is this property a link" have to be answered by the same walk, or a body can be both.

**Files:**
- Create: `apps/api/src/schemas/schema-paths.ts`, `apps/api/src/schemas/sanitise.ts`, `apps/api/src/schemas/links.ts`
- Modify: `apps/api/package.json`, `apps/api/src/schemas/references.ts`, `apps/api/src/schemas/schemas.service.ts`, `apps/api/src/documents/documents.service.ts`, `apps/api/src/documents/documents-query.service.ts`, `apps/api/src/documents/documents.controller.ts` (the `put` and `references` descriptions), `apps/api/src/sync/sync.controller.ts` (the `bulk` description)
- Test: `apps/api/test/schema-paths.spec.ts` (new), `apps/api/test/sanitise.spec.ts` (new), `apps/api/test/references.spec.ts`, `apps/api/test/components.e2e-spec.ts`, `apps/api/test/references.e2e-spec.ts`, `apps/api/test/sync.e2e-spec.ts`, `apps/api/test/delivery.e2e-spec.ts`

**Interfaces:**
- Consumes: `Widget`, `OBJECT_WIDGETS` (Task 1).
- Produces: `SchemaPath = { path: string; ref?: string; widget?: Widget; translatable: boolean }`, `propertyPathsOf(schema, resolve): Promise<SchemaPath[]>`, `pathsWithWidget(paths, widget): string[]`, `WILDCARD`, `matchesPattern` (all now in `schema-paths.ts`); `RICH_TEXT_TAGS`, `RICH_TEXT_ATTRIBUTES`, `RICH_TEXT_SCHEMES`, `RICH_TEXT_ALLOWLIST`, `sanitiseRichText(html): string`, `sanitiseAt(content, patterns): unknown`; `LINK_SCHEMES`, `MAX_LINK_LABEL`, `validateLinks(content, patterns, own): FieldErrors | null`, `linkRefsOf(content, patterns): ContentReference[]`, `LINK_NEEDS_ONE`, `BAD_LINK_SCHEME`, `LINK_LABEL_TOO_LONG`, `LINK_SHAPE`; `SchemasService.richtextPaths(scope, name, mode, options)`, `SchemasService.linkPaths(scope, name, mode, options)`; `SchemaBatchCache.paths` replacing `.references`.

- [ ] **Step 1: Add the dependency**

Run, and use what it prints:

```bash
npm view sanitize-html version
npm view @types/sanitize-html version
npm i -w apps/api sanitize-html@<printed>
npm i -D -w apps/api @types/sanitize-html@<printed>
```

Expected at the time of writing: `sanitize-html` 2.17.7, `@types/sanitize-html` 2.16.1. It is pure JavaScript with an allow-list API and needs no DOM, which is why it is taken over DOMPurify (§11). If either version has moved, use the printed one and say so in the commit body.

- [ ] **Step 2: Write the failing unit tests**

`apps/api/test/schema-paths.spec.ts` (new):

```ts
import { pathsWithWidget, propertyPathsOf, type SchemaPath } from '../src/schemas/schema-paths'

/** `cta`, which every case below resolves by name. */
const CTA: Record<string, unknown> = {
  type: 'object',
  properties: {
    label: { type: 'string' },
    prose: { type: 'string', 'x-quillet': { widget: 'richtext' } },
    link: { type: 'object', 'x-quillet': { widget: 'link' } },
  },
}

const resolve = async (name: string) => (name === 'cta' ? CTA : null)

/** The paths, sorted, so a case reads as a set rather than as a walk order. */
async function pathsOf(schema: unknown): Promise<SchemaPath[]> {
  const found = await propertyPathsOf(schema, resolve)
  return [...found].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

describe('propertyPathsOf', () => {
  it('reports every leaf with what the schema says about it', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          headline: { type: 'string' },
          sku: { type: 'string', 'x-quillet': { translatable: false } },
          body: { type: 'string', 'x-quillet': { widget: 'richtext' } },
          shot: { type: 'object', 'x-quillet': { widget: 'image' } },
          more: { type: 'object', 'x-quillet': { widget: 'link' } },
          related: { type: 'object', 'x-quillet': { ref: 'cta' } },
        },
      }),
    ).toEqual([
      { path: 'body', widget: 'richtext', translatable: true },
      { path: 'headline', translatable: true },
      { path: 'more', widget: 'link', translatable: true },
      { path: 'related', ref: 'cta', translatable: true },
      { path: 'shot', widget: 'image', translatable: true },
      { path: 'sku', translatable: false },
    ])
  })

  it('descends a group and an embedded component, and wildcards an array', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          address: {
            type: 'object',
            properties: { city: { type: 'string', 'x-quillet': { translatable: false } } },
          },
          cta: { $ref: 'cta' },
          sections: { type: 'array', items: { oneOf: [{ $ref: 'cta' }] } },
        },
      }),
    ).toEqual([
      { path: 'address.city', translatable: false },
      { path: 'cta.label', translatable: true },
      { path: 'cta.link', widget: 'link', translatable: true },
      { path: 'cta.prose', widget: 'richtext', translatable: true },
      { path: 'sections.*.label', translatable: true },
      { path: 'sections.*.link', widget: 'link', translatable: true },
      { path: 'sections.*.prose', widget: 'richtext', translatable: true },
    ])
  })

  it('makes a shared group share every field under it', async () => {
    expect(
      await pathsOf({
        type: 'object',
        properties: {
          specs: {
            type: 'object',
            'x-quillet': { translatable: false },
            properties: { weight: { type: 'string' }, depth: { type: 'string' } },
          },
        },
      }),
    ).toEqual([
      { path: 'specs.depth', translatable: false },
      { path: 'specs.weight', translatable: false },
    ])
  })

  it('stops at a component already open on the path', async () => {
    // `cta` embedding itself cannot be saved (§4.3); a body stored before that
    // rule existed still has to produce a finite answer.
    const selfish: Record<string, unknown> = {
      type: 'object',
      properties: { inner: { $ref: 'loop' }, label: { type: 'string' } },
    }
    const paths = await propertyPathsOf(selfish, async (name) => (name === 'loop' ? selfish : null))
    expect(paths.map((entry) => entry.path).sort()).toEqual(['inner.label', 'label'])
  })

  it('picks out the paths of one widget', async () => {
    const paths = await propertyPathsOf(
      {
        type: 'object',
        properties: {
          a: { type: 'string', 'x-quillet': { widget: 'richtext' } },
          cta: { $ref: 'cta' },
        },
      },
      resolve,
    )
    expect(pathsWithWidget(paths, 'richtext').sort()).toEqual(['a', 'cta.prose'])
    expect(pathsWithWidget(paths, 'link')).toEqual(['cta.link'])
  })
})
```

`apps/api/test/sanitise.spec.ts` (new):

```ts
import { sanitiseAt, sanitiseRichText } from '../src/schemas/sanitise'

describe('sanitiseRichText', () => {
  it('keeps every tag the allow-list names', () => {
    const html =
      '<h2>Spring</h2><p><strong>20%</strong> <em>off</em> <u>all</u> <s>most</s></p>' +
      '<ul><li>One</li></ul><ol><li>Two</li></ol><blockquote>Quoted</blockquote>' +
      '<pre><code>npm i</code></pre><hr /><p>Line<br />break</p>'
    // Idempotent on its own output, which is the property that matters: the
    // exact self-closing spelling is the library's and is pinned by the
    // round trip rather than asserted by hand.
    expect(sanitiseRichText(sanitiseRichText(html))).toBe(sanitiseRichText(html))
    for (const tag of ['h2', 'strong', 'em', 'u', 's', 'ul', 'li', 'blockquote', 'pre', 'code']) {
      expect(sanitiseRichText(html)).toContain(`<${tag}>`)
    }
  })

  it('drops scripts, handlers, styles and every tag outside the list', () => {
    expect(sanitiseRichText('<p onclick="steal()">Hi</p>')).toBe('<p>Hi</p>')
    expect(sanitiseRichText('<script>steal()</script><p>Hi</p>')).toBe('<p>Hi</p>')
    expect(sanitiseRichText('<p style="color:red" class="x" id="y">Hi</p>')).toBe('<p>Hi</p>')
    expect(sanitiseRichText('<img src="x.png"><iframe src="x"></iframe><p>Hi</p>')).toBe('<p>Hi</p>')
    expect(sanitiseRichText('<svg><use href="#x"/></svg><p>Hi</p>')).toBe('<p>Hi</p>')
    // Text survives a tag that does not: the words are the author's.
    expect(sanitiseRichText('<div><span>Plain</span></div>')).toBe('Plain')
  })

  it('keeps a link’s href and title, and only the four schemes', () => {
    expect(sanitiseRichText('<a href="https://example.test" title="Shop">Shop</a>')).toBe(
      '<a href="https://example.test" title="Shop">Shop</a>',
    )
    expect(sanitiseRichText('<a href="mailto:hi@example.test">Mail</a>')).toBe(
      '<a href="mailto:hi@example.test">Mail</a>',
    )
    expect(sanitiseRichText('<a href="tel:+15551234">Call</a>')).toBe('<a href="tel:+15551234">Call</a>')
    expect(sanitiseRichText('<a href="javascript:steal()">Go</a>')).toBe('<a>Go</a>')
    expect(sanitiseRichText('<a href="data:text/html,x">Go</a>')).toBe('<a>Go</a>')
    expect(sanitiseRichText('<a href="/local" target="_blank" rel="x">Go</a>')).toBe('<a>Go</a>')
  })

  it('is idempotent, which is what makes a pull after a push converge', () => {
    const once = sanitiseRichText('<p onclick="x"><script>y</script>Hi<img src="z"></p>')
    expect(sanitiseRichText(once)).toBe(once)
  })
})

describe('sanitiseAt', () => {
  it('rewrites only the paths the schema marked, wildcards included', () => {
    expect(
      sanitiseAt(
        {
          headline: '<script>x</script>Plain',
          body: '<p onclick="x">Rich</p>',
          sections: [{ prose: '<p onclick="x">One</p>' }, { prose: '<p>Two</p>' }],
        },
        ['body', 'sections.*.prose'],
      ),
    ).toEqual({
      headline: '<script>x</script>Plain',
      body: '<p>Rich</p>',
      sections: [{ prose: '<p>One</p>' }, { prose: '<p>Two</p>' }],
    })
  })

  it('returns the very same object when nothing changed', () => {
    const body = { body: '<p>Clean</p>' }
    expect(sanitiseAt(body, ['body'])).toBe(body)
    expect(sanitiseAt(body, [])).toBe(body)
  })

  it('leaves a non-string where a rich text field is not one', () => {
    // ajv's business, a step later (§8.2) — rewriting it here would hide it.
    expect(sanitiseAt({ body: 42 }, ['body'])).toEqual({ body: 42 })
  })

  it('keeps a literal __proto__ field as data', () => {
    const body = JSON.parse('{"__proto__":{"x":1},"body":"<p onclick=\\"x\\">Hi</p>"}') as object
    const clean = sanitiseAt(body, ['body']) as Record<string, unknown>
    expect(Object.hasOwn(clean, '__proto__')).toBe(true)
    expect(clean.body).toBe('<p>Hi</p>')
  })
})
```

`apps/api/test/references.spec.ts` — add the link half of the walk:

```ts
import { linkRefsOf, validateLinks } from '../src/schemas/links'

describe('links', () => {
  const patterns = ['cta.link', 'sections.*.link']

  it('accepts exactly one of href and ref, with an optional label', () => {
    expect(
      validateLinks({ cta: { link: { label: 'Shop', href: 'https://example.test' } } }, patterns, 'a'),
    ).toBeNull()
    expect(validateLinks({ cta: { link: { ref: 'support/contact' } } }, patterns, 'a')).toBeNull()
  })

  it('refuses neither, both, and a scheme outside the four', () => {
    expect(validateLinks({ cta: { link: {} } }, patterns, 'a')).toEqual({
      'content.cta.link': 'A link needs either `href` or `ref`.',
    })
    expect(
      validateLinks({ cta: { link: { href: 'https://x.test', ref: 'a/b' } } }, patterns, 'a'),
    ).toEqual({ 'content.cta.link': 'A link needs either `href` or `ref`.' })
    expect(validateLinks({ cta: { link: { href: 'javascript:x' } } }, patterns, 'a')).toEqual({
      'content.cta.link': 'Use an http, https, mailto or tel address.',
    })
    expect(validateLinks({ cta: { link: { href: 'not a url' } } }, patterns, 'a')).toEqual({
      'content.cta.link': 'Use an http, https, mailto or tel address.',
    })
  })

  it('bounds the label and refuses a shape that is not a link at all', () => {
    expect(
      validateLinks(
        { cta: { link: { href: 'https://x.test', label: 'x'.repeat(201) } } },
        patterns,
        'a',
      ),
    ).toEqual({ 'content.cta.link': 'Use at most 200 characters in a link label.' })
    expect(validateLinks({ cta: { link: 'https://x.test' } }, patterns, 'a')).toEqual({
      'content.cta.link': 'A link is an object with a label and either an href or a ref.',
    })
    expect(validateLinks({ cta: { link: { href: 'https://x.test', extra: 1 } } }, patterns, 'a')).toEqual(
      { 'content.cta.link': 'A link is an object with a label and either an href or a ref.' },
    )
  })

  it('refuses a ref the reference rules refuse, on the link’s own path', () => {
    expect(validateLinks({ cta: { link: { ref: 'a' } } }, patterns, 'a')).toEqual({
      'content.cta.link': 'A document cannot reference itself.',
    })
    expect(validateLinks({ cta: { link: { ref: '_schemas/hero' } } }, patterns, 'a')).toEqual({
      'content.cta.link': 'Reserved documents cannot be referenced.',
    })
  })

  it('collects every link ref as a reference, with the link’s path', () => {
    expect(
      linkRefsOf(
        {
          cta: { link: { ref: 'support/contact' } },
          sections: [{ link: { href: 'https://x.test' } }, { link: { ref: 'support/faq' } }],
        },
        patterns,
      ),
    ).toEqual([
      { path: 'cta.link', key: 'support/contact' },
      { path: 'sections.1.link', key: 'support/faq' },
    ])
  })
})
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npm test -w apps/api -- schema-paths sanitise references.spec`
Expected: FAIL — three modules do not exist.

- [ ] **Step 4: Write the one descent**

`apps/api/src/schemas/schema-paths.ts` (new). This is `references.ts`'s `descend` generalised: the same rules about `properties`, `prefixItems`, `items` and `$ref`, answering with everything the schema says about a leaf rather than only whether it is a reference.

```ts
import { SCHEMA_NAME_PATTERN } from './schema-key'
import type { Widget } from './x-quillet'

/** What a pattern puts where a body has an array index. */
export const WILDCARD = '*'

/** One place a schema describes a value, and what it says about it. */
export type SchemaPath = {
  /**
   * Dotted and root-relative, with `*` for one array index — a *pattern*,
   * because a schema describes a shape and the shape of an array says nothing
   * about how many entries a body puts in it.
   */
  path: string
  /** The schema an `x-quillet.ref` here must point at, or `'*'` for any. */
  ref?: string
  /** The widget this property declares, if any. */
  widget?: Widget
  /** `false` only where the property, or a group above it, says so (§5). */
  translatable: boolean
}

/** How the walk loads a schema another one names by bare `$ref`. */
export type SchemaResolver = (name: string) => Promise<Record<string, unknown> | null>

/**
 * Everything a schema says about the values a body may hold, as path patterns.
 *
 * One descent for four questions — where a reference belongs, where a rich
 * text field is, where a link is, and which paths are shared across locales —
 * because they are asked of the same nodes on the same write, and four walks
 * would eventually disagree about whether a path inside an embedded component
 * counts. Structural and deliberately narrow, exactly as the reference reader
 * was: `properties` (a named field), `prefixItems` (a literal index), `items`
 * (a wildcard index) and `$ref` (a pointer resolved inside this schema, or a
 * bare name loaded through the resolver). A `patternProperties` describes
 * several shapes at once, so no single pattern is true of it. The one
 * applicator that is descended into is the block list's `oneOf`, whose
 * branches are all bare component names and all describe the same wildcard
 * slot (§4.2).
 *
 * A leaf is any node the descent does not go below, and it gets an entry: the
 * shared-field question is asked of every path, not only of the ones with a
 * widget.
 */
export async function propertyPathsOf(
  schema: unknown,
  resolve: SchemaResolver,
): Promise<SchemaPath[]> {
  const found: SchemaPath[] = []
  await descend(schema, [], {
    found,
    resolve,
    root: schema,
    names: new Set(),
    pointers: new Set(),
    translatable: true,
  })
  return found
}

/** The paths that declare one widget, in walk order. */
export function pathsWithWidget(paths: readonly SchemaPath[], widget: Widget): string[] {
  return paths.filter((entry) => entry.widget === widget).map((entry) => entry.path)
}

/**
 * Whether a body path is one of the places a pattern describes.
 *
 * Segment for segment, with `*` matching exactly one — an array index, which
 * is the only thing a schema cannot name in advance. Never a suffix or a
 * prefix match: `blocks` and `blocks.0` are a property and an element of it,
 * and a check that confused the two would look for a value where the body
 * holds the array itself.
 */
export function matchesPattern(path: string, pattern: string): boolean {
  const segments = path.split('.')
  const wanted = pattern.split('.')
  if (segments.length !== wanted.length) return false
  return wanted.every((segment, index) => segment === WILDCARD || segment === segments[index])
}

/**
 * What a descent carries besides the node and the path that reached it.
 *
 * Both `seen` sets are scoped to the *path* rather than to the walk: a schema
 * reachable down two different properties is two entries, and only a branch
 * that has already opened something is going round in a circle. Two sets
 * rather than one because a pointer means nothing outside the document it
 * points into — `#/$defs/item` in `page` and in `cta` are two subschemas that
 * happen to be spelled the same.
 *
 * `translatable` is inherited, which is what "the group collapses to one line"
 * means in §5: a group marked shared makes every field under it shared.
 */
type Descent = {
  found: SchemaPath[]
  resolve: SchemaResolver
  /** The schema `#/…` resolves against: whichever one is being walked now. */
  root: unknown
  names: ReadonlySet<string>
  pointers: ReadonlySet<string>
  translatable: boolean
}

async function descend(node: unknown, path: string[], at: Descent): Promise<void> {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return
  const schema = node as Record<string, unknown>
  const raw = schema['x-quillet']
  const keyword =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as { ref?: unknown; widget?: unknown; translatable?: unknown })
      : {}
  const translatable = keyword.translatable === false ? false : at.translatable
  const here: Descent = { ...at, translatable }

  const ref = typeof keyword.ref === 'string' ? keyword.ref : null
  const widget = typeof keyword.widget === 'string' ? (keyword.widget as Widget) : null
  // A reference and a widget are both pointers: the property *is* the value,
  // and whatever else the author wrote about the object describes the thing
  // pointed at rather than the body.
  if (ref !== null || widget !== null) {
    at.found.push({
      path: path.join('.'),
      ...(ref !== null ? { ref } : {}),
      ...(widget !== null ? { widget } : {}),
      translatable,
    })
    return
  }

  const named = schema.$ref
  if (typeof named === 'string' && named.startsWith('#')) {
    if (at.pointers.has(named)) return
    await descend(resolvePointer(at.root, named), path, {
      ...here,
      pointers: new Set([...at.pointers, named]),
    })
    return
  }
  if (typeof named === 'string' && SCHEMA_NAME_PATTERN.test(named)) {
    if (at.names.has(named)) return
    const other = await at.resolve(named)
    // A new root, and no pointers: a `#/$defs/…` inside the schema just
    // loaded points into *that* one.
    await descend(other, path, {
      ...here,
      root: other,
      names: new Set([...at.names, named]),
      pointers: new Set(),
    })
    return
  }

  let descended = false
  const properties = schema.properties
  if (properties !== null && typeof properties === 'object' && !Array.isArray(properties)) {
    for (const [name, value] of Object.entries(properties as Record<string, unknown>)) {
      await descend(value, [...path, name], here)
    }
    descended = true
  }
  // `prefixItems` before `items`, and that order is the rule rather than a
  // preference: in 2020-12 `items` describes the elements *past* the prefix,
  // and `matchesPattern` takes the first pattern that matches — so the literal
  // index has to be offered before the wildcard that would also swallow it.
  if (Array.isArray(schema.prefixItems)) {
    for (const [index, item] of schema.prefixItems.entries()) {
      await descend(item, [...path, String(index)], here)
    }
    descended = true
  }
  if (schema.items !== undefined) {
    await descend(schema.items, [...path, WILDCARD], here)
    descended = true
  }
  if (Array.isArray(schema.oneOf)) {
    for (const branch of schema.oneOf) await descend(branch, path, here)
    descended = true
  }

  // A leaf: a string, a number, a boolean, or a node the descent has no rule
  // for. The root itself is not one — there is no path to report it under.
  if (!descended && path.length > 0) at.found.push({ path: path.join('.'), translatable })
}

/**
 * The subschema a `#/…` reference names, or `null` when it names nothing.
 *
 * RFC 6901, which is two escapes and a walk. `#` on its own is the root, which
 * is how a recursive schema spells itself. `~1` before `~0`, or an escaped
 * tilde in front of a `1` would be read as an escaped slash.
 */
function resolvePointer(root: unknown, ref: string): unknown {
  let node = root
  for (const escaped of ref.slice(1).split('/')) {
    if (escaped === '') continue
    const segment = escaped.replace(/~1/g, '/').replace(/~0/g, '~')
    if (node === null || typeof node !== 'object') return null
    node = Array.isArray(node) ? node[Number(segment)] : (node as Record<string, unknown>)[segment]
  }
  return node ?? null
}
```

`apps/api/src/schemas/references.ts` — `referencePropertiesOf` becomes a projection of it, and `WILDCARD`/`matchesPattern`/`resolvePointer`/`Descent`/`descend` are deleted from that file:

```ts
/**
 * Every `x-quillet.ref` property of a schema, as a pattern into a body.
 *
 * A projection of `propertyPathsOf` rather than a second walk: "is this
 * property a reference" and "is this property a link" are asked of the same
 * node on the same save, and two descents would answer differently the first
 * time either was touched.
 */
export async function referencePropertiesOf(
  schema: unknown,
  resolve: SchemaResolver,
): Promise<ReferenceProperty[]> {
  const paths = await propertyPathsOf(schema, resolve)
  return paths
    .filter((entry): entry is SchemaPath & { ref: string } => entry.ref !== undefined)
    .map((entry) => ({ path: entry.path, ref: entry.ref }))
}

export { matchesPattern, type SchemaResolver } from './schema-paths'
```

`isReference`, `collectReferences`, `refKeysOf`, `referenceNameOf`, `referenceNameAt`, `referenceField`, `refusedReference` and every sentence stay exactly as they are. `referenceNameAt` imports `matchesPattern` from `./schema-paths`.

- [ ] **Step 5: Write the sanitiser**

`apps/api/src/schemas/sanitise.ts` (new):

```ts
import sanitizeHtml from 'sanitize-html'
import { matchesPattern } from './schema-paths'

/**
 * The tags a rich text field may hold.
 *
 * The dashboard's TipTap configuration is the same list (§8.2) and the API is
 * the authority: the editor is a convenience and the sanitiser is the rule, so
 * a body pushed by the CLI, pasted into the JSON tab or written by a script
 * survives exactly as much as one typed into the editor.
 *
 * What is absent is the point. No `img`, `iframe`, `script`, `svg`, `style`,
 * `table` or `form`: rich text is prose a site renders inside its own layout,
 * and every one of those is either a resource the asset fields exist for or a
 * way to put somebody else's code on the page.
 */
export const RICH_TEXT_TAGS = [
  'p',
  'br',
  'strong',
  'em',
  'u',
  's',
  'a',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'hr',
] as const

/**
 * The attributes each tag may keep: a link's destination and its tooltip.
 *
 * No `style`, `class` or `id` anywhere — those belong to the site's stylesheet
 * rather than to a content field — and no `target` or `rel`, which are the
 * reader's client's decision and not the author's.
 */
export const RICH_TEXT_ATTRIBUTES = { a: ['href', 'title'] } as const

/** The schemes a link in prose may use. */
export const RICH_TEXT_SCHEMES = ['http', 'https', 'mailto', 'tel'] as const

/** The one configuration, so the allow-list has a single home. */
export const RICH_TEXT_ALLOWLIST: sanitizeHtml.IOptions = {
  allowedTags: [...RICH_TEXT_TAGS],
  allowedAttributes: { a: [...RICH_TEXT_ATTRIBUTES.a] },
  allowedSchemes: [...RICH_TEXT_SCHEMES],
  // A relative or protocol-relative `href` is dropped rather than kept: the
  // four schemes are the rule, and a site that wants an internal link has a
  // Link field with a `ref` (§8.4).
  allowProtocolRelative: false,
  allowedSchemesAppliedToAttributes: ['href'],
  // Text survives a tag that does not, except where the text *is* the payload.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript'],
  allowedClasses: {},
  disallowedTagsMode: 'discard',
}

/**
 * One rich text value, as the API will store it.
 *
 * Idempotent, which is what makes a pull after a push converge (§8.2): the
 * output is already inside the allow-list, so sanitising it again is the
 * identity. `maxLength` is measured afterwards by ajv, because the length that
 * matters is the one that will be served.
 */
export function sanitiseRichText(html: string): string {
  return sanitizeHtml(html, RICH_TEXT_ALLOWLIST)
}

/**
 * A body with every string at one of `patterns` sanitised.
 *
 * Structural sharing: a body with nothing to change comes back as the very
 * same object, so a save of a document whose rich text is already clean pays a
 * walk and no allocation — and `contentHash` sees the one body either way. A
 * non-string at a rich text path is left alone; that is ajv's refusal a step
 * later, and rewriting it here would hide the mistake.
 */
export function sanitiseAt(content: unknown, patterns: readonly string[]): unknown {
  if (patterns.length === 0) return content
  return rewrite(content, [], patterns)
}

function rewrite(node: unknown, path: string[], patterns: readonly string[]): unknown {
  if (typeof node === 'string') {
    const dotted = path.join('.')
    if (!patterns.some((pattern) => matchesPattern(dotted, pattern))) return node
    const clean = sanitiseRichText(node)
    return clean === node ? node : clean
  }
  if (Array.isArray(node)) {
    let changed = false
    const next = node.map((item, index) => {
      const value = rewrite(item, [...path, String(index)], patterns)
      if (value !== item) changed = true
      return value
    })
    return changed ? next : node
  }
  if (node === null || typeof node !== 'object') return node

  let changed = false
  const next: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
    const rewritten = rewrite(value, [...path, name], patterns)
    if (rewritten !== value) changed = true
    // `defineProperty` for the reason `merge.ts` gives: a literal `__proto__`
    // field is ordinary data to `JSON.parse`, and a plain assignment would
    // drop it through `Object.prototype`'s accessor instead of copying it.
    Object.defineProperty(next, name, {
      value: rewritten,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return changed ? next : node
}
```

- [ ] **Step 6: Write the link rules**

`apps/api/src/schemas/links.ts` (new):

```ts
import type { FieldErrors } from '../common/errors/field-error'
import { referenceField, refusedReference, type ContentReference } from './references'
import { matchesPattern } from './schema-paths'

/** The schemes an outbound link may use. */
export const LINK_SCHEMES = ['http', 'https', 'mailto', 'tel'] as const

/** The longest a link label may be. */
export const MAX_LINK_LABEL = 200

export const LINK_NEEDS_ONE = 'A link needs either `href` or `ref`.'
export const BAD_LINK_SCHEME = 'Use an http, https, mailto or tel address.'
export const LINK_LABEL_TOO_LONG = `Use at most ${MAX_LINK_LABEL} characters in a link label.`
export const LINK_SHAPE = 'A link is an object with a label and either an href or a ref.'

/** One link value, whichever of its two forms it is in. */
type LinkValue = { label?: unknown; href?: unknown; ref?: unknown }

/**
 * Every link in a body, checked after ajv has agreed it is an object.
 *
 * Here rather than in the schema because "exactly one of two properties" is a
 * `oneOf`, and a `oneOf` in property position is not form-editable (§3.7): the
 * widget is the declaration and this is the rule it stands for. Checked in the
 * same place a reference target is, for the same reason — both are a value the
 * schema marked whose meaning is a pointer.
 *
 * A `ref` goes through `refusedReference` on the link's own path: a link
 * pointing at its own document, at an `_index` or at a schema is the same
 * mistake a `{ "$ref": … }` there would be, and the sentence is the one the
 * author has already seen elsewhere. Whether the target *exists* is the
 * caller's next step, through the same query the typed references use.
 */
export function validateLinks(
  content: unknown,
  patterns: readonly string[],
  own: string,
): FieldErrors | null {
  const fields: FieldErrors = {}
  for (const { path, value } of valuesAt(content, patterns)) {
    const at = referenceField(path)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      fields[at] ??= LINK_SHAPE
      continue
    }
    const link = value as LinkValue
    if (Object.keys(link).some((key) => key !== 'label' && key !== 'href' && key !== 'ref')) {
      fields[at] ??= LINK_SHAPE
      continue
    }
    if (link.label !== undefined) {
      if (typeof link.label !== 'string') {
        fields[at] ??= LINK_SHAPE
        continue
      }
      if (link.label.length > MAX_LINK_LABEL) {
        fields[at] ??= LINK_LABEL_TOO_LONG
        continue
      }
    }

    const hasHref = link.href !== undefined
    const hasRef = link.ref !== undefined
    // Both or neither is one sentence, because it is one rule: exactly one.
    if (hasHref === hasRef) {
      fields[at] ??= LINK_NEEDS_ONE
      continue
    }
    if (hasHref) {
      if (typeof link.href !== 'string' || !isAllowedUrl(link.href)) fields[at] ??= BAD_LINK_SCHEME
      continue
    }
    if (typeof link.ref !== 'string' || link.ref === '') {
      fields[at] ??= LINK_SHAPE
      continue
    }
    const refused = refusedReference(link.ref, own)
    if (refused) fields[at] ??= refused
  }
  return Object.keys(fields).length > 0 ? fields : null
}

/**
 * Every link that points at a document, as a reference.
 *
 * What puts a link's target in `refs[]` (§8.4), which is what makes the delete
 * guard and the references route cover it. The path is the link's own, so the
 * references route can say where the link sits.
 */
export function linkRefsOf(content: unknown, patterns: readonly string[]): ContentReference[] {
  const found: ContentReference[] = []
  for (const { path, value } of valuesAt(content, patterns)) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    const ref = (value as LinkValue).ref
    if (typeof ref === 'string' && ref !== '') found.push({ path, key: ref })
  }
  return found
}

/** `http`, `https`, `mailto` or `tel`, and something `URL` will parse. */
function isAllowedUrl(href: string): boolean {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return false
  }
  return LINK_SCHEMES.some((scheme) => url.protocol === `${scheme}:`)
}

/**
 * Every value in a body at one of `patterns`, with its concrete path.
 *
 * A walk of the *body* rather than an index into it, because a pattern holds
 * wildcards: `sections.*.link` is however many links the array happens to
 * hold, and each of them needs a path of its own for the message to sit under.
 */
function valuesAt(
  content: unknown,
  patterns: readonly string[],
): { path: string; value: unknown }[] {
  if (patterns.length === 0) return []
  const found: { path: string; value: unknown }[] = []
  const walk = (node: unknown, path: string[]): void => {
    const dotted = path.join('.')
    if (path.length > 0 && patterns.some((pattern) => matchesPattern(dotted, pattern))) {
      found.push({ path: dotted, value: node })
      return
    }
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, [...path, String(index)]))
      return
    }
    if (node === null || typeof node !== 'object') return
    for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
      walk(value, [...path, name])
    }
  }
  walk(content, [])
  return found
}
```

- [ ] **Step 7: Serve the two path lookups from one cached descent**

`apps/api/src/schemas/schemas.service.ts` — `SchemaBatchCache.references` becomes `paths: Map<string, SchemaPath[]>` (`newSchemaBatchCache` initialises it, `forgetSchemaBatchCache` clears it), and:

```ts
  /**
   * The one descent, remembered for the batch that asked.
   *
   * Keyed by the version actually being read, as `readSchema` is: a publish
   * making `hero` live reads its draft, and an entry stored under
   * `published:hero` would be handed to the next call that meant the old one.
   *
   * Cached per batch rather than per process: it is two cheap reads and a walk
   * of a body-less object, where compiling is code generation — and a push of
   * five hundred pages in one folder is the only place the repetition is worth
   * anything.
   */
  private async paths(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions,
  ): Promise<SchemaPath[]> {
    const key = `${this.modeFor(name, mode, options)}:${name}`
    const known = options.cache?.paths.get(key)
    if (known) return known

    const stored = await this.readSchema(scope, name, mode, options)
    const paths = stored
      ? await propertyPathsOf(stored.content, async (other) => {
          const resolved = await this.readSchema(scope, other, mode, options)
          return resolved?.content ?? null
        })
      : []
    options.cache?.paths.set(key, paths)
    return paths
  }

  /**
   * Every `widget: richtext` path of a schema, as patterns.
   *
   * Read in the same mode as the validator that is about to run, through the
   * same `$ref` resolution: the paths of a draft schema describe a draft body.
   */
  async richtextPaths(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<string[]> {
    return pathsWithWidget(await this.paths(scope, name, mode, options), 'richtext')
  }

  /** The same for `widget: link` (§8.4). */
  async linkPaths(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<string[]> {
    return pathsWithWidget(await this.paths(scope, name, mode, options), 'link')
  }

  async referenceProperties(
    ctx: ContentContext,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<ReferenceProperty[]> {
    const paths = await this.paths(scopeOf(ctx), name, mode, options)
    return paths
      .filter((entry): entry is SchemaPath & { ref: string } => entry.ref !== undefined)
      .map((entry) => ({ path: entry.path, ref: entry.ref }))
  }
```

- [ ] **Step 8: Sanitise and check on the write path**

`apps/api/src/documents/documents.service.ts` — in `writeInSession`, between the `effectiveSchema` block and `assertBodyValid`:

```ts
    // Before the body is validated and before it is hashed (§8.2): the stored
    // body *is* the sanitised one, so `maxLength` is measured on what will be
    // served, `contentHash` is taken over it, and the answer the editor
    // replaces its draft with carries it. The prepared input is rewritten
    // rather than a second body threaded through — a retry re-runs this
    // transaction with the same `PreparedWrite`, and sanitising is idempotent,
    // which is the same property that makes a pull after a push converge.
    if (input.type === 'json' && definesSchema === null && effectiveSchema !== null) {
      const richtext = await this.schemas.richtextPaths(scopeOf(ctx), effectiveSchema, 'current', {
        session,
        cache,
      })
      input.content = sanitiseAt(input.content, richtext)
    }
```

and `assertReferences` becomes, from the refusal pass onwards:

```ts
    const references = collectReferences(input.content)
    const refused: FieldErrors = {}
    for (const reference of references) {
      const reason = refusedReference(reference.key, parsed.key)
      if (reason) refused[referenceField(reference.path)] ??= reason
    }
    if (Object.keys(refused).length > 0) {
      throw new FieldValidationException(refused, COULD_NOT_SAVE)
    }

    if (binding.effectiveSchema === null) return refKeysOf(references)

    const links = await this.schemas.linkPaths(scopeOf(ctx), binding.effectiveSchema, 'current', {
      session,
      cache: binding.cache,
    })
    // After ajv has agreed each link is an object and before any target is
    // read: a malformed link is the caller's to fix and should cost no query.
    const bad = validateLinks(input.content, links, parsed.key)
    if (bad) throw new FieldValidationException(bad, COULD_NOT_SAVE)

    // A link says only "a document", which is exactly what `"*"` asks: it must
    // exist and it must be json. Which component it happens to be is the
    // site's business rather than the schema's (§8.4).
    const linked = linkRefsOf(input.content, links).map((reference) => ({
      ...reference,
      ref: '*',
    }))
    const properties = await this.schemas.referenceProperties(
      ctx,
      binding.effectiveSchema,
      'current',
      { session, cache: binding.cache },
    )
    await this.assertTargets(session, ctx, locale, references, properties, linked)
    // A link's target is a reference for every purpose but delivery: it is in
    // `refs[]`, so the delete guard and the references route cover it, and
    // `collectReferences` never sees it because it is not a `{ "$ref": … }`.
    return refKeysOf([...references, ...linkRefsOf(input.content, links)])
```

with the early `if (references.length === 0) return []` removed — a body whose only pointer is a link has no `{ $ref }` in it and still has a target to check — and `assertTargets` taking one more argument:

```ts
  private async assertTargets(
    session: ClientSession,
    ctx: ContentContext,
    locale: string,
    references: ContentReference[],
    properties: ReferenceProperty[],
    /**
     * References the schema typed by something other than `x-quillet.ref` —
     * today, links. Appended rather than merged into `references` so the
     * locale rule, the one query and the `notJson` sentence are shared while
     * the two kinds keep their own paths.
     */
    extra: (ContentReference & { ref: string })[] = [],
  ): Promise<void> {
    const typed = [
      ...references
        .map((reference) => ({ ...reference, ref: referenceNameAt(properties, reference.path) }))
        .filter((r): r is ContentReference & { ref: string } => r.ref !== null),
      ...extra,
    ]
    if (typed.length === 0) return
    // …the rest of the method unchanged.
  }
```

- [ ] **Step 9: Let the references route name a link's path**

`apps/api/src/documents/documents-query.service.ts` — `references()` explains each referrer by walking its body for `{ $ref }`; a link's target is in `refs[]` and its path is not one. Resolve each referrer's effective schema and add its link paths. Widen the row query with `type: 1, schemaName: 1`, inject `SchemasService` (already exported by `SchemasModule`, which `DocumentsModule` imports) and replace the loop:

```ts
    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      rows.map((row) => row.key),
      ctx.project.defaultLocale,
    )
    /** Link patterns per schema name, so one schema is descended once. */
    const linksBySchema = new Map<string, string[]>()
    const linksFor = async (name: string): Promise<string[]> => {
      const known = linksBySchema.get(name)
      if (known) return known
      const paths = await this.schemas.linkPaths(scopeOf(ctx), name, 'current')
      linksBySchema.set(name, paths)
      return paths
    }

    const usedBy: ReferencesView['usedBy'] = []
    for (const row of rows) {
      const content = row.currentVersionId ? contentOf.get(String(row.currentVersionId)) : undefined
      const { effectiveSchema } = effectiveSchemaOf(
        { key: row.key, type: row.type, schemaName: row.schemaName ?? null },
        settings.get(row.key)?.defaultSchema ?? null,
      )
      // A link is a pointer the schema marked rather than a `{ "$ref": … }` in
      // the body (§8.4), so the places one document points at another are the
      // two lists together.
      const places = [
        ...collectReferences(content),
        ...(effectiveSchema ? linkRefsOf(content, await linksFor(effectiveSchema)) : []),
      ]
      for (const reference of places) {
        if (reference.key !== parsed.key) continue
        if (usedBy.length >= MAX_REFERENCES) return { usedBy }
        usedBy.push({ key: row.key, locale: row.locale, path: reference.path })
      }
    }
```

`effectiveSchemaOf` takes `key` from Task 6 onwards; until then pass `{ type, schemaName }` and add `key` in that task.

- [ ] **Step 10: Write the end-to-end cases**

`apps/api/test/components.e2e-spec.ts` — a new `describe`:

```ts
describe('rich text and links', () => {
  const ARTICLE = {
    type: 'object',
    properties: {
      body: { type: 'string', 'x-quillet': { widget: 'richtext' }, maxLength: 40 },
      more: { type: 'object', 'x-quillet': { widget: 'link' } },
      blocks: {
        type: 'array',
        items: {
          type: 'object',
          properties: { prose: { type: 'string', 'x-quillet': { widget: 'richtext' } } },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  }

  async function articles(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/article', 'en-US', { type: 'json', content: ARTICLE }).expect(200)
    await it.api.put('support/contact', 'en-US', { type: 'json', content: { x: 1 } }).expect(200)
    return it
  }

  it('stores the sanitised body, hashes it, and serves it', async () => {
    const { api, d } = await articles()
    const res = await api
      .put('docs/a', 'en-US', {
        type: 'json',
        schema: 'article',
        content: {
          body: '<p onclick="steal()">Hi<script>steal()</script></p>',
          blocks: [{ prose: '<img src="x"><p>Two</p>' }],
        },
      })
      .expect(200)
    expect(res.body.content).toEqual({ body: '<p>Hi</p>', blocks: [{ prose: '<p>Two</p>' }] })

    // Idempotent: re-sending the sanitised body appends no version.
    const again = await api
      .put('docs/a', 'en-US', { type: 'json', schema: 'article', content: res.body.content })
      .expect(200)
    expect(again.body.version).toBe(res.body.version)
    expect(again.body.contentHash).toBe(res.body.contentHash)

    await api.publish([{ key: 'docs/a' }]).expect(200)
    const served = await d.content('docs/a').expect(200)
    expect(served.body.content).toEqual({ body: '<p>Hi</p>', blocks: [{ prose: '<p>Two</p>' }] })
  })

  it('measures maxLength after sanitising', async () => {
    const { api } = await articles()
    // 41 characters of markup and five of prose: accepted, because the
    // attributes are gone before the length is measured.
    await api
      .put('docs/b', 'en-US', {
        type: 'json',
        schema: 'article',
        content: { body: '<p class="a b c d e f g h i j k">Short</p>' },
      })
      .expect(200)
    const res = await api
      .put('docs/c', 'en-US', {
        type: 'json',
        schema: 'article',
        content: { body: `<p>${'x'.repeat(40)}</p>` },
      })
      .expect(422)
    expect(res.body.fields).toEqual({ 'content.body': 'Use at most 40 characters.' })
  })

  it('sanitises a push the same way', async () => {
    const { api, cli } = await articles()
    await cli
      .bulk({
        documents: [
          {
            key: 'docs/pushed',
            locale: 'en-US',
            type: 'json',
            schema: 'article',
            content: { body: '<p><iframe src="x"></iframe>Pushed</p>' },
          },
        ],
      })
      .expect(200)
    const res = await api.get('docs/pushed', 'en-US').expect(200)
    expect(res.body.content).toEqual({ body: '<p>Pushed</p>' })
  })

  it('accepts exactly one of href and ref, and refuses the rest', async () => {
    const { api } = await articles()
    await api
      .put('docs/link-ok', 'en-US', {
        type: 'json',
        schema: 'article',
        content: { more: { label: 'Contact', ref: 'support/contact' } },
      })
      .expect(200)

    for (const [value, message] of [
      [{}, 'A link needs either `href` or `ref`.'],
      [{ href: 'https://x.test', ref: 'support/contact' }, 'A link needs either `href` or `ref`.'],
      [{ href: 'javascript:x' }, 'Use an http, https, mailto or tel address.'],
      [{ ref: 'support/missing' }, 'No document at "support/missing".'],
      [{ ref: '_schemas/article' }, 'Reserved documents cannot be referenced.'],
    ] as const) {
      const res = await api
        .put('docs/link-bad', 'en-US', { type: 'json', schema: 'article', content: { more: value } })
        .expect(422)
      expect(res.body.fields).toEqual({ 'content.more': message })
    }
  })

  it('puts a link’s target in refs, guards the delete, and never inlines it', async () => {
    const { api, d, cookie, slug } = await articles()
    await api
      .put('docs/linked', 'en-US', {
        type: 'json',
        schema: 'article',
        content: { more: { label: 'Contact', ref: 'support/contact' } },
      })
      .expect(200)

    const used = await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}/envs/main/references/support/contact`)
      .set('Cookie', cookie)
      .expect(200)
    expect(used.body.usedBy).toEqual([
      expect.objectContaining({ key: 'docs/linked', locale: 'en-US', path: 'more' }),
    ])

    const refused = await api.del('support/contact', 'en-US').expect(409)
    expect(refused.body).toMatchObject({
      error: 'in_use',
      usedBy: [{ key: 'docs/linked', locale: 'en-US' }],
    })

    await api.publish([{ key: 'support/contact' }, { key: 'docs/linked' }]).expect(200)
    const served = await d.content('docs/linked').expect(200)
    // A link wants the target's key for the site to route, not its body (§8.4).
    expect(served.body.content).toEqual({ more: { label: 'Contact', ref: 'support/contact' } })
    expect(served.body._meta.refs).toEqual([])
  })
})
```

- [ ] **Step 11: Amend the descriptions, regenerate, run, commit**

`documents.put` and `sync.bulk` gain, in their `description`:

```
'A rich text field — `x-quillet.widget: "richtext"` — is sanitised before the body ' +
'is validated or hashed: the tags `p br strong em u s a h1–h6 ul ol li blockquote ' +
'pre code hr`, `href` and `title` on a link, and the schemes `http https mailto tel`. ' +
'Everything else is dropped and its text kept, `maxLength` is measured afterwards, ' +
'and sanitising is idempotent — so the answer carries the stored body and a pull ' +
'after a push converges. A link field holds `{ label?, href }` or `{ label?, ref }`, ' +
'exactly one of the two; a `ref` names a live json document, joins `refs[]` and is ' +
'served exactly as written.'
```

`documents.references` gains: `'A link’s `ref` is reported here too, at the link’s own path.'`

Run: `npm run openapi && npm test -w apps/api -- schema-paths sanitise references.spec references.e2e components.e2e delivery.e2e sync.e2e openapi.spec` then `npm test -w apps/api && npm run lint`.
Expected: PASS.

```bash
git add apps/api openapi.json package.json package-lock.json
git commit -m "feat(api): sanitise rich text on save and validate links

A richtext value is HTML a site renders, written by an editor the site does
not control, so the API is the sanitiser: one allow-list, applied before
validation and hashing, idempotent so a pull after a push converges. A link is
checked where a reference target is — exactly one of href and ref, four
schemes, and a ref that names a live document, joins refs[] so the delete
guard and the references route cover it, and is served as written. The three
questions a schema answers about one property are one descent now: a body
could be a link and a reference at once only if two walks disagreed."
```

---

### Task 4: Shared fields — `translatable: false`

A field marked shared exists in the default locale only. Four surfaces have to agree about it: a save in another locale refuses it, the merge takes the base there and does *not* call it a fallback, delivery serves the base's value, and the validate report says the same. All four go through `deepMergeWithFallbacks`, so the set of shared paths is the one thing threaded to each of them.

**Files:**
- Modify: `apps/api/src/documents/merge.ts`, `apps/api/src/documents/bases.ts`, `apps/api/src/documents/documents.service.ts`, `apps/api/src/documents/publishing.service.ts`, `apps/api/src/documents/resolver.service.ts`, `apps/api/src/schemas/schema-validation.service.ts`, `apps/api/src/schemas/schemas.service.ts`, `apps/api/src/documents/documents.controller.ts` (`put`), `apps/api/src/sync/sync.controller.ts` (`bulk`), `apps/api/src/delivery/delivery.controller.ts` (`content`), `apps/api/src/schemas/views.schema.ts` (`ValidateResult`'s description)
- Test: `apps/api/test/merge.spec.ts`, `apps/api/test/components.e2e-spec.ts`, `apps/api/test/delivery.e2e-spec.ts`, `apps/api/test/sync.e2e-spec.ts`

**Interfaces:**
- Consumes: `propertyPathsOf`, `SchemaPath`, `ContentScope`, `scopeOf` (Tasks 1, 3).
- Produces: `SharedPaths = ReadonlySet<string>`, `NO_SHARED_PATHS`, `deepMergeWithFallbacks(base, override, path?, shared?)`, `sharedIn(content, shared): string[]`, `sharedField(defaultLocale): string`; `mergedBody(hasBase, base, content, shared?)`; `SchemasService.sharedPaths(scope, name, mode, options): Promise<SharedPaths>`; `ResolveContext` re-declared as an alias of `ContentScope`.

- [ ] **Step 1: Write the failing unit tests**

`apps/api/test/merge.spec.ts` — a new `describe` at the end:

```ts
describe('shared paths', () => {
  it('takes the base at a shared path, whatever the override holds', () => {
    const shared = new Set(['sku'])
    expect(
      deepMergeWithFallbacks({ sku: 'A-1', name: 'Chair' }, { sku: 'B-2', name: 'Stuhl' }, '', shared),
    ).toEqual({ merged: { sku: 'A-1', name: 'Stuhl' }, fallbacks: [] })
  })

  it('does not call a shared path a fallback: it is not untranslated, it is shared', () => {
    const shared = new Set(['sku'])
    expect(deepMergeWithFallbacks({ sku: 'A-1', name: 'Chair' }, { name: 'Stuhl' }, '', shared)).toEqual({
      merged: { sku: 'A-1', name: 'Stuhl' },
      fallbacks: [],
    })
    // The same body without the flag *is* a fallback: the difference between
    // "nobody has translated this" and "this is not translated at all".
    expect(deepMergeWithFallbacks({ sku: 'A-1', name: 'Chair' }, { name: 'Stuhl' })).toEqual({
      merged: { sku: 'A-1', name: 'Stuhl' },
      fallbacks: ['sku'],
    })
  })

  it('works at a path inside a group and an embedded component', () => {
    const shared = new Set(['specs.weight', 'cta.href'])
    expect(
      deepMergeWithFallbacks(
        { specs: { weight: '4kg', note: 'EN' }, cta: { label: 'Shop', href: '/shop' } },
        { specs: { weight: '9kg', note: 'DE' }, cta: { label: 'Kaufen', href: '/kaufen' } },
        '',
        shared,
      ),
    ).toEqual({
      merged: { specs: { weight: '4kg', note: 'DE' }, cta: { label: 'Kaufen', href: '/shop' } },
      fallbacks: [],
    })
  })

  it('keeps the base’s absence: a shared path the base does not hold is absent', () => {
    expect(deepMergeWithFallbacks({}, { sku: 'B-2' }, '', new Set(['sku']))).toEqual({
      merged: {},
      fallbacks: [],
    })
  })

  it('is inert inside an array, because an array merges whole (§5)', () => {
    // `sections.*.sku` is never in the set — `sharedPathsOf` drops wildcards —
    // and a path that names the array itself replaces the whole thing.
    expect(
      deepMergeWithFallbacks(
        { sections: [{ sku: 'A-1' }] },
        { sections: [{ sku: 'B-2' }, { sku: 'C-3' }] },
        '',
        new Set(['sections.0.sku']),
      ),
    ).toEqual({ merged: { sections: [{ sku: 'B-2' }, { sku: 'C-3' }] }, fallbacks: [] })
  })

  it('names the paths an override holds that it may not', () => {
    expect(sharedIn({ sku: 'B-2', name: 'Stuhl' }, new Set(['sku']))).toEqual(['sku'])
    expect(sharedIn({ specs: { weight: '9kg' } }, new Set(['specs.weight']))).toEqual(['specs.weight'])
    expect(sharedIn({ name: 'Stuhl' }, new Set(['sku']))).toEqual([])
    // A blank is a value a translator chose, so it is still a refusal.
    expect(sharedIn({ sku: '' }, new Set(['sku']))).toEqual(['sku'])
  })

  it('words the refusal with the locale to go and fix it in', () => {
    expect(sharedField('en-US')).toBe('This field is shared across locales; edit it in `en-US`.')
  })
})
```

`apps/api/test/schema-paths.spec.ts` — one more case, for the projection the service uses:

```ts
  it('drops wildcard paths from the shared set, because an array merges whole', async () => {
    const paths = await propertyPathsOf(
      {
        type: 'object',
        properties: {
          sku: { type: 'string', 'x-quillet': { translatable: false } },
          sizes: {
            type: 'array',
            items: { type: 'string', 'x-quillet': { translatable: false } },
          },
        },
      },
      resolve,
    )
    expect(sharedPathsOf(paths)).toEqual(['sku'])
  })
```

with `sharedPathsOf` exported from `schema-paths.ts`:

```ts
/**
 * The paths a schema marks shared, as paths rather than patterns.
 *
 * Wildcards are dropped, and that is the flag being *inert inside an array*
 * (§5) rather than an omission: v1 merges an array as a whole, so a
 * translation's `sections` is the translation's, blocks and all, and there is
 * no element to line a shared field up against. Making one come from the
 * default locale would need element alignment across locales, which is a
 * different model (§10).
 */
export function sharedPathsOf(paths: readonly SchemaPath[]): string[] {
  return paths
    .filter((entry) => !entry.translatable && !entry.path.includes(WILDCARD))
    .map((entry) => entry.path)
}
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- merge.spec schema-paths`
Expected: FAIL — `deepMergeWithFallbacks` takes three arguments, and `sharedIn`, `sharedField` and `sharedPathsOf` do not exist.

- [ ] **Step 3: Give the merge a set of paths the base wins at**

`apps/api/src/documents/merge.ts`:

```ts
/**
 * The paths a schema marks `translatable: false`, dotted and root-relative.
 *
 * A set rather than a list because the merge asks about one path per key it
 * walks, and a set is the only shape that makes that free.
 */
export type SharedPaths = ReadonlySet<string>

/** No schema in force, or nothing shared: the same answer, allocated once. */
export const NO_SHARED_PATHS: SharedPaths = new Set()

/** What a translation that holds a shared field is told (§5). */
export const sharedField = (defaultLocale: string): string =>
  `This field is shared across locales; edit it in \`${defaultLocale}\`.`
```

and the merge itself gains a fourth parameter, threaded through the recursion:

```ts
export function deepMergeWithFallbacks(
  base: unknown,
  override: unknown,
  path = '',
  /**
   * The paths the base wins at whatever the override holds (§5).
   *
   * A field marked `translatable: false` exists in the default locale only:
   * a save in another locale is refused for holding one, and a body stored
   * before the flag was set still has to resolve to the base. Not reported in
   * `fallbacks` — it is not untranslated, it is shared, and a translator's
   * "still in English" list must not fill up with fields they cannot edit.
   */
  shared: SharedPaths = NO_SHARED_PATHS,
): MergeResult {
  // At a shared path the base is the answer and there is nothing to report:
  // checked before the two-objects test, because a shared *group* is one
  // decision about everything under it.
  if (path !== '' && shared.has(path)) return { merged: base, fallbacks: [] }

  if (!isPlainObject(base) || !isPlainObject(override)) {
    return {
      merged: override === undefined ? base : override,
      fallbacks: override === undefined && path ? [path] : [],
    }
  }

  const merged: Record<string, unknown> = {}
  const fallbacks: string[] = []
  for (const key of new Set([...Object.keys(base), ...Object.keys(override)])) {
    const childPath = path ? `${path}.${key}` : key
    const child = deepMergeWithFallbacks(
      Object.hasOwn(base, key) ? base[key] : undefined,
      Object.hasOwn(override, key) ? override[key] : undefined,
      childPath,
      shared,
    )
    // A shared key the base does not hold is absent rather than `undefined`:
    // the base is the whole answer there, and an `undefined` value would
    // serialise the key away anyway while making the object's shape depend on
    // which locale was asked for.
    if (shared.has(childPath) && !Object.hasOwn(base, key)) continue
    Object.defineProperty(merged, key, {
      value: child.merged,
      enumerable: true,
      writable: true,
      configurable: true,
    })
    fallbacks.push(...child.fallbacks)
  }
  return { merged, fallbacks }
}

/**
 * The shared paths an override actually holds, sorted.
 *
 * What a save in a non-default locale is refused for (§5). Refused rather than
 * dropped, so a push never silently loses what a file says and the next diff
 * never argues with it — and `Object.hasOwn` rather than a truthiness test,
 * because a translator who blanked a field to `''` still wrote it.
 */
export function sharedIn(override: unknown, shared: SharedPaths): string[] {
  return [...shared].filter((path) => holds(override, path)).sort()
}

/** Whether the body holds this exact path. */
function holds(node: unknown, path: string): boolean {
  let at = node
  for (const segment of path.split('.')) {
    if (!isPlainObject(at) || !Object.hasOwn(at, segment)) return false
    at = at[segment]
  }
  return true
}
```

`presentIn` already does what `holds` does for `attributeFallbacks`, but it walks arrays as well, which a shared path never contains; keep them separate and say so in `holds`'s docblock, or reuse `presentIn` — either is fine as long as one of them is deleted.

`apps/api/src/documents/bases.ts` — `mergedBody` takes and passes the set:

```ts
export function mergedBody(
  hasBase: boolean,
  base: unknown,
  content: unknown,
  shared: SharedPaths = NO_SHARED_PATHS,
): ResolvedBody {
  if (!hasBase) return { body: content, fallbacks: null }
  const merged = deepMergeWithFallbacks(base, content, '', shared)
  return { body: merged.merged, fallbacks: merged.fallbacks }
}
```

- [ ] **Step 4: Read the set once per schema**

`apps/api/src/schemas/schemas.service.ts`:

```ts
  /**
   * The paths the schema in force marks shared, as a set (§5).
   *
   * A scope rather than a `ContentContext`, because delivery is one of the
   * four surfaces that has to agree about this and holds no context at all.
   * Read from the same descent the reference properties and the widget paths
   * come from, in the mode the caller is resolving in: a save merges over the
   * default locale's draft and delivery merges over what is live, and the
   * schema version follows the surface exactly as it does everywhere else.
   */
  async sharedPaths(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<SharedPaths> {
    const paths = sharedPathsOf(await this.paths(scope, name, mode, options))
    return paths.length === 0 ? NO_SHARED_PATHS : new Set(paths)
  }
```

- [ ] **Step 5: Refuse one on a save, and merge with it**

`apps/api/src/documents/documents.service.ts` — `resolvedBody` takes the set, and the refusal goes in front of the merge because it is about the request rather than about the result:

```ts
  private async resolvedBody(
    session: ClientSession,
    ctx: ContentContext,
    key: string,
    locale: string,
    content: unknown,
    shared: SharedPaths,
    bases?: LocaleBases,
  ): Promise<ResolvedBody> {
    if (locale === ctx.project.defaultLocale) return { body: content, fallbacks: null }

    // Before the merge, and refused rather than dropped: a push that silently
    // lost what a file says would be diffed as changed on the very next pull,
    // for ever (§5).
    const held = sharedIn(content, shared)
    if (held.length > 0) {
      const fields: FieldErrors = {}
      for (const path of held) fields[`content.${path}`] = sharedField(ctx.project.defaultLocale)
      throw new FieldValidationException(fields, COULD_NOT_SAVE)
    }

    const found = bases ?? (await this.currentBases(session, ctx, [key]))
    return mergedBody(found.has(key), found.get(key), content, shared)
  }
```

and `assertBodyValid` reads the set before it resolves the body:

```ts
    const effectiveSchema = binding.effectiveSchema
    if (effectiveSchema === null) return

    const shared = await this.schemas.sharedPaths(scopeOf(ctx), effectiveSchema, 'current', {
      session,
      cache: binding.cache,
    })
    const resolved = await this.resolvedBody(
      session,
      ctx,
      parsed.key,
      locale,
      input.content,
      shared,
      bases,
    )
```

- [ ] **Step 6: The same set on the other three surfaces**

`apps/api/src/documents/publishing.service.ts` — in `assertPublishable`, beside the `check`, read the set for the effective schema in `published` mode and pass it to `mergedBody`:

```ts
      const shared = await this.schemas.sharedPaths(scopeOf(ctx), effectiveSchema, 'published', {
        session,
        cache,
        alsoPublishing,
      })
      const served: ResolvedBody =
        document.locale === ctx.project.defaultLocale
          ? { body: content, fallbacks: null }
          : mergedBody(
              batched !== null || bases.has(document.key),
              batched !== null ? contentOf.get(String(batched)) : bases.get(document.key),
              content,
              shared,
            )
```

`apps/api/src/schemas/schema-validation.service.ts` — `validateAll` reads it once for the name it is reporting on (the schema is the same for every row) and passes it to `mergedBody`:

```ts
    const shared = await this.schemas.sharedPaths(scopeOf(ctx), name, mode)
    // …
      const served =
        document.locale === defaultLocale
          ? { body: content, fallbacks: null }
          : mergedBody(bases.has(document.key), bases.get(document.key), content, shared)
```

`SchemaValidationService` holds a `ContentContext`, so `scopeOf` is the conversion; it already imports `SchemasService`.

`apps/api/src/documents/resolver.service.ts` — the only change on the delivery surface besides Task 6's folder. `ResolveContext` becomes the alias, and `decide` gets the set:

```ts
/**
 * What one request's worth of resolution shares.
 *
 * The same three facts `ContentScope` names, under the name delivery has
 * always called them: this surface holds no `ContentContext` — there is no
 * actor and no role on it — and the schema reads take the scope for exactly
 * that reason.
 */
export type ResolveContext = ContentScope
```

`ResolverService` gains `SchemasService` and `FoldersService` in its constructor (both are providers of `DocumentsModule`, which already imports `SchemasModule`, so there is no new edge), and `resolveIn` reads the binding and the set once per document before `decide`:

```ts
  /**
   * The shared paths in force for one key, or nothing.
   *
   * The *binding* comes from the current folder settings, as it does on every
   * surface (design §3.1, api R11) — it is what the last save was measured
   * against — while the schema *version* is the published one, because that is
   * the rule delivery is serving under. A save of an `_index` retires the
   * environment's listings, so the answer does not sit in the cache behind the
   * change.
   *
   * `null` where nothing binds the document: the merge is then v1's, unchanged.
   */
  private async sharedFor(
    ctx: ResolveContext,
    key: string,
    row: { type: string; schemaName: string | null },
  ): Promise<SharedPaths> {
    const settings = await this.folders.effectiveSettingsFor(
      ctx.projectId,
      ctx.envId,
      [key],
      ctx.defaultLocale,
    )
    const { effectiveSchema } = effectiveSchemaOf(
      { key, type: row.type, schemaName: row.schemaName },
      settings.get(key)?.defaultSchema ?? null,
    )
    if (effectiveSchema === null) return NO_SHARED_PATHS
    return this.schemas.sharedPaths(ctx, effectiveSchema, 'published')
  }
```

with `decide(ctx, key, locale, requested, fallback, shared)` passing it to `deepMergeWithFallbacks(fallback.content, requested.content, '', shared)`. The read is skipped entirely when there is no fallback to merge over — which is every document in the default locale, and so most of them:

```ts
    // Only a merge can be affected, so only a merge pays for the question.
    const shared =
      requested !== null && fallback !== null && requested.type === MERGEABLE_TYPE
        ? await this.sharedFor(ctx, key, { type: requested.type, schemaName: requested.schemaName })
        : NO_SHARED_PATHS
```

`Candidate` gains `schemaName: string | null`, read from the row query `resolveIn` already issues (widen its `select`).

- [ ] **Step 7: Write the end-to-end cases**

`apps/api/test/components.e2e-spec.ts` — a new `describe`:

```ts
describe('shared fields', () => {
  const PRODUCT = {
    type: 'object',
    properties: {
      name: { type: 'string' },
      sku: { type: 'string', 'x-quillet': { translatable: false } },
      specs: {
        type: 'object',
        properties: {
          weight: { type: 'string', 'x-quillet': { translatable: false } },
          note: { type: 'string' },
        },
        additionalProperties: false,
      },
      sizes: {
        type: 'array',
        items: { type: 'string', 'x-quillet': { translatable: false } },
      },
    },
    required: ['name', 'sku'],
    additionalProperties: false,
  }

  async function products(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/product', 'en-US', { type: 'json', content: PRODUCT }).expect(200)
    await it.api
      .put('shop/chair', 'en-US', {
        type: 'json',
        schema: 'product',
        content: {
          name: 'Chair',
          sku: 'A-1',
          specs: { weight: '4kg', note: 'Oak' },
          sizes: ['S', 'M'],
        },
      })
      .expect(200)
    return it
  }

  it('refuses a shared path in a translation, at its own path', async () => {
    const { api } = await products()
    const res = await api
      .put('shop/chair', 'de-DE', {
        type: 'json',
        content: { name: 'Stuhl', sku: 'B-2', specs: { weight: '9kg' } },
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.sku': 'This field is shared across locales; edit it in `en-US`.',
      'content.specs.weight': 'This field is shared across locales; edit it in `en-US`.',
    })
  })

  it('accepts the translation without them, and merges the base in', async () => {
    const { api, d } = await products()
    await api
      .put('shop/chair', 'de-DE', { type: 'json', content: { name: 'Stuhl', specs: { note: 'Eiche' } } })
      .expect(200)
    await api.publish([{ key: 'shop/chair', locale: 'en-US' }, { key: 'shop/chair', locale: 'de-DE' }]).expect(200)

    const served = await d.content('shop/chair', { locale: 'de-DE' }).expect(200)
    expect(served.body.content).toEqual({
      name: 'Stuhl',
      sku: 'A-1',
      specs: { weight: '4kg', note: 'Eiche' },
      sizes: ['S', 'M'],
    })
    // Shared is not untranslated: `sku` and `specs.weight` are not fallbacks,
    // and `sizes`, which the translation does not hold, is.
    expect(served.body._meta.fallbacks).toEqual(['sizes'])
    expect(served.body._meta.fallbackLocale).toBe('en-US')
  })

  it('takes the base at a shared path even for a body stored before the flag', async () => {
    const { api, d, projectId, envId } = await products()
    // Straight through the models, which is the only way to hold one now.
    await seedDocument(app, {
      projectId,
      envId,
      key: 'shop/desk',
      locale: 'en-US',
      content: { name: 'Desk', sku: 'D-1' },
    })
    await seedDocument(app, {
      projectId,
      envId,
      key: 'shop/desk',
      locale: 'de-DE',
      content: { name: 'Tisch', sku: 'IGNORED' },
    })
    await api.put('shop/_index', 'en-US', { type: 'json', content: { defaultSchema: 'product' } }).expect(200)
    await api.publish([{ key: 'shop/desk', locale: 'en-US' }, { key: 'shop/desk', locale: 'de-DE' }]).expect(200)

    const served = await d.content('shop/desk', { locale: 'de-DE' }).expect(200)
    expect(served.body.content).toEqual({ name: 'Tisch', sku: 'D-1' })
    expect(served.body._meta.fallbacks).toEqual([])
  })

  it('is inert inside an array: the translation’s list is the translation’s', async () => {
    const { api, d } = await products()
    await api
      .put('shop/chair', 'de-DE', { type: 'json', content: { name: 'Stuhl', sizes: ['L'] } })
      .expect(200)
    await api.publish([{ key: 'shop/chair', locale: 'en-US' }, { key: 'shop/chair', locale: 'de-DE' }]).expect(200)
    const served = await d.content('shop/chair', { locale: 'de-DE' }).expect(200)
    expect(served.body.content.sizes).toEqual(['L'])
  })

  it('refuses the same thing in a push, and reports it per entry', async () => {
    const { api, cli } = await products()
    const res = await cli
      .bulk({
        documents: [
          { key: 'shop/chair', locale: 'de-DE', type: 'json', content: { name: 'Stuhl', sku: 'B-2' } },
        ],
      })
      .expect(422)
    expect(res.body.fields).toEqual({
      'documents.0.content.sku': 'This field is shared across locales; edit it in `en-US`.',
    })
    await api.get('shop/chair', 'de-DE').expect(404)
  })

  it('agrees with the validate action', async () => {
    const { api, cookie, slug } = await products()
    await api
      .put('shop/chair', 'de-DE', { type: 'json', content: { name: 'Stuhl' } })
      .expect(200)
    const report = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/schemas/product/validate`)
      .set('Cookie', cookie)
      .expect(200)
    // `sku` is required and the translation does not hold it; the shared rule
    // is what supplies it, so the translation is valid rather than "Missing".
    expect(report.body.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'shop/chair', locale: 'de-DE', valid: true, fields: {} }),
      ]),
    )
  })
})
```

- [ ] **Step 8: Amend the descriptions, regenerate, run, commit**

`documents.put` and `sync.bulk` gain:

```
'A field marked `x-quillet.translatable: false` is shared across locales: it exists ' +
'in the default locale only, and a body for another locale that holds one is refused ' +
'at that path rather than having it dropped — so a push never silently loses what a ' +
'file says. Every merge takes the default locale’s value there, and it is not listed ' +
'in `_meta.fallbacks`: it is not untranslated, it is shared. Inside a list or a block ' +
'list the flag is inert, because an array is merged whole.'
```

`delivery.content` gains the middle two sentences of that; `validateResultSchema`'s description gains the last one.

Run: `npm run openapi && npm test -w apps/api -- merge.spec schema-paths components.e2e delivery.e2e sync.e2e publishing.e2e openapi.spec` then `npm test -w apps/api && npm run lint`.

```bash
git add apps/api openapi.json
git commit -m "feat(api): make a non-translatable field shared across locales

A field the schema marks translatable: false exists in the default locale
only. A save in another locale that holds one is refused at its own path —
refusing keeps files and diffs honest where dropping would not — and the one
merge every surface goes through takes the base there, without reporting it as
a fallback: it is not untranslated, it is shared. Inert inside an array,
because v1 merges an array whole and there is no element to line up."
```

---

### Task 5: `documents.preview`, and what a component listing says

A listing carries no bodies, so the label an instance shows in a picker, a tree or a validate report has to be derived on save. One derived field on the row, four views, and four new fields on the component listing.

**Files:**
- Create: `apps/api/src/schemas/preview.ts`
- Modify: `apps/api/src/documents/schemas/document.schema.ts`, `apps/api/src/documents/documents.service.ts`, `apps/api/src/documents/views.ts`, `apps/api/src/documents/views.schema.ts`, `apps/api/src/documents/documents-query.service.ts`, `apps/api/src/documents/documents.controller.ts`, `apps/api/src/schemas/views.ts`, `apps/api/src/schemas/views.schema.ts`, `apps/api/src/schemas/schema-validation.service.ts`, `apps/api/src/schemas/schemas.controller.ts`, `apps/api/scripts/migrate.ts` (nothing new to index — confirm and say so)
- Test: `apps/api/test/preview.spec.ts` (new), `apps/api/test/components.e2e-spec.ts`, `apps/api/test/documents.e2e-spec.ts`, `apps/api/test/references.e2e-spec.ts`, `apps/api/test/views.e2e-spec.ts`

**Interfaces:**
- Consumes: `SchemasService.bodiesIn`, `embedGraphOf` (Task 1); `scopeOf` (Task 1).
- Produces: `PREVIEW_LIMIT = 120`, `previewFieldOf(schema): string | null`, `previewOf(content, field): string | null`; `Document.preview: string | null`; `DocumentView.preview`, `DocumentRow.preview`, `ReferenceUse.preview`, `ValidateResult.preview`; `SchemaSummary.title`, `.fields`, `.embeds`, `.singleton`; `SchemasService.previewFieldFor(scope, name, mode, options)`.

- [ ] **Step 1: Write the failing unit tests**

`apps/api/test/preview.spec.ts` (new):

```ts
import { PREVIEW_LIMIT, previewFieldOf, previewOf } from '../src/schemas/preview'

describe('previewFieldOf', () => {
  it('reads the root setting and nothing else', () => {
    expect(previewFieldOf({ type: 'object', 'x-quillet': { preview: 'headline' } })).toBe('headline')
    expect(previewFieldOf({ type: 'object', 'x-quillet': {} })).toBeNull()
    expect(previewFieldOf({ type: 'object' })).toBeNull()
    expect(previewFieldOf(null)).toBeNull()
    // A nested one is refused on save (§8.1) and ignored here.
    expect(
      previewFieldOf({
        type: 'object',
        properties: { a: { type: 'object', 'x-quillet': { preview: 'b' } } },
      }),
    ).toBeNull()
  })
})

describe('previewOf', () => {
  it('takes the named field when it is a non-empty string', () => {
    expect(previewOf({ headline: 'Spring sale' }, 'headline')).toBe('Spring sale')
  })

  it('answers null for everything that is not one', () => {
    expect(previewOf({ headline: '' }, 'headline')).toBeNull()
    expect(previewOf({ headline: '   ' }, 'headline')).toBeNull()
    expect(previewOf({ headline: 42 }, 'headline')).toBeNull()
    expect(previewOf({}, 'headline')).toBeNull()
    expect(previewOf(null, 'headline')).toBeNull()
    expect(previewOf({ headline: 'x' }, null)).toBeNull()
  })

  it('trims and cuts to the limit', () => {
    expect(previewOf({ headline: '  Spring  ' }, 'headline')).toBe('Spring')
    expect(previewOf({ headline: 'x'.repeat(200) }, 'headline')).toBe('x'.repeat(PREVIEW_LIMIT))
    expect(previewOf({ headline: 'x'.repeat(200) }, 'headline')).toHaveLength(120)
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w apps/api -- preview.spec`
Expected: FAIL — no such module.

- [ ] **Step 3: Write the extractor**

`apps/api/src/schemas/preview.ts` (new):

```ts
/**
 * How much of a preview value is kept.
 *
 * It labels a row in a list, a picker and a validate report — a hundred and
 * twenty characters is more than any of those can draw, and the cut is here
 * rather than in the client so every client draws the same label and the row
 * does not carry a paragraph for a tree that shows one line.
 */
export const PREVIEW_LIMIT = 120

/**
 * The root property a schema names as its preview, or `null`.
 *
 * The root's only, because that is what the setting is (§2.1): a `preview` on
 * a group names a field the listing cannot read, and is refused on save.
 */
export function previewFieldOf(schema: unknown): string | null {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return null
  const keyword = (schema as Record<string, unknown>)['x-quillet']
  if (keyword === null || typeof keyword !== 'object' || Array.isArray(keyword)) return null
  const preview = (keyword as { preview?: unknown }).preview
  return typeof preview === 'string' && preview !== '' ? preview : null
}

/**
 * The label a body gives an instance, or `null`.
 *
 * Trimmed, because a field of spaces is a label nobody can see, and cut,
 * because the row is metadata rather than content. A value that is not a
 * non-empty string is no label at all — including the case where the schema's
 * preview field is one the body does not hold, which is every instance created
 * before the field was filled in.
 */
export function previewOf(content: unknown, field: string | null): string | null {
  if (field === null) return null
  if (content === null || typeof content !== 'object' || Array.isArray(content)) return null
  const value = (content as Record<string, unknown>)[field]
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '') return null
  return trimmed.length > PREVIEW_LIMIT ? trimmed.slice(0, PREVIEW_LIMIT) : trimmed
}
```

- [ ] **Step 4: Store it, and put it in the four views**

`apps/api/src/documents/schemas/document.schema.ts`:

```ts
  /**
   * The label this document's *current* body gives it, or `null`.
   *
   * Derived on every save from the effective schema's `x-quillet.preview`, the
   * way `refs` is derived from the same body: a listing carries no bodies, and
   * shipping one per row to draw a tree is exactly what `refs` exists to
   * avoid. Not indexed — it is read out of rows a listing already has, never
   * filtered on.
   *
   * The body as written rather than the merge a translation resolves to, for
   * the reason `refs` is: it is a fact about this row. A translation that does
   * not carry the preview field has none, and the dashboard's label falls back
   * to the title and then to the key.
   */
  @Prop({ type: String, default: null })
  preview!: string | null
```

`apps/api/src/documents/documents.service.ts` — beside `document.refs = refs`:

```ts
    // Derived from the same body and from the schema version this write was
    // validated against (§8.3). A known bound, stated in the route
    // description: changing a component's preview field relabels an instance on
    // its next save, not on the change.
    document.preview = previewOf(
      input.content,
      effectiveSchema === null || input.type !== 'json' || definesSchema !== null
        ? null
        : await this.schemas.previewFieldFor(scopeOf(ctx), effectiveSchema, 'current', {
            session,
            cache,
          }),
    )
```

`apps/api/src/schemas/schemas.service.ts`:

```ts
  /** The schema's preview field, read through the batch's own schema cache. */
  async previewFieldFor(
    scope: ContentScope,
    name: string,
    mode: SchemaMode,
    options: SchemaReadOptions = {},
  ): Promise<string | null> {
    const stored = await this.readSchema(scope, name, mode, options)
    return stored ? previewFieldOf(stored.content) : null
  }
```

`views.ts`: `DocumentRow` and `DocumentView` gain `preview: string | null`, `toDocumentView` copies `row.preview ?? null` (a row written before this field existed carries none), `ReferenceUse` gains `preview: string | null`. `views.schema.ts` gains `preview: z.string().nullable()` on `documentViewSchema` and `referenceUseSchema` with the description *"The value of the component's preview field in this document's current body, cut to 120 characters, or `null`. The dashboard labels an instance `preview ?? title ?? key`."*

`documents-query.service.ts`: the listing's `select` gains `preview: 1`; `references()` fills `preview` from the referrer row.

`apps/api/src/schemas/views.ts` / `views.schema.ts`: `ValidateResult` gains `preview: string | null`, and `SchemaSummary` gains:

```ts
  /** The draft body's root `title`, else the document's, else `null`. */
  title: string | null
  /** How many root properties the draft declares. */
  fields: number
  /** The components this one reaches by bare `$ref`, direct only, sorted. */
  embeds: string[]
  /** Whether it has exactly one instance, at `_singletons/<name>` (§6.6). */
  singleton: boolean
```

- [ ] **Step 5: Fill the listing**

`apps/api/src/schemas/schema-validation.service.ts` — `list()` reads the bodies it now needs in one call, and `validateAll` reports each row's stored preview:

```ts
  async list(ctx: ContentContext): Promise<SchemasView> {
    const names = [...(await this.schemas.namesIn(ctx))].sort()
    if (names.length === 0) return { items: [] }

    const [versions, documents, bodies, titles] = await Promise.all([
      this.versionNumbersOf(ctx, names),
      this.countBySchema(ctx),
      // One read for every body, because three of the four new fields are
      // facts about the body and a read per name would be a fan-out on a page
      // the dashboard opens with.
      this.schemas.bodiesIn(scopeOf(ctx), 'current'),
      this.titlesOf(ctx, names),
    ])
    const graph = embedGraphOf(bodies)

    return {
      items: names.map((name) => {
        const body = bodies.get(name)
        return {
          name,
          ...(versions.get(name) ?? { version: null, publishedVersion: null }),
          documents: documents.get(name) ?? 0,
          // The body's own title first: it is what the file says, and the
          // builder copies it onto the document's metadata on every save — so
          // a document title that disagrees is one a code-first push wrote.
          title: rootTitleOf(body) ?? titles.get(name) ?? null,
          fields: fieldCountOf(body),
          embeds: [...new Set((graph.get(name) ?? []).map((edge) => edge.name))].sort(),
          singleton: isSingletonSchema(body),
        }
      }),
    }
  }
```

with three tiny readers beside it (`rootTitleOf`, `fieldCountOf`, `isSingletonSchema` — the last reading `x-quillet.singleton === true`), and `titlesOf` a one-query read of the `_schemas/<name>` rows' `title` (fold it into `versionNumbersOf`, which already reads those rows: add `title: 1` to its `select` and return it alongside the two numbers, so no query is added).

`validateAll` adds `preview: document.preview ?? null` to each result, with `preview: 1` added to `scan()`'s `select` and to `Candidate`.

- [ ] **Step 6: Write the end-to-end cases**

`apps/api/test/components.e2e-spec.ts`:

```ts
describe('preview and the component listing', () => {
  async function library(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    return it
  }

  it('derives a preview on save and carries it on the view, the listing and the references', async () => {
    const { api, cookie, slug } = await library()
    const saved = await api
      .put('blocks/a', 'en-US', {
        type: 'json',
        schema: 'hero',
        content: { headline: '  Everything is 20% off  ' },
      })
      .expect(200)
    expect(saved.body.preview).toBe('Everything is 20% off')

    const read = await api.get('blocks/a', 'en-US').expect(200)
    expect(read.body.preview).toBe('Everything is 20% off')

    const listed = await api.list({ prefix: 'blocks/' }).expect(200)
    expect(listed.body.items).toEqual([expect.objectContaining({ key: 'blocks/a', preview: 'Everything is 20% off' })])

    const report = await request(app.getHttpServer())
      .post(`/api/v1/projects/${slug}/envs/main/schemas/hero/validate`)
      .set('Cookie', cookie)
      .expect(200)
    expect(report.body.results).toEqual([
      expect.objectContaining({ key: 'blocks/a', preview: 'Everything is 20% off' }),
    ])
  })

  it('answers null where the field is empty, absent or not text, and cuts at 120', async () => {
    const { api } = await library()
    const empty = await api
      .put('blocks/b', 'en-US', { type: 'json', schema: 'hero', content: { headline: '' } })
      .expect(200)
    expect(empty.body.preview).toBeNull()

    const long = await api
      .put('blocks/c', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'x'.repeat(200) } })
      .expect(200)
    expect(long.body.preview).toHaveLength(120)

    // No schema, no preview.
    const unbound = await api.put('free/d', 'en-US', { type: 'json', content: { headline: 'Hi' } }).expect(200)
    expect(unbound.body.preview).toBeNull()
  })

  it('relabels an instance on its next save, not on the schema change', async () => {
    const { api } = await library()
    await api
      .put('blocks/e', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'First' } })
      .expect(200)
    await api
      .put('_schemas/hero', 'en-US', {
        type: 'json',
        content: { ...HERO, 'x-quillet': { ...HERO['x-quillet'], preview: undefined } },
      })
      .expect(200)
    // Unchanged until somebody saves the instance.
    expect((await api.get('blocks/e', 'en-US').expect(200)).body.preview).toBe('First')
    const resaved = await api
      .put('blocks/e', 'en-US', { type: 'json', content: { headline: 'Second' } })
      .expect(200)
    expect(resaved.body.preview).toBeNull()
  })

  it('reports each component’s title, field count, embeds and singleton flag', async () => {
    const { api, cookie, slug } = await library()
    await api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE }).expect(200)
    await api
      .put('_schemas/settings', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          title: 'Settings',
          properties: { locale: { type: 'string' } },
          'x-quillet': { order: ['locale'], singleton: true },
        },
      })
      .expect(200)

    const res = await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}/envs/main/schemas`)
      .set('Cookie', cookie)
      .expect(200)
    expect(res.body.items).toEqual([
      expect.objectContaining({ name: 'cta', title: 'CTA', fields: 2, embeds: [], singleton: false }),
      expect.objectContaining({ name: 'hero', title: 'Hero', fields: 2, embeds: ['cta'], singleton: false }),
      expect.objectContaining({ name: 'page', title: 'Page', fields: 2, embeds: ['cta', 'hero'], singleton: false }),
      expect.objectContaining({ name: 'settings', title: 'Settings', fields: 1, embeds: [], singleton: true }),
    ])
  })

  it('falls back to the document’s title where the body has none', async () => {
    const { api, cookie, slug } = await fixture()
    await api
      .put('_schemas/bare', 'en-US', {
        type: 'json',
        title: 'From the metadata',
        content: { type: 'object', properties: {} },
      })
      .expect(200)
    const res = await request(app.getHttpServer())
      .get(`/api/v1/projects/${slug}/envs/main/schemas`)
      .set('Cookie', cookie)
      .expect(200)
    expect(res.body.items).toEqual([
      expect.objectContaining({ name: 'bare', title: 'From the metadata', fields: 0 }),
    ])
  })
})
```

`apps/api/test/views.e2e-spec.ts` gains `preview` in whatever shape assertion it makes of `DocumentView` and `ReferenceUse`.

- [ ] **Step 7: Amend the descriptions, regenerate, run, commit**

`documents.put`, `documents.get`, `documents.list` and `documents.references` gain:

```
'`preview` is the value of the component’s `x-quillet.preview` field in this ' +
'document’s current body, trimmed and cut to 120 characters, or `null`. It is ' +
'derived on every save from the schema version the save was measured against: ' +
'changing a component’s preview field relabels an instance on its next save, not ' +
'on the change. The dashboard labels an instance `preview ?? title ?? key`.'
```

`schemas.list` gains:

```
'`title` is the draft body’s root `title`, the document’s `title` where the body ' +
'has none, and `null` where neither does; `fields` counts the root properties; ' +
'`embeds` names the components this one reaches by bare `$ref`, direct only and ' +
'sorted, which is what makes a dependency visible before a delete is refused; ' +
'`singleton` is `x-quillet.singleton`.'
```

Run: `npm run openapi && npm test -w apps/api -- preview.spec components.e2e documents.e2e references.e2e views.e2e openapi.spec` then `npm test -w apps/api && npm run lint`.

```bash
git add apps/api openapi.json
git commit -m "feat(api): derive a document's preview label on save

A listing carries no bodies, so the label an instance shows in a tree, a
picker and a validate report is derived where refs[] already is: from the
saved body, through the component's x-quillet.preview, trimmed and cut to 120
characters. The component listing gains the four facts a library row is made
of — the title the file says, the field count, what it embeds and whether it
is a singleton — from one read of the environment's schema bodies."
```

---

### Task 6: Singletons, and refusing to delete a bound component

Two rules that share a query. `_singletons/<name>` is a reserved folder whose one document is implicitly bound to `<name>`, and "exactly one" is kept by two refusals; deleting a component is refused while anything is bound to it, which is the same "what uses this schema" question the singleton count asks.

**Files:**
- Create: `apps/api/src/schemas/singletons.ts`, `apps/api/src/documents/bound.ts`
- Modify: `apps/api/src/documents/key.util.ts`, `apps/api/src/documents/inputs.ts`, `apps/api/src/documents/views.ts`, `apps/api/src/documents/views.schema.ts`, `apps/api/src/documents/documents.service.ts`, `apps/api/src/documents/documents.controller.ts`, `apps/api/src/documents/documents-query.service.ts`, `apps/api/src/delivery/delivery-query.service.ts`, `apps/api/src/delivery/inputs.ts`, `apps/api/src/schemas/schema-validation.service.ts`, `apps/api/src/schemas/schemas.service.ts`, `apps/api/src/sync/sync.service.ts`, `apps/api/src/sync/sync.controller.ts`, `apps/api/src/common/errors/in-use.ts`, `apps/api/src/openapi/errors.ts`
- Test: `apps/api/test/key.util.spec.ts`, `apps/api/test/components.e2e-spec.ts`, `apps/api/test/delivery.e2e-spec.ts`, `apps/api/test/sync.e2e-spec.ts`, `apps/api/test/documents.e2e-spec.ts`

**Interfaces:**
- Consumes: `embedGraphOf`, `SchemasService.bodiesIn` (Task 1); `referenceNameOf`, `forEachSchemaNode` (existing).
- Produces: `boundTo(deps, session, ctx, names?)`, `BoundRow`, `BoundDeps`, `MAX_SCANNED` in `documents/bound.ts` (the scan lifted out of `SchemaValidationService`, which now calls it); `SchemasService.singletonsIn(scope, options)`, `isSingletonSchema(body)`; `SINGLETONS_SEGMENT = '_singletons'`, `SINGLETONS_PREFIX = '_singletons/'`, `isSingletonKey(key)`, `singletonNameOf(key)`, `singletonKeyOf(name)`, `SINGLETON_BOUND`, `singletonLivesAt(name)`, `needsSingletonComponent(name)`, `deleteOtherInstances(count)`; `SCHEMA_SOURCES` gaining `'singleton'`; `effectiveSchemaOf({ key, type, schemaName }, folderDefaultSchema)`; `COMPONENT_IN_USE`, `InUseException(usedBy, message?)`; `DocumentsService.componentDependants(session, ctx, names, going)`.

- [ ] **Step 1: Write the failing tests**

`apps/api/test/key.util.spec.ts` — add to the grammar table:

```ts
  it.each([
    ['_singletons/settings', true],
    ['_singletons/site-config', true],
    ['_singletons', false],
    ['_singletons/a/b', true],
    ['_singletons/_index', true],
    ['pages/_singletons', false],
  ])('the grammar accepts %s: %s', (key, ok) => {
    expect(isValidKey(key)).toBe(ok)
  })

  it('names the folder’s reserved segment only at the root', () => {
    expect(() => parseKey('_singletons')).toThrow(InvalidKeyError)
    expect(() => parseKey('pages/_singletons/x')).toThrow(InvalidKeyError)
  })
```

`_singletons/a/b` parses and is refused a step later, by the same rule that refuses `_schemas/a/b`: the grammar says what a key may look like and the service says what may live there, which is how `_schemas/` already works.

`apps/api/test/components.e2e-spec.ts`:

```ts
describe('singletons', () => {
  const SETTINGS = {
    type: 'object',
    title: 'Settings',
    properties: { title: { type: 'string' }, locale: { type: 'string' } },
    required: ['title'],
    additionalProperties: false,
    'x-quillet': { preview: 'title', order: ['title', 'locale'], singleton: true },
  }

  async function singleton(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS }).expect(200)
    return it
  }

  it('binds `_singletons/<name>` to its component implicitly, and says so', async () => {
    const { api } = await singleton()
    const res = await api
      .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } })
      .expect(200)
    expect(res.body).toMatchObject({
      key: '_singletons/settings',
      schema: null,
      effectiveSchema: 'settings',
      schemaSource: 'singleton',
      preview: 'Acme',
    })
    // The binding is the key's, so the body is measured against it.
    const bad = await api
      .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 42 } })
      .expect(422)
    expect(bad.body.fields).toEqual({ 'content.title': 'Must be a string.' })
  })

  it('refuses a key under `_singletons/` that names no singleton component', async () => {
    const { api } = await singleton()
    let res = await api.put('_singletons/nope', 'en-US', { type: 'json', content: {} }).expect(422)
    expect(res.body.fields).toEqual({
      key: '`_singletons/nope` needs a singleton component called `nope`.',
    })
    // A component that exists but is not a singleton is the same refusal.
    await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    res = await api.put('_singletons/cta', 'en-US', { type: 'json', content: {} }).expect(422)
    expect(res.body.fields).toEqual({
      key: '`_singletons/cta` needs a singleton component called `cta`.',
    })
    // And so is a key two segments deep.
    res = await api.put('_singletons/settings/extra', 'en-US', { type: 'json', content: {} }).expect(422)
    expect(res.body.fields).toEqual({
      key: 'A singleton lives directly under _singletons/, one segment deep.',
    })
  })

  it('refuses a `schema` on a singleton’s own key', async () => {
    const { api } = await singleton()
    await api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    const res = await api
      .put('_singletons/settings', 'en-US', { type: 'json', schema: 'cta', content: { title: 'x' } })
      .expect(422)
    expect(res.body.fields).toEqual({ schema: 'A singleton is bound to its component.' })
  })

  it('refuses a second instance, wherever it is bound from', async () => {
    const { api } = await singleton()
    await api.put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } }).expect(200)

    const named = await api
      .put('pages/also', 'en-US', { type: 'json', schema: 'settings', content: { title: 'x' } })
      .expect(422)
    expect(named.body.fields).toEqual({
      schema: '`settings` is a singleton; its one instance is `_singletons/settings`.',
    })

    // Inherited from a folder: there is no `schema` field to point at.
    await api
      .put('conf/_index', 'en-US', { type: 'json', content: { defaultSchema: 'settings' } })
      .expect(200)
    const inherited = await api.put('conf/a', 'en-US', { type: 'json', content: { title: 'x' } }).expect(422)
    expect(inherited.body.fields).toEqual({
      content: '`settings` is a singleton; its one instance is `_singletons/settings`.',
    })
  })

  it('refuses turning the flag on while instances exist elsewhere, and counts them', async () => {
    const { api } = await fixture()
    const plain = { ...SETTINGS, 'x-quillet': { preview: 'title', order: ['title', 'locale'] } }
    await api.put('_schemas/settings', 'en-US', { type: 'json', content: plain }).expect(200)
    for (const key of ['conf/a', 'conf/b', 'conf/c']) {
      await api.put(key, 'en-US', { type: 'json', schema: 'settings', content: { title: key } }).expect(200)
    }
    const res = await api.put('_schemas/settings', 'en-US', { type: 'json', content: SETTINGS }).expect(422)
    expect(res.body.fields).toEqual({
      'content.x-quillet.singleton': 'Delete the other instances first: 3 documents use this component.',
    })
  })

  it('leaves the singleton where it is when the flag goes off', async () => {
    const { api } = await singleton()
    await api.put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } }).expect(200)
    const plain = { ...SETTINGS, 'x-quillet': { preview: 'title', order: ['title', 'locale'] } }
    await api.put('_schemas/settings', 'en-US', { type: 'json', content: plain }).expect(200)
    const res = await api.get('_singletons/settings', 'en-US').expect(200)
    // A legal instance at a reserved key, with no implicit binding left.
    expect(res.body).toMatchObject({ effectiveSchema: null, schemaSource: null })
  })

  it('has one document per locale, and `translatable` applies', async () => {
    const { api } = await singleton()
    const shared = {
      ...SETTINGS,
      properties: {
        title: { type: 'string' },
        locale: { type: 'string', 'x-quillet': { translatable: false } },
      },
    }
    await api.put('_schemas/settings', 'en-US', { type: 'json', content: shared }).expect(200)
    await api
      .put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme', locale: 'en-US' } })
      .expect(200)
    const res = await api
      .put('_singletons/settings', 'de-DE', { type: 'json', content: { title: 'Acme DE', locale: 'de-DE' } })
      .expect(422)
    expect(res.body.fields).toEqual({
      'content.locale': 'This field is shared across locales; edit it in `en-US`.',
    })
  })

  it('is served and listed by delivery, unlike `_schemas/`', async () => {
    const { api, d } = await singleton()
    await api.put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } }).expect(200)
    await api.publish([{ key: '_schemas/settings' }, { key: '_singletons/settings' }]).expect(200)

    const served = await d.content('_singletons/settings').expect(200)
    expect(served.body).toMatchObject({ key: '_singletons/settings', content: { title: 'Acme' } })

    const listed = await d.list({ prefix: '_singletons/' }).expect(200)
    expect(listed.body.items).toEqual([
      expect.objectContaining({ key: '_singletons/settings', schema: 'settings' }),
    ])
    // And in a listing of the whole environment, where `_schemas/` is not.
    const all = await d.list().expect(200)
    expect(all.body.items.some((i: { key: string }) => i.key.startsWith('_singletons/'))).toBe(true)
    expect(all.body.items.some((i: { key: string }) => i.key.startsWith('_schemas/'))).toBe(false)
  })

  it('is an ordinary content prefix for sync', async () => {
    const { api, cli } = await singleton()
    await cli
      .bulk({
        documents: [
          { key: '_singletons/settings', locale: 'en-US', type: 'json', content: { title: 'Pushed' } },
        ],
      })
      .expect(200)
    expect((await api.get('_singletons/settings', 'en-US').expect(200)).body.content).toEqual({
      title: 'Pushed',
    })
    const diff = await cli.diff({ scope: [{ prefix: '' }], documents: [] }).expect(200)
    expect(diff.body.remoteOnly ?? diff.body.pull).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: '_singletons/settings' })]),
    )
  })
})

describe('deleting a bound component', () => {
  async function bound(): Promise<Fixture> {
    const it = await fixture()
    await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA }).expect(200)
    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO }).expect(200)
    return it
  }

  it('refuses while a document names it directly', async () => {
    const { api } = await bound()
    await api.put('blocks/a', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'Hi' } }).expect(200)
    const res = await api.del('_schemas/hero', 'en-US').expect(409)
    expect(res.body).toEqual({
      error: 'in_use',
      message: 'This component is in use.',
      usedBy: [{ key: 'blocks/a', locale: 'en-US' }],
    })
  })

  it('refuses while a folder binds it, and names the documents', async () => {
    const { api } = await bound()
    await api.put('blocks/_index', 'en-US', { type: 'json', content: { defaultSchema: 'hero' } }).expect(200)
    await api.put('blocks/b', 'en-US', { type: 'json', content: { headline: 'Hi' } }).expect(200)
    const res = await api.del('_schemas/hero', 'en-US').expect(409)
    expect(res.body.usedBy).toEqual([{ key: 'blocks/b', locale: 'en-US' }])
  })

  it('refuses while another component embeds or references it', async () => {
    const { api } = await bound()
    const embeds = await api.del('_schemas/cta', 'en-US').expect(409)
    expect(embeds.body.usedBy).toEqual([{ key: '_schemas/hero', locale: 'en-US' }])

    await api
      .put('_schemas/page', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { related: { type: 'object', 'x-quillet': { ref: 'hero' } } },
        },
      })
      .expect(200)
    const references = await api.del('_schemas/hero', 'en-US').expect(409)
    expect(references.body.usedBy).toEqual([{ key: '_schemas/page', locale: 'en-US' }])
  })

  it('refuses while its singleton exists', async () => {
    const { api } = await fixture()
    await api
      .put('_schemas/settings', 'en-US', {
        type: 'json',
        content: {
          type: 'object',
          properties: { title: { type: 'string' } },
          'x-quillet': { order: ['title'], singleton: true },
        },
      })
      .expect(200)
    await api.put('_singletons/settings', 'en-US', { type: 'json', content: { title: 'Acme' } }).expect(200)
    const res = await api.del('_schemas/settings', 'en-US').expect(409)
    expect(res.body.usedBy).toEqual([{ key: '_singletons/settings', locale: 'en-US' }])
  })

  it('allows it once nothing is bound, and allows the whole batch that clears it', async () => {
    const { api, cli } = await bound()
    await api.put('blocks/a', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'Hi' } }).expect(200)
    // The dependants go in the same push, so there is nothing left to refuse.
    await cli
      .bulk({
        deletions: [
          { key: 'blocks/a', locale: 'en-US' },
          { key: '_schemas/hero', locale: 'en-US' },
        ],
      })
      .expect(200)
    await api.get('_schemas/hero', 'en-US').expect(404)

    // `cta` is free now that `hero` is gone.
    await api.del('_schemas/cta', 'en-US').expect(204)
  })

  it('refuses the whole batch when a dependant stays', async () => {
    const { api, cli } = await bound()
    await api.put('blocks/a', 'en-US', { type: 'json', schema: 'hero', content: { headline: 'Hi' } }).expect(200)
    const res = await cli
      .bulk({
        documents: [{ key: 'notes/x', locale: 'en-US', type: 'json', content: {} }],
        deletions: [{ key: '_schemas/hero', locale: 'en-US' }],
      })
      .expect(409)
    expect(res.body).toMatchObject({ error: 'in_use', message: 'This component is in use.' })
    // Nothing applied.
    await api.get('notes/x', 'en-US').expect(404)
    await api.get('_schemas/hero', 'en-US').expect(200)
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- key.util components.e2e`
Expected: FAIL — the grammar refuses `_singletons/settings`.

- [ ] **Step 3: Reserve the segment**

`apps/api/src/documents/key.util.ts` — beside `SCHEMAS_SEGMENT`, and in the same branch of `parseKey`:

```ts
/**
 * The reserved top-level folder that holds an environment's singletons.
 *
 * The third hole in `SEGMENT`, and named here for the reason the second one
 * is: the grammar exists to make a leading underscore unspellable, and every
 * segment that carries one is reserved by this file. Unlike `_schemas/`, the
 * folder is **served by delivery** — `GET /d/v1/…/content/_singletons/settings`
 * is how a site reads its settings (§6.6) — so all this file does is let the
 * key exist.
 */
export const SINGLETONS_SEGMENT = '_singletons'
```

```ts
    // Only at the root, and only as a folder, exactly as `_schemas` is: one
    // place in an environment rather than a name anything may take.
    if ((seg === SCHEMAS_SEGMENT || seg === SINGLETONS_SEGMENT) && i === 0) {
      if (last) {
        throw new InvalidKeyError(
          seg === SCHEMAS_SEGMENT
            ? '"_schemas" is a folder; a schema lives at _schemas/<name>.'
            : '"_singletons" is a folder; a singleton lives at _singletons/<name>.',
        )
      }
      return
    }
```

`apps/api/src/schemas/singletons.ts` (new):

```ts
import { SINGLETONS_SEGMENT } from '../documents/key.util'
import { SCHEMA_NAME_PATTERN } from './schema-key'

/** The reserved folder every singleton instance lives directly inside. */
export const SINGLETONS_PREFIX = `${SINGLETONS_SEGMENT}/`

/** Whether `key` lives under the reserved folder, valid name or not. */
export function isSingletonKey(key: string): boolean {
  return key.startsWith(SINGLETONS_PREFIX)
}

/**
 * The component `_singletons/<name>` is the instance of, or `null` for
 * anything else under the folder — a nested key, a bad name, or the folder's
 * own `_index`.
 */
export function singletonNameOf(key: string): string | null {
  if (!isSingletonKey(key)) return null
  const name = key.slice(SINGLETONS_PREFIX.length)
  return SCHEMA_NAME_PATTERN.test(name) ? name : null
}

/** Where a singleton component's one instance lives. */
export const singletonKeyOf = (name: string): string => SINGLETONS_PREFIX + name

/** What a key under `_singletons/` that names no one component is told. */
export const BAD_SINGLETON_KEY =
  'A singleton lives directly under _singletons/, one segment deep.'

/** What a key under `_singletons/` naming no singleton component is told. */
export const needsSingletonComponent = (name: string): string =>
  `\`${singletonKeyOf(name)}\` needs a singleton component called \`${name}\`.`

/** What a singleton's own key is told when it names a schema. */
export const SINGLETON_BOUND = 'A singleton is bound to its component.'

/** What a second instance of a singleton component is told. */
export const singletonLivesAt = (name: string): string =>
  `\`${name}\` is a singleton; its one instance is \`${singletonKeyOf(name)}\`.`

/** What turning the flag on while instances exist elsewhere is told. */
export const deleteOtherInstances = (count: number): string =>
  `Delete the other instances first: ${count} document${count === 1 ? '' : 's'} use this component.`
```

`apps/api/src/documents/inputs.ts` — `isFolderPrefix` accepts it beside `_schemas/`, for the same reason (the grammar refuses the bare segment on purpose, which is exactly what stops the folder being spellable as a prefix):

```ts
export function isFolderPrefix(raw: string): boolean {
  if (raw === SCHEMAS_PREFIX || raw === SINGLETONS_PREFIX) return true
  return raw === '' || (raw.endsWith('/') && isValidKey(raw.slice(0, -1)))
}
```

and `prepareWrite` gains the pure half of the singleton key rule, beside `assertSchemaDocument`:

```ts
/**
 * The half of the `_singletons/` rule that needs nothing read: the key names
 * exactly one component, and the document is json.
 *
 * Whether that component *exists* and carries `singleton: true` is a question
 * about the environment, so it lives in `writeInSession` with every other
 * refusal that reads one (§8.6). The spec puts the whole rule in
 * `prepareWrite`; this is the half that can be there.
 */
export function assertSingletonKey(
  parsed: ParsedKey,
  input: { type: string },
): void {
  if (!isSingletonKey(parsed.key) || parsed.isIndex) return
  if (singletonNameOf(parsed.key) === null) {
    throw new FieldValidationException({ key: BAD_SINGLETON_KEY }, COULD_NOT_SAVE)
  }
  if (input.type !== 'json') {
    throw new FieldValidationException({ type: 'A singleton is a json document.' }, COULD_NOT_SAVE)
  }
}
```

- [ ] **Step 4: Bind it, and keep it unique**

`apps/api/src/documents/views.ts` — the source gains its third value and `effectiveSchemaOf` gains the key:

```ts
/** Whether the schema in force was named by the document, its folder, or its key. */
export const SCHEMA_SOURCES = ['document', 'folder', 'singleton'] as const
```

The implicit binding is the key's, but only while the component it names still carries the flag: §6.6 says turning the flag off leaves the singleton where it is, "a legal instance at a reserved key", which is a document bound to nothing. `effectiveSchemaOf` is pure and cannot read that, so it is handed the answer — a set the callers already have, because every one of them reads the environment's schemas for the folder settings anyway:

```ts
/**
 * The schema in force for a document, and where it came from.
 *
 * Three answers now, in this order of authority: a key under `_singletons/`
 * whose name is still a singleton component *is* that component's instance,
 * whatever the row or the folder says (§6.6) — the binding is the key, which
 * is why a `schema` on one is refused rather than ignored. Otherwise the
 * document's own name wins and the folder's `defaultSchema` fills the gap.
 *
 * `key` is taken rather than derived because only the key can say the first
 * one: the row carries no mark, and `_singletons/settings` has to report
 * `settings` on every surface that draws it.
 */
export function effectiveSchemaOf(
  document: { key: string; type: string; schemaName: string | null },
  folderDefaultSchema: string | null,
  /**
   * The names that are singleton components right now.
   *
   * A set rather than a lookup, because every caller resolves a page of rows
   * at once and already reads the environment's schemas for the folder
   * settings. Left out — which is every caller that cannot be looking at a
   * `_singletons/` key — the implicit binding is simply not applied, and the
   * two other answers are unchanged.
   */
  singletons: ReadonlySet<string> = EMPTY_NAMES,
): SchemaBinding {
  if (document.type === 'json') {
    const name = singletonNameOf(document.key)
    if (name !== null && singletons.has(name)) {
      return { effectiveSchema: name, schemaSource: 'singleton' }
    }
  }
  // `?? null` rather than the stored value: a row written before `schemaName`
  // existed carries none, and a view may never serve `undefined`.
  const schema = document.schemaName ?? null
  // A folder's `defaultSchema` binds its json documents only: there is no body
  // to check in an md or text page, so one inherits nothing.
  const effectiveSchema = document.type === 'json' ? (schema ?? folderDefaultSchema) : null
  return {
    effectiveSchema,
    schemaSource: effectiveSchema === null ? null : schema === null ? 'folder' : 'document',
  }
}

/** No singleton components, or a caller that cannot be looking at one. */
const EMPTY_NAMES: ReadonlySet<string> = new Set()
```

and `SchemasService` answers the set:

```ts
  /**
   * The names of the components that carry `x-quillet.singleton: true`.
   *
   * One read of the environment's schema bodies, which every caller of this is
   * already doing for something else. It is the current draft's flag on every
   * surface, delivery included, for the reason the binding is (api R11): it is
   * what the last save was measured against.
   */
  async singletonsIn(scope: ContentScope, options: SchemaReadOptions = {}): Promise<Set<string>> {
    const bodies = await this.bodiesIn(scope, 'current', options)
    const names = new Set<string>()
    for (const [name, body] of bodies) if (isSingletonSchema(body)) names.add(name)
    return names
  }
```

with `isSingletonSchema(body)` exported from `singletons.ts` (reading `x-quillet.singleton === true`), used here and by Task 5's listing.

Each caller of `effectiveSchemaOf` that can see a `_singletons/` key passes the set: `toDocumentView` (through `DocumentViewParts.singletons`), `documents-query.service`'s listing and `references()`, `delivery-query.service`'s `effectiveSchemas`, `schema-validation.service`'s `scan`, `resolver.service`'s `sharedFor`, and `documents.service`'s two call sites. `assertTargets` does not: a reference target under `_singletons/` is a document like any other and its own binding is what `notOfSchema` compares — pass the set there too, in the same `effectiveSettingsFor` pass.

`apps/api/src/documents/documents.service.ts` — the three refusals, in `writeInSession` right after `assertSchemaBindable`:

```ts
    const singletons = await this.schemas.singletonsIn(scopeOf(ctx), { session, cache })
    await this.assertSingleton(session, ctx, parsed, locale, input, singletons)
```

```ts
  /**
   * Everything "exactly one instance" costs, in one place.
   *
   * Three refusals, and each is about a different half of the rule (§6.6). A
   * key under `_singletons/` has to name a singleton component, or it is a
   * reserved key holding something arbitrary. A singleton's own key may not
   * carry a `schema`, because the key is the binding. And a json document
   * whose effective schema is a singleton may not live anywhere else — where
   * the binding was named by the document there is a `schema` field to point
   * at, and where it was inherited there is not, so the message lands on
   * `content` (§6.6).
   *
   * Read in the session, like every other refusal that reads the environment:
   * a push that writes the component and its singleton together has to see
   * both.
   */
  private async assertSingleton(
    session: ClientSession,
    ctx: ContentContext,
    parsed: ParsedKey,
    locale: string,
    input: UpsertInput,
    singletons: ReadonlySet<string>,
  ): Promise<void> {
    const own = singletonNameOf(parsed.key)
    if (own !== null) {
      if (!singletons.has(own)) {
        throw new FieldValidationException({ key: needsSingletonComponent(own) }, COULD_NOT_SAVE)
      }
      if (input.schema !== undefined && input.schema !== null) {
        throw new FieldValidationException({ schema: SINGLETON_BOUND }, COULD_NOT_SAVE)
      }
      return
    }
    if (input.type !== 'json' || isSchemaKey(parsed.key)) return

    // The binding as it will stand after this write, which is what the body
    // was measured against a step earlier.
    const named = input.schema
    if (named !== undefined && named !== null) {
      if (singletons.has(named)) {
        throw new FieldValidationException({ schema: singletonLivesAt(named) }, COULD_NOT_SAVE)
      }
      return
    }
    const effective = await this.folders.effectiveSettings(
      ctx.project._id,
      ctx.environment._id,
      parsed.key,
      ctx.project.defaultLocale,
    )
    const inherited = effective.defaultSchema
    if (inherited !== null && singletons.has(inherited)) {
      throw new FieldValidationException({ content: singletonLivesAt(inherited) }, COULD_NOT_SAVE)
    }
  }
```

The folder settings are already read by `writeInSession` as `effective` — pass that in rather than re-reading it; the code above is written with the re-read only to show which value is wanted.

The fourth refusal is about the *schema* rather than about an instance: turning the flag on while instances exist elsewhere. It belongs beside `assertComposable`, in `assertBodyValid`'s schema branch:

```ts
      // §6.6: "exactly one" has to be an API rule or it is a suggestion, and
      // the moment the flag goes on is the only moment anybody is holding the
      // component. Counted by the same bounded scan the listing uses, so the
      // number in the message is the number the library row shows.
      if (isSingletonSchema(input.content)) {
        const elsewhere = await this.instancesElsewhere(session, ctx, binding.definesSchema)
        if (elsewhere > 0) {
          throw new FieldValidationException(
            { 'content.x-quillet.singleton': deleteOtherInstances(elsewhere) },
            COULD_NOT_SAVE,
          )
        }
      }
```

```ts
  /**
   * How many json documents this component is in force for, outside its own
   * singleton key.
   *
   * The bounded scan the listing and the validate action share (§8.3), because
   * a folder-inherited binding lives in an `_index` body and cannot be
   * expressed as a query — and because the count in the refusal has to be the
   * count the library row shows or the two would argue.
   */
  private async instancesElsewhere(
    session: ClientSession,
    ctx: ContentContext,
    name: string,
  ): Promise<number> {
    const bound = await boundTo(
      { documents: this.documents, folders: this.folders, schemas: this.schemas },
      session,
      ctx,
      [name],
    )
    return bound.filter((row) => row.key !== singletonKeyOf(name)).length
  }
```

`boundTo` is the shared bounded scan Step 5 lifts out of `SchemaValidationService` into `apps/api/src/documents/bound.ts`; write it in this step and have Step 5 and `SchemaValidationService` both call it, so "does a folder-inherited binding count" has one answer:

```ts
/** What the scan needs: the rows, the folder tree, and the singleton names. */
export type BoundDeps = {
  documents: Model<DocumentDocument>
  folders: FoldersService
  schemas: SchemasService
}

/** One scanned row, with the schema actually in force for it. */
export type BoundRow = {
  key: string
  locale: string
  type: string
  schemaName?: string | null
  preview?: string | null
  currentVersionId?: Types.ObjectId | null
  publishedVersionId?: Types.ObjectId | null
  effectiveSchema: string | null
}

/**
 * How many json documents the scan behind the listing and the guards may read.
 *
 * A folder-inherited binding cannot be expressed as a query — `defaultSchema`
 * lives in an `_index` body and the nearest ancestor that names one wins — so
 * the inherited half of every "what uses this component" answer is a scan that
 * resolves each key's folder settings and keeps what matches. This bounds what
 * one of them costs; it is four times the number of documents a report could
 * ever name.
 */
export const MAX_SCANNED = 2000

/**
 * The environment's json documents in key order, each with the schema in force
 * for it — optionally narrowed to a set of schema names.
 *
 * One implementation for four callers: the component listing's counts, the
 * validate action's row set, the singleton's "instances elsewhere" count and
 * the delete guard's inherited half. The alternative to sharing it is four
 * answers to "does an inherited binding count" that drift the first time any
 * of them is touched.
 *
 * `session` is the caller's where there is one: the delete guard runs inside
 * the transaction that is about to remove the dependants, and the edits above
 * it in the same push are what it has to be looking at.
 */
export async function boundTo(
  deps: BoundDeps,
  session: ClientSession | null,
  ctx: ContentContext,
  names?: string[],
): Promise<BoundRow[]> {
  const rows = await deps.documents
    .find({
      projectId: ctx.project._id,
      envId: ctx.environment._id,
      deletedAt: null,
      // Only a json document has a body a schema could describe.
      type: 'json',
    })
    .sort({ key: 1, locale: 1 })
    .limit(MAX_SCANNED)
    .select({
      key: 1,
      locale: 1,
      type: 1,
      schemaName: 1,
      preview: 1,
      currentVersionId: 1,
      publishedVersionId: 1,
    })
    .session(session)
    .lean<Omit<BoundRow, 'effectiveSchema'>[]>()
    .exec()

  // The *current* folder settings whichever mode the caller is in, exactly as
  // publishing reads them (api R11): `effectiveSchema` is what the dashboard
  // shows beside a document and what its last save was measured against.
  const [settings, singletons] = await Promise.all([
    deps.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      rows.map((row) => row.key),
      ctx.project.defaultLocale,
      'current',
      session ?? undefined,
    ),
    deps.schemas.singletonsIn(scopeOf(ctx), { session }),
  ])

  const bound = rows.map((row) => ({
    ...row,
    effectiveSchema: effectiveSchemaOf(
      { key: row.key, type: row.type, schemaName: row.schemaName ?? null },
      settings.get(row.key)?.defaultSchema ?? null,
      singletons,
    ).effectiveSchema,
  }))
  return names === undefined
    ? bound
    : bound.filter((row) => row.effectiveSchema !== null && names.includes(row.effectiveSchema))
}
```

`SchemaValidationService`'s `scan`, `countBySchema` and `boundTo` are replaced by calls to this, its `MAX_SCANNED` and `MAX_VALIDATED` stay where they are (the 500-row report cap is that action's, not the scan's), and `MAX_VALIDATED` keeps trimming `validateAll`'s row set.

- [ ] **Step 5: Refuse the delete**

`apps/api/src/common/errors/in-use.ts`:

```ts
/** The sentence a component in use gets, beside `IN_USE` for a document. */
export const COMPONENT_IN_USE = 'This component is in use.'
```

```ts
export class InUseException extends HttpException {
  /**
   * `message` because there are two situations and one envelope: a document
   * something points at, and a component something is bound to (§8.5). One
   * machine code, so a client branches on `error` once and reads the sentence
   * for the rest.
   */
  constructor(usedBy: InUseReferrer[], message: string = IN_USE) {
    const body: InUseBody = { error: 'in_use', message, usedBy }
    super(body, HttpStatus.CONFLICT)
  }
}
```

`apps/api/src/documents/documents.service.ts` — the guard, and its one caller per surface:

```ts
  /**
   * Refuses removing a component anything is still bound to.
   *
   * Today's `refs[]` guard covers documents that *point* at a key; a component
   * is not pointed at, it is *bound to* — by a document's own `schema`, by a
   * folder's `defaultSchema`, by being its singleton, or by another schema that
   * embeds or references it. Without this, deleting `_schemas/hero` succeeded
   * and left every instance naming a schema the environment no longer had
   * (§8.5).
   *
   * Four reads, each of which is one of the four ways to be bound, and all
   * bounded: an indexed query on `schemaName`, the bounded scan for the
   * inherited half, a key lookup for the singleton, and one read of the
   * environment's schema bodies for the schema-to-schema half.
   *
   * `going` is what the same call is about to remove, as `assertKeysFree`'s is:
   * a push that deletes a section of a site deletes the pages and the
   * components they are built from together, and a dependant that will not be
   * there either is not a reason to refuse.
   */
  async componentDependants(
    session: ClientSession | null,
    ctx: ContentContext,
    names: string[],
    going: { key: string; locale: string }[] = [],
  ): Promise<InUseReferrer[]> {
    if (names.length === 0) return []
    const leaving = new Set(going.map((target) => identityOf(target.key, target.locale)))
    const found: InUseReferrer[] = []
    const add = (key: string, locale: string): void => {
      if (leaving.has(identityOf(key, locale))) return
      if (found.some((row) => row.key === key && row.locale === locale)) return
      found.push({ key, locale })
    }

    // Bound by the row, and by the reserved key: one query, because
    // `_singletons/<name>` is a key and `schemaName` is a field.
    const direct = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        deletedAt: null,
        type: 'json',
        $or: [{ schemaName: { $in: names } }, { key: { $in: names.map(singletonKeyOf) } }],
      })
      .select({ key: 1, locale: 1 })
      .sort({ key: 1, locale: 1 })
      .limit(MAX_USED_BY)
      .session(session)
      .lean<InUseReferrer[]>()
      .exec()
    for (const row of direct) add(row.key, row.locale)

    // Bound by a folder, which is a value in another document's body.
    const inherited = await boundTo(
      { documents: this.documents, folders: this.folders, schemas: this.schemas },
      session,
      ctx,
      names,
    )
    for (const row of inherited) add(row.key, row.locale)

    // Bound by another component, which is a schema naming this one.
    const bodies = await this.schemas.bodiesIn(scopeOf(ctx), 'current', { session })
    const graph = embedGraphOf(bodies)
    for (const [other, body] of bodies) {
      if (names.includes(other)) continue
      const embeds = (graph.get(other) ?? []).some((edge) => names.includes(edge.name))
      const references = referencesAnyOf(body, names)
      if (embeds || references) add(SCHEMAS_PREFIX + other, ctx.project.defaultLocale)
    }

    return found.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).slice(0, MAX_USED_BY)
  }
```

with one helper beside `boundTo` (Step 4):

```ts
/** Whether any `x-quillet.ref` in this schema names one of `names`. */
function referencesAnyOf(body: Record<string, unknown>, names: string[]): boolean {
  let found = false
  forEachSchemaNode(body, (node) => {
    const target = referenceNameOf(node)
    if (target !== null && names.includes(target)) found = true
  })
  return found
}
```

`removeInSession`'s `guardReferences` branch calls both guards:

```ts
    if (guardReferences) {
      await this.assertKeysFree(session, ctx, [parsed.key])
      await this.assertComponentsFree(session, ctx, [parsed.key])
    }
```

```ts
  /** The component half of the same refusal, for whatever keys are going. */
  private async assertComponentsFree(
    session: ClientSession | null,
    ctx: ContentContext,
    keys: string[],
    going: { key: string; locale: string }[] = [],
  ): Promise<void> {
    const names = keys
      .map((key) => schemaNameOf(key))
      .filter((name): name is string => name !== null)
    const usedBy = await this.componentDependants(session, ctx, names, going)
    if (usedBy.length > 0) throw new InUseException(usedBy, COMPONENT_IN_USE)
  }
```

and `assertDeletableAll` calls it for the batch, after `assertKeysFree` and with the batch's own targets as `going`:

```ts
    await this.assertKeysFree(session, ctx, live, targets)
    await this.assertComponentsFree(session, ctx, live, targets)
```

`sync.service.ts` needs no change: it already calls `assertDeletableAll` for the whole batch, after the writes and inside the transaction, which is exactly where the guard has to see the edits that removed the last dependant.

- [ ] **Step 6: Amend the documents, the errors and the descriptions**

`apps/api/src/openapi/errors.ts` — `InUse`'s description gains: *"A component is refused with the same code and its own sentence, `This component is in use.`, while a live json document is bound to it — by its own `schema`, by a folder's `defaultSchema`, or by being its singleton — or another component embeds or references it. Documents and components being deleted in the same batch do not count."*

`documents.delete` and `sync.bulk` gain: *"Deleting a component (`_schemas/<name>`) is refused with 409 `in_use` and the message `This component is in use.` while anything is bound to it; `usedBy` names the first 50, sorted by key."*

`documents.put`, `documents.get`, `documents.list` and `delivery.list` gain: *"`_singletons/<name>` holds the one instance of a singleton component. Its `effectiveSchema` is that component whatever the row or the folder says and `schemaSource` is `singleton`; a `schema` on it is refused, and creating the component's instance anywhere else is too. Unlike `_schemas/`, the folder is served and listed by delivery."*

Spec §8.6 gains the two sentences this task settled: the singleton rules run in `writeInSession` rather than in `prepareWrite` (only the key grammar can be pure), and `_singletons/<name>` stops being implicitly bound when the flag goes off — a legal instance at a reserved key, exactly as §6.6 says.

- [ ] **Step 7: Run everything and commit**

Run: `npm run openapi && npm test -w apps/api -- key.util components.e2e documents.e2e delivery.e2e sync.e2e references.e2e views.e2e openapi.spec` then `npm test -w apps/api && npm run lint`.

```bash
git add apps/api openapi.json docs/superpowers/specs
git commit -m "feat(api): reserve _singletons/ and refuse deleting a bound component

A singleton component has exactly one instance, at _singletons/<name>: the key
is the binding, a schema on it is refused, and creating the instance anywhere
else — or turning the flag on while instances exist — is refused with the
count the library row shows. The folder is served and listed by delivery,
unlike _schemas/, because that is how a site reads its settings.

And deleting a component is refused while anything is bound to it. Today's
guard reads refs[], which covers what points at a key and not what is bound to
one, so deleting _schemas/hero succeeded and left every instance naming a
schema the environment no longer had."
```

---

### Task 7: The types, the README, and the spec's confirmations

The file a site is typed against, and the documentation that says what the CLI will pull. This is the last task, so it is also where `npm run api:types` runs and where the spec's §11 gets its confirmations.

**Files:**
- Create: `apps/api/test/fixtures/component-types.d.ts`
- Modify: `apps/api/src/schemas/types.generator.ts`, `apps/api/src/schemas/schema-key.ts`, `apps/api/src/schemas/types.controller.ts`, `README.md`, `docs/superpowers/specs/2026-09-12-quillet-component-builder-design.md`, `apps/dashboard/src/api/schema.d.ts`
- Test: `apps/api/test/types.spec.ts`, `apps/api/test/types.e2e-spec.ts`

**Interfaces:**
- Consumes: `COMPONENT_KEY`, `withComponent` (Tasks 1–2); `Asset` / `ResolvedAsset` from the file storage slice.
- Produces: `LINK` (the declaration), `typesGolden` fixture; `RESERVED_SCHEMA_NAMES` gaining `'link'`.

- [ ] **Step 1: Write the golden file and the failing tests**

`apps/api/test/fixtures/component-types.d.ts` (new) — the exact module §4.4 and §8.7 describe, for the three components of §4.4 plus a shared field, a rich text field, an asset and a link. Written by hand and asserted byte for byte, because "nearly right" is not something a generated file can be:

```ts
/** Generated by Quillet from project `acme`, environment `main`. Do not edit. */

export type Ref<T> = { $ref: string } | T

export type Link =
  | { label?: string; href: string; ref?: never }
  | { label?: string; ref: string; href?: never }

export interface Asset {
  id: string
  url: string
  mime: string
  width?: number
  height?: number
  alt?: string
  size: number
  variants?: { widths: number[]; formats: string[] }
}

export interface Cta {
  _component?: 'cta'
  label: string
  link: Link
}

/**
 * The block at the top of a landing page.
 */
export interface Hero {
  _component?: 'hero'
  headline: string
  image?: Asset
  prose?: string
  cta?: Cta
}

export interface Page {
  _component?: 'page'
  title: string
  sections?: (Hero | Cta)[]
}

export interface Schemas {
  cta: Cta
  hero: Hero
  page: Page
}
```

The `Asset` block is the file storage slice's, verbatim from whatever that task emitted — copy it from `apps/api/test/types.spec.ts`'s existing asset case rather than retyping it, and if its shape differs from the above, the fixture takes the code's and this plan's copy is the one that was wrong. Everything else is asserted exactly.

`apps/api/test/types.spec.ts` — a new case over the same three schemas, with the fixture read from disk:

```ts
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The three components of design §4.4, plus one field of every emitted kind. */
const CTA_SCHEMA = {
  type: 'object',
  properties: {
    label: { type: 'string' },
    link: { type: 'object', 'x-quillet': { widget: 'link' } },
  },
  required: ['label', 'link'],
  additionalProperties: false,
  'x-quillet': { order: ['label', 'link'] },
}

const HERO_SCHEMA = {
  type: 'object',
  description: 'The block at the top of a landing page.',
  properties: {
    headline: { type: 'string' },
    image: { type: 'object', 'x-quillet': { widget: 'image' } },
    prose: { type: 'string', 'x-quillet': { widget: 'richtext' } },
    cta: { $ref: 'cta' },
  },
  required: ['headline'],
  additionalProperties: false,
  'x-quillet': { preview: 'headline', order: ['headline', 'image', 'prose', 'cta'] },
}

const PAGE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] }, maxItems: 20 },
  },
  required: ['title'],
  additionalProperties: false,
  'x-quillet': { preview: 'title', order: ['title', 'sections'] },
}

describe('the component types', () => {
  it('matches the golden file exactly', async () => {
    const output = await generateTypes(
      [
        { name: 'cta', content: CTA_SCHEMA },
        { name: 'hero', content: HERO_SCHEMA },
        { name: 'page', content: PAGE_SCHEMA },
      ],
      ORIGIN,
    )
    const golden = await readFile(join(import.meta.dirname, 'fixtures/component-types.d.ts'), 'utf8')
    expect(output).toBe(golden)
  })

  it('type-checks against a page that switches on section._component', async () => {
    const output = await generateTypes(
      [
        { name: 'cta', content: CTA_SCHEMA },
        { name: 'hero', content: HERO_SCHEMA },
        { name: 'page', content: PAGE_SCHEMA },
      ],
      ORIGIN,
    )
    // The whole point of the discriminant: a site narrows a block by name.
    const consumer = `
import type { Page } from './types'
export function render(page: Page): string {
  return (page.sections ?? [])
    .map((section) => {
      switch (section._component) {
        case 'hero':
          return section.headline
        case 'cta':
          return section.label
        default:
          return ''
      }
    })
    .join('')
}
`
    // Written beside the generated file and compiled with `noEmit`, exactly as
    // the existing `tsc` case in this suite does.
    await expectTypeChecks({ 'types.d.ts': output, 'consumer.ts': consumer })
  })

  it('ignores the annotations a builder writes and the generator has no use for', async () => {
    const output = await generateTypes(
      [
        {
          name: 'thing',
          content: {
            type: 'object',
            properties: {
              a: { type: 'string', default: 'x', 'x-quillet': { translatable: false, label: 'A' } },
              b: { type: 'string', 'x-quillet': { widget: 'code', language: 'json' } },
              c: { type: 'string', format: 'date' },
              d: { type: 'string', format: 'date-time' },
            },
            'x-quillet': { order: ['a', 'b', 'c', 'd'], preview: 'a', singleton: true },
          },
        },
      ],
      ORIGIN,
    )
    // Every one of them is a string, and nothing in the file mentions the
    // annotations: `order`, `preview`, `singleton`, `translatable` and
    // `language` say nothing about a type (§8.7).
    expect(output).toContain('a?: string')
    expect(output).toContain('b?: string')
    expect(output).toContain('c?: string')
    expect(output).toContain('d?: string')
    expect(output).not.toMatch(/order|preview|singleton|translatable|language/)
  })
})
```

`expectTypeChecks` is the helper the existing `tsc --noEmit` case already builds inline (`mkdtemp` / `writeFile` / `ts.createProgram`); extract it to the top of the file and use it from both.

`apps/api/test/types.e2e-spec.ts` — one case over the route, so the wiring is proved and not only the generator:

```ts
  it('emits the doc comment, the _component literals, the union and Link', async () => {
    const it = await fixture()
    await it.api.put('_schemas/cta', 'en-US', { type: 'json', content: CTA_SCHEMA }).expect(200)
    await it.api.put('_schemas/hero', 'en-US', { type: 'json', content: HERO_SCHEMA }).expect(200)
    await it.api.put('_schemas/page', 'en-US', { type: 'json', content: PAGE_SCHEMA }).expect(200)
    await it.api
      .publish([{ key: '_schemas/cta' }, { key: '_schemas/hero' }, { key: '_schemas/page' }])
      .expect(200)

    const res = await types(it).expect(200)
    expect(res.text).toContain('/**\n * The block at the top of a landing page.\n */')
    expect(res.text).toContain("_component?: 'hero'")
    expect(res.text).toContain('sections?: (Hero | Cta)[]')
    expect(res.text).toContain('export type Link =')
  })

  it('refuses `link` as a schema name, so the declaration cannot be shadowed', async () => {
    const it = await fixture()
    const res = await it.api.put('_schemas/link', 'en-US', { type: 'json', content: CTA_SCHEMA }).expect(422)
    expect(res.body.fields).toEqual({ key: '"link" is reserved for the generated types.' })
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- types.spec types.e2e`
Expected: FAIL — no `_component`, no `Link`, and the golden file does not match.

- [ ] **Step 3: Emit the discriminant, the link type and the doc comment**

`apps/api/src/schemas/types.generator.ts`:

```ts
/**
 * The link type every `widget: link` property is written in terms of.
 *
 * A union rather than one object with two optional fields, because the rule is
 * "exactly one of the two" (§8.4) and `ref?: never` is what makes a consumer
 * that sets both fail to compile rather than fail on save. `link` is a
 * reserved schema name, so nothing can shadow it.
 */
const LINK = `export type Link =
  | { label?: string; href: string; ref?: never }
  | { label?: string; ref: string; href?: never }`
```

with `LINK` added to the `sections` array in `generateTypes`, after `REF` and before the interfaces — and emitted only when something uses it, exactly as the file storage slice emits `Asset`:

```ts
  const sections = [
    header(origin),
    REF,
    ...(usesWidget(sorted, 'link') ? [LINK] : []),
    ...assetDeclarations(sorted),
    await interfaces(sorted, names),
    rootInterface(sorted),
  ]
```

The golden file above has both `Link` and `Asset`, so both are used there; `usesWidget` is one `forEachSchemaNode` pass per widget over the set.

In `prepare`, the injection — the same function the compiler uses, so the `const` in the validator and the literal in the type cannot disagree:

```ts
function prepare(
  name: string,
  content: Record<string, unknown>,
  names: ReadonlySet<string>,
  taken: Set<string>,
): Record<string, unknown> {
  // The same `_component` the validator compiles with (§4.2), from the same
  // function: the compiled copy's `const` is what makes the `oneOf` decidable
  // and this literal is what lets a site `switch` on it, and a second spelling
  // of either would be a discriminant TypeScript trusted and ajv did not.
  const copy = structuredClone(withComponent(content, name)) as Record<string, unknown>
  const owner = typeNameOf(name)
  forEachSchemaNode(copy, (node, path) => {
    rewrite(node, name, names)
    if (path.length > 0) retitle(node, path, owner, taken)
  })

  delete copy.$id
  copy.title = owner
  // The author's `description` is left exactly where it is: the tool emits it
  // as the interface's doc comment, which is §2.1's whole reason for keeping
  // the standard keyword rather than inventing `x-quillet.description`.
  return copy
}
```

and in `rewrite`, the link branch beside the reference one:

```ts
  const widget = widgetOf(node)
  if (widget === 'link') {
    // The property *is* the link: whatever else the author wrote about the
    // object describes the two shapes `Link` already names.
    for (const keyword of Object.keys(node)) delete node[keyword]
    node.tsType = 'Link'
    return
  }
```

`{ const: 'cta' }` is what `withComponent` puts in `properties`, and `json-schema-to-typescript` emits a `const` as a literal type — the implementer confirms that against the installed version and, if it emits something else, gives `_component` a `tsType` of the quoted name instead and records the choice. The golden file is the assertion either way.

`apps/api/src/schemas/schema-key.ts`:

```ts
export const RESERVED_SCHEMA_NAMES: readonly string[] = ['ref', 'schemas', 'link']
```

`asset` and `resolved-asset` are already there from the file storage slice; the docblock above the constant gains `Link` in its list of the generator's own identifiers.

`apps/api/src/schemas/types.controller.ts` — the route description gains:

```
'Every component is one named interface, and an embedded component is that ' +
'interface by name. Each one leads with `_component?: "<name>"`, from the `const` ' +
'the API compiles the schema with, so a block list is `Array<Hero | Cta>` a site can ' +
'`switch` on. `richtext` and `code` fields are `string`, as are `date`, `date-time`, ' +
'`uri` and `email`; an image, video or file field is `Asset`; a link field is the ' +
'declared `Link`. `order`, `preview`, `singleton`, `translatable`, `language` and ' +
'`default` are annotations this file ignores — a consumer that wants the defaults ' +
'applied reads `quillet/schemas/*.json`, which is the one place they live. A ' +
'singleton has no type of its own: the site reads `_singletons/settings` as ' +
'`Settings`.'
```

- [ ] **Step 4: Write the README's "Components" section**

`README.md` — a new `## Components` section after "Schemas and references", in the same transcript style, covering exactly what §7 fixes and what §8 added. It ends with the file layout the CLI will pull:

````markdown
## Components

A **component** is a reusable shape of content — a hero, a call to action, a page
made of sections. It is the same thing the previous section calls a schema: the
dashboard says component, and the API, the files and the code keep saying schema,
because that is what the thing is underneath.

Four things the API does for a component that it does not do for a bare schema.

**1. A component says how it is presented.** The root carries a `title` (1–80
characters), an optional `description` — which becomes the doc comment in the
generated types — a `preview` field naming the text field that labels an
instance, an explicit field `order`, and `singleton` where there is only ever
one instance:

```bash
curl -s -X PUT "$E/documents/_schemas/hero?locale=en-US" \
  -u "$CLI" -H 'Content-Type: application/json' \
  -d '{"type":"json","title":"Hero","content":{"type":"object","title":"Hero",
       "description":"The block at the top of a landing page.",
       "required":["headline"],"additionalProperties":false,"properties":{
         "headline":{"type":"string"},
         "prose":{"type":"string","x-quillet":{"widget":"richtext"}},
         "cta":{"$ref":"cta"}},
       "x-quillet":{"preview":"headline","order":["headline","prose","cta"]}}}'
```

The order is content rather than key position on purpose: `contentHash`
canonicalises objects by sorted key, so a save that only reordered fields would
hash equal to the head and be dropped as a no-op — and `sync/diff` would report
a repository that reordered two fields as unchanged.

**2. Components compose.** A property that is a bare `$ref` embeds another
component's structure inline; an array whose `items` is a `oneOf` of bare
`$ref`s is a **block list**, and each item says which component it is with the
reserved `_component` property. The API adds `_component` to every compiled
schema as a `const` of its own name, so the `oneOf` is decidable and the
generated types have a discriminant:

```json
"sections": [ { "_component": "hero", "headline": "…" }, { "_component": "cta", "label": "…" } ]
```

Embedding is bounded at five levels along `$ref` edges and a component may not
contain itself; both are refused on save, in both directions, with the edge
named:

```bash
# {"error":"validation_failed","message":"Could not save the document.",
#  "fields":{"content.properties.s.$ref":"`page` would contain itself through `section`."}}
```

A **group** — an inline object with fields of its own — is not a component: it
is one level of nesting inside this schema, it has no `_component`, and a body
that put one there is refused as an unknown field. That is how a reader tells
the two apart, since both are objects in the body.

**3. Some fields are not translated, and some are cleaned up.** A field marked
`x-quillet: { "translatable": false }` is shared: it exists in the default
locale only, a body for another locale that holds one is refused, and every
merge takes the default locale's value there — without listing it as a fallback,
because it is not untranslated, it is shared. A `richtext` field is sanitised on
save against a fixed allow-list, so what is stored, served and shown back is the
same string:

```bash
curl -s -X PUT "$E/documents/landing/spring?locale=en-US" -u "$CLI" \
  -H 'Content-Type: application/json' \
  -d '{"type":"json","content":{"headline":"Spring","prose":"<p onclick=\"steal()\">Hi<script>steal()</script></p>"}}'
# {"key":"landing/spring", ... ,"content":{"headline":"Spring","prose":"<p>Hi</p>"},
#  "preview":"Spring", ... }
```

**4. A component knows what uses it.** `GET …/schemas` reports each one's title,
field count, what it embeds, whether it is a singleton, both version numbers and
how many documents it is in force for; deleting one is refused while anything is
bound to it:

```bash
curl -s -i -X DELETE "$E/documents/_schemas/hero?locale=en-US" -u "$CLI"
# HTTP/1.1 409 Conflict
#
# {"error":"in_use","message":"This component is in use.",
#  "usedBy":[{"key":"landing/spring","locale":"en-US"}]}
```

A **singleton** lives at the reserved key `_singletons/<name>`, is bound to its
component by that key alone, and — unlike `_schemas/` — is served and listed by
delivery, which is how a site reads its settings:

```bash
curl -s "http://localhost:3000/d/v1/handbook/main/content/_singletons/settings" -u "$DELIVERY"
# {"key":"_singletons/settings","locale":"en-US","type":"json","content":{"title":"Acme"}, ... }
```

### The files a repository holds

`quillet.config.ts` says `schemas: true`, which is sugar for one sync scope
entry — `{ prefix: '_schemas/', locales: [defaultLocale] }` — whose files live
under `quillet/schemas/` and carry no locale suffix, because a schema exists
only in the default locale:

```
quillet.config.ts                 sync: [...], schemas: true
quillet.lock                      unchanged; _schemas/<name> entries are ordinary entries
content/                          documents, including content/_singletons/settings.en-US.json
quillet/
  schemas/
    page.json                     the exact body of _schemas/page
    hero.json
    cta.json
  types.d.ts                      GET …/types (published); `quillet types --draft` writes ?draft=1
```

Each file is the body alone. Pushing one is the same `sync/bulk` as everything
else — meta-validated per entry, refused at `documents.N.content.<path>` — so a
team may write `quillet/schemas/page.json` by hand, push it, and see it in the
builder, or build it, pull it and commit it. `quillet/types.d.ts` is generated
output, written on every pull and never pushed; a `default` is in the schema
file, which is the one place defaults live — the API validates them and applies
them nowhere, and delivery serves a body exactly as stored.
````

The "Browser verification" section gains the §4.4 walk as its last item: build `cta`, `hero` and `page`, make the page, translate it, publish, Download types, and see the delete refused.

- [ ] **Step 5: Confirm the spec**

`docs/superpowers/specs/2026-09-12-quillet-component-builder-design.md` §11 gains the rows this branch settled, in the table's own voice:

| Question | Taken | Why |
|---|---|---|
| Where the singleton rules run | `writeInSession`, not `prepareWrite`. **Changed from §8.6.** | All three read the environment — which names are singleton components — and `prepareWrite` is the half of a write that asks the database nothing. Only the key grammar is pure. |
| Which `format`s a schema may name | The API's existing six (`date-time`, `date`, `time`, `uri`, `email`, `uuid`), now refused at the gate with a sentence rather than at compile. | §8.1 says nothing changes about the allow-list; the builder writes four of them, and the other two make a schema form-editable but not buildable. A refusal on the schema is better than one on whoever referenced it. |
| Where `preview` is read from | The document's own body as written, not the merge. | It is a fact about this row, as `refs[]` is. A translation that does not carry the preview field has none, and the dashboard's label falls back to the title and then to the key. |
| Whether `_component` is injected for the browser too | Yes, and the rule is published: injected at compile into `properties` as `{ "const": "<own name>" }`, first, never in `required`, on every registered schema, never stored. | The dashboard compiles the same schemas in the browser; two spellings of the discriminant would be a type TypeScript trusted and ajv did not. |
| The shared-path set's home | `deepMergeWithFallbacks`' fourth argument. | Save, publish, delivery and the validate report are contractually required to resolve a translation the same way (§4.9); one merge with one extra argument is the only shape that keeps that true. |

§8.6 is amended in the same commit to say `writeInSession`, and §8.1's `format` row gains the sentence.

- [ ] **Step 6: Regenerate everything, run everything, commit**

Run:

```bash
npm run openapi
npm run api:types
npm test -w apps/api -- types.spec types.e2e openapi.spec
npm test
npm run lint
```

Expected: PASS, with `openapi.json` and `apps/dashboard/src/api/schema.d.ts` both moving — the dashboard's generated types are how the dashboard plan consumes `preview`, `schemaSource: 'singleton'` and the four new `SchemaSummary` fields.

```bash
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts README.md docs/superpowers/specs
git commit -m "feat(api): type a component, its blocks and its links

One named interface per component, an embedded component as that interface,
and a block list as a union discriminated by the _component literal the
compiler injects — from the same function, so what TypeScript narrows on is
what ajv decides on. A link is the declared Link, whose ref?: never is what
makes a consumer that sets both fail to compile rather than on save.

The README's new Components section says what the builder writes and what the
CLI will pull, and the spec's §11 records the four decisions this branch
settled."
```

---

## Self-review

**1. Spec coverage.** Every §8 requirement, and the §3–§5 and §7 statements the API has to honour, against the task that implements it:

| Spec | Task |
|---|---|
| §2.1 root `title` / `description` bounds, `preview`, `singleton`, `order` as settings | T1 (accepted and bounded), T5 (`title` on the listing), T6 (`singleton`'s instance rule) |
| §2.2 `order` is content, meta-validated: every entry a property, each once, all listed, 1–100 | T1 |
| §3.5 what each field type emits — the widgets, `language`, the object rule, the block-list shape | T1 |
| §3.6 `default` validated at meta-validation; applied by seeds and the form, never by delivery | T1 (validated; and the case that proves the API applies none) |
| §4.2 `_component` reserved as an author's property; injected as a `const` on compile; the humanised `oneOf`; a block list of one | T1 (the refusal, the `oneOf` shape), T2 (the injection, the sentence, the group/component distinction) |
| §4.3 depth 5 along `$ref` edges, both directions; no cycles; the batch's own entries first | T1 |
| §4.4 the three components end to end, delivered in that shape | T2 (`_component` through save, publish and validate), T4 (the `de` merge), T7 (the types) |
| §5 `translatable: false` — the save refusal, the merge, the arrays, delivery, the validate report | T4 |
| §7.1–§7.2 the file layout and "what the API needs now" | T6 (`_singletons/` in `isFolderPrefix` and so in a sync scope), T7 (the README's layout); nothing else to add, as §7.2 says |
| §8.1 the `x-quillet` table, `default`, `format`, `_component`, the block list, depth and cycles, reserved `link` | T1 (all of it), T7 (`link` in `RESERVED_SCHEMA_NAMES`) |
| §8.2 `sanitize-html`, the allow-list, the walk, idempotence, `contentHash` over the sanitised body, `maxLength` after | T3 |
| §8.3 `SchemaSummary` + `title`/`fields`/`embeds`/`singleton`; `preview` on `DocumentView`, the listing, `ValidateResult` and the references; `schemaSource: 'singleton'` | T5 (`preview` and the four fields), T6 (`schemaSource`) |
| §8.4 the link shape, the schemes, the `ref` checks, `refs[]`, delivery leaving it alone, `_meta.refs` not listing it | T3 |
| §8.5 409 `in_use` with its own sentence, all five ways of being bound, `going` excluded, the whole batch refused | T6 |
| §8.6 `_singletons` reserved in the grammar and in `isFolderPrefix`; the key rule; `effectiveSchemaOf`; delivery serving and listing it; the instance rule | T6 |
| §8.7 one interface per component, embedded as the named type, the discriminated union, `_component` first, the string kinds, `Asset`, `Link`, the ignored annotations, no type for a singleton | T7 |
| §8.8 `openapi.json` regenerated, the drift test, every route description named | every task, by its last step |
| §9 the API e2e list | the sentence-by-sentence cases in T1–T7 |
| §12 criteria 2, 3, 4, 5, 8, 9 (their server halves) | T2/T4, T1 (`order` survives a save; `contentHash` is why), T3, T5/T6, T6, T7 |

**2. Placeholder scan.** Every message string, dotted path, constant and file name is written out. Four places name a decision the implementer confirms against an installed package rather than a value this plan asserts, and each says what to do either way: ajv's `parentSchema` under `verbose` (T2 Step 5 — a fallback sentence is written), `json-schema-to-typescript`'s handling of `const` (T7 Step 3 — a `tsType` fallback is named), the two `npm view` versions (T3 Step 1), and the `Asset` block of the golden file, which is copied from the file storage slice's own test rather than retyped (T7 Step 1). `depthOf` and `deepestEmbedder` in T1 are the two functions whose arithmetic is easy to get wrong, so both answers for the three-component chain are pinned in the unit test rather than described. Two test blocks say "the rest of the method unchanged" (T3's `assertTargets`, T5's `list`) and both quote the lines that change around it.

**3. Type consistency.** `COMPONENT_KEY` and `withComponent` (T1) are used by T2's compiler and T7's generator — one function, which is the point. `SchemaPath`/`propertyPathsOf` (T3) is consumed by `referencePropertiesOf` (T3), `richtextPaths`/`linkPaths` (T3), `sharedPathsOf`/`sharedPaths` (T4) and nothing else. `ContentScope`/`scopeOf`/`documentFilterIn` (T1) are what let T4 hand delivery the same reads; `ResolveContext` becomes an alias of `ContentScope` in T4 rather than a second type. `SharedPaths`/`NO_SHARED_PATHS` (T4) are the fourth argument of `deepMergeWithFallbacks` and the fourth of `mergedBody`, used identically by the save, the publish, the validate report and the resolver. `effectiveSchemaOf` gains `key` in T6 and a third argument `singletons`; every call site is listed there, and T3's `references()` and T5's `scan()` are the two written before it — both are named in T6's callers list. `SchemaBatchCache.references` becomes `.paths` in T3 and nothing else reads the old name. `boundTo` (T6) replaces `SchemaValidationService.scan`/`countBySchema`/`boundTo` and is the one answer T5's counts, T6's singleton count and T6's delete guard all read; `MAX_SCANNED` moves to `documents/bound.ts` with it and `MAX_VALIDATED` stays where it is. `InUseException`'s second parameter (T6) defaults to `IN_USE`, so every existing caller is unchanged. `preview` is spelled `preview` on the row, on all four views and in `previewOf`; `documents` on `SchemaSummary` stays `documents` (§11: "Keep `documents`; add `title`, `fields`, `embeds`, `singleton`").

**4. What the brief and the spec disagreed about, reconciled.** The brief's task (5) says `GET …/schemas` items gain `title`, `fields`, `preview`. §8.3 gives `SchemaSummary` `title`, `fields`, `embeds` and `singleton`, and gives `preview` to `DocumentView`, the listing items, `ValidateResult` and the references — which are documents, not schemas. The spec is binding, so T5 adds all four to `SchemaSummary` and `preview` to the four document-shaped views; a component has no preview *value*, only a preview *field*, and `SchemaSummary` publishes neither because the dashboard reads the field out of the body it already has open.

## Not in this plan

- **The whole dashboard half:** §3 (the builder, its screens, its field list, its keyboard reordering and native drag), §6 (the Components page, New instance, Duplicate, the Instances sheet, Delete gating), §6.7 (the version diff, `lib/schema-diff.ts`), §3.7–§3.8 (`simple-schema.ts`, the v2 form rule, `Analysis`, `FieldSpec`, the buildable verdict), `lib/schema-builder.ts`, `lib/schema-seed.ts`, TipTap 3.31.3, the CodeMirror language packages, the `/p/:project/schemas` → `/components` redirect. All of it is `docs/superpowers/plans/2026-09-12-quillet-component-builder-dashboard.md`.
- **Applying a default anywhere.** The API validates a `default` at the gate and applies it nowhere: delivery serves a body as stored, and seeding is the dashboard's (§3.6). A consumer that wants defaults applied reads `quillet/schemas/*.json`.
- **The CLI itself.** §7 fixes the layout it will pull and push and §7.2 confirms the API is ready; T6 adds `_singletons/` to `isFolderPrefix` and T7 documents the layout. No `quillet` binary, no `quillet.config.ts` reader, no `schemas: true` expansion — that sugar is the CLI's.
- **Migrating instances when a field is renamed or removed** (§3.3, §10). A rename changes what a save will accept, not what is stored; the builder warns with the instance count and the API refuses the unknown field on the next save.
- **Element-aligned translation inside lists** (§5, §10). The flag is inert inside an array because v1 merges an array whole; making a block's shared field come from the default locale needs element alignment, which is a different model.
- **Rich text as portable text or a block model, and video by external URL** (§10). v1 stores sanitised HTML and an asset.
- **Nesting inline groups beyond one level as a *refusal*.** The API bounds embedding at five `$ref` levels and inline nesting only at `MAX_NESTING_DEPTH` (64); a deeper inline object is stored and is simply not form-editable, which is the form rule's verdict (§3.7) and not a 422.
- **`x-quillet.ref` in the embedding graph.** A reference is a pointer, not an embedding: it does not count toward the depth, it may be a cycle (a page may reference a page), and delivery cuts it by depth (§4.3).
- **A single-version read route** (§7.2, §11). A schema's history is `GET …/versions/_schemas/<name>?bodies=1`, which exists and is paged.
- **`?at=` fidelity for the schema binding and for the shared-path set.** Both read the current folder settings and the published schema, as api R10/R11 deferred; a pinned read gets the binding as it is now.
- **A `published-refs` field** (api R16, Q14). A draft that drops a reference still stops invalidation of the still-published page; unchanged here.

## Definition of done

- `npm test -w apps/api` green, with `composition.spec`, `schema-paths.spec`, `sanitise.spec`, `preview.spec` and `components.e2e-spec` added and the existing suites' new cases in; the count is above the base and no case was removed.
- `npm run lint` clean; `npm run openapi` produces no drift and `openapi.json` is committed with every task that changed a description, a view or a request shape; `npm run api:types` run in Task 7 and `apps/dashboard/src/api/schema.d.ts` committed with it.
- `apps/api/test/fixtures/component-types.d.ts` matches byte for byte, and the generated module type-checks against a consumer that switches on `section._component`.
- The README's "Components" section and its "Browser verification" addition are in; the spec's §8.6 says `writeInSession` and §8.1 says what a bad `format` is told; §11 carries the five confirmations Task 7 writes.
- The nine points the dashboard plan asked for are each settled, tested and named in "What the dashboard plan is promised".
- Notion: **Quillet — Component builder (API)** moved to Done; the dashboard ticket follows.
