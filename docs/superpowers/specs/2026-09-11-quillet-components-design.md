# Quillet — Components & Schemas (slice 2) design

Status: approved in conversation on 2026-09-11 (every decision below was the recommended option; the user asked for recommended options to be taken during development). Extends `2026-09-09-quillet-cms-design.md` (the v1 spec); where this document is silent, v1 applies.

## 1. What this adds

A **schema** is a JSON Schema (draft 2020-12) stored as a document in the reserved folder `_schemas/`. A JSON document may declare a schema — directly or by inheriting a folder default — and is validated against it on save and on publish. A document may **reference** another document with `{ "$ref": "<key>" }`; the schema says which schema the target must have; the delivery API inlines the target's resolved content. **TypeScript types** for every published schema come from one server-side generator. The dashboard renders a form for simple schemas (JSON editor always available), offers a reference picker, and shows where a component is used. The CLI plan later adds `quillet types` (a download of the types endpoint); `_index.defaultSchema` is already pushable as a file, so schema binding needs no new CLI machinery.

Out of scope here: component *presentation* (no rendering, no "slots"); schema migrations between versions; references across projects or environments; file/asset fields (slice 3 adds a `file` reference kind).

## 2. Domain model

### 2.1 Schema documents

- Key: `_schemas/<name>`, exactly one segment after the folder; `<name>` follows the key-segment grammar (`^[a-z0-9][a-z0-9-]*$`). Nested folders under `_schemas/` are refused (422 `key`).
- `type: json`. Content is a JSON Schema 2020-12 **object** (`type: object` at the root is required; a schema whose root is not an object is refused — a document body is always an object).
- Locale: schemas are locale-less. They exist only in the project's default locale; a save in any other locale is refused (422 `locale`: "A schema exists only in the default locale.").
- Versioned, published, diffed, synced and cached exactly like any document. The **current** version is what drafts validate against; the **published** version is what publishing and delivery use (§3.2).
- The folder `_schemas/` is reserved the way `_index` is: never served by delivery `content` (404), never listed by delivery `list`, always visible on the management API and in the dashboard tree. `_schemas/_index` is allowed (title/order for the folder) but `defaultSchema` there is ignored.
- Meta-validation on save: the content must validate against the 2020-12 meta-schema (ajv `validateSchema`), must not use `$ref` to anything but `#/…` (in-schema) or a bare schema name (`"$ref": "faq-item"` → the environment's `_schemas/faq-item`), must be ≤ 64 KB serialised, must not set `$id` below the root (422 `content.<path>.$id`: "Do not set $id inside a schema; Quillet names schemas by their key." — a schema is addressed by its key, and an inner `$id` would take a type name from another schema in the generated file; a root `$id` is ignored), and every `pattern` must compile with `unicodeRegExp` and be ≤ 256 characters. A schema whose `$ref` names a schema that does not exist is accepted on save (it may arrive in the same push) and refused on **publish** ("references an unpublished schema").
- The `x-quillet` keyword (an ajv vocabulary registered by the API) is the only extension:

  | Placement | Meaning |
  |---|---|
  | `"x-quillet": { "ref": "<schema name>" }` on an object property | The property holds a reference `{ "$ref": "<key>" }` to a document whose effective schema is `<schema name>`; `"ref": "*"` accepts any JSON document. The property's own `type` must be `object`. |
  | `"x-quillet": { "widget": "textarea" \| "markdown" }` on a string property | Dashboard hint only. |
  | `"x-quillet": { "label": "…", "help": "…" }` on any property | Dashboard hint only (label/help text; falls back to `title`/`description`). |

### 2.2 Document binding

- `documents` gains `schema: string | null` (metadata, beside `title`/`order`/`tags`/`searchable`), settable on `PUT`, on `sync/bulk` writes, and in the dashboard's metadata form; `null` clears it. Only `type: json` documents may carry one (422 `schema` otherwise). The value is a schema *name* (not a key).
- Folder settings gain `defaultSchema: string | null` in `_index` (§4.8 of v1; inherits down the tree like `defaultType`).
- **Effective schema** of a document = `document.schema ?? nearest _index.defaultSchema ?? null`. Computed by the existing `FoldersService.effectiveSettings`; exposed on `DocumentView.effectiveSchema` and `DocumentView.schemaSource: 'document' | 'folder' | null`.
- `documents` gains `refs: string[]` — the distinct `$ref` keys found in the **current** version's content, extracted on every save. Index `(projectId, envId, refs)`. Not user-settable; not in the sync file format.

## 3. Validation

### 3.1 Where and against what

| Operation | Validated against | Failure |
|---|---|---|
| `PUT` / `sync/bulk` write of a JSON document with an effective schema | the schema document's **current** version (so a schema and content can evolve in one push) | 422 `validation_failed`, `fields` keyed `content.<path>` (JSON-pointer segments joined with `.`, array indexes numeric: `content.faq.2.answer`), one message per failing path, at most 50 (`allErrors`) |
| `publish` of a JSON document with an effective schema | the schema's **published** version; if the schema has none: 422 `schema` "Publish the schema `hero` first." | 422 as above, per document in the batch (`documents.N.content.<path>`) |
| `PUT` / `sync/bulk` write of a schema document | the 2020-12 meta-schema + the rules in §2.1 | 422 `content.<path>` |
| `publish` of a schema document | every bare `$ref` it names is published | 422 `content.<path>` |
| Reference targets (§4) | after ajv, per `x-quillet.ref` property | 422 `content.<path>` "No published `hero` at `components/…`." — see §4.2 for which version is checked |

Which schema is in force is read from the **current** folder settings on *every* surface —
management, publishing and delivery alike. `effectiveSchema` is what the dashboard shows beside a
document, what its last save was measured against, and what a publish refuses it for; a surface
reading a different binding would report one nothing else in the system uses. Only the schema
*version* follows the surface (drafts against the draft, publishing against what is live). This is
metadata *about* a document rather than the document, so delivery still serves no draft content;
saving an `_index` raises `FOLDER_SETTINGS_CHANGED`, which retires the environment's cached listings
(§4.4). A publish is one decision, so a batch that publishes a schema and the documents under it
measures those documents against the schema it is about to serve, and a schema whose bare `$ref`
names another schema in the same batch is accepted.

Changing a schema does **not** retro-validate existing documents (no scan on schema save). The dashboard's schema page shows "N documents use this schema" and a "Validate all" action that reports, never mutates (`POST …/schemas/<name>/validate` → `{ results: [{ key, locale, valid, fields }] }`, capped at 500).

### 3.2 Engine

- `ajv` 8 (`strict: true`, `allErrors: true`, `unicodeRegExp: true`, `validateFormats` via `ajv-formats` 3 for `date-time`, `uri`, `email`, `uuid`), draft 2020-12 instance, the `x-quillet` vocabulary added with a keyword schema so unknown shapes are refused by `strict`.
- Compiled validators are cached in-process per `(envId, schemaName, versionId)`; the cache is dropped for an environment when a schema document is saved or published (`SCHEMA_CHANGED` event, alongside `PUBLISH_CHANGED`). Cross-schema `$ref` resolution loads the referenced schema's matching version (current for drafts, published for publish) into the same ajv instance.
- Error messages are humanised from ajv's `keyword`/`params` (e.g. `required` → "Missing `label`."; `enum` → "Use one of: a, b."; `type` → "Must be a number."; `minLength` → "Use at least 3 characters."; `pattern` → "Does not match the expected format."; `additionalProperties` → "Unknown field `x`."). The raw ajv error is not exposed.

## 4. References

### 4.1 Shape and extraction

- A reference is exactly `{ "$ref": "<key>" }` — no other keys. The target key follows the requesting document's locale rules at read time; there is no per-reference locale.
- On every save the API walks the content once, collecting every object that is a reference into `refs[]` (distinct, sorted). A `$ref` to `_index`, to `_schemas/…`, or to the document's own key is refused (422 `content.<path>`).
- Only properties marked `x-quillet.ref` are *validated* as references; a `{ "$ref": … }` anywhere else is still extracted into `refs[]` (so delivery inlines it and deletion is guarded) but its target is not checked — that is the schema-less case and stays permissive.

### 4.2 Target checks (for `x-quillet.ref` properties)

- On save: the target document must exist (not deleted) in the same environment, be `type: json`, and have effective schema equal to the named one (`"*"` skips the schema check). Locale is not checked (fallback covers it).
- On publish: the target must additionally have a published version.

### 4.3 Deletion and rename

- `DELETE`, `sync/bulk` deletions and `publish`-time checks refuse removing a document that some **live** document in the same environment references: 409 `{ error: 'in_use', message, usedBy: [{ key, locale }] }` (first 50, sorted by key). The dashboard's rename is a PUT + DELETE, so it shows "Used by N documents" and disables rename/delete while `usedBy` is non-empty; `sync/bulk` reports the refusal for the whole batch (nothing applied), listing the entries, consistent with `base_mismatch`.
- `GET /api/v1/projects/:p/envs/:e/references/{key}?locale=` → `{ usedBy: [{ key, locale, path }] }` (path = the JSON path of the reference in the referrer's current version; capped 200). Session or cli key with `content:read`.

### 4.4 Delivery

- `GET /d/v1/…/content/{key}?locale=&at=&refs=<depth>`: after locale fallback, every reference object in the resolved content is replaced by the target's resolved content (published version live at the same `at`, same locale-fallback rules), recursively, to a depth (default 3, max 5, `refs=0` returns references as-is). A missing/unpublished target becomes `null`. A cycle is cut by the depth limit.
- `_meta.refs`: `[{ path, key, resolvedLocale, version } | { path, key, missing: true }]` for every reference reached within the depth (paths from the root document).
- ETag/cache: the resolved page is cached as today under its own key; a publish/unpublish/delete of key K also invalidates the content cache of every document in the environment whose `refs` include K (all locales) — an indexed query on `(projectId, envId, refs)` — and any document that references *those* (one more hop, then the generation counter covers lists). The `_meta.contentHash` (and so the ETag) is computed over the inlined body, so a changed component changes the page's ETag.
- `list` is unchanged (items carry no bodies); items gain `schema: string | null` — the **current** effective schema, per §3.1, so every surface names one binding. Saving a folder's `_index` (dashboard `PUT` or `sync/bulk`, any locale) raises `FOLDER_SETTINGS_CHANGED { projectId, envId, path }`; the invalidation listener bumps the environment's listing generation, so a changed `defaultSchema` is reflected by the next listing rather than sitting behind a cached one. A *deleted* `_index` needs no event of its own — it already raises `PUBLISH_CHANGED`.

## 5. Types

- `GET /api/v1/projects/:p/envs/:e/types?draft=1` → `text/plain; charset=utf-8`, a `.d.ts` generated by `json-schema-to-typescript` 16 from every schema in the environment (published versions; `draft=1` uses current versions; drafts only for session/cli-key callers with `content:read` — same auth as the rest of the management API). `ETag` = hash over `(name, versionId)` pairs; `If-None-Match` → 304.
- Output shape:
  ```ts
  /** Generated by Quillet from project `acme`, environment `main`. Do not edit. */
  export type Ref<T> = { $ref: string } | T
  export interface Hero { title: string; cta?: Ref<Cta> }
  export interface Cta { label: string; href: string }
  export interface Schemas { hero: Hero; cta: Cta }
  ```
  Names are PascalCase of the schema name; a collision after casing is refused at schema save (422 `key`: "`faq-item` and `faqItem` would generate the same type name."). `x-quillet.ref` properties are typed `Ref<Target>` (`Ref<unknown>` for `"*"`).
- The dashboard's Schemas page has a "Download types" button (published) and the CLI's `quillet types` writes the same output to a file (CLI plan).

## 6. Dashboard

- **Schemas page** (`/p/:project/schemas`): the `_schemas/` folder as a table — name, draft/published version, documents using it (count), "Validate all", "Download types", "New schema" (a JSON editor pre-filled with a minimal object schema, meta-validated live with ajv in the browser). Opening a schema uses the normal document editor (JSON) with meta-validation markers.
- **Metadata form** for JSON documents gains a *Schema* select: "Inherited: hero (from landing/)" / none / any `_schemas/*` name; changing it re-validates the draft.
- **Form view** for a document whose effective schema is *simple*: root object whose properties are string (with `enum` → select, `x-quillet.widget` → textarea/markdown), number/integer, boolean, arrays of those (chip/list editor), objects of those one level deep, and `x-quillet.ref` properties (a picker: searchable list of documents with the target effective schema, showing title/key; "Clear"). Anything else (arrays of objects, `oneOf`, deeper nesting, `additionalProperties` objects) makes the schema *not simple*: the form view is unavailable and the JSON view shows why in one sentence. A segmented control switches Form/JSON; both views share the draft; 422 `content.*` errors attach to the matching field in the form and become markers in the JSON view; client-side ajv gives instant markers, the server stays authoritative.
- **Used by** panel on the document page (from the references endpoint); rename/delete disabled with the reason while non-empty.
- Tree: `_schemas/` renders with a schema icon; `_index` editor gains the `defaultSchema` field.

## 7. Security

- Schemas are content: same authz as documents (folder `syncSource` applies; a CLI key needs `content:write`). Nothing new is exposed on delivery except inlined *published* content the caller could already read.
- Untrusted schemas compile to code in ajv: bounded by the meta-validation rules (size, pattern length, `unicodeRegExp`, no remote `$ref`), `strict` mode, and the per-version compile cache; a compile failure is a 422 on the schema, never a 500 on the referrer.
- Reference inlining is bounded by depth and reports `_meta.refs`; a page cannot pull unpublished content through a reference.

## 8. Testing

- API: schema CRUD through documents (reserved folder rules, locale rule, meta-validation, `$ref` name rule, pattern guard); binding (`schema` field, `defaultSchema` inheritance, `effectiveSchema` in views); validation on save with dotted paths and humanised messages; publish against the published schema; `refs[]` extraction; target checks; `in_use` refusal on DELETE/bulk/rename; references endpoint; delivery inlining with depth, `refs=0`, missing targets, cycles, `_meta.refs`, cache invalidation through a reference; types endpoint golden file + ETag; `validate` action.
- Dashboard: unit (schema select, form generation per property kind, "not simple" fallback, picker, error placement in both views, used-by) and Playwright (schemas page four states, form/JSON toggle, a reference picked and inlined via delivery in the flow test).
- OpenAPI regenerated and drift-tested as today.

## 9. Success criteria

1. `_schemas/hero` created in the dashboard and pushed from a repo behave identically.
2. Saving a `landing/*` document (folder default `hero`) with a missing required field answers 422 `content.title` and the dashboard shows the message under that field in both views.
3. A page referencing `components/heroes/spring-sale` delivers with the hero inlined; publishing a new hero version changes the page's ETag and body on the next read.
4. Deleting the hero while referenced is refused with the referrers listed, in the dashboard and through `sync/bulk`.
5. `GET …/types` returns a `.d.ts` that type-checks with `tsc --noEmit` and names every schema.
6. A simple schema renders as a form; a complex one falls back to JSON with the reason shown.
