# Quillet — Data lakes design

Status: drafted 2026-11-27 from the Notion ticket "Data lake" and the choices the user made in the design conversation. Extends `2026-09-09-quillet-cms-design.md` (documents, versions, publish, §4.9 locale fallback, the delivery cache) and `2026-09-14-quillet-components-in-content-design.md` (`{ "$ref" }`, `refs[]`, the references route, `in_use`). Repositories touched: `quillet-cms` (API and dashboard), `quillet-js` (the SDK) and `quillet-cli` (its key grammar only, §10.1).

Lines marked **(decided)** are the user's. Lines marked **(call)** are the author's and can be overruled without disturbing the rest.

## 1. Intent

Translations in an application are small and scattered: a "Done" button label, one sentence per error. In Quillet each of those is its own document — a **copy** — translated, versioned and published on its own, and requested on its own. An application that needs forty of them makes forty requests, and the knowledge of *which* forty lives in the application's code.

A **data lake** is a named set of copies that is loaded as one file. An editor creates a lake, puts copies into it under field names, and a site loads the whole lake for one locale in one request:

```ts
const errors = await q.lake('checkout-errors', { locale: 'uk-UA' })
errors.fields.done          // "Готово"
errors.fields.cardDeclined  // "Картку відхилено"
```

The same copy can sit in several lakes — the "Done" label is written and translated once and reused everywhere — and stays requestable on its own exactly as it is today.

## 2. Goals, non-goals, anti-goals

### Goals

1. A data lake is a thing of its own in the dashboard: created, named, listed, edited, published, deleted. **(decided)**
2. A lake's fields are named in the lake; each field points at one copy. The delivered file is keyed by those names, not by where the copies live. **(decided)**
3. One copy may be a field of many lakes, under a different name in each, and is still served alone by `content/<key>`. **(decided)**
4. The delivery API serves a published lake, resolved into one locale, in one request, cached and conditional like every other delivery answer.
5. The SDK loads a lake with one call and can be typed from generated types. **(decided: loadable from the SDK)**
6. An editor can see, per lake and per locale, which fields are translated, which fall back to the default locale and which have nothing published.
7. From a copy, an editor can see which lakes use it and add it to one.

### Non-goals (this slice)

- Nested groups inside a lake (`errors.card.declined`). A lake is one flat map of field names.
- A lake as a field of another lake.
- A field that points at part of a copy (one property of a `json` copy). A field is the whole copy.
- Following a copy's *own* `{ "$ref" }`s when it is read through a lake (§6.3).
- `?preview=` and `?at=` on the lake route. A lake's draft cannot be previewed on a site in this slice.
- Loading by folder or by tag (the unbuilt `bundle` route of the SavingStat integration ticket). Nothing here prevents it later.
- CLI commands for lakes, a Python client, MCP tools dedicated to lakes, and a documentation-site page. Lakes are documents, so the generic document tools reach them; nothing lake-shaped is added there. The one CLI change is the key grammar of §10.1, without which a pull breaks.
- Telling a webhook receiver which lakes a published copy changed. The envelope keeps naming the published keys only (§9 gives a site the tag to revalidate instead).
- Translation review status for the lake itself. A lake holds no text.

### Anti-goals — what would make this a failure even if it works

- **A lake that serves a draft.** Only published copies and the published version of the lake are ever delivered.
- **A lake that stores text.** A lake holds pointers and names and nothing else. The moment a value can be typed into a lake there are two places a translation lives and they will disagree.
- **A copy change that needs the lake republished.** Publishing a copy must reach every published lake that holds it, with no action on the lake. This is a promise about the origin: caches in front of it hold a lake for as long as the same `Cache-Control` lets them hold a document today.
- **A lake read that costs a query per field.** The whole point is one request; the origin must answer it from a bounded number of queries regardless of field count.
- **A second publishing model.** Lakes go live the way documents do — on an explicit publish — and travel between environments, into backups and through webhooks the way documents do.

## 3. Approaches considered

**A. A lake is a document built on references — chosen. (decided)**
A lake is the document `_lakes/<name>` whose body is a map of field names to `{ "$ref": "<copy key>" }`. Versions, publish, `refs[]`/`publishedRefs[]`, the references route ("Used by"), the `in_use` refusal that protects a referenced copy from deletion, cache invalidation by referrer, promotion, import and webhooks already exist for documents and apply unchanged. New work is the reserved folder and its rules, a loader that resolves a whole lake in a bounded number of queries, one coverage route, the dashboard screens and the SDK call.
Trade-off: a lake is structure rather than text, so it needs the rule schemas already have — it exists in the default locale only.

**B. A lake is its own collection with its own API — rejected.**
A `lakes` store with dedicated management routes, delivery route and cache. Cleaner in isolation, but everything A inherits would be rebuilt or left out: versions and publish, promotion, backup and import, delete protection, webhooks. Each is a place lakes could drift from how the rest of Quillet behaves, which is anti-goal five.

**C. Load by tag or folder — rejected.**
No new object and almost no dashboard work, but it gives neither a thing of its own nor field names, both of which the user asked for.

The file a site loads and the SDK call are the same under A and B, which is why the cheaper one wins.

## 4. Concepts

- **Copy** — any ordinary document delivery serves under `content/`: `text`, `md` or `json`, singletons included. Not a folder's `_index`, not a schema, not a lake. The smallest copy is a `text` document: one string per locale.
- **Data lake** — the document `_lakes/<name>`. "Data lakes" in the dashboard, `lake` in routes and the SDK. **(call: the reserved folder is `_lakes`)**
- **Field** — one entry of a lake: a **field name** and the key of the copy it points at.
- **Field name** — `^[A-Za-z_][A-Za-z0-9_]*$`, at most 64 characters, unique within the lake and case-sensitive. A JavaScript identifier, so `lake.fields.cardDeclined` needs no brackets and generated types are plain. **(call)**
- **Lake name** — one key segment under the existing grammar (`checkout-errors`). A lake lives directly under `_lakes/`, one segment deep, as a singleton lives under `_singletons/`.

## 5. The lake document

### 5.1 Shape

```json
{
  "done":         { "$ref": "common/done" },
  "cardDeclined": { "$ref": "errors/card-declined" },
  "expired":      { "$ref": "errors/expired" }
}
```

The body *is* the field map: an object whose every value is a bare reference. Nothing else is stored in it. The lake's display title is the document's own `title`.

Because the values are ordinary references, `refs[]` and `publishedRefs[]` are derived as for any document, and everything keyed on them works without being told about lakes: the references route lists a lake as a referrer of each of its copies (with the field name as the `path`), and deleting a copy is refused with `in_use` while any lake points at it.

That guard reads `refs[]` — the lake's **current** version, published or not (`assertKeysFree`). So a copy becomes undeletable the moment it is added to a lake's draft, not when the lake is published, and is freed by removing the field and saving. This is today's behaviour for every reference and is kept **(call)**; the dashboard says "remove it from these data lakes first". The API has no rename route — the dashboard's rename deletes the old key — so a rename meets the same refusal.

### 5.2 Rules, enforced on every write path

`_lakes` becomes the third reserved root folder, beside `_schemas` and `_singletons`, in the key grammar of the API and of the dashboard (`key.util.ts`, `isFolderPrefix`, the dashboard's `lib/key.ts`).

A write to `_lakes/<name>` is refused with a 422 naming the field unless:

1. the key is exactly one segment below `_lakes/`;
2. `type` is `json`;
3. the locale is the project's default locale — a lake has no translations, as a schema has none;
4. it carries no `schema` of its own (a lake is validated by these rules, not by a component). A folder's `defaultSchema` is **inert** under `_lakes/`, exactly as it is under `_schemas/` and `_singletons/`: `folderDefaultsApplyTo` answers `false` for a lake key, so a root `_index` that names a default cannot stop a lake being saved;
5. the body is an object, with at most `MAX_LAKE_FIELDS` = **1000** entries **(call)**;
6. every property name is a valid field name;
7. every value is a bare reference (`isReference`), and its key parses as a key and is not an `_index`, not under `_schemas/` and not under `_lakes/`.

A reference to a copy that does not exist yet is **allowed**, as it is in any document: a lake and its copies often arrive together. It shows as "missing" in the dashboard (§8) and as `null` on delivery (§6.2). **(call)** The dashboard's picker only offers copies that exist, so this state is reached through the API or the CLI.

These rules apply wherever a document can be stored — the document route, sync, promotion, import — so the builder puts them where `assertSchemaDocument` and `assertSingletonKey` live, not in a lake-only controller. Two paths do not pass through that code and need the rules applied explicitly:

- **Import** stages an archive without `prepareWrite`. A `_lakes/` document in an archive that breaks rules 1–7 is refused **at staging**, with a field error naming it, the way a dangling reference is today **(call: refuse, not warn — the delivery loader depends on the shape)**. This applies to every version in the document's archived history.
- **Promotion** (`promotion/key-shapes.ts`, `promotion.service.ts`) must recognise the third reserved folder and apply the same rules to a lake it writes into the target.

As a second layer, the delivery loader and the fields route never trust the stored shape: an entry that is not a valid field name pointing at a bare reference is treated as a missing field, not as an error.

### 5.3 Where a lake is *not*

A lake is excluded everywhere a schema is excluded because it is not content:

- delivery `content/_lakes/…` answers 404 (there is one way to read a lake, §6); delivery `list` never shows `_lakes/`;
- the search index never indexes it;
- the translation status, review and work-queue reads leave it out — "untranslated" is not a state a lake can be in;
- the dashboard's content tree and content index do not list it; it has its own screen (§8).

### 5.4 Lifecycle

- **Saving** a lake writes a new version of `_lakes/<name>`, with the same `If-Match` conflict rule as any document. Nothing changes for readers.
- **Publishing** a lake makes its field map live. Publishing is allowed while some fields point at unpublished or missing copies; those fields are delivered as `null` and the dashboard says so before the publish is confirmed (§8.2). **(call: warn, not refuse — it is what a reference does everywhere else)**
- **Publishing or unpublishing a copy** changes that field in every published lake holding it, immediately, with no action on the lake.
- **Deleting** a lake is the document delete; the copies are untouched, and become deletable again if no other lake or document points at them.
- Permissions are the document ones: whoever may write, publish or delete documents may do so for lakes. No new role or scope.

## 6. Delivery

### 6.1 Route

`GET /d/v1/:project/:env/lake/:name?locale=`

Same controller, guards, rate limits, `Vary`, weak `ETag`, `If-None-Match`/304 and `Cache-Control` as `content/*key`. `locale` defaults to the project's default and must be one of the project's locales. `preview` and `at` are refused with a 422, as on `search`. An unknown name, or a lake with no published version, is a 404.

### 6.2 Answer

```json
{
  "name": "checkout-errors",
  "locale": "uk-UA",
  "fields": {
    "done": "Готово",
    "cardDeclined": "Card declined",
    "expired": null
  },
  "_meta": {
    "version": 7,
    "publishedAt": "2026-11-27T10:00:00.000Z",
    "contentHash": "…",
    "fields": {
      "done":         { "key": "common/done",          "locale": "uk-UA", "version": 3, "fallbacks": [] },
      "cardDeclined": { "key": "errors/card-declined", "locale": "en-US", "version": 1, "fallbacks": ["$"] },
      "expired":      { "key": "errors/expired",       "missing": true }
    },
    "assets": []
  }
}
```

- `fields[name]` is exactly the `content` that `content/<key>?locale=<locale>&refs=0` answers for that copy: a string for `text` and `md`, the merged object for `json`, with the same per-field locale fallback (§4.9 of the CMS design) and the same `x-quillet.translatable: false` rule.
- `fields[name]` is `null` when the copy has nothing published in the requested locale or the default one, or does not exist. `_meta.fields[name]` is then `{ key, missing: true }`.
- `_meta.fields[name].locale` is the locale that answered, and `fallbacks` lists what was filled from the default locale, in the vocabulary `_meta.fallbacks` already uses on a single document. The builder keeps the exact encoding identical to the single-document route's rather than the `"$"` shown above.
- `{ "$asset" }` pointers inside a `json` copy are inlined under the existing rule and budget, and reported in `_meta.assets` with paths relative to `fields`.
- `_meta.version` and `publishedAt` are the lake document's. `contentHash` is taken over the resolved answer, so the `ETag` moves when the lake changes *or* any copy in it changes for this locale.

Field order in `fields` is the order stored in the lake's body.

### 6.3 Resolution

The lake's published version is read, then every referenced copy is loaded **in a bounded number of queries** — the document rows for all keys in the requested and default locales, then their published versions — not one resolution per field. `MAX_INLINED_REFS` (200) does not apply; `MAX_LAKE_FIELDS` is the bound.

A copy's own `{ "$ref" }`s are **not followed**: a field's value is what `refs=0` gives, so a `json` copy that references other documents arrives with its pointers as written. **(call — keeps the answer bounded by field count; a site that needs the nested document reads that copy through `content/`)**

### 6.4 Caching and invalidation

The answer is cached in Redis through `DeliveryCacheService` like a content answer. The requirement is an invariant rather than a mechanism:

> Every event that today retires the cached `content/<key>` answer for a copy — a publish or unpublish of it in either locale involved, a change to an asset it holds, a locale or environment change — also retires the cached answer of every lake that holds that copy; and a publish or unpublish of the lake itself retires its own.

A lake is a referrer one hop from its copies, inside `REFERRER_HOPS`, so the existing referrer walk reaches it; alternatively the key may carry the environment's generation, as listings do. Either satisfies the invariant; the builder picks, and proves it with a test that publishes a copy and reads the lake back changed.

Private assets: the cache key distinguishes a key holding `assets:private` from one that does not, as the content key does.

## 7. Management API

Lakes are created, read, saved, versioned, published, unpublished and deleted through the **existing document routes** with the key `_lakes/<name>`. Listing lakes is the existing document listing with `prefix=_lakes/`. "Which lakes use this copy" is the existing references route. No lake-specific CRUD is added.

One new read, because the dashboard cannot afford a request per field:

`GET /api/v1/projects/:project/envs/:env/lakes/:name/fields`

Answers the fields of the lake's **current** version (the draft head — what the editor is looking at), each with what the dashboard needs to draw a row:

```json
{
  "name": "checkout-errors",
  "version": 8,
  "publishedVersion": 7,
  "fields": [
    {
      "name": "done",
      "key": "common/done",
      "exists": true,
      "type": "text",
      "title": "Done button",
      "locales": {
        "en-US": { "state": "published", "preview": "Done" },
        "uk-UA": { "state": "published", "preview": "Готово" },
        "de-DE": { "state": "inherited", "preview": "Done" }
      }
    },
    { "name": "expired", "key": "errors/expired", "exists": false, "type": null, "title": null, "locales": {} }
  ]
}
```

`state` per project locale is one of:

| state | meaning |
|---|---|
| `published` | this locale has its own published version of the copy |
| `draft` | this locale has a row with no published version; delivery falls back or answers `null` |
| `inherited` | no row in this locale; delivery answers the default locale's published version |
| `missing` | nothing published in this locale or the default; delivery answers `null` |

`preview` is a short plain-text excerpt of what delivery would serve in that locale (the string, truncated to 120 characters; for a `json` copy, omitted). It is read with the same permission as the documents themselves. Same bounded-query rule as §6.3. Documented in `openapi.json` like every route.

The document listing excludes bodies, so it cannot say how many fields a lake has; the list screen does without that number (§8.1) rather than gaining a route for it. **(call)**

`GET …/types` (the generated TypeScript file) gains a `Lakes` interface beside `Schemas`, one property per lake, each an object type of its fields: `string` for a `text` or `md` copy, the copy's component type (`Schemas['<name>']`) for a bound `json` copy, `unknown` for an unbound one — every field `| null`, because a copy can be unpublished at any time. A field whose copy does not exist is `null`.

- Which lakes: the published ones, and under `?draft=1` each lake's current version — the same switch the route already applies to schemas. **(call)**
- `lakes` joins `RESERVED_SCHEMA_NAMES`, so no new component can take the type name `Lakes`. An environment that already holds a component called `lakes` keeps it and keeps its type name; the generator must not emit two declarations of one name and resolves the clash by its existing rule for taken names. **(call)**
- The file's ETag must move whenever its text would: it now also depends on the lakes' versions and on the type and binding of every copy they point at.

## 8. Dashboard

A new **Data lakes** entry in the project navigation, between Content and Components **(call)**, with routes `p/$project/lakes` and `p/$project/lakes/$name`. It follows the environment selected in the shell, like Content. Existing pieces are reused wherever they fit: `page-header`, `table-card`, the publish controls and version history, the conflict recovery dialog, the document search used by pickers.

### 8.1 List

```
Data lakes                                   [ New data lake ]
┌──────────────────┬───────────────────┬──────────────────────┬───────────┐
│ Name             │ Title             │ Status               │ Updated   │
├──────────────────┼───────────────────┼──────────────────────┼───────────┤
│ checkout-errors  │ Checkout errors   │ Published            │ 2 h ago   │
│ common-buttons   │ Shared buttons    │ Unpublished changes  │ yesterday │
│ onboarding       │ —                 │ Draft                │ 3 d ago   │
└──────────────────┴───────────────────┴──────────────────────┴───────────┘
```

The list is the document listing under `_lakes/`. It has no field count, because that listing carries no bodies (§7).

"New data lake" asks for a name (validated against the key-segment grammar, refused if taken) and an optional title, creates an empty lake as a draft and opens it. An empty state explains in two sentences what a lake is for.

### 8.2 One lake

```
‹ Data lakes   checkout-errors · Checkout errors        [ History ] [ Save ] [ Publish ]
Locale: [ uk-UA ▾ ]                                              [ Add copies ]
┌───────────────┬───────────────────────┬─────────────────────┬──────────────────────┬───┐
│ Field         │ Copy                  │ Value (uk-UA)       │ Translations         │   │
├───────────────┼───────────────────────┼─────────────────────┼──────────────────────┼───┤
│ done          │ common/done           │ Готово              │ en-US ✓ uk-UA ✓ de ↩ │ ⋯ │
│ cardDeclined  │ errors/card-declined  │ Card declined  ↩    │ en-US ✓ uk-UA ↩ de ↩ │ ⋯ │
│ expired       │ errors/expired        │ not published       │ en-US ✗ uk-UA ✗ de ✗ │ ⋯ │
└───────────────┴───────────────────────┴─────────────────────┴──────────────────────┴───┘
How to load:  await q.lake('checkout-errors', { locale: 'uk-UA' })
```

- **Field** is editable in place and validated as typed (grammar, uniqueness).
- **Copy** links to that copy's editor. A copy that does not exist is marked as such.
- **Value** shows the `preview` for the locale chosen above the table; ↩ marks a value inherited from the default locale.
- **Translations** shows one mark per project locale from the `state` of §7 (published, inherited, draft or missing), each with a text label for assistive technology — never colour alone.
- The row menu removes the field or opens the copy.
- **Add copies** opens a picker over the existing document search (title and key, any folder, excluding `_schemas/`, `_lakes/` and `_index`), multi-select. Each chosen copy becomes a field whose name is prefilled from the last segment of its key in camelCase (`card-declined` → `cardDeclined`), with a numeric suffix if taken, and is editable before confirming. A copy already in the lake is shown as such and can be added again under another name.
- Edits are local until **Save**, which writes a new version. **Publish** uses the existing publish dialog; when fields point at unpublished or missing copies the dialog lists them and says they will be delivered empty.
- **History** is the existing version list for the lake document.
- Deleting the lake is in the header's menu, with the existing confirmation.

### 8.3 On a copy

The copy editor's existing "Used by" panel gains an **In data lakes** group: each lake that references the copy and the field name it has there, linking to the lake. An **Add to data lake** action picks a lake and a field name (prefilled as above) and saves a new draft version of that lake; the confirmation says the lake still has to be published. When deleting or renaming the copy is refused because lakes hold it, the refusal names those lakes and says to remove the copy from them first.

### 8.4 States

Loading, empty, error and conflict states follow the dashboard's existing conventions and are covered at 1280 and 1024 in `e2e/component-states.spec.ts` and `e2e/a11y.spec.ts`, as every other screen is.

## 9. SDK (`quillet-js`)

```ts
import type { Lakes } from './quillet/types'

const errors = await q.lake<Lakes['checkout-errors']>('checkout-errors', {
  locale: 'uk-UA',
  vars: { name: 'Iegor' },
})
errors.fields.done
errors._meta.fields.done.locale
```

- `lake<T = Record<string, unknown>>(name, options?: { locale?, vars?, missing? }): Promise<Lake<T>>` on `QuilletClient`, where `Lake<T>` is the answer of §6.2 with `fields: T`.
- It reads through the same path as `get`: the ETag-revalidated cache, retries, the configured `cache.ttl`, `invalidate()`, asset URL conversion over `fields`, and `{{ variables }}` applied to every string value when `vars` is given.
- The Next.js entry stores a lake read in Next's data cache like a content read, tagged `quillet`, `quillet:<project>/<env>`, `quillet:lake:<name>` and `quillet:lakes:<project>/<env>`. The last is the one a site's webhook endpoint revalidates on any `content.published`, `content.unpublished` or `content.deleted` envelope — the search tag's precedent, and for the same reason: the envelope names the copy that changed, and a site cannot work out which lakes hold it. The README's webhook recipe gains that line. **(call)**
- `name` is validated client-side against the key-segment grammar before a request is made, as `get` validates a key.
- The SDK's copy of `openapi.json` and its generated `src/api/schema.ts` are refreshed; the README gains a short "Data lakes" section; a minor version.

## 10. What travels for free, and what does not

Because a lake is a document, these work without lake-specific code, and each needs **one test proving it** rather than an implementation:

- webhooks fire the document events for `_lakes/<name>`;
- deleting a copy that a lake's current version holds is refused with `in_use`, and the refusal names the lake (§5.1);
- the publish-impact summary of a copy lists the lakes it will change;
- environment promotion carries a lake and reports copies absent from the target as it reports any missing reference — once promotion knows the reserved folder (§5.2).

These need work:

- **Import** — the staging check of §5.2. Import also already refuses an archive in which any version of any document holds a `{ "$ref" }` to a key the archive does not contain (`checkPointers`). That rule is not changed here, so a lake that has ever pointed at a copy the archive lacks cannot be restored — the limit every document with a dangling reference has today (§14).

### 10.1 The CLI's key grammar

`quillet-cli` keeps its own copy of the key grammar (`src/sync/layout.ts`), which admits two reserved root folders. Once an environment holds a lake, a whole-environment `quillet pull` reports a problem per lake and the content commands refuse the key. `_lakes` is added to that set so a lake syncs as the plain `json` file it is, validated by the API on push. No lake command is added. This ships as a CLI release alongside the API. **(call: in scope, because shipping lakes without it breaks existing CLI users)**

`quillet-js`'s own key check also knows only `_singletons/`; it stays as it is, since `content/_lakes/…` is a 404 by design and `lake()` validates a name, not a key.

## 11. Order of work

Four plans, in this order:

1. **API** (`quillet-cms/apps/api`): the reserved folder and write rules, the exclusions of §5.3, the delivery route with its loader and cache, the fields route, the `Lakes` types, `openapi.json`.
2. **Dashboard** (`quillet-cms/apps/dashboard`): list, lake page, the copy-side panel.
3. **SDK** (`quillet-js`): `lake()`, types, the Next tags, README. May run alongside the dashboard once the API contract is merged.
4. **CLI** (`quillet-cli`): the reserved folder of §10.1 and a test that a pull and a push carry a lake. Small; may run alongside the API.

`docs/feature-status.md` gains a "Data lakes" row in the same commit as each half.

## 12. Testing

- **API:** write rules (each refusal of §5.2, through the document route and through import/promotion); the exclusions of §5.3; delivery — a lake resolved in the default and a second locale, fallback per field, a `json` copy merged, an unpublished and a missing copy as `null`, a draft never served, 404s, the 422s for `preview`/`at`, ETag and 304, a private asset signed only for a key that may; invalidation — publish a copy, read the lake changed; publish the lake, read it changed; the bound — a 1000-field lake answered within a fixed number of queries, 1001 refused; a malformed stored lake served with the bad entry missing rather than a 500; the fields route's four states; the types output, its `?draft=1` half, the reserved name and the ETag moving; import staging refusing a malformed lake; a folder `defaultSchema` above `_lakes/` being inert; `openapi.spec.ts` and `views.e2e-spec.ts` updated; §10's four proofs.
- **Dashboard:** unit tests for the list, the field table, name validation and prefill, the picker, the publish warning, the copy-side panel; a browser test that creates a lake, adds two copies, publishes, and reads it through delivery; the states and accessibility sweeps of §8.4.
- **SDK:** `lake()` against a stub — the URL, the cache and 304 path, `vars`, asset conversion, the four Next tags, name validation.
- **CLI:** the layout accepts `_lakes/<name>` and refuses a bare `_lakes`; a pull writes a lake as a file and a push sends it back.

## 13. Left to the builder

- Where each write rule sits in the write path, and the exact wording of the refusals, following the neighbouring schema and singleton rules.
- The Redis key shape and which of the two invalidation mechanisms of §6.4 is used.
- The exact encoding of `fallbacks` in `_meta.fields`, matched to the single-document route.
- How the dashboard models unsaved field edits, and the visual marks for the four translation states, within the existing design system.
- File and module layout in all three packages.

## 14. Known limits

- A lake's answer has no byte budget of its own; it is bounded by 1000 fields times the per-document body limit. A lake of large `json` copies is a large answer.
- A copy's nested references are not followed through a lake.
- Field renames are not tracked: renaming a field is, to a site, removing one name and adding another.
- No site preview of a lake's draft.
- The CLI and the MCP tools see a lake as a plain `json` document under `_lakes/`.
- A copy is undeletable while any lake's current version points at it, a draft lake included.
- A backup holding a lake that has ever pointed at a copy absent from the archive cannot be imported, as with any dangling reference.
- The lakes list shows no field count.
- Caches in front of the origin, a CDN or Next's data cache, learn of a copy's change by their own expiry or by a site revalidating the environment-wide lakes tag; the webhook does not name affected lakes.

## 15. Success criteria

1. An editor creates a lake, adds existing copies under names of their choosing, publishes it, and `GET /d/v1/…/lake/<name>?locale=uk-UA` answers `{ fields: { … } }` with every value in Ukrainian or, where untranslated, the default locale's.
2. Publishing a changed copy changes the next read of every lake that holds it, with no action on the lake.
3. One copy is a field of two lakes under two names and is still served by `content/<key>`.
4. `await q.lake('checkout-errors')` returns the same answer through the SDK, typed by the generated `Lakes` interface.
5. A draft copy and a draft lake version are never delivered.
6. A 1000-field lake is answered from a number of queries that does not grow with the field count.

## 16. Confirmed at planning

Corrections found while the four plans were drafted against the code. Where one of these disagrees with a section above, this section wins.

1. **Moving the project's default locale is refused while a lake exists** (409 `in_use`, naming the lake), as it is while a schema exists. A lake lives in the default locale only, so a move would strand it where the loader never reads. (§5.2)
2. **A malformed stored entry is dropped, not reported as missing.** An entry whose name is not a field name or whose value is not a bare reference has no key to report, so it does not appear in `fields` or `_meta.fields` at all. Only a valid reference to an unusable or absent copy is `null` with `missing: true`. (§5.2, §6.2)
3. **`fallbacks` uses the single-document encoding**, `["*"]` for a whole-body fallback, not the `["$"]` of the §6.2 example. `_meta.fields[name].locale` keeps that name.
4. **The query bound of §6.3 is per distinct component, not per field.** `text` and `md` copies cost nothing extra; each distinct component bound to a `json` copy in the lake costs one read of its shared paths. Success criterion 6 is measured on a lake of `text` copies.
5. **`_meta.assets` covers `{ "$asset" }` pointers in `json` copies only.** Asset URLs inside a Markdown copy are not reported through a lake, though the single-document route reports them.
6. **`Lakes` is always emitted** in the generated types, empty when the environment has no lake. An environment that already holds a component named `lakes` gets the generator's existing collision name for the map, `Lakes2`; the SDK's README says so.
7. **Promotion needs no lake-specific rule code**: it already runs `prepareWrite`. Only its write order learns the folder. Import is the one path that needs the explicit staging check. (§5.2)
8. **An ordinary document may not `{ "$ref" }` a lake**, and the translations and review routes answer 404 for a lake key. (§5.3)
9. **`GET documents/_lakes/_index` for a missing index answers 404**, never 422 — the CLI's pull depends on it.
10. **Field order carries no meaning.** Delivery returns fields in stored order, but the content hash sorts keys, so a reorder alone is not a change: no new version, no moved `ETag`, nothing for the CLI to push. The dashboard offers no reordering. (§6.2)
11. **The "Used by" panel is shown on every copy**, `text` and Markdown included and with nothing referencing it yet, because "Add to data lake" lives there. Today it is drawn only for `json` documents that something references. (§8.3)
12. **The Data lakes tab sits directly after Content**, before Media. (§8)
13. **The publish dialog drops its locale-fallback sentence for a lake**, since "readers in uk-UA get this version too" says nothing true about a lake. (§8.2)
14. **A field added in the browser shows no translation state until the lake is saved**, because the fields route reads the saved version. (§8.2)
15. **The CLI failure §10.1 describes is narrower.** There is no whole-environment pull; what fails today is that a lake cannot be addressed or scoped at all. Backups already carry lakes. The fix is unchanged.
16. **SDK `invalidate(key)` also drops every cached lake**, since the SDK cannot know which lakes hold that key. (§9)
17. **A reserved component name is refused only on creation.** A component that already has the name — a `lakes` component saved before the name was reserved — stays editable through a save, a push and a promotion; creating one where none exists is still refused, and a deleted one counts as none: a re-save over a deleted reserved-name component is refused. The same holds for every reserved name. The refusal now reads the existing row, so it comes after the checks that need none (type, locale, the schema body's own validation) and, in a push, is raised at that entry instead of being collected with the other entries' errors. (§7)
18. **The fields route is on the MCP surface.** `documents.lakeFields` is a connected-app read route (`content:read`), by the same reasoning as the document reads: it shows what a token that may read documents could already assemble from them. (§7)
19. **Settled by the dashboard work.** The browser suite takes `E2E_API_PORT` (default 3000) for the API it drives. `_lakes/_index` is folder settings, never a lake, in the dashboard as in the API. The copy picker and the reference picker share one rule for a candidate's title. New data lake reads the name fresh before it writes, which narrows a simultaneous create to the moment between that read and the write; a create-only write in the API would close it. (§8)
20. **Settled by the dashboard's final review.** A lake's title is edited from the lake page's actions menu. A lake page with no unsaved edits follows a newer saved version. (§8.2)

