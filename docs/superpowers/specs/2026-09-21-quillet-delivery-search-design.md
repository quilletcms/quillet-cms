# Quillet — Delivery-side content search (slice 4, external half) design

Status: drafted 2026-09-21 from the options the user chose (a MongoDB text index on a collection of its own; section-level hits with anchors; on by default, with the existing `searchable` flag and a per-project toggle). Extends `2026-09-09-quillet-cms-design.md` (v1 §4.5's `searchable`, §4.8's folder settings, §13's slice 4), `2026-09-14-quillet-content-index-design.md` and `2026-09-20-quillet-draft-preview-design.md` (delivery's guards, caching and refusals are the ones that spec left behind). `delivery-invalidation.listener.ts`'s docblock names "a search index" as the second consumer of `PUBLISH_CHANGED`, and this is it.

## 1. What this adds

A site asks the delivery API a question in words and is told which of its **published** pages answer it, and where in each page the answer is. `GET /d/v1/:project/:env/search?q=…` answers a list of hits, each naming a document `key`, the heading it was found under and that heading's `anchor`, with a plain-text `snippet` around the match. `@quillet/sdk` gains `search()`. A site that today builds its own index out of a walk of the whole environment — which is what the documentation site does — deletes it.

Out of scope, and said here because slice 4 is two halves: **the dashboard's internal document search is not in this slice.** That one searches drafts, titles, keys and every locale an editor can see, behind a session rather than a delivery key, and it is a different index with a different security model. Nothing here is built to be reused by it — see §3's note on why `search_entries` is its own collection, which is the one decision taken with it in mind.

Also out of scope: fuzzy matching, prefix/as-you-type matching, synonyms, spelling correction, relevance tuning per project, faceting, highlighting in the answer (the site marks matches itself, §6.6), searching assets, searching across environments, and searching anything that is not published.

## 2. Concepts

- **Entry** — one row of the index: a stretch of one published document's text, in one locale, under one heading. A Markdown document produces one entry for the document as a whole plus one per `##`/`###` section; a `json` or `text` document produces one.
- **Section** — what lies between one `h2`/`h3` heading and the next, whichever level. `anchor` is that heading's slug and is the fragment a site links to, which is why §4.2 exists: the slug the API indexes and the `id` the SDK renders have to be the same string or every deep link is broken.
- **Searchable** — `row.searchable ?? <the folder's>`, composed exactly as `views.ts`'s `toDocumentView` composes it, with the folder's half read from the **published** `_index` (§5.2), evaluated **when the entry is written**. A document that is not searchable has no entries at all, so nothing downstream has to remember to filter.
- **Published only.** There is no draft in this index, ever. `?preview=` and `?at=` are refused rather than served (§6.5): a token that opens one document's draft is not a licence to search every draft in the environment, and "what was live at an instant" is a question an index that stores only the present cannot answer without lying.
- **The index is a derived artefact.** Nothing in it is a source of truth, every row can be rebuilt from `documents` and `document_versions`, and the repair for any inconsistency is §5.5's rebuild.

## 3. The index

### 3.1 `search_entries`

A collection of its own — `apps/api/src/search/schemas/search-entry.schema.ts`, class `SearchEntry`, collection `search_entries`.

```
_id, projectId, envId, key, locale, sectionId,
title, heading, text, language,
tags[], folders[],
publishedVersionId, updatedAt
```

| Field | What it holds |
|---|---|
| `key` | The document's key. `_index` and `_schemas/…` are never indexed (§5.2) |
| `locale` | The locale of the row the text came from. Never the locale it may be *served* to (§6.4) |
| `sectionId` | `''` for the document's own entry; the section's anchor otherwise. The fourth part of the identity |
| `title` | The document's `title`, or its last key segment where it has none. On every entry of the document, so a section hit ranks on the page's title too |
| `heading` | The section's heading text, `''` on the document's own entry |
| `text` | Plain text, whitespace-collapsed. No Markdown, no HTML, no entities |
| `language` | The Mongo text-search language for `locale` (§3.3), or `none` |
| `tags[]` | The document's `tags`, copied, so `?tags=` filters without a join |
| `folders[]` | Every ancestor folder of the key, slash-terminated, `''` included: `docs/guides/intro` gives `['', 'docs/', 'docs/guides/']`. What `?prefix=` matches (§3.2) |
| `publishedVersionId` | The version the text was taken from. Evidence, and what makes a rebuild able to say "unchanged" |
| `updatedAt` | When the entry was written. The tiebreak under equal scores (§7) |

`projectId` and `envId` are `ObjectId`s; `publishedVersionId` too. There is no `searchable` column and there never will be: an entry exists exactly when the document is searchable, so the flag is a fact about the write and not about the row (§11).

**Identity:** `{ projectId: 1, envId: 1, key: 1, locale: 1, sectionId: 1 }`, unique. One row per section per translation per environment, which is what makes a rebuild an idempotent `bulkWrite` of upserts plus one delete of what it did not write.

**A collection rather than fields on `documents`.** MongoDB allows **one** text index per collection. Putting the index on `documents` would spend that one on the public half and leave the dashboard's internal search — the other half of slice 4, which wants to search drafts, titles and keys — with nowhere to go. It would also mean the public index and the editorial rows live or die together, and a text index over a collection every write path touches is a write amplification on the write path. Separate, the index is a thing a listener maintains and a route reads, and nothing else in the API knows it exists.

### 3.2 Indexes

```js
SearchEntrySchema.index(
  { projectId: 1, envId: 1, locale: 1, title: 'text', heading: 'text', text: 'text' },
  { weights: { title: 10, heading: 5, text: 1 }, default_language: 'none', name: 'search_text' },
)
SearchEntrySchema.index({ projectId: 1, envId: 1, key: 1, locale: 1, sectionId: 1 }, { unique: true })
```

The text index is **compound**, with `projectId`, `envId` and `locale` in front of the text fields. A compound text index requires every prefix key to be matched by equality, which every query here does — the two ids come from the delivery guard and the locale from §6.4's two-query merge — so a search scans one project's one environment's one locale rather than the whole collection. Without the prefix, a text query over a shared collection would scan every tenant's entries and then throw away all but one's.

`tags` and `folders` are **not** in that index, and cannot be: a compound text index may not include a multikey field. They are ordinary predicates applied to the text index's matches, which is why §6.2 caps what one query may read.

`weights` are `title: 10`, `heading: 5`, `text: 1`. A page whose *title* is "Publishing" beats a page that mentions publishing in a sentence, and a section whose heading names the thing beats one that does not. The numbers are the site's MiniSearch boosts (`title: 3`, `heading: 2`) restated on Mongo's scale, which multiplies the weight into the per-field term score rather than into the document score — so the spread is wider here on purpose.

**Two indexes and no more.** A `{ projectId, envId, key }` index — every entry of one key, which an unpublish and a delete take — is a strict *prefix* of the unique one, which already serves those reads; building it as well would be a second copy of the same keys maintained for nothing. A `{ projectId, envId, folders }` index would be queried by nothing: the only `folders` predicate in the system sits beside a `$text` (§6.3), and a text query is served by the text index whatever else the collection carries. Re-evaluating `searchable` for a subtree (§5.3) does not read entries by folder — it walks `documents` and rewrites through §5.2.

### 3.3 Language

Mongo stems and drops stop words per language, and the language is chosen **per document** rather than per index: the index's `language_override` is the default, the field `language`, and each entry carries its own. Per document rather than per index because one environment holds every translation of a page in one collection, and an index declared `english` would stem `läuft` as if it were English and drop `die` from a German page as a stop word.

`languageFor(locale)` (`apps/api/src/search/language.ts`) maps the locale's primary subtag to the language Mongo's default text search supports:

`da` → `danish`, `nl` → `dutch`, `en` → `english`, `fi` → `finnish`, `fr` → `french`, `de` → `german`, `hu` → `hungarian`, `it` → `italian`, `nb`/`nn`/`no` → `norwegian`, `pt` → `portuguese`, `ro` → `romanian`, `ru` → `russian`, `es` → `spanish`, `sv` → `swedish`, `tr` → `turkish`. **Everything else is `none`.**

`none` is not a failure: it indexes the text as whole words with no stemming and no stop-word list, which is what "we do not know this language" honestly means, and it is what `default_language` is set to so a row written before this map knew a subtag behaves the same way. The Enterprise-only languages (Arabic, Farsi, Urdu, Chinese) are deliberately not mapped — naming a language the community server does not have is an index build that fails at deploy time rather than a search that works.

A query passes `$language` with the same mapping (§6.4). A query stemmed as English against text stemmed as German finds nothing, and the two have to be decided by the same function.

### 3.4 Caps

| Constant | Value | What happens above it |
|---|---|---|
| `MAX_SECTION_TEXT_BYTES` | 8192 | The section's `text` is cut at the last whitespace before the limit |
| `MAX_DOCUMENT_TEXT_BYTES` | 32768 | The document entry's `text` is cut the same way |
| `MAX_SECTIONS_PER_DOCUMENT` | 50 | Sections past the 50th produce no entry of their own. Their text is still inside the document entry, up to that entry's own cap, so the page is still findable — just not at its 51st anchor |
| `MAX_JSON_STRING_LEAVES` | 2000 | Leaves past the 2000th are not concatenated |
| `MAX_JSON_DEPTH` | 20 | Deeper values are not walked |

Cut rather than refused: a publish may never fail because a page is long. The caps are counted in UTF-8 bytes, because that is what Mongo stores and what a document size limit is expressed in. Nothing reports a truncation to a reader — there is no field on a hit that says so, and adding one would be telling the public web how long somebody's page is.

## 4. Text extraction

`apps/api/src/search/extract/`. Every extractor answers plain text with runs of whitespace collapsed to one space and the ends trimmed, and nothing else.

### 4.1 Markdown

The API gains `unified`, `remark-parse`, `remark-gfm` and `mdast-util-to-string` — the first Markdown parser in the API. The first three are the versions `@quillet/sdk` already pins (`unified` 11, `remark-parse` 11, `remark-gfm` 4), and they are pinned to the same majors here for the reason the Markdown authoring spec pins `markdown-it`: two copies of the parser in one system are two dialects, and the one that decides what is indexed must be the one that decides what is rendered. `mdast-util-to-string` is already in the tree as a transitive of remark and becomes a direct dependency.

**Why not a regex stripper.** `assets/markdown-asset-references.ts` uses a regex, and it is right to: it looks for one URL shape it emitted itself. This is the opposite problem. A stripper has to be correct about *everything it does not recognise*, and the failure mode is silent — a fenced code block becomes searchable prose, so every page in the documentation matches `const`; a table's pipes and dashes become words; a link becomes `[text](https://…)` and every page matches `https`; a reference definition at the foot of the file becomes a paragraph. Each of those is a relevance bug nobody can see from the outside, and the fix for each is another regex that breaks a fifth thing. §2's Markdown contract is already defined as "what `remark-parse` + `remark-gfm` read" (the Markdown authoring spec), so parsing with the same two is the only way the index agrees with the page the SDK renders. It runs once per publish and never on a read.

**Sections.** Walk `root.children` in order. A `heading` of depth 2 or 3 closes the open section and opens a new one; anything else appends `toString(node)` to whatever is open. Depth 1 is *not* a section boundary — the site renders `#` as the page's own heading and its anchor is the page, which is the document entry. Depth 4 and below are not boundaries either: the site's table of contents stops at `h3`, so an `h4` anchor is a link to a place the reader's page has no entry for.

Nodes are flattened with `mdastToString(node, { includeImageAlt: false })`. Image alt text is excluded to agree with the site, whose `plainText` strips tags and therefore never sees an `alt` attribute; including it here would make a page findable by words no reader can read on it.

**The document's own entry** carries the document's `title` and **all** of the text — every section concatenated, not the first paragraph. Two reasons. A query whose terms live in two different sections (`"revalidate webhook"`) matches no section and would find nothing; and the document entry is the only one carrying the title at its full weight, so a page whose body barely mentions its own subject still ranks for it. The cost is that a page's text is stored roughly twice, which §3.4's caps bound.

Fenced code blocks **are** included. The documentation site's readers search for `QUILLET_WEBHOOK_SECRET` and `revalidateTag`, and those appear nowhere but in code. Inline code is included for the same reason. `html` nodes are excluded entirely — raw HTML is outside §2's contract and `rehype-sanitize` drops most of it on the page.

### 4.2 Anchors, and the slug two repositories have to agree on

The site links to `…/docs/cms/publishing#promoting-an-environment`. The fragment is written by the *site* (`lib/html.ts`'s `enrichHtml`) and predicted by the *API* (this spec). They have to produce the same string for the same heading or every deep link in every answer is broken, silently, for exactly the headings whose text has punctuation in it.

**The SDK's `renderMarkdown` emits no heading ids at all today** — it is `remark-parse` → `remark-gfm` → `remark-rehype` → `rehype-sanitize` → `rehype-stringify`, and nothing in that pipeline slugs anything. So there is no slugger to name, and the algorithm in force is the documentation site's own:

```
slug(text) = text.toLowerCase().trim()
                 .replace(/[^\p{L}\p{N}\s-]/gu, '')   // drop everything but letters, digits, space, hyphen
                 .replace(/\s/g, '-')                 // spaces to hyphens
             || 'section'
```

…applied to whitespace-collapsed plain text, with duplicates within one document suffixed in document order: the first occurrence is the bare slug, the second `-1`, the third `-2`.

This slice makes it one algorithm in three places:

1. **`@quillet/sdk` exports it**: `headingSlug(text: string): string` and `headingSlugs(texts: string[]): string[]` (the dedupe pass over one document's headings, in order), from `src/core/markdown.ts`. `renderMarkdown` gains `headingIds?: boolean`, default **false**, which when set puts `id` on `h2` and `h3` using the same functions. The default is false because turning it on would move the HTML of every page every existing consumer renders.
2. **The documentation site** deletes its `slugify` and calls the SDK's, keeping `enrichHtml` for the table of contents.
3. **The API duplicates it**, `apps/api/src/search/heading-slug.ts`, because the API may not depend on `@quillet/sdk` — the SDK is generated *from* this API's OpenAPI document and the cycle is not one anybody should introduce for twelve lines.

The duplication is held honest by a **shared test vector**: `heading-slugs.json`, a list of `{ text, slug }` pairs, committed byte-identical to `apps/api/test/fixtures/heading-slugs.json` and `quillet-js/test/fixtures/heading-slugs.json`, asserted by a unit test in each repository. It covers, at minimum: plain words; mixed case; trailing and leading space; a heading ending in `?`; `Quillet's` (apostrophe dropped, not hyphenated); `CI/CD` → `cicd`; ``code`` spans; a link as the whole heading; an em dash; an accented heading (`Déploiement` → `déploiement` — letters are kept, so the slug is not ASCII); a CJK heading; a heading that is only punctuation → `section`; and the same heading three times → `x`, `x-1`, `x-2`. A change to the algorithm is a change to that file, which fails on the other side.

### 4.3 JSON

All string leaves, in document order, joined with a single space, with three exclusions:

- An object carrying `$ref` or `$asset` is skipped **whole**. A reference's value is another document's key and is indexed under that document; an asset pointer is an id.
- A leaf that matches this deployment's asset reference shape (the one `markdown-asset-references.ts` already knows — the absolute URL *and* the origin-less `/d/v1/<slug>/assets/<id>` a Markdown body now writes) or is a 24-character hex string is dropped. Neither is a word anybody searches for, and both are identifiers a public answer should not be quoting back. The anchored test (`^…$`, "is this leaf a reference") keeps working for the relative form because its boundary is a look-behind and not a consumed character.
- `MAX_JSON_DEPTH` and `MAX_JSON_STRING_LEAVES` (§3.4).

Deliberately **not** consulted: the schema. A schema could mark a field non-searchable through `x-quillet`, and it is tempting, but it means the index depends on the *published schema in force at index time* — so publishing a schema would have to reindex every document bound to it, and a schema still in draft would make the index disagree with what a reader is served. `searchable` is the flag this slice honours, at document and folder level, and it is enough. Recorded in §13 as a thing a later slice may add.

A `json` document produces **one** entry, `sectionId: ''`, `heading: ''`. Its structure has no headings and no anchors to link to.

### 4.4 Text

`text` documents: the body as it stands, whitespace-collapsed, one entry. Nothing is parsed.

## 5. Maintenance

### 5.1 The listener

`SearchIndexListener` (`apps/api/src/search/search-index.listener.ts`), built exactly like `DeliveryInvalidationListener`: `@OnEvent`, after the commit, every handler wrapped so a failure logs and never rejects a promise nobody awaits. It is a **second listener**, not an edit to the publish path — the property `delivery-invalidation.listener.ts`'s docblock exists to protect.

| Event | What it does |
|---|---|
| `PUBLISH_CHANGED` | Rebuilds that `(key, locale)`'s entries, or deletes them (§5.2). An `_index` key instead re-evaluates `searchable` for the subtree under its folder (§5.3) |
| `SEARCHABLE_CHANGED` | New (§5.4). Rebuilds or drops that one document-locale |
| `DOCUMENTS_IMPORTED` | Drops the environment's entries, then rebuilds them (§5.5's pass, unawaited) |
| `ENVIRONMENT_DELETED` | `deleteMany({ projectId, envId })` |
| `PROJECT_LOCALES_CHANGED` | Deletes entries whose `locale` is no longer one of the project's, in every named environment; bumps each environment's generation |
| `PROJECT_SEARCH_CHANGED` | New (§5.6). Drops the project's entries, or schedules the backfill |

A folder flag resolved against the project's **default locale** is the one thing `PROJECT_LOCALES_CHANGED` does not put right: `effectiveSettings` reads each `_index` in the default locale (§5.2 step 3), so moving the default locale can change what a subtree inherits, and the handler drops the entries of unlisted locales and nothing else. Re-evaluating every folder in every environment on a locale change is §5.5's pass under another name, for a gesture made once in a project's life — the Rebuild button is the answer, and this sentence is the record that it is a deliberate one.

`FOLDER_SETTINGS_CHANGED` is deliberately **not** subscribed to. It is raised by `announceSettings` on a *save* of an `_index`, and a save moves that document's current version — which this slice does not read (§5.2). What moves the published version is a publish, an unpublish or a delete, and all three raise `PUBLISH_CHANGED` (§5.3).

Every handler that changes anything ends by bumping the environment's delivery-cache generation (§6.6), including the ones the delivery cache listener does not hear.

**What is awaited, and what is not.** `emitAsync` awaits every listener, so by default the caller's 200 is evidence the index has moved — which is what a publish, an unpublish, a `searchable` change and a folder pass all want, and each of those is bounded by one document or by the content under one folder. Two handlers are *not* bounded that way: the import's rebuild and the toggle-on backfill, each of which is proportional to a whole environment's content. (The folder pass at the project *root* is environment-sized too, and is still awaited — §5.3 says why that is the right answer for it and not for these two.) Both **delete first, awaited**, and then run the rebuild without awaiting it, catching and logging as every handler here does. So the caller's response is evidence that nothing stale is being served, and not yet that everything findable is: search is briefly empty for that environment and fills in behind the response. Making a restore or a checkbox wait out a full reindex is the alternative, and it is worse.

There is **no project-deletion event**, because there is no route that deletes a project: `ProjectsController` has `create`, `list`, `get` and `update` and nothing else. When a delete is added it has to take `search_entries` with it, and this sentence is the obligation this slice places on that slice.

### 5.2 A publish

`PublishChangedEvent` carries `{ projectId, envId, key, locale }` and nothing about what changed — deliberately, and the listener's only correct reaction is to read again.

1. `key` matching `_index` or `_schemas/…` → **no entry is ever written for it**. An `_index` is settings (and `parseDeliveryKey` already refuses to serve one); a schema is not content. A schema key stops here. An `_index` key stops here *for its own entries* and hands off to §5.3's subtree pass for the folder it belongs to, which is a different question about other documents.
2. Read the document row for `(projectId, envId, key, locale)`. No row, `deletedAt` set, or `publishedVersionId` null → `deleteMany({ projectId, envId, key, locale })` and stop. That is the unpublish and the delete path, and it is the same path.
3. Resolve `searchable`: the row's `searchable ?? effectiveSettings(projectId, envId, key, defaultLocale, 'published').searchable`. False → the same `deleteMany` and stop. The project row is read for its `defaultLocale`, which `effectiveSettings` requires and which is also what decides `settings.search.enabled` (§5.6) — a publish into a project with search off writes nothing at all, so the toggle is checked here as well as at the route.
4. Read the published version's `content` — the `type` is the *row's*, which is the only place it is stored; a `publishedVersionId` naming a version that is no longer there is step 2's path again — extract (§4), and write **one `bulkWrite`**: an upsert per entry keyed on the unique index, plus one `deleteMany` of `{ projectId, envId, key, locale, sectionId: { $nin: [...the sectionIds just written] } }`. One round trip, and the delete is what retires a heading somebody removed. The write is run a second time if a unique index refuses it: a rebuild and a publish of the same page arriving together can both miss a section's row and both try to insert it, and an ordered `bulkWrite` that gave up on `E11000` would abandon the sections after it.
5. Bump the environment's generation.

The **folder settings are read from the `_index`'s published version**, `source: 'published'` — the read `FoldersService.effectiveSettings` documents as "the only thing delivery may read", and search is a delivery surface. A folder's `searchable` is a fact about what the public web is served, not a private note an editor keeps, so it moves when the folder's metadata is published, exactly as `defaultSchema` and every other folder setting is meant to move for a reader. An editor who switches search off for `docs/internal/` publishes that `_index` to make it so, which is the same gesture they already make to change anything else a reader sees. The **document-level** flag is not this: `row.searchable` is a field on the row, it needs no publish, and §5.4's `SEARCHABLE_CHANGED` carries it the moment it is saved.

That is also what decides which event §5.3 hangs on: publishing an `_index` raises `PUBLISH_CHANGED` and only that, where `FOLDER_SETTINGS_CHANGED` is raised by `announceSettings` on a save and therefore names a version this slice never reads.

**One correction to the claim this ruling rests on.** No caller in the API passes `source: 'published'` today — `delivery-query.service.ts`'s `effectiveSchemas` and `resolver.service.ts`'s `folderDefaultFor` both call `effectiveSettingsFor` with the default, so delivery's own `defaultSchema` is in fact resolved from the *current* `_index`, despite `SettingsSource`'s docblock saying published is what delivery may read. This slice is the first caller of `'published'`. The binding here is to that documented contract, which is what the parameter exists for; delivery's schema read disagreeing with it is a bug of delivery's own, recorded in §13 rather than fixed here.

References are **not** inlined. A page that `$ref`s a component is indexed with the `{ $ref }` object skipped, and the component is indexed under its own key. A reader searching for text that lives in a component finds the component, not the page that embeds it. Recorded in §13; inlining would mean every publish of a component reindexes its whole referrer closure, which is the shape `invalidateReferrers` already shows is a query rather than a lookup.

### 5.3 A folder's settings

A `PUBLISH_CHANGED` whose `key` is an `_index` runs the **subtree pass** for the folder that `_index` belongs to — `indexFolderOf(key)`, the same helper `announceSettings` uses to name a folder. The event says nothing about what moved, so the handler re-evaluates the whole subtree: every document row under `path` in the environment with `publishedVersionId` set, in batches of `REINDEX_BATCH` (100), through §5.2's steps 3–4 — with step 3's folder settings resolved once for each batch through `effectiveSettingsFor`, which is two queries for a hundred keys rather than two per document. Entries appear for documents that just became searchable and vanish for the ones that stopped being. No entry is written for the `_index` itself (§5.2's step 1).

It is the same pass whether the `_index` was published, unpublished or deleted, and that is what closes every hole at once. Publishing an `_index` carrying `searchable: false` hides its subtree; unpublishing or deleting one puts the subtree back under whatever its remaining ancestors say — a delete announces itself through `announceLiveChange` and an unpublish through the publish path, and both raise `PUBLISH_CHANGED`. A *save* of an `_index` raises `FOLDER_SETTINGS_CHANGED`, moves no published version, and correctly moves nothing here.

The pass is bounded by the folder, and at the project root that is the whole environment. It is awaited anyway, unlike the import's rebuild and the toggle-on backfill (§5.1), and the difference is what the caller is doing: publishing a root `_index` with `searchable: false` is somebody deciding their content must stop being findable, and the 200 on that publish should mean it has. It is a rare gesture made deliberately, where an import and a checkbox are neither.

### 5.4 `SEARCHABLE_CHANGED`

**No event carries this today.** `applyMetadata` sets `document.searchable` on the row (`documents.service.ts`), and a save that changes only metadata raises nothing: `announceLiveChange` is called by the delete and revive paths, `announceSchema` by a `_schemas/` write, `announceSettings` by an `_index` write. So an editor who turns `Searchable` off on an already-published page today would leave it in the index for ever.

This slice adds one:

```ts
// apps/api/src/documents/searchable.events.ts
export const SEARCHABLE_CHANGED = 'document.searchable.changed'
export type SearchableChangedEvent = { projectId: string; envId: string; key: string; locale: string }
```

Emitted with `emitAsync` after the commit, by the same save path that calls `announceSchema`, **only when `applyMetadata` actually moved the value** (the row's `searchable` before and after differ). The listener runs §5.2 from step 2.

**Not `PUBLISH_CHANGED` reused**, although it would work: that event means "what this environment serves for this key changed", and a search flag changes no delivery answer. Raising it would purge the key's cached content, and every page that inlines it, on every metadata save that touched a checkbox — retiring answers not one byte of which the flag moves. What it does not save is the generation bump: a search answer is cached under the environment's generation, so the listener bumps it after this event's write exactly as it does after a publish (§6.6). The purge is the saving. A second event with one subscriber is the cheaper lie to avoid.

### 5.5 Rebuilding

```
POST /api/v1/projects/:project/envs/:env/search/reindex   → 200 SearchReindexView   (owner)
```

`SearchController`, guards `ActorGuard, ProjectRoleGuard, EnvironmentParamGuard, SearchReindexRateLimitGuard`, `@RequireRole('owner')`, `@ApiResource('search')` — a new OpenAPI tag, `search`, described as *"Rebuilding the index behind the delivery search route."* — the search *route* is tagged `delivery`, so this tag speaks only for what it holds — ordered after `delivery`. `id: 'search.reindex'`.

It walks every document row in the environment with `publishedVersionId` set, in batches of 100, through §5.2's steps 1–4, then deletes every entry of the environment whose `updatedAt` is older than the moment the pass started. The timestamp rather than the pairs: every entry this pass wrote carries a fresh one, so an older entry is by construction one it did not write — a translation that was unpublished while its siblings stayed live is a row the walk never sees, and collecting its `(key, locale)` would be a set proportional to the environment held in memory to answer a question one comparison already answers. The toggle is re-read between pages and once more before the sweep, and a pass that finds it off stops and drops the environment's entries: a backfill of a large environment outlives the request that started it, and an owner who turned search off has already been answered that the text is gone. Answers `{ documents, entries }` — how many documents were considered and how many entries the index now holds for the environment. `documents` counts **distinct keys**, not document-locales: a page published in two locales is one document, and its translations are what `entries` counts. **Idempotent**: running it twice writes the same rows and answers the same counts.

- **Synchronous.** The API's only background machinery is the webhook outbox worker, and a job runner is a slice of its own. The work is one bulk write per hundred documents, and the rate limit is what bounds the cost.
- **Rate limited** to 5 an hour, keyed on the **environment** rather than on the credential (`SearchReindexRateLimitGuard = RateLimitGuard.with({ keyOf: req => 'search-reindex:' + environmentOf(req)._id })`). The cost belongs to the environment, and two owners pressing the button must not buy ten passes between them. The 429 is the platform's usual one.
- 422 `_form` `Turn search on for this project first.` under the heading `Could not rebuild the search index.` when `settings.search.enabled` is false. Rebuilding an index that is about to be dropped is not a thing to let somebody wait for. Checked in the handler, after the guards, so the limiter's 429 still comes first: the budget belongs to the environment and a caller past it is told so whatever the request would have done.
- The environment's delivery-cache generation is bumped after the pass, the same bump every handler of the listener performs and for the same reason: a search answered from the index as it was is retired along with the rebuild that moved it.

Three ways to reach it: the dashboard's button (§9), the route directly, and nothing else. No CLI command in this slice — `@quillet/cli` mirrors content operations, and a maintenance route is not one.

### 5.6 The project toggle

`settings.search.enabled`, a boolean, **default true** — an absent `search` key and an absent `enabled` both read as true, so every project that exists today has search on.

A project's `settings` is otherwise opaque to the API (`ProjectsController`'s `settings` schema checks the shape of the container and its 64 KB ceiling and nothing else). This slice **reserves one key inside it**: `settings.search`, which is parsed as `z.strictObject({ enabled: z.boolean('Choose yes or no.') })` on create and update when present. A bad value is a 422 on the dotted path `settings.search.enabled`, which is the rulings' rule for a nested field. Everything else in `settings` stays opaque. The check runs **after** the generic `settings` schema, so a body whose `settings` is not even an object is refused as `settings` first, by the schema that already owns that. And a `settings` write is a **full replacement** of the bag — `ProjectsService.update` assigns it rather than merging — so `search` has to be re-sent with it or it is dropped along with everything else the write left out; both route descriptions say so, and the dashboard's switch sends the rest of the bag back with the one key it owns.

A reserved key rather than a modelled column on `Project`: the toggle is one boolean a dashboard checkbox owns, `settings` is already carried on every `ProjectView` and already loaded by `ProjectRoleGuard` and by `DeliveryKeyGuard`, and a migration for one boolean buys nothing. The cost is that the API now reads a key out of a bag it documents as opaque, which is why it is written down here and in the route's OpenAPI description.

`ProjectsService.update` raises, after the commit and only when the resolved value moved:

```ts
export const PROJECT_SEARCH_CHANGED = 'project.search.changed'
export type ProjectSearchChangedEvent = { projectId: string; envIds: string[]; enabled: boolean }
```

`envIds` for the reason `ProjectLocalesChangedEvent` carries them: the setting is the project's and everything indexed and cached is addressed per environment.

- **Off** → `deleteMany({ projectId })` across every environment, and a generation bump for each, **awaited**: the 200 on the `PATCH` is the owner's evidence that the text is out of the database, which is the whole point of the switch. The index is dropped rather than left dormant.
- **On** → a `deleteMany` of the environment's entries, awaited, and then §5.5's pass for each environment, run from the listener and **not awaited** (§5.1). The delete is a no-op by construction — a publish into a project with search off writes nothing (§5.2) and the toggle's own delete emptied the rest — and is made anyway, because the one state in which it is not a no-op is a previous toggle-off whose delete failed, which is precisely the state in which turning search back on must not make withdrawn text findable again ahead of the rebuild. A project with a large environment sees hits appear over the following seconds rather than at once; the Rebuild button is there for an owner who wants to know it has finished.

Delivery reads the flag from the project the key guard already loaded, so a search request costs no extra query to decide whether search exists (§6.5).

### 5.7 Consistency

The listener runs **after the commit**, exactly as the cache listener does, and for the same reason: an index write inside the transaction is one a concurrent read can see before the content it describes exists.

That leaves one window: a crash between the commit and the index write. The delivery cache survives it by its TTL — an entry expires and the next read is correct. **The search index has no TTL and does not heal itself.** A missed publish leaves a page out of the index, or leaves a withdrawn page in it, until somebody rebuilds. That is the whole reason §5.5 exists as a route with a button on it, and the reason the failure is logged with the key and the environment in it. It is a deliberate trade: the alternative is a transactional outbox for index writes, which is the webhook outbox's machinery again for a consumer that is in the same process.

A missed **unpublish** is the one that matters, and it is bounded: an entry names a `key`, and delivery's own read of that key is what a site does with a hit. A hit for a page that is no longer published is a link to a 404, not a leak of its body — the snippet is the only text a search answer carries, and §3.4 caps it. Said plainly in §11.

## 6. Delivery

```
GET /d/v1/:project/:env/search?q=&locale=&prefix=&tags=&limit=&offset=
```

A third handler on `DeliveryController`, under the same three guards in the same order, `@ApiResource('delivery')`, `id: 'delivery.search'`, `errors: ['unauthorized', 'forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable']` — the same list `content` and `list` carry, and `notFound` is on it for §6.5's toggle. Its query is parsed by `parseSearchQuery` in `delivery/inputs.ts` beside `parseListQuery`, sharing `parsePrefix`, `parseTags` and `resolveLocale` — one grammar for a prefix and a tag filter across the two routes that take them.

**Modules.** `SearchCoreModule` registers the `SearchEntry` model and provides `SearchQueryService` (the read) and `SearchIndexService` (the write); `DeliveryModule` and a new `SearchModule` — the management controller and `SearchIndexListener` — both import it. The split is `PreviewCoreModule`'s, for the same reason `delivery.module.ts` exists: delivery may gain the ability to read the index without gaining the module that writes it.

### 6.1 Parameters

| Parameter | Rule | Refusal |
|---|---|---|
| `q` | Required, 1–200 characters after trimming — and `required: true` in the contract, so a generated client cannot omit it | Missing or empty: 422 on `q`, `Enter something to search for.` Longer: 422 on `q`, `Use at most 200 characters.` |
| `locale` | As everywhere: defaults to the project's default, must be one of the project's | The existing `resolveLocale` sentence |
| `prefix` | `parsePrefix`: slash-terminated or `''` | 404 `Not found.`, as on `list` |
| `tags` | `parseTags`: comma-separated, ≤ 16, lowercased and sorted | The existing tag sentences, on `tags` |
| `limit` | 1–50, default 10 | 422 on `limit`, `Ask for between 1 and 50 results.` |
| `offset` | ≥ 0, and `offset + limit` ≤ 200 | 422 on `offset`, `Search reaches the first 200 results.` |
| `preview`, `at` | Refused (§6.5) | 422 on the parameter given, `Search covers published content only.` |

The 422 heading is `Could not search the content.` (`COULD_NOT_SEARCH`, beside `COULD_NOT_READ` and `COULD_NOT_LIST`).

`prefix` reaches only what delivery can already see: `_index` and `_schemas/…` have no entries at all (§5.2), so `?prefix=_schemas/` is a well-formed question with an empty answer, exactly as it is on `list`.

### 6.2 The window

`SEARCH_WINDOW = 200`. One query reads at most 200 entries per locale, and `total` counts the merged window. There is **no deep paging**: a caller cannot reach the 201st hit, and `total` is exact for everything a caller can reach.

The alternative is an exact count over the whole match set plus a sort of it, and the sort is the problem: a sort on `{ $meta: 'textScore' }` cannot be served by the index, so Mongo sorts the matches in memory. A window is what keeps a one-word query against a large environment from being an in-memory sort of the environment. A reader who has paged 200 results deep is not reading, and a site that needs more than that needs a different engine.

### 6.3 The query

Per locale:

```js
db.search_entries.find(
  { projectId, envId, locale, $text: { $search: q, $language: languageFor(locale) },
    ...(prefix ? { folders: prefix } : {}),
    ...(tags.length ? { tags: { $all: tags } } : {}) },
  { score: { $meta: 'textScore' }, key: 1, title: 1, heading: 1, sectionId: 1, text: 1,
    locale: 1, updatedAt: 1 },
).sort({ score: { $meta: 'textScore' }, updatedAt: -1, key: 1, sectionId: 1 }).limit(SEARCH_WINDOW)
```

`prefix` matches `folders` by **equality on an array member**, not by a regular expression and not by a range: `folders` holds every ancestor, so `?prefix=docs/guides/` is `{ folders: 'docs/guides/' }`. A regular expression built from a caller's string is exactly what §11 forbids, and a range over a slash-terminated path is a comparison whose correctness depends on where `/` sorts.

### 6.4 The locale, and the fallback to the default

Delivery's whole-document rule: a key with nothing published in the requested locale is served the default locale's content (`resolver.service.ts`'s `decide`, `fallbacks: ['*']`). Search has to agree, or a German reader searching a half-translated site finds nothing for the pages they can in fact read.

Entries carry the locale they were written in and nothing else. The answer is **two queries and a merge**:

1. Query the requested locale. Those hits carry `locale: <requested>` and no `fallbackLocale`.
2. Where the requested locale is not the default, query the default locale the same way, with **its** `$language`.
3. Collect the distinct keys of (2)'s hits and ask one more question, of `documents` rather than of the index: which of them have **a published translation** in the requested locale — `documents.distinct('key', { projectId, envId, locale: requested, key: { $in: candidateKeys }, publishedVersionId: { $ne: null }, deletedAt: null })`. Drop every hit of (2) whose key is in that set.
4. Merge, sort by score then `updatedAt` desc then `key` then `sectionId`, slice `[offset, offset + limit)`.

Step 3 is the load-bearing one, and it is about *what delivery serves*, not about matching: a key whose German page exists but does not match the query must not be answered with its English text, because a reader clicking that hit is served the German page, which does not contain what the snippet promised. The question is asked of `documents` — a live, published row in the requested locale — and **not** of the index, because delivery serves a published translation whether or not it is `searchable`: a translation the editor hid from search would otherwise have no entry, and the default locale's hit would survive to send a reader to the very page that was hidden, under a snippet in another language. It is bounded by the window (at most 200 keys) and is served by the documents' unique index `{ projectId, envId, key, locale }` — `projectId` and `envId` by equality, `key` by the `$in`'s bounds and `locale` by equality after it; `publishedVersionId` and `deletedAt` are filters on the rows it finds. There is no `{ projectId, envId, locale }` prefix on any index here, and none is wanted: the question is asked about a named set of keys.

A surviving (2) hit carries `locale: <default>` and `fallbackLocale: <default>` — the same shape `_meta.fallbackLocale` has on a content read, so a site that already branches on one branches on the other.

The two queries' scores are **not strictly comparable**: they are computed by different stemmers over different text, and `textScore` has no absolute meaning anyway (§6.6). The merge sorts by them regardless, because the alternative — two blocks, translations first — would bury a perfect match under a weak one for the only readers this feature exists for. What the merge *does* guarantee is that a requested-locale hit sorts before a fallback hit of **equal** score: the language the reader asked for is the tiebreak before `updatedAt`. Recorded in §13.

**Why not a precomputed `servedLocales[]`.** An entry could carry every locale it may be served to, making the whole thing one query. It was rejected for two reasons, and the second is fatal. First, the fan-out: publishing the German page has to rewrite every entry of the English one for that key to remove `de-DE`, and adding a locale to the project rewrites every entry in every environment — a maintenance cost proportional to the content on a change that is about the project. Second, **the language**: an English entry queried under German stemming is an entry the query cannot reach, so a single query over both locales would have to pick one `$language` and be wrong about the other. Two queries is not the cheaper implementation; it is the only correct one while the index stems per language.

### 6.5 Refusals

The first two are checked on the **raw** query, before anything else is parsed: a request that is wrong in two ways is told about the parameter this route does not answer rather than about the one it could correct, and a repeated `?preview=a&preview=b` — which Express hands over as an array — gets the same sentence rather than a type complaint.

- `?preview=` → 422 on `preview`, `Search covers published content only.` A preview token is scoped to one document and one locale (or, on `list`, to an environment): there is nothing for it to open here that would not be "search every draft in the environment", which is a wider grant than anything the token spec issued. A site previewing a draft keeps searching the published index, which is what the draft-preview spec's §3 already says the documentation site does.
- `?at=` → 422 on `at`, the same sentence. The index stores one state, the present. Answering an instant would mean indexing every version, and answering it *from the present index* would be a lie with a timestamp on it.
- Search **off** for the project → 404 `Not found.` — the route does not exist for this project. Not a 422 and not an empty list: a project that turned search off has not asked a question badly, and an empty `hits` array would have a site render "No results" for every query for ever.
- 429 from `DeliveryRateLimitGuard`, the per-key budget every delivery route shares. No second budget: a search costs more than a content read, but it is capped by §6.2's window and by §3.4's entry sizes, and a second counter is a second thing to tune.

An **empty** `preview=` or `at=` is read as absent rather than refused, exactly as `parseToken` and `parseAt` already read it on the other two routes and for the same reason: a client assembling a query string from optional values writes the parameter for a value it does not have.

### 6.6 The answer, and what caches it

```jsonc
{
  "hits": [
    { "key": "docs/cms/publishing", "title": "Veröffentlichen", "heading": "Promotion einer Umgebung",
      "anchor": "promotion-einer-umgebung", "snippet": "…vor einer Promotion vergleicht das CMS…",
      "score": 3.75, "locale": "de-DE" },
    { "key": "docs/cms/environments", "title": "Environments", "heading": null,
      "anchor": null, "snippet": "Every project has at least one environment…",
      "score": 1.2, "locale": "en-US", "fallbackLocale": "en-US" }
  ],
  "total": 12,
  "_meta": { "q": "promotion", "locale": "de-DE", "limit": 10, "offset": 0 }
}
```

`SearchHit` and `SearchResult`, `z.strictObject` in `delivery/views.schema.ts`, registered in `openapi/components.ts`, checked against a real response by the views e2e like every other view.

- `heading` is `null` on a document-level hit, and `anchor` is `null` with it — a site appends `#` + `anchor` only when there is one. The two are null together, always, which is worth an assertion.
- `anchor` **is** `sectionId`: one stored field, served under the name a site uses. Storing both would be two spellings of one fact and a chance for them to disagree.
- `fallbackLocale` is present only on a hit served from the default locale (§6.4). `locale` is always the locale the text was written in, which is `_meta.locale` only when they agree.
- `score` is Mongo's `textScore`, passed through. It is comparable within one answer and meaningless across two, and the OpenAPI description says so — a site that sorts by it or shows it is using it right; a site that thresholds on it is not.
- `snippet` is **plain text** (§6.7). No `<mark>`, no HTML, nothing to escape. The site marks the terms itself, which is the only way the marking can match the site's own tokenisation, and it is what keeps this answer from being something a consumer must sanitise.
- `total` is the merged window's size (§6.2): a 200-entry window **per locale**, so ≤ 400 where a fallback list was merged in, and exact for everything a caller can reach — which `offset + limit ≤ 200` caps at 200 either way.

**Caching.** `withCacheHeaders(..., 'live')` — the same `public, max-age=60, s-maxage=300, stale-while-revalidate=60` and the same weak ETag from `contentHash(result)` that `list` answers, with `Vary: Authorization`. A search answer is public, changes when a publish changes it, and a 304 on a repeated query is the cheapest possible answer.

Redis through `DeliveryCacheService.remember`, keyed:

```
s1:{projectId}:{envId}:{generation}:{locale}:{prefix}:{tags}:{limit}:{offset}:{q}
```

The generation is the environment's, read the same way a listing's is, so a publish retires every cached search of the environment with the one `INCR` it already performs — and `remember`'s `setIfGeneration` closes the same lost-update race for a search that it closes for a listing. `q` goes into the key **exactly as parsed — trimmed and nothing else**. Two reasons, and only one of them is about Mongo: inside a quoted phrase the spacing *is* the question, so `"revalidate webhook"` and `"revalidate  webhook"` are different `$text` queries; and the cached payload echoes `_meta.q`, so an entry shared between two spellings would hand the second caller the first caller's spelling of their own question. Case is deliberately not folded for the second reason alone, at the stated price of two entries for one answer where Mongo would have matched both. It is the last segment because it is the one that may contain a colon.

One ordering hazard, and its answer. `DeliveryInvalidationListener` bumps the generation on `PUBLISH_CHANGED`, and `SearchIndexListener` writes its entries on the same event — in whichever order the emitter runs them. If the bump lands first, a search arriving in between is computed from the old index and stored under the *new* generation, where nothing will retire it for an hour. So **`SearchIndexListener` bumps the generation itself, after its write**, on every handler that changed anything (§5.1). The second bump costs one `INCR` per publish and makes the ordering of the two listeners irrelevant, which is the only way to be right about it without coupling them.

`?preview=` and `?at=` never reach the cache because they never reach the handler.

### 6.7 Snippets

Made from the entry's `text`, server-side.

`terms(q)`: lower-case, cut on **whitespace first**, drop every token that opens with `-` and strip `"` from the rest (Mongo's negation and phrase syntax — a negated term is matched *against* and must not be highlighted, while a quoted phrase's words are matched and must be), then split what is left on anything that is not a Unicode letter or digit, drop tokens shorter than 2 characters, keep the first `MAX_SNIPPET_TERMS` (10). Whitespace first because it is the only place a `-` can mean negation: split on non-letters straight away and there is nothing left to tell `-draft` from `draft`, so every negated term would be highlighted.

`snippet(text, terms)`: find the earliest index at which any term occurs (case-insensitive); start the window `SNIPPET_WIDTH / 3` characters before it, clamped to 0; take `SNIPPET_WIDTH` (180) characters; prefix `…` if the start moved and suffix `…` if the end is short of the text. Both edges are stepped **back** off a surrogate pair — a start landing on a low surrogate moves back one unit so the character the reader can see is kept whole, and an end whose last unit is a high surrogate moves back one so the orphan is dropped, which is also what keeps the answer inside `SNIPPET_WIDTH` — so an emoji at either edge is kept whole or dropped whole rather than answered as half a character. Grapheme clusters beyond a surrogate pair (a combining mark, a ZWJ sequence, a flag) are still cuttable, and that is a known limit (§13). No match — a hit that matched on `title` alone, or on a stem whose surface form differs — starts at 0, which is the beginning of the section and the most useful thing to show.

This is the documentation site's `snippetFor` with the marking taken out, and it is deliberately the same function so the site's results look the same after the switch. Matching on the *stem* rather than on the typed term is a known limit (§13): a query for `publishing` matches an entry containing `publish`, and the snippet then has nothing to centre on and shows the opening of the section.

## 7. Ranking

`textScore`, which is Mongo's per-field term frequency scaled by §3.2's weights, summed. Ties break by `updatedAt` descending, then `key` ascending, then `sectionId` ascending — the last two so a page of results is stable across two identical requests, which is what makes an ETag and a cache entry mean anything.

There is **no fuzzy matching and no prefix matching**. The documentation site's MiniSearch has both (`prefix: true, fuzzy: 0.2`), so this is a real regression on that site: typing `publis` finds nothing where it used to find "Publishing", and a typo finds nothing at all. Mongo's text index cannot do either. It is recorded in §13 rather than worked around, because every workaround — an `$or` of `$regex` prefixes, an n-gram field, a second engine — is either the injection surface §11 forbids or a bigger slice than this one. The site's search box is a form with a submit, not an as-you-type dropdown, which is what makes it survivable.

Stemming is what carries the common case: `publish`, `publishes`, `published` and `publishing` are one term in an English entry.

## 8. SDK

`@quillet/sdk`, `src/core/client.ts`:

```ts
export interface SearchOptions {
  locale?: string
  /** A slash-terminated folder path; only documents under it. */
  prefix?: string
  /** Every tag a document must carry. */
  tags?: string[]
  /** 1–50, default 10. */
  limit?: number
  /** 0-based; `offset + limit` may not exceed 200. */
  offset?: number
}

export interface SearchHit {
  key: string
  title: string
  heading: string | null
  anchor: string | null
  snippet: string
  score: number
  locale: string
  /** Set when the hit came from the project's default locale instead. */
  fallbackLocale?: string
}

export interface SearchResult {
  hits: SearchHit[]
  total: number
  _meta: { q: string; locale: string; limit: number; offset: number }
}

search(q: string, options?: SearchOptions): Promise<SearchResult>
```

On `QuilletClient` beside `get`, `list`, `walk`, `tree`. `prefix` goes through `assertPrefix`, as `list`'s does. It takes no `at` and no `preview` — the API refuses both, and offering an option whose only outcome is a 422 is offering a mistake. It is **cacheable** in the SDK's own `ResponseCache` under its URL, like a listing, and the URL carries every parameter that changes the answer.

The types are hand-written in `src/core/types.ts` ahead of the wire — the same note `ResolvedMeta['preview']` carries — and become `Schemas['SearchHit']` / `Schemas['SearchResult']` after the next `npm run api:sync`.

**The Next adapter** (`src/next/index.ts`): `routesFor` gains `search: ${root}/search`, `isRead` accepts `url.pathname === routes.search`, and `tagsFor` answers `['quillet', 'quillet:<project>/<env>', 'quillet:search:<project>/<env>']` for it. One tag for every query rather than one per query string: the queries are unbounded and a site cannot enumerate them to revalidate, while what invalidates all of them is the same event. The route's full path is anchored the same way the other two are, for the same reason `routesFor`'s docblock gives.

**Revalidation.** A site's webhook endpoint calls `revalidateTag('quillet:search:<project>/<env>')` on any `content.published`, `content.unpublished` or `content.deleted` envelope — the same events that already move `quillet:<key>` and `quillet:list:…`. Nothing new is needed on the CMS side: the webhook payloads are unchanged, and the mapping is the consumer's.

## 9. Dashboard

Two controls, and nothing else in this slice.

- **Settings › Project** (the settings page's first tab, `routes/_app/p.$project/settings/index.tsx`) gains a **Search** section with one switch, `Let sites search this project's published content.`, writing `settings.search.enabled` through the existing `PATCH /projects/:project`. Owner only, like the rest of that page. Turning it off shows a confirm: `Turning search off deletes this project's search index. Turning it back on rebuilds it.`
- Beside the switch, **Rebuild search index** (owner), disabled while the switch is off, calling `POST …/search/reindex` and reporting `Indexed <n> documents.` on success. Its 429 shows `You can rebuild the index five times an hour. Try again later.` It rebuilds the project's **default** environment — the one a site is almost always reading — and names it on screen (`Rebuilds Main.`) rather than leaving it implied; the route is per environment because the index is, and an owner who needs another one calls it directly.

Both live in a `SearchPanel` under the project form, inside the settings page's owner branch — so an editor, who is shown "Only an owner can change this" instead of the page, never sees either control. The panel writes through `useUpdateProject` and then invalidates the router, because the project it draws comes from the shell's loader: a write that only reached the query cache would leave the switch showing the value it had before it was pressed.

The document editor's `Searchable` select (`metadata-choice.tsx`, `metadata-form.tsx`) and the folder settings' `searchable` are **unchanged**. They already exist, they already mean this, and this slice is what finally makes them do something.

The msw double answers both routes with the same envelopes.

No search box in the dashboard. That is the internal half (§1).

## 10. Configuration

Nothing new. No environment variable, no index build step beyond Mongoose's own `ensureIndexes`, no new service in `docker-compose.yml`. The text index is built on the collection the first time the model is registered, which for an empty collection is instant and for a rebuild is the deploy's cost, once.

## 11. Security

- **Injection.** `$text: { $search: q }` takes `q` as a **string value**, never as a fragment of a query object and never as a regular expression. `q` is capped at 200 characters and is otherwise passed through — Mongo's own grammar inside it (`"a phrase"`, `-excluded`) is a feature, and it cannot reach the query document. `prefix` matches an array member by equality and `tags` by `$all`; **nothing in this feature builds a regular expression out of a caller's string**, which is the rule the whole route is written to, and the one that would otherwise make an unbounded ReDoS out of a public endpoint (v1 §13 records the same concern for schema `pattern`s).
- **No draft is ever indexed.** The listener reads `publishedVersionId`'s version and nothing else, and the route refuses `preview` and `at`. There is no code path from a draft to an entry.
- **The index carries no policy.** No `searchable`, no `syncSource`, no `_index` and no `_schemas/…`, for the reason `parseDeliveryKey`'s docblock gives: a project's rules about its own content are the management API's business. A hit carries a key, a title, a heading, an anchor, a snippet, a score and a locale — every one of which is already on the public web for anybody who can read the page.
- **Entries die with what they describe.** Unpublish and delete take them (§5.2), an environment deletion takes the environment's, the toggle takes the project's, a removed locale takes its own. The one thing that does not clean up by itself is a missed event, and §5.5 is its repair.
- **Bounded cost.** Per entry by §3.4, per query by §6.2's window and by the compound index's project-environment-locale prefix, per key by the delivery rate limiter. A stranger with a delivery key can spend their own budget and nobody else's.
- **A stale hit is a broken link, not a leak.** The worst outcome of a missed unpublish is a hit for a page delivery will refuse, and the only text in it is a 180-character snippet.
- **The toggle is a 404, not a filter.** A project with search off has no entries and no route; there is nothing to get wrong twice.

## 12. Testing

**Unit**

- Markdown extraction: sections split at `h2` and `h3` and not at `h1` or `h4`; code fences and inline code kept; image alt excluded; a document with no headings gives one entry; the document entry holds every section's text; the caps cut at a whitespace boundary and never mid-codepoint; the 51st section produces no entry and its text is still in the document entry.
- `heading-slug.ts` against `heading-slugs.json`, the same vector the SDK's test asserts (§4.2), including the duplicate-suffix pass.
- JSON extraction: string leaves in order; `$ref` and `$asset` objects skipped whole; asset URLs and hex ids dropped — both the absolute form and the origin-less path, while another host's URL that merely *ends* with that path is kept; depth and leaf caps.
- `languageFor`: every mapped subtag, a region subtag ignored (`de-AT` → `german`), an unmapped one → `none`, a malformed one → `none`.
- `terms(q)` and `snippet(text, terms)`: the window, the ellipses, a term at the start, a term past the window, no match → the opening, a negated term not centred on, a phrase's words centred on.
- The merge (§6.4) as a pure function over two hit lists and a key set.

**API e2e** (`search.e2e-spec.ts`, and additions to `delivery.e2e-spec.ts`)

1. Publish a Markdown page; a query for a word in its second section answers a hit whose `anchor` is that heading's slug and whose `key` is the page.
2. Unpublish it; the same query answers nothing. Delete another; the same.
3. `searchable: false` on `docs/internal/_index`, **published**, hides every page under it; the same `_index` merely *saved* hides nothing, and the sibling folder is untouched either way. Unpublishing that `_index` brings the subtree back.
4. A document's own `searchable: false` on a published page removes it, with no publish in between (the §5.4 event).
5. Restoring `searchable` to `inherit` brings it back.
6. Fallback: a key published in `en-US` only is found by a `?locale=de-DE` query, with `fallbackLocale: 'en-US'`; publishing a `de-DE` translation that does **not** contain the query's terms makes that hit disappear rather than persist in English.
7. `?prefix=docs/guides/` excludes a sibling folder; `?prefix=_schemas/` answers empty; a malformed prefix is 404.
8. `?tags=` filters by `$all`.
9. The toggle off → 404 and the project's entries are gone; on → the entries are back and a query finds them.
10. `q` missing, `q` over 200, `limit` 0 and 51, `offset + limit` over 200 — each the exact field and sentence from §6.1.
11. `?preview=<a valid token>` → 422 on `preview`; `?at=` → 422 on `at`.
12. Caching: two identical queries answer the same `ETag`; `If-None-Match` answers 304; a publish between them changes the answer and the tag — which is the generation bump of §6.6 asserted from the outside.
13. Caps: a page with a 200 KB body indexes and is findable by a word in its first section; the answer's snippet is ≤ 180 characters plus ellipses.
14. `POST …/search/reindex`: owner 200 with counts, editor 403, API key 403, twice in a row answers the same counts, six times in an hour is a 429, and with the toggle off a 422 on `_form`. A row deleted out from under the index (directly in Mongo) is gone after a rebuild.
15. OpenAPI drift: `/d/v1/{project}/{env}/search` and `/api/v1/projects/{project}/envs/{env}/search/reindex` added to `ROUTES` in `test/openapi.spec.ts`, `npm run openapi` byte-for-byte, `npm run api:types`.

**SDK unit**: `search()` builds the URL with every parameter; `assertPrefix` refuses a bad prefix; the answer is cached and a second call does not fetch; `tagsFor` on a search URL answers the three tags; `isRead` accepts `/search` and still refuses `/d/v1/search/assets/<id>` for a project named `search`; `headingSlug`/`headingSlugs` against the shared vector; `renderMarkdown(md, { headingIds: true })` emits the same ids and the default emits none.

**Consumer smoke**: the documentation site's own repository (`docs/superpowers/specs/2026-09-21-cms-search-design.md`) — a query finds a published page, an unpublished edit is not found, a `searchable: false` folder is hidden, and a fallback-locale hit is served.

## 13. Not in this slice, and known limits

- **The dashboard's internal search** (§1). This is slice 4's external half.
- **No fuzzy and no prefix matching** (§7). The documentation site loses both when it switches.
- **Stems, not terms.** A hit may match on a stem whose surface form is nowhere in the snippet, so the snippet shows the opening of the section instead.
- **No deep paging.** 200 results is the end of the list, and `total` says so (§6.2).
- **References are not inlined** (§5.2). Text that lives in a component is found under the component's key, not under the page that embeds it.
- **The schema cannot exclude a field** (§4.3). `searchable` is the only exclusion, at document and folder level.
- **Delivery's own `defaultSchema` is still resolved from the *current* `_index`**, although `SettingsSource`'s docblock reserves `'published'` for delivery and no caller passed it before this slice (§5.2). Search reads `'published'`; making delivery's schema read agree is a fix for the slice that owns that read.
- **A folder's `searchable` needs a publish** (§5.2). An editor who saves `searchable: false` on an `_index` and stops there has changed nothing the public sees, which is the same rule as every other folder setting and is worth saying in the dashboard's folder form one day.
- **Only the languages Mongo's community build stems.** Everything else is indexed as whole words (§3.3), which is a worse answer and not a wrong one.
- **A missed event needs a rebuild** (§5.7). There is no TTL and no self-healing.
- **One index per collection**, which is why the dashboard's half gets its own (§3.1).
- **`_index` and `_schemas/` are never searchable**, so a folder's description is not findable even though `list` serves it.
- **The 200-entry window is per locale**, so a merged answer may read 400 entries. It is still two bounded index scans.
- **Scores from two locales are merged although they are not comparable** (§6.4). A fallback hit's position in the list is approximate; equal scores put the requested locale first.

## 14. Success criteria

1. A site asks one HTTP question and gets back the pages that answer it, with the fragment to scroll to.
2. Publishing a page makes it findable within the same second a publish already makes it readable; unpublishing it makes it unfindable in the same breath.
3. `searchable: false` on a folder or a document is honoured everywhere, with nothing downstream having to filter.
4. A project can turn the whole thing off and have its text leave the database.
5. The documentation site deletes its own index and its search page looks the same (`docs/feature-status.md`'s "advanced search" row moves from `deferred` to `implemented` for the external half, with the internal half named).

## 15. Open questions resolved

Rulings taken while drafting, each one a thing that could reasonably have gone the other way:

- **`search_entries` is its own collection**, not fields on `documents`: MongoDB allows one text index per collection, and the dashboard's internal search needs the other one (§3.1).
- **The text index is compound on `projectId, envId, locale`**, which bounds every query to one tenant's one environment's one locale; `tags` and `folders` are ordinary predicates, because a compound text index may not carry a multikey field (§3.2).
- **The language is per entry, mapped from the locale**, unmapped ones `none`, and the query passes the same mapping — stemming that disagrees between write and read is an index that cannot be read (§3.3).
- **`anchor` is stored once, as `sectionId`**, `''` for the document entry and served as `null` — two fields holding one fact is a chance for them to disagree (§3.1, §6.6).
- **`folders[]` replaces a single `folder` column**, so `?prefix=` is an equality match on an array member rather than a regular expression or a range (§3.2, §6.3).
- **The document's own entry holds all of the text**, not its first paragraph: a query whose terms straddle two sections would otherwise match nothing (§4.1).
- **`remark` in the API, not a regex stripper**: a stripper's failures are silent relevance bugs, and §2's Markdown contract is already defined as what `remark-parse` + `remark-gfm` read (§4.1).
- **The slug algorithm is the documentation site's**, exported from the SDK as `headingSlug`/`headingSlugs`, duplicated in the API because the API may not depend on the SDK, and held together by a shared test vector — `renderMarkdown` emits ids only under a new `headingIds` option, default false, so no consumer's HTML moves (§4.2).
- **Folder `searchable` is read from the `_index`'s *published* version**, `source: 'published'`, the read `SettingsSource` reserves for delivery: a folder's search policy is part of what the public web is served, so it takes effect when the folder's metadata is published. The document-level flag is a row field and stays immediate through `SEARCHABLE_CHANGED` (§5.2, §5.4).
- **A new `SEARCHABLE_CHANGED` event**, rather than reusing `PUBLISH_CHANGED`, because nothing carries this today and reusing it would invalidate delivery caches for a change no delivery answer reflects (§5.4).
- **The subtree pass hangs on `PUBLISH_CHANGED` for an `_index` key**, and `FOLDER_SETTINGS_CHANGED` is not subscribed to at all: publishing is what moves the version this slice reads, and a publish, an unpublish and a delete of an `_index` all raise `PUBLISH_CHANGED` where a save raises only the other one (§5.3).
- **`settings.search.enabled` is a reserved key inside the opaque `settings` bag**, validated as `{ enabled: boolean }` with a 422 on the dotted path, rather than a modelled column (§5.6).
- **Turning the toggle off deletes the entries** rather than leaving them dormant, and the delete is awaited where the backfill is not (§5.1, §5.6).
- **The reindex is synchronous, owner-only and rate-limited per environment**, not per credential — the cost belongs to the environment (§5.5).
- **Search has no TTL and does not self-heal**; the rebuild route is the repair, and that is why it has a button (§5.7).
- **`preview` and `at` are 422, and the toggle is 404** (§6.5).
- **Two queries and a merge for the locale fallback**, not a precomputed `servedLocales[]`: the fan-out is proportional to the content, and one query cannot stem two languages (§6.4).
- **The fallback is excluded by the *existence* of a requested-locale entry**, not by whether it matched — a hit whose snippet is in a language the reader will not be served is a lie (§6.4).
- **The two locales' hits are merged into one score-ordered list**, not shown as two blocks, with the requested locale winning ties (§6.4).
- **A publish into a project with search off writes nothing**, so no entries accumulate behind a closed toggle and turning it on is always a backfill (§5.2, §5.6).
- **`total` and paging are capped at a 200-entry window per locale**, because a `textScore` sort is an in-memory sort (§6.2).
- **The snippet is plain text**; the site marks the terms, because only the site knows how it tokenises (§6.6, §6.7).
- **`SearchIndexListener` bumps the delivery cache generation itself, after its write**, so the order the two listeners run in stops mattering (§6.6).
- **The SDK tags a search read `quillet:search:<project>/<env>`** — one tag for every query, because the queries are unbounded and what invalidates them is one event (§8).
- **`search()` takes no `at` and no `preview`**: an option whose only outcome is a 422 is an offer to make a mistake (§8).
- **The dashboard gets a toggle and a button and nothing else** (§9).
- **There is no project-delete event to subscribe to**, because there is no project-delete route; the obligation is recorded for the slice that adds one (§5.1).

## 16. Confirmed at implementation

Rulings made while building this, each one a place the design left a choice open.

- **The document entry carries each section's *heading* as well as its body.** §4.1 said "every section concatenated"; the headings are in it too, so a query whose terms straddle a heading and the paragraph under it (`"promotion environment"`) matches the page. The section entries are unchanged, and the heading is still separately weighted there.
- **A rebuild sweeps by `updatedAt`, not by the `(key, locale)` pairs it wrote.** §5.5 described collecting the pairs; the pass instead records the instant it started and deletes every entry of the environment older than it, which is exactly "what this pass did not write" in one bounded query rather than a set proportional to the environment held in memory. `SearchEntry` therefore writes `updatedAt` by hand and has Mongoose's `timestamps` off.
- **`SearchIndexService.indexDocument` returns quietly when the project has search off** rather than deleting first. The toggle's own handler has already dropped the project's entries, and a `deleteMany` per publish to confirm it would be a round trip to learn nothing. A missed toggle-off is what §5.5 exists for.
- **`DeliveryCacheService` moved into `DeliveryCacheModule`.** Both listeners bump the same generation, and `SearchModule` reaching it through `DeliveryModule` would have put the public controllers in its import graph. The split is `PreviewCoreModule`'s.
- **The dashboard's Rebuild button rebuilds the project's *default* environment**, and says which one on screen. The route is per environment because the index is; §9 asked for one button, and the default environment is the one a site is almost always reading.
- **`renderMarkdown`'s `headingIds` puts the id on *after* sanitising**, because the sanitizer's schema decides which attributes survive — `hast-util-sanitize` lists `id` in `clobber`, so an id written before it comes out prefixed `user-content-` and names a fragment no `anchor` points at. The default pipeline is byte-identical to the one before this slice, which the SDK's test asserts directly.
- **`SEARCHABLE_CHANGED` is announced for every result of a push**, not only for a created or an updated one. `sync.service.ts` decides a push's status by comparing the body's hash, so re-sending identical bytes with `searchable: false` is `unchanged` — and announcing inside that branch left the hidden page in the index for ever. The announcement is made ahead of the status branches, over every result, which is why `announce`'s docblock now names four exceptions rather than three.

Plus what each task recorded in its own commit. Every one of those is a sentence edited into the section it belongs to, and this is the index of them: §5.1 (moving a project's `defaultLocale` does not re-evaluate a folder's flag — the rebuild is the answer), §5.2 (`type` comes from the document *row*, a dangling `publishedVersionId` takes the delete path, and the bulk write is run a second time if a unique index refuses it), §5.3 (a batch's folder settings resolved once through `effectiveSettingsFor`), §5.5 (the sweep by `updatedAt`, the toggle re-read between pages and before the sweep, the 422 checked after the guards so the limiter's 429 comes first, and the generation bump after the pass), §5.6 (the strict check after the generic `settings` schema, a `settings` write replacing the whole bag so `search` must be re-sent, and the awaited delete before the backfill), §6.1 and §6.5 (`q` is `required` in the contract; `preview` and `at` are refused on the *raw* query before anything else is parsed), §6.4 (how the `distinct` is actually served), §6.6 (the cache key holds `q` exactly as parsed — trimmed and nothing else — and `total` may exceed 200 where a fallback locale was merged in, paging still stopping at 200), §6.7 (`terms(q)` cuts on whitespace first so a negated term can be dropped, and both edges of the window step back off a surrogate pair), §9 (the button names the default environment, and both controls live in the settings page's owner branch), §13 (delivery's own `defaultSchema` is still resolved from the *current* `_index`).
