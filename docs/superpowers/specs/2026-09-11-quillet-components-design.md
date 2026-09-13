# Quillet — Components & Schemas (slice 2) design

Status: approved in conversation on 2026-09-11 (every decision below was the recommended option; the user asked for recommended options to be taken during development). Extends `2026-09-09-quillet-cms-design.md` (the v1 spec); where this document is silent, v1 applies.

The **server half is built** — `plans/2026-09-11-quillet-components-api.md`, criteria 1–5 of §9 — and this document has been kept level with it: where the implementation settled a question this design had left open or had answered differently, the paragraph says what the code does. `plans/2026-09-11-quillet-components-dashboard.md` (§6, criterion 6) has now run as well, so §6 describes what the dashboard does rather than what it should do. The README's "Schemas and references" section is the whole server half as one transcript.

## 1. What this adds

A **schema** is a JSON Schema (draft 2020-12) stored as a document in the reserved folder `_schemas/`. A JSON document may declare a schema — directly or by inheriting a folder default — and is validated against it on save and on publish. A document may **reference** another document with `{ "$ref": "<key>" }`; the schema says which schema the target must have; the delivery API inlines the target's resolved content. **TypeScript types** for every published schema come from one server-side generator. The dashboard renders a form for simple schemas (JSON editor always available), offers a reference picker, and shows where a component is used. The CLI plan later adds `quillet types` (a download of the types endpoint); `_index.defaultSchema` is already pushable as a file, so schema binding needs no new CLI machinery.

Out of scope here: component *presentation* (no rendering, no "slots"); schema migrations between versions; references across projects or environments; file/asset fields (slice 3 adds a `file` reference kind).

## 2. Domain model

### 2.1 Schema documents

- Key: `_schemas/<name>`, exactly one segment after the folder; `<name>` follows the key-segment grammar (`^[a-z0-9][a-z0-9-]*$`). Nested folders under `_schemas/` are refused (422 `key`: "A schema lives directly under \_schemas/, one segment deep.").
- Two names are reserved: **`ref`** and **`schemas`** (422 `key`: `"ref" is reserved for the generated types.`). The generated module declares a `Ref<T>` and a `Schemas` map of its own (§5), and a schema of either name would emit an identifier that shadows one of them — a build error in the consumer's project, which this API would never see. Refused where the author is still looking at the form instead.
- `type: json`. Content is a JSON Schema 2020-12 **object** (`type: object` at the root is required; a schema whose root is not an object is refused — a document body is always an object).
- Locale: schemas are locale-less. They exist only in the project's default locale; a save in any other locale is refused (422 `locale`: "A schema exists only in the default locale.").
- Versioned, published, diffed, synced and cached exactly like any document. The **current** version is what drafts validate against; the **published** version is what publishing and delivery use (§3.2).
- The folder `_schemas/` is reserved the way `_index` is: never served by delivery `content` (404), never listed by delivery `list`, always visible on the management API and in the dashboard tree. `_schemas/_index` is allowed (title/order for the folder) but `defaultSchema` there is ignored.
- Meta-validation on save: the content must validate against the 2020-12 meta-schema (ajv `validateSchema`), must not use `$ref` to anything but `#/…` (in-schema) or a bare schema name (`"$ref": "faq-item"` → the environment's `_schemas/faq-item`), must be ≤ 64 KB serialised, must declare either no `$schema` at all or exactly `https://json-schema.org/draft/2020-12/schema` (422 `content.$schema`: "Use JSON Schema 2020-12: leave $schema out or set it to https://json-schema.org/draft/2020-12/schema." — checked before ajv, which *throws* rather than reports on a dialect it cannot resolve), must not set `$id` anywhere, the root included (422 `content.<path>.$id`, and `content.$id` for the root: "Do not set $id; Quillet names schemas by their key." — a schema is addressed by its key; an inner `$id` would take a type name from another schema in the generated file, and a root one takes that schema's place in the ajv registry, so the compile that breaks is a *different* schema's and the 422 lands on the innocent one), and every `pattern` must compile with `unicodeRegExp`, be ≤ 256 characters and pass the backtracking linter below. Any `$id` already stored is stripped before a compile as well, so a body saved before this rule cannot brick its neighbours. A schema whose `$ref` names a schema that does not exist is accepted on save (it may arrive in the same push) and refused on **publish**, on the `$ref`'s own path (422 `documents.N.content.<path>`: `Publish the schema "cta" first.`) — unless that schema is in the same batch, which is one decision and publishes together.
- The `x-quillet` keyword (an ajv vocabulary registered by the API) is the only extension:

  | Placement | Meaning |
  |---|---|
  | `"x-quillet": { "ref": "<schema name>" }` on an object property | The property holds a reference `{ "$ref": "<key>" }` to a document whose effective schema is `<schema name>`; `"ref": "*"` accepts any JSON document. The property's own `type` must be `object`. |
  | `"x-quillet": { "widget": "textarea" \| "markdown" }` on a string property | Dashboard hint only. |
  | `"x-quillet": { "label": "…", "help": "…" }` on any property | Dashboard hint only (label/help text; falls back to `title`/`description`). |

### 2.2 Document binding

- `documents` gains `schema: string | null` (metadata, beside `title`/`order`/`tags`/`searchable`), settable on `PUT`, on `sync/bulk` writes, and in the dashboard's metadata form; `null` clears it. Only `type: json` documents may carry one (422 `schema` otherwise). The value is a schema *name* (not a key).
- Folder settings gain `defaultSchema: string | null` in `_index` (§4.8 of v1; inherits down the tree like `defaultType`).
- **Effective schema** of a document = `document.schema ?? the key's default-locale row's schema ?? nearest _index.defaultSchema ?? null`, with `_singletons/<name>` bound to `<name>` ahead of all three (component builder §6.6, §11). Computed by `documents/views.ts effectiveSchemaOf` from the document, the `defaultSchema` that `FoldersService.effectiveSettingsFor` resolves, the key's default-locale binding and the environment's singleton names; exposed on `DocumentView.effectiveSchema` and `DocumentView.schemaSource: 'document' | 'key' | 'folder' | 'singleton' | null`.
- A folder's own `_index` never carries an effective schema, and neither does a schema document: `effectiveSettingsFor` nulls `defaultSchema` for both kinds of key. An `_index` *is* the settings that carry the default and a schema *is* the schema, so neither may inherit the default and report it as a binding of its own — while every other folder setting still inherits, an `_index` being inside the folder it configures. The `_index` editor must therefore not offer a folder its own default as "inherited".
- `documents` gains `refs: string[]` — the distinct `$ref` keys found in the **current** version's content, extracted on every save. Index `(projectId, envId, refs)`. Not user-settable; not in the sync file format.

## 3. Validation

### 3.1 Where and against what

| Operation | Validated against | Failure |
|---|---|---|
| `PUT` / `sync/bulk` write of a JSON document with an effective schema | the schema document's **current** version (so a schema and content can evolve in one push); for a locale other than the project's default, the body validated is this locale's merged over the default locale's **current** version, because that is what §4.9 serves | 422 `validation_failed`, `fields` keyed `content.<path>` (JSON-pointer segments joined with `.`, array indexes numeric: `content.faq.2.answer`), one message per failing path, at most 50 (`allErrors`) |
| `publish` of a JSON document with an effective schema | the schema's **published** version, and for a locale other than the project's default the body validated is this locale's merged over the default locale's **published** version, because that is what §4.9 serves; if the schema has none: 422 `documents.N.schema` `Publish the schema "hero" first.`; if it has one ajv will not build: `The schema "hero" does not compile; fix it first.` | 422 as above, per document in the batch (`documents.N.content.<path>`) |
| `PUT` / `sync/bulk` write of a schema document | the 2020-12 meta-schema + the rules in §2.1 | 422 `content.<path>` |
| `publish` of a schema document | every bare `$ref` it names is published | 422 `content.<path>` |
| Reference targets (§4) | after ajv, per `x-quillet.ref` property | 422 `content.<path>` — one message per way the target can be wrong: `No document at "components/hero".`, `"components/hero" is not a "hero" document.`, `"components/hero" is not a json document.` (for `"*"`), and on a publish `Publish "components/hero" first.` See §4.2 for which version is checked |
| Every string in a body about to be handed to ajv | a 64 KB per-string budget, checked **before** the validator runs | 422 `content.<path>` "Use at most 65536 characters.", every oversized path at once — see §7 |

Which schema is in force is read from the **current** folder settings on *every* surface —
management, publishing and delivery alike. `effectiveSchema` is what the dashboard shows beside a
document, what its last save was measured against, and what a publish refuses it for; a surface
reading a different binding would report one nothing else in the system uses. Only the schema
*version* follows the surface (drafts against the draft, publishing against what is live). This is
metadata *about* a document rather than the document, so delivery still serves no draft content;
saving an `_index` raises `FOLDER_SETTINGS_CHANGED`, which retires the environment's cached listings
(§4.4). A push is one decision too: `sync/bulk` applies its `_index` entries first and then resolves
the bindings of everything else **inside the transaction**, so `landing/_index` setting
`defaultSchema: "hero"` and `landing/a` arriving together measure `landing/a` against the default
that same push established — and a push that *removes* a default is not refused by the schema it has
just taken away. The folder *policy* (`syncSource`) is still settled for the whole set before the
transaction opens, so a batch the actor may not apply changes nothing at all. A publish is one decision, so a batch that publishes a schema and the documents under it
measures those documents against the schema it is about to serve, and a schema whose bare `$ref`
names another schema in the same batch is accepted. A translation is validated against its
resolved body for the same reason the binding is read from the current folder settings on every
surface — the thing the schema describes is the thing a reader receives. `sync/bulk` therefore
applies its default-locale entries before the locales that fall back to them, the same hoist
`_index` gets: a push carrying `landing/hero` in `en` and `de` measures `de` against the `en` this
push is establishing, whichever order the entries arrived in. A failure at a path the requested
locale does not supply — an inherited field, or one `required` names that is in neither body —
is reported under the same `content.<path>` key worded `Inherited from <defaultLocale>: <message>`,
because the input the author is looking at does not hold it and the fix is in another locale.

Changing a schema does **not** retro-validate existing documents (no scan on schema save). The dashboard's schema page shows "N documents use this schema" and a "Validate all" action that reports, never mutates (`POST …/schemas/<name>/validate` → `{ results: [{ key, locale, valid, fields }] }`, capped at 500; each locale reported against its resolved body, in the mode asked for).

### 3.2 Engine

- `ajv` 8 (`strict: true`, `allErrors: true`, `unicodeRegExp: true`, `validateFormats` via `ajv-formats` 3 for `date-time`, `uri`, `email`, `uuid`), draft 2020-12 instance, the `x-quillet` vocabulary added with a keyword schema so unknown shapes are refused by `strict`.
- Compiled validators are cached in-process per `(envId, schemaName, versionId)`; the cache is dropped for an environment when a schema document is saved, published or deleted (`SCHEMA_CHANGED`, raised **after** the commit, alongside `PUBLISH_CHANGED`). Because the event is in-process and the API runs on more than one replica, an entry also expires by age after five minutes and carries the environment's invalidation generation, so a compile still in flight when the event arrives cannot store a stale entry behind it. Cross-schema `$ref` resolution loads the referenced schema's matching version (current for drafts, published for publish) into the same ajv instance.
- Two read-only actions share one bounded scan of the environment, because a folder-inherited binding lives in an `_index` body and cannot be expressed as a query: `POST …/schemas/{name}/validate` reports at most **500** documents, and both it and `GET …/schemas` find them by resolving the folder settings of the first **2000** json keys in key order. An environment larger than that is reported — and counted — in part rather than in full; the route descriptions say so.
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

- `DELETE`, `sync/bulk` deletions and `publish`-time checks refuse removing a document that some **live** document in the same environment references: 409 `{ error: 'in_use', message, usedBy: [{ key, locale }] }` (first 50, sorted by key). The dashboard's rename is a PUT + DELETE, so it shows "Used by N documents" and disables rename/delete while `usedBy` is non-empty; `sync/bulk` reports the refusal for the whole batch (nothing applied), listing the entries, consistent with `base_mismatch`. The guard reads `refs[]`, so it is a guard and not an invariant: two pushes landing at once — one adding a reference to X, one deleting X — can each pass their own check and leave a reference to a document that is gone, which delivery answers with `null` and `_meta.refs` reports as `missing` (a known bound, not corruption; the fix would be a lock across the pair, which is more than the failure is worth).
- `GET /api/v1/projects/:p/envs/:e/references/*key?locale=` → `{ usedBy: [{ key, locale, path }] }` (path = the JSON path of the reference in the referrer's current version; capped 200). Session or cli key with `content:read`. The segment leads for the reason v1 §5.1 gives: a `/references` *suffix* after a wildcard key would be ambiguous with the legal key `docs/references`.

### 4.4 Delivery

- `GET /d/v1/…/content/{key}?locale=&at=&refs=<depth>`: after locale fallback, every reference object in the resolved content is replaced by the target's resolved content (published version live at the same `at`, same locale-fallback rules), recursively, to a depth (default 3, max 5, `refs=0` returns references as-is). A missing/unpublished target becomes `null`. A cycle is cut by the depth limit.
- `_meta.refs`: `[{ path, key, resolvedLocale, version } | { path, key, missing: true }]` for every reference reached within the depth, in the order a walk of the body meets it. Paths are relative to the **root** document — a reference inside an inlined document is re-based onto the path that reached it (`hero.cta`) — so every entry addresses the body the caller is holding. A reference the depth limit stopped at is *not* reported: nothing was decided about it, and its `{ $ref }` object is still in the body.
- One answer inlines at most **200** references in total (`MAX_INLINED_REFS`), across every level together: the depth bounds how deep a resolution goes and says nothing about how wide it is, and a page with a thousand slots is a fan-out one read should not pay for. A read that exhausts the budget leaves every reference past that point as written and out of `_meta.refs` — what *was* inlined is still listed — and sets `_meta.refsTruncated: true` on the root answer, because a nested document's `_meta` is thrown away. Half a page served silently is the failure this exists to prevent. Within one request the same `(key, locale, depth)` is resolved once and shared by every slot that points at it, so a component reused across a page costs one read rather than one per slot.
- ETag/cache: the resolved page is cached as today under its own key; a publish/unpublish/delete of key K also invalidates the content cache of every document in the environment whose `refs` include K (all locales) — an indexed query on `(projectId, envId, refs)` — and any document that references *those*. Two hops and no further: following the whole closure would put a walk of the environment on the hot path of every publish, and a deeper chain falls back to its TTL. The entries are *named* rather than scanned for — one per referrer per project locale per inline depth, deleted in chunked `UNLINK`s — because a `SCAN` walks a keyspace this cache shares with every live session. The `_meta.contentHash` (and so the ETag) is computed over the inlined body, so a changed component changes the page's ETag. Known bound: `refs[]` follows the *current* version, so a draft that removes a reference makes the still-published page unreachable from the component until its TTL (v1 §6).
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
  Names are PascalCase of the schema name; a collision after casing is refused at schema save (422 `key`: `"faqitem" and "faq-item" would generate the same type name FaqItem.` — the name being saved comes first and the type name is the one the *existing* schema generates — compared case-insensitively, because two identifiers that differ only in case are one name to a reader and one file on a case-insensitive filesystem). `ref` and `schemas` are refused outright (§2.1): they are the file's own two names. Every name *below* a schema's root — a `$defs` entry, an author's `title`, an `$id` — is rewritten under the owning schema's name (`page`'s `thing` becomes `PageThing`) or inlined, so no subschema can take an identifier the `Schemas` map has already bound. `x-quillet.ref` properties are typed `Ref<Target>` (`Ref<unknown>` for `"*"`). A schema the generator will not take answers the `types` request with a 422 keyed by that schema's **name** (`This schema cannot be turned into a type: …`), never a 500 — the reader is the schema's author, and the route names who to go and fix.
- The dashboard's Schemas page has a "Download types" button (published) and the CLI's `quillet types` writes the same output to a file (CLI plan).

## 6. Dashboard

- **Schemas page** (`/p/:project/schemas`): the `_schemas/` folder as a table — name, the draft's version, the published one or "Not published", and the number of documents the schema is in force for — with "Validate all" (a sheet, one row per document and locale, each a link into the editor), "Download types" (published or draft) and "New schema": a dialog holding a JSON editor pre-filled with a minimal object schema, meta-validated live in the browser, with markers in the editor and a list of problems. Meta-validated against a *rewritten* 2020-12 meta-schema: the vendored documents reach their subschemas through `$dynamicRef`, which the validator does not implement, and a root-only check would accept `{"properties": {"a": {"type": "strng"}}}`. Problems are listed as `path — message`, the same shape the editor uses, and "Create schema" is unavailable while there are any. Opening a schema uses the normal document editor, because a schema is a document.
- **Metadata form** for a json document that is neither an `_index` nor a schema gains a *Schema* select. Its first option is the inherit one and reads "Inherited from folder: hero" where one is in force that way, "Inherit from folder" for a document bound to its own, and "None" where neither applies — no folder path in any of the three, because the API reports *which* schema is in force and not which ancestor supplied it. An `_index` has no select at all: `defaultSchema` is a key in its own JSON body, and the editor says so in one line above the text. Nor does a `_schemas/` document, which is the rule rather than something a rule describes.
- **Form view** for a document whose effective schema is *simple* — the exact rule is the plan's Global Constraints, and it is implemented once in `lib/schema-form/simple-schema.ts`: string (with `enum` → select, `x-quillet.widget` → textarea/markdown), number/integer, boolean, arrays of those (a chip editor, reorderable from the keyboard), objects of those one level deep, and `x-quillet.ref` properties (the picker in the next bullet). Anything else makes the schema *not simple*: the Form tab is `aria-disabled` rather than `disabled` — so it can still be reached and still explains itself — carries the reason as its `aria-description`, and the same sentence is drawn beside the toggle ("Arrays of objects are not editable as a form yet."). The toggle is a `role="tablist"` over two panels; the choice is remembered per project, environment and key in `localStorage`, every read and write guarded, so a browser with site data blocked opens the editor anyway. Both views are views of one draft: what is typed in either is in the other. While the text is not JSON at all the reason is "Fix the JSON first." and the JSON view is forced, because the form has nothing to draw from. Client-side problems are advisory — Save stays enabled, the server is authoritative — and the API's 422 replaces the browser's opinion path by path: in the form under the field it is about (`aria-invalid`, `aria-describedby`), in the JSON view as CodeMirror markers plus a list of `path — message` rows that put the cursor on the field they name.
- **Reference picker** for an `x-quillet.ref` property: a searchable `combobox` (`aria-autocomplete="list"`, manual selection — nothing is active until somebody arrows to it, so Enter in a box that was merely tabbed into belongs to the form) over the environment's own listing, filtered client-side to what a reference can actually resolve — json documents bound to the named schema, any json document where the target is `*`, never an `_index`, never a `_schemas/` body, and never the document being edited, which would inline itself until delivery ran out of depth. One row per document rather than per locale, showing the title over the key in mono and taking the title from the default locale where there is one. A Clear beside it takes the property off the document entirely. The popup says what it has instead of options — "Loading documents…", "Could not load documents.", "No documents match." — in one polite live region, and a saved key that is no longer a candidate keeps its place in the box with a hint under it ("This document was not found or does not use the hero schema.") rather than being silently cleared.
- **Used by** panel on the document page (from the references endpoint), in all four states: one row per referring document, in every locale, with the paths it points from underneath and a cap of 50 places. Rename and delete are taken away while it is not empty — `aria-disabled` with "Used by N documents" as the reason, and the dialog's own notice naming them — which is a courtesy said early rather than the rule: the API's 409 at the moment of the write is what actually refuses, so a count still loading, or one that failed to load, leaves both actions exactly where they were.
- Tree: a `_schemas/` document draws with a braces icon labelled "Schema"; the `_index` editor carries `defaultSchema` in the body with the hint above it rather than a field of its own.

## 7. Security

The pattern linter refuses the *common* exponential shapes (nested quantifiers, alternation inside a repeated group, backreferences); it is a heuristic, not a proof — a pattern such as `^(a[b]*b*)+$` still passes and backtracks exponentially. Matching is therefore bounded by the string budget and the linter together, not by either alone; a linear-time engine (RE2) or a worker with a deadline is the follow-up if a real workload needs a guarantee.

- Schemas are content: same authz as documents (folder `syncSource` applies; a CLI key needs `content:write`). Nothing new is exposed on delivery except inlined *published* content the caller could already read.
- Untrusted schemas compile to code in ajv: bounded by the meta-validation rules (size, pattern length, `unicodeRegExp`, no remote `$ref`), `strict` mode, and the per-version compile cache. A schema ajv will not build is a 422 on the schema itself (`This schema does not compile: …`, ajv's own words, shown only to its author); a document bound to it is told `The schema "hero" does not compile; fix it first.` on `schema` rather than handed a 500.
- Node cannot time a regular expression out, so a catastrophically backtracking `pattern` takes the shared event loop with it — every tenant on the pod, not only the project whose schema it is. The gate therefore refuses the *shape*: alongside the 256-character length and the `unicodeRegExp` build, a `pattern` (and every `patternProperties` key) is refused with 422 `content.<path>.pattern`: "This pattern could take exponential time to match; simplify it." when it applies a repetition to something that can match the same text more than one way — `(a+)+`, `(a*)*`, `(.*)*`, `(a|aa)+` — or when it uses a backreference. The one nesting let through is a group whose every repetition must start with a fixed single character (`( [A-Z][a-z]*)*`), where two repetitions can never claim the same characters. Conservative in both directions and deliberately not a reachability analysis: the author holding the pattern is the only person who can make this cheap.
- A body may nest containers at most **64 levels** deep, counted from its own root (422 `content`: "Nest at most 64 levels."), refused in `prepareWrite` and so before any walk, on a `PUT` and on every `sync/bulk` entry alike. Every pass over a body recurses — the reference reader, the string budget, the schema walk, the canonical hash — and `JSON.parse` will build five thousand levels out of ten kilobytes, far under the body limit; the honest answer to that is a 422 rather than whichever walk met the `RangeError` first.
- Separately, every string in a body is capped at **64 KB** before the validator is handed it, alongside the `JSON_BODY_LIMIT` that caps how much arrives at all. That is a bound on input size — it caps the polynomial work a well-behaved `pattern` does on a large field and keeps a 10 MB body away from a regular expression entirely — not on matching time, which the shape rule above is for.
- Reference inlining is bounded by depth *and* by a 200-reference budget per answer, and reports `_meta.refs` (and `_meta.refsTruncated`); a page cannot pull unpublished content, a draft, or a reserved document through a reference.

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
