# Quillet — Environment promotion (slice 6) design

Status: drafted 2026-09-12 from the recommended options, every one of which is taken below as decided; the user asked for recommended options to be taken during development. Extends `2026-09-09-quillet-cms-design.md` (the v1 spec), `2026-09-11-quillet-components-design.md` (slice 2) and `2026-09-12-quillet-file-storage-design.md` (slice 3); where this document is silent, those apply. The epic's brief is one line — "Copy and promote between environments, document cloning, diff, dry-run, subset selection; the deploy-time sync story" — and this is that line written out. A sibling ticket adds environment deletion and the locale catalogue; both are assumed to exist, and §8 says where they touch this.

Versions verified against the registry on 2026-09-12 (`npm view <pkg> version`): `@codemirror/merge` 6.12.2 — the one dependency this slice adds, for the side-by-side diff (§9.4); it is the editor's own family and draws two CodeMirror documents beside each other with the change chunks marked, which is the whole of what a diff here has to do. `msw` 2.15.0 is already in the dashboard. Considered and not adopted: `diff` 9.0.0 (jsdiff) — a text-diff library would need a renderer written for it, and the renderer is what `@codemirror/merge` already is. Nothing is added to the API.

## 1. What this adds

A **compare** is a read-only report of how one environment's content stands against another's, folder by folder and locale by locale, in the vocabulary the CLI's `sync/diff` already uses: a **scope** of `[{ prefix, locales? }]`, and one status per `key@locale`. A **promotion** applies a chosen subset of that report to the target environment in one transaction — the source's current head is copied into the target as a new draft version, a key the source no longer has is deleted in the target, and optionally the promoted heads are published in the same transaction — guarded per entry by the target head the caller last saw, exactly as `sync/bulk` guards a push with `baseHash`. A **clone** creates an environment as a copy of another. Every promotion leaves a **record** the dashboard lists. The dashboard gains a **Promote** screen — source, target, scope, a results table with a diff per row, a footer that promotes the selection — and a **Clone environment** dialog on the environments panel.

Out of scope here: the CLI's `quillet promote` (deferred; §13 records the shape, and the routes are designed so it needs nothing new); promoting *between projects*; scheduling a promotion for later; a promotion that moves only metadata (a promotion copies the head, body and metadata together); a per-field or three-way merge (a promotion overwrites the target's head with the source's, and the diff shows exactly what that overwrite is); renaming environments (keys stay immutable, which is what lets a record store them as strings).

## 2. Concepts

- **The scope is the statement of what the source manages.** The CLI's lesson (v1 §7.1) applies unchanged: "absent in the source" is only a deletion inside a scope the caller has *claimed*, and never outside it. A `blog/` written in the dashboard on `main` and never on `staging` is not deleted by promoting `landing/` from `staging` — `blog/` is not in the scope, so it is not in the report. Inside the scope it *is* reported, as `removed`, because that is the honest answer; whether to act on it is the person's decision, and the dashboard makes a deletion something that is selected on purpose (§9.3).
- **Compare is a read.** It changes nothing, it needs only `content:read`, and running it twice answers the same report. It is what the dashboard shows and what a promotion is later measured against.
- **Promote is one transaction, or none of it.** The `sync/bulk` semantics, taken as they are: every entry is validated before any is applied; the folder policy of the whole set is settled before the transaction opens; a stale base refuses the whole call with 409 `base_mismatch` naming every conflict; a deletion something live still references refuses the whole call with 409 `in_use`; a schema refusal is a 422 keyed by the entry. A promotion of four hundred pages that half-landed would leave `main` in a state nobody asked for and no report describes.
- **A promotion writes drafts, and publishes only when told to.** Without `publish`, the target gains new draft heads and what its readers see does not move — the same rule a push has. With `publish: true` the promoted heads go live in the *same* transaction, so a release is one instant on the target's timeline, exactly as a publish batch is (v1 §4.6).
- **A promoted version is the target's own version.** It is appended to the target document's history with the target's next number, the actor who promoted, and a message that says where it came from; the row carries an `origin` (§3.2) so history can say "Promoted from staging (v7)". Nothing in the source is touched, and the source's version numbers mean nothing in the target.
- **Validation happens in the target.** A body is measured against the schema in force *there* — the target's folder defaults, the target's schema drafts on a write and its published schemas on a publish — because that is where it is about to live. A schema the target lacks is a refusal the caller can fix by promoting the schema too, in the same call (§8.3).
- **Assets are never copied.** They are project-scoped (slice 3 §2); a `{ "$asset": id }` means the same file on every environment, so a promotion carries the pointer and nothing else. This is the reason slice 3 made assets project-wide, and it is honoured here by having nothing to do.
- **A clone is a fresh start, not a history.** It copies heads and collapses history to one version per document (two with drafts): a preview environment does not need the last year of edits, and copying every version of twenty thousand documents would make "clone" the slowest thing in the product. The `origin` on each version says which head it came from.

## 3. Data model

### 3.1 `promotions`

The record of every promotion and clone that committed. A refused call — 409, 422, 403 — writes nothing, because nothing was applied and there is nothing to record.

```
_id, projectId, kind: promote | clone,
fromEnvId, fromKey, toEnvId, toKey,
actor, at, scope[] | null, publish, message,
counts: { created, updated, unchanged, deleted, notFound, published },
entries: [{ key, locale, status, version, published }]
```

- `kind` — `promote` for the route in §5, `clone` for a clone (§6). One collection, because the dashboard's "Recent promotions" list (§9.7) is one list and a clone belongs at the top of a cloned environment's.
- `fromKey`, `toKey` — the environment keys as strings, beside the ids. Keys are immutable and an environment may be deleted by the sibling ticket; a record that named only an id would show "(unknown)" the day after a `staging` was retired and recreated. `toEnvId` is what the listing is indexed on; the keys are what it shows.
- `actor` — `user:<userId>` or `key:<keyId>`, as `Document.createdBy`.
- `at` — the transaction's `now`: for a `publish: true` promotion it is the instant every published version's `publishedAt` carries, so the record and the timeline agree.
- `scope` — the compare scope the call was made under, or `null` when the call named none.
- `message` — the version message that was written, defaulted (§5.1).
- `counts` — the totals the listing shows without reading `entries`. `published` counts the entries this call made live; `0` when `publish` was false.
- `entries` — one per entry of the request, in request order: `status` is the write's result (`created` | `updated` | `unchanged` | `deleted` | `not-found`, §5.3), `version` the number the target holds now (`null` after a deletion), `published` whether this call made it live. At most 500, the batch cap, so a record is at most a few tens of kilobytes. A clone's `entries` is empty — twenty thousand rows describing "created" would be a copy of the environment — and its `counts.created` says how many documents it wrote.

Indexes: `(toEnvId, _id)` — the listing's keyset, newest first by walking the ObjectId descending; `(projectId, _id)` — a project-wide sweep, used by the environment-deletion ticket to drop the records of an environment it removes. No TTL: this is the audit trail, and it is small.

### 3.2 `document_versions.origin`

`DocumentVersion` gains one optional field:

```
origin: { kind: promote | clone, fromEnvKey, fromVersion, promotionId } | null
```

Set only by a promotion or a clone, `null` for every version a save writes. `fromVersion` is the source's version number at the moment of the copy; `fromEnvKey` the source's key as a string, for the reason `promotions.fromKey` is one. Immutable like the rest of the row. No index: it is read with the version, never searched.

### 3.3 One additive field on `VersionView`

`VersionView` gains `promotedFrom: { env: string, version: number, kind: promote | clone } | null` — `origin` without the ids. `kind` is what lets the history list say "Promoted from staging (v7)" for one and "Cloned from main (v3)" for the other (§9.9). Nothing else on the view changes; `GET …/versions/{key}` is otherwise as it was.

### 3.4 What does not change

`environments` is unchanged: a cloned environment is an ordinary row, and whether it was cloned is answered by its first `promotions` record and by `origin` on its versions. `documents` is unchanged: a promoted document is created through the same `writeInSession` as a saved one. `EnvironmentView` is unchanged. `ProjectView` is unchanged: whether the caller may promote is the existing `role`.

## 4. Compare

```
POST /api/v1/projects/{project}/envs/{env}/compare        viewer · content:read
```

`{env}` is the **target** — the environment the report is *about*, and the one a later promotion writes into. The source is in the body. Addressed this way round so the route sits where the promotion's does and so the existing guards apply unchanged: `EnvironmentParamGuard` resolves the target, and a key bound to another environment is already refused on it.

### 4.1 Request

```json
{
  "from": "staging",
  "scope": [{ "prefix": "landing/", "locales": ["en", "de"] }, { "prefix": "_schemas/" }],
  "limit": 200,
  "cursor": null
}
```

- `from` — the source environment's key. 422 `from`: `No such environment.` when the project has none by that key; `Choose a different environment to compare with.` when it is the target. A body field rather than a path segment, so an unknown source is a field error the form can place rather than a 404 about the route.
- `scope` — exactly `sync/diff`'s: `syncScopeSchema`, 1 to 50 entries, `""` for the whole environment, `locales` optional and each one a locale the project has, checked by `parseScope` with the same sentences (`scope.N.prefix`, `scope.N.locales`). The heading on every 422 here is `Could not compare the environments.`
- `limit` — 1 to 500, default 200. `cursor` — from a previous page's `nextCursor`; one this API did not issue is 422 `cursor`: `Start again from the first page.`

### 4.2 Response

```json
{
  "from": "staging",
  "to": "main",
  "summary": { "added": 3, "changed": 12, "removed": 1, "unchanged": 240 },
  "items": [
    {
      "key": "landing/hero", "locale": "en",
      "status": "changed",
      "type": "json", "targetType": "json",
      "title": "Hero",
      "sourceVersion": 7, "sourceHash": "62903f5e…",
      "targetVersion": 3, "targetHash": "5a8fe4ab…",
      "metadataDiffers": false,
      "missingRefs": []
    }
  ],
  "nextCursor": null
}
```

- `status` — §4.3.
- `type` — the source document's type, or the target's for a `removed` entry. `targetType` — the target's, `null` when it has none. The two differ only for a key that holds a `json` document on one side and a `md` on the other, which a promotion refuses (§8.6); the dashboard marks the row.
- `title` — the source's `title` (the target's for `removed`), so the table can show a name beside the key.
- `sourceVersion`/`sourceHash` — the source's current head; `null`/`null` for `removed`. `targetVersion`/`targetHash` — the target's current head; `null`/`null` for `added`. `targetHash` is what the dashboard sends back as `baseHash` (§5.1), the same pairing `sync/diff`'s `remoteHash` and `sync/bulk`'s `baseHash` have.
- `metadataDiffers` — `true` when the two heads' bodies hash the same but `title`, `order`, `tags`, `searchable` or `schema` differ. The body hash decides `status`; this is the one thing it cannot see, and a promotion of an `unchanged` entry with it set copies the metadata (§5.3).
- `missingRefs` — the keys the source head's `refs[]` names that are neither live in the target nor under any prefix of this compare's scope. A page promoted without its component would deliver `null` where the component goes, or be refused outright where the schema types the reference (§8.2); this is the list the dashboard turns into "Add to scope". Empty for a `removed` entry and for anything that is not a `json` document.
- `summary` — the counts over the **whole scope**, present on the first page (`cursor` absent) and `null` on every later one. It costs one walk of both sides with the same projection `remoteUnder` reads — rows plus `contentHash` — and paying it once per compare is right; paying it per page would make draining a report cost the report's size squared.
- Sorted by `(key, locale)` ascending, so a report reads as a tree; `nextCursor` is an opaque encoding of the last `(key, locale)`.

### 4.3 Classification

For every `key@locale` under the scope that either side holds as a live document with a current version:

| Source | Target | `status` |
|---|---|---|
| present | absent | `added` |
| present | present, `contentHash` differs | `changed` |
| present | present, `contentHash` equal | `unchanged` |
| absent | present | `removed` |

"Absent" is: no row, a row with `deletedAt` set, or a row with no version (the same three `headsOf` folds into "nothing"). "Present" is the **current** head on both sides — a draft on the source is what a promotion would copy, and a draft on the target is what it would overwrite; what either side has *published* is not the question here. The hash is `contentHash`, canonical over the body (`content-hash.ts`), so two environments holding the same body under different key orders compare `unchanged`, and the result never depends on which environment the body was typed in.

### 4.4 What is compared

- **Folder `_index` documents** are included, as `remoteUnder` includes them: folder settings move with the folder, and a report that hid them would promote a folder without its `defaultSchema`.
- **Schema documents** (`_schemas/*`) are included like any document, under a scope that covers them (`_schemas/` or `""`). They are locale-less in practice (default locale only, slice 2 §2.1), and they compare by body hash like anything else.
- **Assets** are not part of it: they are project-scoped and have no environment to differ between.
- **Locales** — the report covers the locales the project declares (`project.locales`, as the locale catalogue keeps it). A row in a locale the project no longer has is left out of both sides, because `resolveLocale` would refuse to write it and a row nobody can act on is noise in a table (§8.4).
- Every `_meta`, publish state and version history is out of the report: a compare is about heads.

### 4.5 Bounds and cost

Implemented beside `SyncQueryService.remoteUnder` as `SyncQueryService.headsUnder(ctx, scope, { after, limit })`: the same `$or` filter builder, a richer projection (`type`, `title`, `order`, `tags`, `searchable`, `schemaName`, `refs`, `currentVersionId`), keyset on `(key, locale)` from `after`, `limit + 1` rows per side. A page is two range scans (one per environment) and two `$in`s on versions, merged in key order, plus one more `$in` on the target's keys wherever the page holds references: `missingRefs` is asked of the whole target environment rather than of the scope (`SyncQueryService.liveKeysAmong`), because a component the target already holds outside the folders being compared is answerable and calling it dangling would send somebody to promote a document that is already there. The summary is `remoteUnder` run once per side. A scope covering more than **20 000** documents on either side is refused: 422 `scope`: `This scope covers more than 20 000 documents in staging; narrow it.` — the same bound a clone has (§6), for the same reason: it is the size at which a dashboard table and a summary walk stop being a page and start being a migration.

## 5. Promote

```
POST /api/v1/projects/{project}/envs/{env}/promote        editor · content:write (+ content:publish when publish)
```

`{env}` is the target, as for compare.

### 5.1 Request

```json
{
  "from": "staging",
  "scope": [{ "prefix": "landing/" }],
  "entries": [
    { "key": "landing/hero",    "locale": "en", "baseHash": "5a8fe4ab…" },
    { "key": "landing/spring",  "locale": "de", "baseHash": null },
    { "key": "landing/summer",  "locale": "en", "baseHash": "c5a8bbe5…" }
  ],
  "publish": false,
  "message": "Release 2026-09-12"
}
```

- `from` — as compare. `scope` — optional; when present every entry must fall inside it, refused with the push's own sentences (`entries.N.key`: `This document is outside the folders you named.`; `entries.N.locale`: `This locale is outside the scope you named.`). The dashboard always sends the scope it compared under, so a selection that has drifted out of it is refused rather than applied.
- `entries` — 1 to **500**, the batch cap (`MAX_BATCH_ENTRIES`), because it is the same transaction shape. An entry names a `key` and a `locale` (defaulting to the project's) and says nothing about what to do: what to do is read from the source. A key and locale named twice is 422 `entries.N.key`: `This document is already in this promotion; send it once.` Over the cap: 422 `entries`: `Send at most 500 entries in one call.`
- `baseHash` — the target head the caller last saw: the `targetHash` from compare, `null` for "the target must hold nothing here", and absent for "whatever is there" (a `--force`). The three states are `sync/bulk`'s exactly, and a stale one is the same 409 (§5.4).
- `publish` — default `false`. `true` publishes every written entry's new head in the same transaction (§5.5).
- `message` — the version message for every version this call writes, at most 500 characters; absent, it is `Promoted from <from>` (`Promoted from staging`).

The heading on every 422 is `Could not promote.` A key must pass the key grammar, so a reserved segment or a bad path is refused at `entries.N.key` with the save's sentence.

### 5.2 Order of operations

The stages of `SyncService.bulk`, in the same order and for the same reasons, with the source read inside the transaction:

1. **Validate** every entry — key grammar, locale, duplicates, scope — and report every failure together (422).
2. **Read the source heads** for every entry, in the transaction's session: row and current version, one `$or` and one `$in`. An entry whose source is absent (no row, deleted, or no version) becomes a **deletion** in the target; every other entry becomes a **write** of the source's `type`, body, `title`, `order`, `tags`, `searchable`, `schema` and the call's `message`, with `origin` set.
3. **Folder policy** of the whole set in the target, writes and deletions alike, before the transaction opens — `checkMayWriteAll` — so a set the actor may not apply changes nothing. Every refusal together: 403 `batch_forbidden`, `fields` keyed by document key, heading `Some of these documents are in folders this actor may not change.` A folder marked `syncSource: "cli"` refuses a dashboard promotion as it refuses a dashboard save: a promotion into a folder a repository pushes to is a change the next push overwrites, and the policy exists to say so.
4. **Bases** — `assertBases` over writes and deletions, in the session, before anything is written: one mismatch refuses the whole call (409, §5.4).
5. **Writes**, through `DocumentsService.writeInSession`, in this order: every `_index` first, then every `_schemas/` document, then everything else — and within each group the default locale before the locales that fall back to it. The first hoist is the push's own (a folder's `defaultSchema` and the documents under it arrive together); the second is new and for the same reason one step further out: a schema and the documents bound to it are promoted in one call, and a document has to be measured against the schema this call is establishing. `bindingSettings` is re-read in the session after the `_index` group, as a push re-reads it. The schema batch cache is per attempt and forgotten when a schema lands, as today.
6. **Deletions**, guarded together by `assertDeletableAll` after the writes — a page and the component it stops using are promoted in one call, and the guard has to look at the writes above — then applied by `removeInSession`. 409 `in_use` refuses the whole call with the referrers named (§5.4).
7. **Publish**, when asked (§5.5), still inside the transaction.
8. **Record** — the `promotions` row inserted in the same transaction, so a committed promotion has its record and an aborted one has none.
9. **Announce**, after the commit, awaited one at a time: what `SyncService.announce` raises for a push (`SCHEMA_CHANGED` for schema keys written or deleted, `FOLDER_SETTINGS_CHANGED` for an `_index` that changed, `PUBLISH_CHANGED` for every deletion and every revive), plus, with `publish`, `PUBLISH_CHANGED` for every entry this call made live and `SCHEMA_CHANGED` for every schema among them — exactly what `PublishingService.apply` raises for a publish batch. The webhooks slice's `content.published`, `content.deleted` and `schema.published` deliveries are written where they are today, by the same service paths, so a consumer needs nothing new to react to a promotion.

The lost-race loop is the push's: three attempts with a fresh session each, then 409 `conflict`: `Another writer changed these documents; retry the promotion.`

### 5.3 Response

```json
{
  "promotion": "66f1a2b3c4d5e6f7a8b9c0d1",
  "results": [
    { "key": "landing/hero",   "locale": "en", "status": "updated",   "version": 4, "publishStatus": null },
    { "key": "landing/spring", "locale": "de", "status": "created",   "version": 1, "publishStatus": null },
    { "key": "landing/summer", "locale": "en", "status": "deleted",   "version": null, "publishStatus": null }
  ]
}
```

- `status` — `sync/bulk`'s five: `created` (the target had no live document), `updated` (a version was appended, or a deleted key was revived, or — new here — only the metadata moved), `unchanged` (the same body and the same metadata), `deleted`, `not-found` (a deletion of a key the target did not hold either). One refinement to `writeInSession`: `WriteOutcome` gains `metadataChanged: boolean` (`document.isModified()` before the save, after `applyMetadata`), so a promotion whose only effect is a title can say `updated`. `sync/bulk` keeps reporting `unchanged` for that case — a lock file records bodies, and `updated` there would make a push look like it rewrote a file it did not.
- `version` — the number the target holds now; `null` after a deletion.
- `publishStatus` — `null` when `publish` was false; `published` when this call made the head live; `unchanged` when it was live already (a re-promotion of the same body over a published head). Always `null` on a deletion.
- `promotion` — the record's id, for `GET …/promotions/{id}`.

200, not 201: some of the batch was created and some updated, and the body says which.

### 5.4 Refusals, and nothing applied

| Status | `error` | When | Body |
|---|---|---|---|
| 409 | `base_mismatch` | An entry's `baseHash` is not the target's current head | `{ message: "Another writer changed these documents; compare again and retry.", conflicts: [{ key, locale, remoteVersion, remoteHash }] }` — every stale entry, the same shape as a push's |
| 409 | `in_use` | A deletion of a key that live content in the target still references, and that content is not itself being deleted in this call | `{ message, usedBy: [{ key, locale }] }`, first 50 |
| 409 | `conflict` | The lost-race loop ran out | `{ message }` |
| 403 | `batch_forbidden` | Folder policy refused some keys | `{ message, fields: { "<key>": "Folder landing/ accepts changes only from the CLI." } }` |
| 403 | `forbidden` | Role or scope, or a key bound to one environment (§10) | `{ message }` |
| 422 | `validation_failed` | Input, or a schema or reference refusal on one entry | `{ message: "Could not promote.", fields: { "entries.N.<field>": "…" } }` |
| 413 | `payload_too_large` | The body is over `JSON_BODY_LIMIT` | as today |
| 429 | `rate_limited` | §10 | as today |

The route declares `errors: ['forbiddenBatch', 'notFound', 'baseMismatch', 'payloadTooLarge', 'rateLimited', 'validation']` — the push's list plus the limiter, and `baseMismatch` is the one 409 key for the three envelopes, as the push documents it.

The 422 `fields` a write can raise are the save's, re-keyed under the entry (`entries.N.content.title`, `entries.N.schema`, `entries.N.type`), via `reindexed` exactly as a push re-keys them. The sentences that are specific to a promotion are in §8.

### 5.5 `publish: true`

The entries that were written — `created`, `updated` and `unchanged` alike — are published as one batch inside the same transaction; deletions have already taken their keys out of delivery. To do that, `PublishingService.apply`'s transaction body is extracted as `publishInSession(session, ctx, targets, now, message, type, decide, check)` — load, check, decide, write — returning the results, the events to raise and the outbox items to enqueue (R2); `apply` becomes a caller of it that opens a session, and promotion is the second caller. The decision and the check are `PublishingService.publishBatchArgs(ctx, message, at)`, so the promotion runs the *same* two callbacks the publish route does rather than a second reading of the rules below. The promotion publishes its entries in **request** order, not the write order its drafts needed: every draft has landed by then, so no entry of the batch depends on another being decided first. The checks are the publish's own: every `json` document is measured against the target's **published** schema, a translation against its resolved body over the default locale's published body (with a default locale published *in this same batch* counted as the base, as `alsoPublishing` and `batchByIdentity` already do), a typed reference must have a live target or one this batch is publishing, a schema's bare `$ref`s must be published or in the batch. A refusal is 422 `entries.N.<field>` with the publish's sentences (`Publish the schema "hero" first.`, `Publish "components/hero" first.`) under the heading `Could not promote.`, and nothing — no draft, no publish — is applied. The field path is where the two callers differ and the only thing the promotion says differently: `publishBatchArgs` takes a `FieldAt` labeller, `documents.N` for the publish route and `entries.N` for a promotion, so neither has to read a key back out of the other's paths.

`publish: true` needs `content:publish` on a key and `editor` on a person, the same as `POST …/publish`: a key holding `content:write` alone is refused with 403 `forbidden` before anything is read. `RequireScope` states what a route always needs, so a requirement that depends on the body is `assertScope(req, 'content:publish')` in the handler — the same function `ProjectRoleGuard` enforces the decorator with, so there is one rule and two callers.

A `publish: true` promotion of an `unchanged` entry whose target head is already live is a `publishStatus: "unchanged"` — the case where somebody promoted yesterday, forgot to publish, and is now told the truth rather than an error.

## 6. Clone

```
POST /api/v1/projects/{project}/environments        owner · session
```

The existing create route gains two optional fields; there is no second route, because a cloned environment is created the way any environment is and the difference is what it starts with.

```json
{ "key": "preview", "name": "Preview", "cloneFrom": "main", "includeDrafts": false }
```

- `cloneFrom` — the key of an environment in this project; absent, the environment is created empty as today. 422 `cloneFrom`: `No such environment.`
- `includeDrafts` — default `false`; only meaningful with `cloneFrom` (422 `includeDrafts`: `Choose an environment to clone first.` without it).
- `key` keeps its grammar, its reserved names (`assets`, slice 3 §3.4) and its `This project already has an environment with that key.`

### 6.1 What is copied

For every live document of the source (`deletedAt: null`) with a current version:

| Source has | `includeDrafts` | Target gets |
|---|---|---|
| a published head | any | v1 = the published body, `publishedAt: now`, `unpublishedAt: null`, `publishedVersionId` → v1 |
| a published head and a *different* current head | `true` | v1 as above, v2 = the current body as a draft, `currentVersionId` → v2 |
| a published head and a *different* current head | `false` | v1 only; `currentVersionId` → v1 (the draft is left behind) |
| no published head | `true` | v1 = the current body, unpublished; `currentVersionId` → v1 |
| no published head | `false` | nothing — a document nobody could read is not copied |

Every version carries `message: "Cloned from <from>"`, `createdBy` the actor, `createdAt: now` and `origin: { kind: "clone", fromEnvKey, fromVersion, promotionId }`. The document row is created with the source's `type`, `title`, `order`, `tags`, `searchable`, `schemaName`, and all five derived fields — `refs`, `publishedRefs`, `assets`, `preview`, `boundSchema` — **recomputed from the bodies that become its heads** (R7), in a second pass once every chunk has landed: a source row's `refs[]` follows its current version, which may be the draft this clone is leaving behind, and `boundSchema` cannot be resolved until the `_index` that binds a folder is itself in the environment. `review` is **not** copied: a translation reviewed against a source version in another environment has not been reviewed in this one. `previewUrl` is not copied either and could not be — it is a field of the environment, never of a document (R15). No schema validation runs and no reference target is checked: a clone is a copy, not a save; every body was accepted when it was saved on the source, and validating twenty thousand documents would make a clone a validation run. `_index` and `_schemas/` documents are copied like everything else, in the same pass. Assets: nothing to do.

### 6.2 Bound and mechanics

A source holding more than **20 000** live documents is refused before anything is written: 422 `cloneFrom`: `main holds 23 410 documents; a clone copies at most 20 000. Create the environment empty and promote it in scopes.` — a `countDocuments` on the source, so the answer is immediate.

The copy is chunked — 500 documents and their versions per transaction, in key order — because one transaction over forty thousand rows is past what a replica set will hold open. The environment row is inserted **last**, after every chunk has committed, under an ObjectId minted at the start and used as `envId` throughout: until that insert the environment is not listed, `byKey` answers 404, and delivery has nothing to serve, so a clone in progress is invisible rather than half-visible. A duplicate key on that final insert — somebody created the key while the copy ran — or any failure in a chunk removes every row written under the provisional id (`deleteMany` on `documents` and `document_versions` by `envId`) and answers the failure; a crash between a chunk and the clean-up leaves rows under an `envId` no environment has, which `npm run migrate` reports as a warning naming the project, the id and the counts — and reports only: there is no sweep and there does not need to be one (R10), because the compensating `deleteMany` above is the cleanup and this is what says when it did not run. A chunk never splits a key across two transactions: every locale of a key travels together, because the copy resumes on `key` alone and because the binding of a key is read from its default-locale row, so a translation whose default locale landed in the previous chunk would otherwise be derived as bound to nothing. The `promotions` record is inserted with the environment row, in the same transaction: `kind: clone`, `counts.created` = documents written, `counts.published` = 0 (a clone publishes nothing — it copies what was already live), `publish: false`, `scope: null`, `message: "Cloned from <from>"` and `entries` empty.

Success is **201** with the `EnvironmentView`, as today. The dashboard needs nothing more: the switcher lists it, and the compare route says what it holds.

### 6.3 Cache

Nothing to invalidate: the new `envId` has no `q:c:*` entries and no `q:gen:` counter. `environment.created` (webhooks slice) is raised as for any environment.

## 7. Audit

```
GET /api/v1/projects/{project}/envs/{env}/promotions?limit=&cursor=     viewer · content:read
GET /api/v1/projects/{project}/envs/{env}/promotions/{id}               viewer · content:read
```

The promotions **into** `{env}` — `toEnvId` is the environment — newest first, keyset on `_id`, `limit` 1 to 50 (default 10). The listing answers `PromotionSummaryView` — everything in §3.1 but `entries`, and the key is absent rather than `null` because the field is projected away rather than emptied — so ten records cost ten small rows; the one-record route answers `PromotionView` with `entries`. `{id}` not in this environment, and `{id}` that is not an ObjectId at all, is 404 `not_found`: `No such promotion.` — the second is as true a "there is no such record" as the first, and a cast error would be a 500 about our internals. `nextCursor` is the last record's `_id` and `cursor` is that id sent back — not an opaque encoding, because the keyset *is* the id and a base64 wrapper around it would be a second thing to keep in step; the page after a cursor is the records older than it. A `cursor` this API did not issue, and a `limit` outside 1 to 50, are 422 under this route's own heading, `Could not list the promotions.` — the cursor's sentence is the compare's own, `Start again from the first page.`, because the mistake is the same one, but the heading names what the caller was doing and nobody listing a trail was comparing anything. A record whose source environment has since been deleted still answers, with `from` the key it stored; a record whose **target** has been deleted is gone, because R11's sweep takes it with the content it describes.

```json
{
  "items": [{
    "id": "66f1…", "kind": "promote", "from": "staging", "to": "main",
    "actor": "user:6aa1…", "at": "2026-09-12T09:14:05.000Z",
    "scope": [{ "prefix": "landing/" }], "publish": true, "message": "Release 2026-09-12",
    "counts": { "created": 3, "updated": 10, "unchanged": 0, "deleted": 1, "notFound": 0, "published": 13 }
  }],
  "nextCursor": null
}
```

## 8. Semantics and edge cases

### 8.1 Deletions

A `removed` entry promoted is a `removeInSession` in the target: a soft delete, versions kept, the same event a `DELETE` raises. It is refused when live content in the target references the key (409 `in_use`) unless that content is deleted in the same call; it answers `not-found` when the target has nothing to delete, which is the ordinary second run of an idempotent promotion. Deleting a `_schemas/` document that documents in the target are bound to is *not* refused — binding is by name, not by `refs[]` — exactly as a `DELETE` of it is not today; the next save of such a document is refused with `noSuchSchema` and the next publish with `Publish the schema "hero" first.` The dashboard does not select deletions by default and names them in the confirmation (§9.5); the API does what it is told.

### 8.2 References crossing the scope

A promoted body's `{ "$ref": "<key>" }` is checked as a save checks it: where the target's effective schema types the property (`x-quillet.ref`), the referenced key must be live in the target — or written earlier in this same call, since `assertTargets` reads in the session — with the right effective schema, else 422 `entries.N.content.<path>`: `No document at "components/hero".` / `"components/hero" is not a "hero" document.` Where the schema does not type it, the reference is accepted, extracted into `refs[]`, and delivery answers `null` until the component arrives. Compare's `missingRefs` is what tells the person beforehand; the write order in §5.2 puts a component before the page that names it only if both are in the call, and the dashboard's "Add to scope" (§9.3) is how they get there.

### 8.3 Schemas missing in the target

A promoted `json` document whose effective schema *in the target* — its own `schema`, else the target folder's `defaultSchema` after this call's `_index` entries have landed — names a schema the target does not hold and this call is not writing: 422 `entries.N.schema`: `No schema "hero" in main; promote _schemas/hero with it.` (The save's `noSuchSchema` sentence, with the environment and the fix named, because here the fix is a second row in the same table. The name in it is the **effective** schema's, read back out of the save's own sentence: the missing one may be the target folder's `defaultSchema` rather than the one the entry names, and that is the one to promote.) With the schema in the call it lands first (§5.2) and the document is measured against it. A document whose target folder has *no* default and whose own `schema` is `null` is measured against nothing, even if the source folder bound it — the target's folder settings are the binding, and a person who wants the binding to travel promotes the `_index`. `metadataDiffers` covers the case where the document's own `schema` differs (§4.2).

### 8.4 Locales not in the project

The scope's `locales` must be locales the project declares (`parseScope`: `This project does not have a fr locale.`). Rows in a locale the project has since removed from its catalogue are outside every compare and cannot be named in a promotion (`resolveLocale` refuses them at `entries.N.locale` with the same sentence). They are neither copied nor deleted: they are invisible here as they are to a listing that filters by the project's locales, and removing a locale from the project is the sibling ticket's concern.

### 8.5 `_index`

Promoted and deleted like any document, hoisted first, with `FOLDER_SETTINGS_CHANGED` raised after the commit when one changed (the target's listing generation retires, because a listing names each item's effective schema from the current `_index`). A translated `_index` is measured against its merge like every translation.

### 8.6 Type conflicts

A key that is `json` in the source and `md` in the target cannot be written over — `writeInSession` refuses a type change — so the entry is 422 `entries.N.type`: `This document is md in main and json in staging. Delete it in main first.` Compare shows the pair as `changed` with `type ≠ targetType`, and the dashboard marks the row (§9.3). A promotion that deletes the target's document and re-creates it is two calls by design: the deletion is a decision on its own.

### 8.7 Concurrent edits and the base

The `baseHash` is checked in the transaction against the head the write is about to append to, so an edit that lands in the target between the compare and the promotion is refused, never overwritten. An edit in the *source* in that window is not a conflict: the promotion copies whatever the source holds at the moment it runs, which may be newer than the compare showed. The dashboard's confirmation says "what staging holds now", and the response's `version` and the record are what was actually copied. A caller that must copy exactly what it compared can send the compare's `sourceHash` as well — accepted as an optional `sourceHash` on each entry, refused with the same 409 `base_mismatch` (the conflict entry names `remoteHash` as the source's current hash) when the source has moved. The dashboard does not send it; the CLI may.

### 8.8 Environment deleted mid-way

The environment-deletion ticket removes an environment and its rows. A promotion whose target is deleted between the guard and the commit writes rows under an `envId` that no longer names anything — the same orphan a crashed clone leaves (§6.2) — and the migrate warning is what reports it (R10; there is no sweep). A promotion whose *source* is deleted mid-way reads nothing in step 2 and would turn every entry into a deletion; guarded by reading the source environment row inside the session at the start of the transaction and refusing 422 `from`: `No such environment.` if it is gone. Both are bounded races of the kind slice 2 §4.3 records for `refs[]`, and neither is corruption.

### 8.9 History and time travel in the target

A promotion appends versions; it never rewrites the target's timeline. `?at=` on the target answers what was live then, promotion or not. A `publish: true` promotion closes the previously live version's interval at the batch's `now`, as a publish does. Unpublishing a promoted version is the ordinary unpublish. Restoring an older target version after a promotion is the ordinary restore — history gains a version, it never loses one.

### 8.10 Assets

`{ "$asset": id }` is copied as bytes in a body. `assets[]` on the target row is extracted from the promoted body on write, as `refs[]` is. An asset deleted from the project since the source was saved is `null` with `missing: true` on delivery, on both environments alike. Nothing is checked at promotion time about assets beyond what a save checks (slice 3 §8.3), which runs in the target's schema as everything else does.

## 9. Dashboard

Every screen below has its four states, is keyboard-reachable and axe-clean (`wcag2a`, `wcag2aa`), and every sentence in quotation marks is the copy. Environment keys appear in mono wherever they are named.

### 9.1 Where it lives

A route of its own, `/p/:project/promote`, with `?env=<target>` — the shell's environment, as everywhere — and `?from=<source>`. Its own screen rather than a panel under Settings, because the settings column is 48rem wide and a results table with a side-by-side diff is not. Three ways in: **Promote** in `ProjectNav`, between Schemas and Settings, with an `ArrowRightLeft` icon; a "Compare & promote" button in the environments panel header (§9.8) that opens the screen with the current environment as target; and the "Promote into…" action on an environment row, which opens it with that environment as target. `aria-current` follows the existing prefix rule. Breadcrumb: "Promote".

Roles: everybody sees the screen and may compare; the footer's Promote button and the "Publish after promoting" checkbox are absent for a viewer, with one sentence in their place — "Viewers can compare. Ask an editor to promote." — for the reason the Keys tab is absent rather than disabled. The role is `ProjectView.role`; while it is unknown the controls stay and the API answers for itself.

### 9.2 Setup

A form above the table:

- **From** — a `Select` labelled "From", every environment but the target, defaulting to the project's default environment unless that is the target, then the first other one. **To** — a `Select` labelled "To", the shell's environment, and changing it changes `?env=` (it *is* the environment switcher's value). The two never equal: choosing the target as source swaps them.
- **Scope** — a list of rows under "Folders", each a folder input ("Folder", help "A folder path like landing/, or leave it empty for everything.") and a locales multi-select ("Locales", every project locale checked by default; unchecking all is refused with "Choose at least one locale, or leave them all on."). "Add folder" appends a row; a row's "Remove" removes it; at most 50, then the button says why. The form starts with one row, empty, meaning everything.
- **Compare** — submits; 422s land under their row (`scope.N.prefix` → that row's folder input). A one-line summary above the table once a compare has answered: "3 added · 12 changed · 1 removed · 240 unchanged in main, compared with staging just now." with a "Compare again" button that re-runs it.
- The whole setup is in the URL (`?from=&scope=`), so a compare is a link somebody can send.

### 9.3 Results table

The pages are drained the way `useVersions` drains a history — the table filters and selects across the whole report, and a half-drained report is a loading state, `aria-busy`, with "Loading 1 200 of 3 400…" under the summary.

Columns: a checkbox (row selection, named by the row's key and locale), **Status** (a chip with an icon *and* a word — "Added", "Changed", "Removed", "Unchanged"; never colour alone), **Key** (mono; a `_schemas/` key drawn with the braces icon and "Schema" as the Schemas page does, an `_index` with "Folder settings"), **Locale**, **Type**, **Title**, **Versions** ("v7 → v3", "v7 → —", "— → v3"), and an expand button ("Show diff", `aria-expanded`). A row with `metadataDiffers` carries "Metadata differs" under its title; a row with `missingRefs` carries "References 2 documents outside this scope" with an "Add to scope" link that appends their folders to the scope form; a row whose `type` and `targetType` differ carries "json here, md in main — cannot be promoted" and its checkbox is `aria-disabled` with that sentence as the reason.

**Filters** above the table: status toggles (a `group` of pressed buttons, "Unchanged" off by default, the other three on), and a "Filter by key" text box. **Select** — a menu: "Select all added", "Select all changed", "Select all removed", "Select all shown", "Clear selection". Removed rows are never selected by "Select all shown" — a deletion is chosen by its own item — and the "Select all removed" item is worded "Select all removed (deletes them in main)".

**Populated** is the table. **Empty** (a compare that found no documents in scope): `EmptyState` "Nothing to compare" / "Neither staging nor main has documents in these folders." Empty *after filters*: "No rows match" / "Every row is hidden by the filters." with "Show all". **Error**: `ErrorState` with the API's sentence and "Retry". **Loading**: a skeleton table of eight rows under the real header. Before the first compare: "Choose what to compare" / "Pick a source, a scope, and press Compare."

### 9.4 Row diff

Expanding a row fetches the two bodies (`GET …/documents/{key}` on each environment, cached under `qk.document`) and draws them side by side with `BodyDiff`, a new component in `components/versions/body-diff.tsx` on `@codemirror/merge`'s `MergeView`: left "main · v3", right "staging · v7", read-only, the existing json/markdown/text language extensions, chunks marked, "Nothing in main." as the left document for an `added` row and "Nothing in staging." on the right for a `removed` one. Above the bodies a small metadata table — Title, Order, Tags, Searchable, Schema — with a "differs" mark on the rows that do, shown only when `metadataDiffers`. Four states inside the row: "Loading both versions…", the diff, "Could not load this document." with Retry, and — for a document deleted since the compare — "This document has changed since you compared; compare again."

The history sheet has no diff today; this component is the one it gains too. The version viewer (§9.9) gets a "Compare with draft" toggle that draws the viewed version against the current draft with the same `BodyDiff`, so the two places that show two bodies of one key show them one way.

### 9.5 Footer, confirmation, progress

A footer pinned under the table: "Promote 14 documents" (the selection count; at zero the button is `aria-disabled` with "Select at least one document." as its description), a checkbox "Publish after promoting" with help "Makes the promoted versions live in main in the same step.", and "Clear selection".

The **confirmation** is a `ConfirmDialog` that names the two environments and the counts: title "Promote 14 documents from staging to main?", description "3 will be added and 10 changed in main. 1 will be deleted from main: landing/summer (en)." — deletions named in full up to five, "and N more" past that — followed by "New drafts are created in main; nothing is published." or, with the checkbox, "They are published in main as soon as the promotion finishes." A "Message" field (optional, help "Shown in each document's history in main. Defaults to “Promoted from staging”."). Confirm "Promote", or "Promote and publish".

**Progress**: a selection of at most 500 is one request; larger selections go in chunks of 500 in key order, each a transaction of its own, with a `progressbar` "Promoting 500 of 1 200…". A refused chunk stops the run: "Stopped at chunk 3 of 4. 1 000 documents were promoted; 200 were not." — and the result list below says which, so nothing is claimed that did not happen.

**Results**: the table is replaced by a result list — one row per entry with its outcome word ("Created", "Updated", "Unchanged", "Deleted", "Not found") and, when published, a "Published" badge — a heading "Promoted 14 documents into main." and a "Compare again" button. The list is a polite live region; the heading is announced.

### 9.6 Refusals

- **409 `base_mismatch`** — a banner "Changed in main since you compared" over the table, the conflicting rows marked "Changed in main" with their new version, every other row's selection kept, and a "Compare again" action that re-runs the compare and re-applies the selection to rows whose `targetHash` is unchanged.
- **409 `in_use`** — "Still in use in main": the rows named in `usedBy`, each a link into that document on `main`, and the sentence "Deselect the deletion, or promote a version of these documents that no longer references it."
- **403 `batch_forbidden`** — "3 documents are in folders the dashboard may not change" with the keys and the folder sentence under each, and a "Deselect them" button.
- **422** — per-entry sentences placed on the row they are about (`entries.N.content.title` → under the row's key, with the field path in mono), the row marked "Refused"; `_form` and heading-only refusals in the page banner. Nothing was applied, and the banner says so: "Nothing was promoted."
- **429** — "Too many promotions at once; try again in a minute." with Retry.

### 9.7 Recent promotions

Under the setup, a collapsible "Recent promotions into main" (`aria-expanded`, open by default) listing the last ten from `GET …/promotions`: "12 Sep 2026, 09:14 · you · from staging · 3 added, 10 changed, 1 deleted · published" per row, a "Clone" kind reading "Cloned from main · 3 410 documents". A row opens a `Sheet` with the record's entries (from the one-record route) in a list like §9.5's. Four states: three skeleton rows; "No promotions yet" / "Promotions into main will be listed here."; the error state with Retry; the list.

### 9.8 Clone environment

The environments panel gains, for an owner, a "Clone" action on each row and a "Compare & promote" button in the header beside "New environment". "Clone" opens a **Clone environment** dialog: "Clone staging" / "Every published document in staging is copied into the new environment. History is not copied: each document starts at version 1." Fields: "Key" and "Name" as the create form has them, a read-only "From" line naming the source, and a checkbox "Include unpublished drafts" (help "Copies each document's current draft as a second version."). Button "Clone environment"; while pending, "Cloning staging… this can take a minute for a large environment." in the dialog and the buttons disabled. 422s land under their fields (`cloneFrom` under the From line). On success the dialog closes, the list refreshes, and the new row carries "Cloned from staging" as its description for that session.

### 9.9 Version history

`VersionList` draws `promotedFrom` under the message: "Promoted from staging (v7)" or "Cloned from main (v3)". `VersionViewer` gains "Compare with draft", which draws the viewed version beside the current draft with `BodyDiff` (§9.4); "Back to draft" and "Restore as new draft" are unchanged.

### 9.10 Layout and copy

The table scrolls inside its own container; the page never scrolls horizontally, and at 1024 px the diff stacks the two panes. Every action names the environments it is about — "Promote into main", never "Promote". Every count is a number and a noun. The environment switcher is the target and nothing on this screen changes environments behind the person's back.

## 10. Security and limits

- **Roles and scopes.** Compare and the promotions listing: `viewer` or `content:read`. Promote: `editor` or `content:write`; with `publish: true`, `editor` or `content:publish` in addition. Clone: `owner`, session only, as create is. A key holding `content:write` on the project may promote from the CLI later with nothing added here.
- **Environment-bound keys** may not compare or promote: both read an environment the key is not bound to, and v1 §4.7 refuses that on every other route. `EnvironmentParamGuard` already answers 403 `This key is bound to another environment.` when the target is not its own; a key bound to the target is refused on the body's `from` with 403 `This key is bound to main and cannot read staging.` before anything is read — `PromotionService.assertMayReadSource`, raised as the plain `forbidden` envelope rather than a field-scoped one, because the only 403 that carries fields is a batch's `batch_forbidden`.
- **Folder policy** (`syncSource`) is enforced in the target for every write and deletion, as for a push (§5.2 step 3).
- **Bounds:** `entries` ≤ 500 and one transaction per call; compare `limit` ≤ 500 and a scope of at most 20 000 documents per side; a clone of at most 20 000 documents in chunks of 500; `scope` ≤ 50 entries of ≤ 64 locales; `message` ≤ 500 characters; the promotions listing ≤ 50. `JSON_BODY_LIMIT` bounds the request as today.
- **Rate limit.** `RateLimitGuard.with(...)` on compare, promote and clone — and on the create route **only when `cloneFrom` is present**, read off the same field the handler branches on, because creating an empty environment writes one row and has never been limited — one budget per actor (`user:<id>` or `key:<keyId>`) across the three: `PROMOTION_RATE_LIMIT` (default 100) per `PROMOTION_RATE_LIMIT_WINDOW_MS` (default 60 000), added to `config.schema.ts`, `.env.example`, `turbo.json`'s `globalPassThroughEnv`, the README's Configuration table and the chart's `config`. A hundred a minute lets the dashboard drain a 20 000-document report (40 pages of 500 rows, which is what `useCompare` asks for) and promote it (40 chunks of 500 entries) in one sitting, with the remaining twenty as headroom for a clone, the audit trail and part of a retry (a Try again re-drains the whole report by design, so it is never one request), and stops a key from turning promote into a write loop. Over it is 429 `rate_limited`; a Redis failure is 503 `rate_limit_unavailable`, failing closed as every limiter does.
- **Every response carries `x-request-id`**, as every response already does through `request-id.middleware.ts`; the promotion record does not store it — the log line does, and a record's `_id` is what a log line names.
- **Nothing new on delivery.** No route reads across environments on `/d/v1`; a promotion is a management write and delivery learns of it through the same `PUBLISH_CHANGED` a publish raises.
- **The source is read, never written.** `PromotionService` holds the source environment in a context it only ever passes to reads — `headsUnder` and the version `$in` for a compare, `DocumentsService.sourceHeadsOf` and `EnvironmentsService.existsInSession` inside a promotion's transaction; no `writeInSession` or `removeInSession` is ever called with it. The e2e suite proves the source's rows and versions are unchanged before and after a promotion.

## 11. Testing

- **API unit.** Classification (§4.3) as a pure function over `(sourceHead | null, targetHead | null)` including the three "absent" cases and the metadata comparison; the cursor encoding round-trip and a refused foreign cursor; the write order (`_index`, then `_schemas/`, then the rest, default locale first in each) as a pure sort; `missingRefs` from a `refs[]` and a scope; the chunking of a clone.
- **API e2e** (`promotion.e2e-spec.ts`, `clone.e2e-spec.ts`, against the in-memory replica set and the real Redis as every suite): compare over two seeded environments answering every status, `summary` on the first page only, paging with `limit=2`, the 20 000 bound (seeded with one `insertMany` of 20 001 minimal rows straight into `documents` — the bound is a `countDocuments`, so the rows need no versions and the seed is a second's work), `_index` and `_schemas/` rows present, assets absent, a retired locale absent; promote creating, updating, reviving, metadata-only `updated`, `unchanged`, deleting, `not-found`; `baseHash` stale → 409 with every conflict and no version appended anywhere; `null` base against an existing head → 409; `in_use` → 409 and nothing applied; `batch_forbidden` on a `cli` folder from a session; a schema promoted with its documents in one call; a document whose schema the target lacks → 422 `entries.N.schema` with the sentence of §8.3; a typed reference outside the call → 422 `entries.N.content.<path>`; a type conflict → 422 `entries.N.type`; `publish: true` publishing in one instant (`publishedAt` equal across the batch, `?at=` one millisecond before answering the old versions), refused entire by a publish-time schema failure with no draft written, `publishStatus: "unchanged"` on a live head, and 403 for a key without `content:publish`; `origin` on every promoted version and `promotedFrom` on `VersionView`; the record written with the right counts and absent after every refusal; the listing and the one-record route; delivery cache invalidated on a published promotion and untouched on a draft one; the source byte-identical before and after; an environment-bound key refused; the rate limit at 429. Clone: published-only, `includeDrafts` with a differing draft (v1 published, v2 draft), an unpublished document skipped and then copied with drafts, `refs[]` recomputed from the copied head, the bound refused with its sentence, a duplicate key at the end leaving no rows, the environment invisible until the last insert (observed by listing during a chunk, with a test hook that pauses between chunks), the `clone` record, and delivery serving the clone's published content with an empty cache.
- **OpenAPI** regenerated and drift-tested as today: three new routes, two optional fields on `environments.create`, `PromotionView`, `PromotionSummaryView`, `CompareResponse`, `PromoteResponse`, and `VersionView.promotedFrom`.
- **Dashboard unit** (Vitest + Testing Library, the `msw` double): `test/msw/handlers.ts` gains compare, promote, promotions, one-record and clone handlers over `test/msw/state.ts`'s fixtures — two environments seeded so every status appears, `baseHash` honoured (a mutated head answers 409 with the same envelope as the API), `in_use` and `batch_forbidden` reachable through seeded keys, and clone creating an environment in the fixture list. Tests: the Promote screen's four states and the pre-compare state; the scope form's field-scoped 422 placement (`aria-describedby`); status filters and every Select item, removed rows excluded from "Select all shown"; the row diff's four states and the metadata table; the confirmation's counts and named deletions; chunked progress and the "stopped at" sentence; each refusal of §9.6 landing where §9.6 says; the viewer's sentence in place of the footer; Recent promotions' four states and the sheet; the clone dialog's pending sentence and 422 placement; `VersionList` drawing `promotedFrom`; `VersionViewer`'s compare toggle.
- **Dashboard e2e** (Playwright against the real stack): `promote.spec.ts` — one person creates a project, writes and publishes in `main`, clones `main` to `staging` with drafts, edits and adds in `staging`, deletes one document there, compares into `main`, sees each status, opens a diff, selects the added and changed rows, promotes with "Publish after promoting", reads the promoted body through delivery on `main`, sees the promotion under Recent promotions and "Promoted from staging" in the document's history; then edits a document in `main`, compares again, selects it, and is refused with "Changed in main since you compared". `component-states.spec.ts` gains the Promote screen, the row diff, the confirmation, the result list, Recent promotions and the clone dialog in each state at both widths, screenshots named as today, no horizontal scrollbar at 1024 px, axe-clean in every state but the wait; `a11y.spec.ts` gains the Promote screen and the keyboard path from the scope form through a row's checkbox to the Promote button. The e2e kills nothing on :3000 or :5173 that it did not start (`reuseExistingServer` is on): stop a dev server first, as the README says.
- **Browser verification.** Each new screen reviewed against v1 §9.2 in all four states at 1280 and 1024 px before it is considered done, with the screenshots the suite produces.

## 12. Deployment notes

- **Configuration.** Two new variables, `PROMOTION_RATE_LIMIT` and `PROMOTION_RATE_LIMIT_WINDOW_MS`, with the defaults in §10; `env-example.spec.ts` keeps `.env.example` and `turbo.json` in step; the chart's `config` gains `promotionRateLimit` and `promotionRateLimitWindowMs`, and `charts/quillet/README.md`'s values table names them.
- **Migration.** `npm run migrate` builds the two `promotions` indexes before new pods take traffic. `origin` is additive on `document_versions` and `null` by absence; no backfill. The migrate script gains the orphan warning of §6.2: a `distinct('envId')` over `documents` against `environments`, one log line per project with orphans, never a delete — the deletion ticket's sweep is the delete.
- **Transactions.** A promotion is one transaction of up to 500 writes plus their publish, the same size class as `sync/bulk`; a clone is up to forty of 500. Nothing here approaches the replica set's transaction limits, and the chunking is what keeps it that way.
- **Clients.** Additive: three routes, two optional fields on `environments.create`, one nullable field on `VersionView`. Nothing an existing client sends changes meaning. The README gains a "Promoting between environments" section continuing the transcript: clone `main` to `staging`, edit there, compare, promote with publish, read it back on `main`, and the 409 a stale base gets.

## 13. Sync and the CLI

Out of scope: the user deferred the CLI. The shape it will take, so nothing here forecloses it: `quillet promote --from staging --to main [--publish] [--dry-run] [--message]` reads the config's `sync` scope, calls compare (`--dry-run` prints it), sends every non-`unchanged` entry with `baseHash` and `sourceHash` (§8.7) in chunks of 500, and prints the result list. It needs a key with `content:write` (and `content:publish` for `--publish`) that is project-wide, not environment-bound (§10). Nothing in the routes has to change for it.

## 14. Open questions resolved

| Question | Taken |
|---|---|
| Which environment the route is addressed to | The target; the source is a body field (§4). |
| Vocabulary | `sync/diff`'s scope and `sync/bulk`'s `baseHash`, statuses and refusals, reused rather than renamed (§2, §5). |
| What "absent in the source" means | A deletion inside the scope, reported as `removed`, applied only when selected (§2, §8.1). |
| Which head is compared | The current head on both sides, by `contentHash` (§4.3). |
| Metadata-only differences | Reported as `unchanged` with `metadataDiffers`; a promotion of one copies the metadata and answers `updated` (§4.2, §5.3). |
| Summary cost | Computed once, on the first page only (§4.2). |
| Paging | Keyset on `(key, locale)`, `limit` ≤ 500, drained by the dashboard (§4.5, §9.3). |
| Size bound | 20 000 documents per side for a compare and for a clone (§4.5, §6.2). |
| Atomicity | One transaction per call, nothing applied on any refusal; the dashboard chunks selections over 500 and reports where it stopped (§5.2, §9.5). |
| Write order | `_index`, then `_schemas/`, then the rest; default locale first within each (§5.2). |
| Where validation runs | In the target, against its own folder defaults and schemas; a missing schema is a per-entry 422 naming the fix (§8.3). |
| References outside the scope | Refused where typed, accepted where not, and flagged in advance by `missingRefs` (§8.2). |
| Publishing | In the same transaction through an extracted `publishInSession`; `content:publish` required (§5.5). |
| The source moving between compare and promote | Not a conflict by default; an optional `sourceHash` makes it one (§8.7). |
| Version identity in the target | The target's next number, the actor, a defaulted message, and `origin` (§2, §3.2). |
| Clone route | The existing create route with `cloneFrom` and `includeDrafts`; the field is `key`, as create's is (§6). |
| Clone history | Collapsed to one or two versions per document; no validation on copy; `refs[]` recomputed (§6.1). |
| Clone visibility | The environment row is inserted last; a failure removes every row written (§6.2). |
| Audit | One `promotions` collection for promotions and clones; summaries listed, entries on the one-record route; refusals not recorded (§3.1, §7). |
| Environment names in records | Stored as keys beside ids, so a deleted environment still reads (§3.1). |
| Where the dashboard puts it | A route of its own, `/p/:project/promote`, reached from the nav and the environments panel (§9.1). |
| The diff | `@codemirror/merge`, a new `BodyDiff` used by the promote row and by the version viewer (§9.4). |
| Who may promote | Owner and editor; viewer compares; keys with `content:write`; environment-bound keys refused (§9.1, §10). |
| Rate limit | One per-actor budget across compare, promote and clone, configurable (§10). |
| Cache | A published promotion invalidates as a publish; a draft one as a push; a clone starts empty (§5.2, §6.3). |

## 15. Success criteria

1. A compare of `landing/` from `staging` into `main` answers every `key@locale` under it with `added`, `changed`, `removed` or `unchanged`, the versions and hashes on both sides, a summary on the first page, and `_index` and `_schemas/` rows among them; the same bodies in a different key order compare `unchanged`.
2. Promoting the added and changed rows creates and updates drafts in `main` with the target's next version numbers, `Promoted from staging` as the message and `promotedFrom` on each version; `staging` is byte-identical before and after.
3. A stale `baseHash` answers 409 `base_mismatch` naming every conflict and appends nothing; a deletion still referenced answers 409 `in_use` and applies nothing; a `cli` folder answers 403 `batch_forbidden` naming its keys.
4. A schema and the documents bound to it promote in one call; the same documents without the schema are refused per entry with `No schema "hero" in main; promote _schemas/hero with it.`
5. `publish: true` makes every promoted head live at one instant, invalidates `main`'s delivery cache, and is refused entire — no draft written — when a document does not fit `main`'s published schema.
6. `POST …/environments` with `cloneFrom: "main"` creates an environment serving `main`'s published content through delivery, with one version per document (two with `includeDrafts`), invisible until the copy is complete; a source over 20 000 documents is refused with the sentence of §6.2.
7. The Promote screen shows the report with a diff per row, promotes a selection with a confirmation that names source, target, counts and deletions, shows per-entry results, and turns a 409 into "Changed in main since you compared" with a working "Compare again"; the clone dialog clones; both render their four states at 1280 and 1024 px with no horizontal scrollbar and zero axe violations.
8. `GET …/promotions` lists the last promotions into an environment with counts, and the dashboard shows the last ten with the entries of any one of them.

## Re-validation 2026-09-21

Everything above was written on 2026-09-12 and is left exactly as it was. Since
then the codebase gained webhooks with a transactional outbox (`webhooks/**`),
draft preview and `previewUrl` on the environment row (`preview/**`), Markdown
authoring with asset references in `md`/`text` bodies
(`assets/markdown-asset-references.ts`), delivery-side search
(`search/**`, `search_entries`, `SearchIndexListener`), relative asset paths
(`/d/v1/<slug>/assets/<id>`), a `SEARCHABLE_CHANGED` event, a project import
(`import/**`) and an environment-deletion route. This section is the design read
against that code, deviation by deviation. **Where a ruling here contradicts a
sentence above, this section wins**; where it is silent, the section above
stands.

### R1 — The outbox rows are the caller's, not the write path's

> §5.2 step 9: "The webhooks slice's `content.published`, `content.deleted` and
> `schema.published` deliveries are written where they are today, by the same
> service paths, so a consumer needs nothing new to react to a promotion."

**Today:** nothing in `writeInSession` or `removeInSession` writes an outbox
row. `writeInSession` *returns* `revivedItem: ContentItem | null` and
`removeInSession` returns `RemoveOutcome`, and the **caller** enqueues one row
per kind for the whole batch inside its own transaction —
`SyncService.applyBatch` does it for `content.published` (revives) and
`content.deleted`, `PublishingService.apply` for `content.published` /
`content.unpublished` and `schema.published`. `WebhooksOutbox.enqueue(session,
…)` takes the caller's session on purpose, and `outbox.wake()` is called after
the commit.

**Ruling:** `PromotionService` owns its own outbox rows. Inside the promotion
transaction, after the last write and after the publish step: one
`content.published` row carrying the revived entries *and*, with `publish:
true`, the published entries, in request order; one `content.deleted` row for
the deletions; one `schema.published` row for the `_schemas/` keys this call
made live. `occurredAt` is the transaction's `now`, which is also
`promotions.at`. After the commit, `outbox.wake()` once if anything was
enqueued. Nothing about a promotion reaches a webhook consumer by accident.

### R2 — `publishInSession` must hand back the outbox items too

> §5.5: "`PublishingService.apply`'s transaction body is extracted as
> `publishInSession(session, ctx, targets, now)` — load, `assertPublishable`,
> decide, write — returning the results and the events to raise".

**Today:** `apply`'s transaction body also builds `items: ContentItem[]` and
`schemaItems: { name, version }[]` and enqueues them; the `PUBLISH_CHANGED` and
`SCHEMA_CHANGED` events are emitted after the commit, outside it.

**Ruling:** `publishInSession` returns
`{ results, changed: PublishChangedEvent[], schemas: SchemaChangedEvent[], items: ContentItem[], schemaItems: { name: string; version: number | null }[] }`
and writes no outbox row and raises no event. `apply` becomes its first caller
and keeps doing both; `PromotionService` is the second and merges the items into
its own rows (R1). The extraction is otherwise behaviour-preserving, and
`publishing.e2e-spec.ts` is the evidence.

**Settled while implementing it:** the publish's `decide` and `check` stay
closures rather than becoming free functions. Both close over `ctx` — the
environment a refusal names — and `decide` also reaches for `this.versions`,
`this.documents`, `this.stateOf` and `this.refuseDangling`; freeing them would
mean passing the service and the context back in as parameters, which is the
closure written out longhand. They are handed to a second caller by
`publishBatchArgs(ctx, message, at)` instead. A promotion that both revives and
publishes one key contributes **one** item for it to the merged
`content.published` row — the publish's, naming the version that is live when
the transaction commits — and one `PUBLISH_CHANGED` for it, because the version
the revive put back was serving for no part of that transaction.

### R3 — The search index follows a promotion through `PUBLISH_CHANGED`

**The spec is silent:** delivery search did not exist. `SearchIndexListener`
subscribes to `PUBLISH_CHANGED` (per key, with an `_index` key reindexing its
whole subtree), `SEARCHABLE_CHANGED`, `DOCUMENTS_IMPORTED`,
`ENVIRONMENT_DELETED`, `PROJECT_LOCALES_CHANGED` and `PROJECT_SEARCH_CHANGED`,
and bumps the environment's delivery generation itself after every write.

**Ruling:** no new event, and no new subscription. A `publish: true` promotion
raises one `PUBLISH_CHANGED` per entry it made live, exactly as
`PublishingService.apply` does, and the index and the cache both follow. A
draft-only promotion raises `PUBLISH_CHANGED` only for a revive and for a
deletion — as `SyncService.announce` does — because nothing else it wrote is
visible to a reader, and the index holds published bodies only. The search index
is **not** a cache and does not heal itself, so this is the one place where a
missed announcement is a lasting wrong answer: `PromotionService.announce`
mirrors `SyncService.announce` handler for handler rather than inventing a
shorter version of it.

### R4 — A clone must announce itself, or its content is unfindable

> §6.3: "Nothing to invalidate: the new `envId` has no `q:c:*` entries and no
> `q:gen:` counter."

**Today:** true of the delivery cache and false of `search_entries`. A clone
writes a published v1 for every document and, as written, raises nothing, so the
cloned environment answers `/d/v1/<slug>/<env>/search` with zero hits for
content it is serving — and no TTL repairs it.

**Ruling:** after the environment row is inserted and the transaction that
inserts it commits, the clone raises `DOCUMENTS_IMPORTED` with
`{ projectId, envId, env: key, documents }`. It is the event this already is —
"one environment that has just had a whole archive written into it" — and both
listeners already answer it correctly: the delivery cache purges the
environment (a no-op on an empty one) and `SearchIndexListener` drops and then
rebuilds it behind the response. `environment.created` is still raised through
`EnvironmentsService`, so a webhook consumer sees a clone as an environment
appearing, which is what it is.

### R5 — Assets are project-scoped; confirmed, and so are their URLs

> §2: "Assets are never copied. They are project-scoped (slice 3 §2)."

**Today:** confirmed. `Asset` carries `projectId` and no `envId`; its unique
index is `(projectId, sha256)`; `Document.assets` is indexed `(projectId,
assets)` with no `envId` "on purpose: 'may this asset be deleted' is asked
across every environment". `AssetUrls.pathOf` is
`/d/v1/{projectSlug}/assets/{id}` and `urlOf` is that with an origin — the
**project** slug, never the environment — so both the absolute form and the
relative form §3.2 of the Markdown spec introduced mean the same file in every
environment of the project.

**Ruling:** unchanged and now verified. A promotion copies pointers and URLs
byte for byte, rewrites nothing in a body, and the private-asset rule is
whatever the target's save already enforces.

### R6 — `assets[]` for a Markdown body is a different walk

> §8.10: "`assets[]` on the target row is extracted from the promoted body on
> write, as `refs[]` is."

**Today:** only half true. `assets[]` comes from `collectAssetReferences` (the
`{ "$asset": id }` walk) for a `json` body and from
`collectMarkdownAssetReferences(body, assetUrls.matcherFor(slug))` for an `md`
or `text` one; `assertMarkdownAssets` additionally refuses a private asset named
in a Markdown body with `Private files can't be used in Markdown; make it public
or use a component field.`

**Ruling:** a **promotion** goes through `writeInSession` and gets both for
free, including that refusal — which surfaces as a 422 on
`entries.N.content` and is correct: the same body was already accepted in the
source, but the target is where it is about to live. A **clone** runs no save
(§6.1) and therefore must derive `assets[]` with the same two-way walk itself;
see R7.

### R7 — A clone derives five fields, not two, and `boundSchema` is the load-bearing one

> §6.1: "The document row is created with the source's `type`, `title`, `order`,
> `tags`, `searchable`, `schemaName`, and `refs[]`/`assets[]` **recomputed from
> the body that becomes its current head**."

**Today:** `Document` also carries `publishedRefs` (what the *published* version
points at — read by the publish-impact summary and by
`DeliveryCacheService.invalidateReferrers`), `preview` (the listing label,
derived from the effective schema's `x-quillet.preview`), `boundSchema` (the
component the stored body was written under) and `review` (a translation's
review record). `boundSchema` is not decoration: a row bound to nothing is
stored raw and delivered raw, which is the `<script>` route the v1 spec §8.5
closes, and `ImportCommitService.deriveFields` exists precisely because a
restore that copied these instead of deriving them would put back a `refs[]`
that disagrees with the body beside it.

**Ruling:** a clone derives `refs`, `publishedRefs`, `assets`, `preview` and
`boundSchema` in a second pass over the whole environment, after every row has
landed and before the environment is inserted — the shape and the reasoning of
`ImportCommitService.deriveFields`, which is extracted into a reusable
`deriveDerivedFields(session, ctx, rows)` in `documents/derived-fields.ts` and
called by both. A key's binding comes from its **default-locale** row, as
`effectiveSchemaOf` says. `review` is **not** copied: it records that somebody
looked at a translation beside its source in *that* environment, and a clone has
had no such review. `createdBy` on the row is the actor who cloned.

### R8 — `metadataChanged` cannot be `isModified()` at save time

> §5.3: "One refinement to `writeInSession`: `WriteOutcome` gains
> `metadataChanged: boolean` (`document.isModified()` before the save, after
> `applyMetadata`)".

**Today:** between `applyMetadata(document, input)` and `document.save(...)`,
`writeInSession` assigns `document.refs`, `document.assets`,
`document.preview` and `document.boundSchema`. Assigning an array marks its path
modified in Mongoose whatever the contents, so `isModified()` immediately before
the save is `true` for **every** write and the flag would say "metadata moved"
on every unchanged re-promotion.

**Ruling:** `metadataChanged` is captured on the line immediately after
`applyMetadata(document, input)`, beside the existing `searchableMoved`, and
before any derived assignment — `const metadataChanged = document.isModified()`.
A unit test pins it: two identical promotions of the same body and the same
title answer `unchanged` the second time.

### R9 — The view is `DocumentVersionView`

> §3.3: "`VersionView` gains `promotedFrom: { env: string, version: number } |
> null`".

**Today:** the type is `DocumentVersionView` in `documents/views.ts` and the
contract is `documentVersionViewSchema` in `documents/views.schema.ts`, a
`z.strictObject`. There is no `VersionView`.

**Ruling:** read §3.3 as `DocumentVersionView`/`documentVersionViewSchema`
throughout. `promotedFrom` is added to both, `openapi.json` is regenerated and
the byte-for-byte drift test is the evidence, and
`apps/dashboard/src/api/schema.d.ts` is regenerated in the same commit.

### R10 — There is no orphan sweep, and there does not need to be

> §6.2: "…which `npm run migrate` reports as a warning naming the project and
> count, and which the environment-deletion ticket's sweep removes (it deletes
> by `envId`, and an id with no environment is exactly what it deletes)."
> §8.8 repeats it.

**Today:** the environment-deletion route has landed.
`EnvironmentDeletionService.remove` deletes `documents` and `document_versions`
by `{ projectId, envId }` **of the environment it is deleting**, revokes its
keys, cancels its queued deliveries and inserts an `environment.deleted` row. It
sweeps nothing it was not asked about, and no other code path does either.

**Ruling:** the clone's own compensating `deleteMany({ envId })` on any failure
is the cleanup, and it is enough — the environment row is inserted last, so
until it exists nothing can read those rows. `migrate.ts` gains the orphan
**warning** of §6.2 (a `distinct('envId')` over `documents` checked against
`environments`, one line per project, never a delete), and the sentence about a
sweep removing them is withdrawn.

### R11 — Deleting an environment must take its promotion records with it

> §3.1: "`(projectId, _id)` — a project-wide sweep, used by the
> environment-deletion ticket to drop the records of an environment it removes."

**Today:** that ticket has landed and knows nothing about a `promotions`
collection that does not exist yet. Left as it is, deleting `staging` would
leave every record of a promotion into it behind for ever, and the listing route
is keyed on `toEnvId`, so nothing would ever read them again.

**Ruling:** this slice adds the delete. Inside
`EnvironmentDeletionService.remove`'s transaction, beside the documents and
versions: `promotions.deleteMany({ toEnvId })`, and `DeletedCounts` gains
`promotions: number`, counting only those. A record whose *source* is deleted
is kept, not dropped — §7's "a record whose source environment has since been
deleted still answers, with `from` the key it stored" stands exactly as
written, because `fromKey` is stored as a string and the audit routes render
it without a lookup. Records of a promotion **into** a deleted environment are
records of content that no longer exists, and those are the only ones this
sweep removes.

### R12 — The migration is one line, because `migrate` is generic now

> §12: "`npm run migrate` builds the two `promotions` indexes before new pods
> take traffic."

**Today:** `apps/api/scripts/migrate.ts` runs `syncEveryIndex(connection)`,
which calls `model.syncIndexes()` for **every** model registered on the
connection — "so a collection added in a later slice is migrated without anybody
remembering to come back to this file."

**Ruling:** declaring the two indexes on `PromotionSchema` and registering the
model is the whole of the migration. No code is added to `migrate.ts` for it;
the only edit that file takes in this slice is R10's orphan warning.

### R13 — The nav has no Schemas item

> §9.1: "**Promote** in `ProjectNav`, between Schemas and Settings".

**Today:** `ProjectNav` has exactly four items — Content (`FileText`), Media
(`Image`), Components (`Boxes`), Settings (`Settings`). Schemas are reached
through Components.

**Ruling:** **Promote** (`ArrowRightLeft`) goes between **Components** and
**Settings**. Everything else in §9.1 stands.

### R14 — `missingRefs` is read off `refs[]`, which is wider than `$ref`

> §4.2: "`missingRefs` — the keys the source head's `refs[]` names that are
> neither live in the target nor under any prefix of this compare's scope."

**Today:** `refs[]` is `refKeysOf([...collectReferences(body), ...linkRefsOf(body, links)])`
— the `{ "$ref": … }` walk **plus** the link paths the pages slice added, which
are keys a body names through a schema's declared link properties.

**Ruling:** the sentence is right and its *reason* is wider than §8.2 says:
reading the stored `refs[]` is what makes `missingRefs` cover links as well as
`$ref`s, and computing it from `collectReferences` would silently under-report.
`missingRefs` reads the source row's `refs[]` and nothing else, which is also
why compare's projection must select it.

### R15 — `previewUrl` is per environment and is never copied

**The spec is silent:** draft preview did not exist. `Environment.previewUrl` is
"where the customer's own site turns a preview token into a page", explicitly on
the environment "because a preview is a read of *one* environment's drafts: a
staging site and a production site are two deployments, and one address for both
would open a draft of `staging` on the machine serving `prod`."

**Ruling:** a clone **never** copies `previewUrl`; a cloned environment starts at
`null`, which is the state the mint route refuses, and an owner sets it on the
Environments tab as for any other environment. A promotion never reads or writes
it. The Clone dialog says nothing about preview, and §9.8's copy is unchanged.

### R16 — A promotion announces `SEARCHABLE_CHANGED` like a push does

**The spec is silent:** the event did not exist. §5.2 step 2 already lists
`searchable` among the metadata a promotion copies, and `writeInSession` reports
`searchableMoved` on the outcome; `SyncService.announce` raises
`announceSearchable(...)` for **every** status including `unchanged`, because
re-pushing an identical body with a different flag reports `unchanged` and has
still moved it.

**Ruling:** `PromotionService.announce` does the same, for the same reason and
with the same helper, ahead of the status branches. A promotion that copies a
`searchable: false` from `staging` onto a live page in `prod` takes it out of
the index, which is the honest outcome.

### R17 — `main` in the copy is an example, not a default

The default environment key is `prod` now
(`DEFAULT_ENVIRONMENT_KEY`), and a project is created with whatever
environments its owner asked for. Every sentence in §9 that reads `main` or
`staging` interpolates the environment's key; the examples above are examples.

### R18 — §9.5's "stopped at" example cannot happen, and the sentence is what stands

"Stopped at chunk 3 of 4. 1 000 documents were promoted; 200 were not."
describes 1 200 entries in four chunks, which chunks of 500 cannot produce. The
**sentence** is the contract and its numbers are interpolated; the example is
corrected to a run that can exist — 1 200 entries, chunks of 500/500/200, the
third refused: "Stopped at chunk 3 of 3. 1 000 documents were promoted; 200
were not."

### R19 — The confirmation closes as the run starts, not as it ends

A modal is `aria-hidden` over everything it covers, so the progressbar and the
result list cannot be drawn behind one that is still open. The dialog therefore
closes the moment Promote is pressed, and the run reports on the page. A
refusal that arrives while it is still open goes in its `error` (R13/R28);
every refusal after it closes is §9.6's, on the banner or on the row. In
practice the dialog closes first, so its `error` is unreachable from this
screen and is not wired.

### R20 — "3 will be added and 10 changed" counts the unchanged rows among the changed

A selected `unchanged` row still becomes a version in the target, so the
dialog's two numbers are *added* and *everything else that is not a deletion*.
The sentence is about what lands, not about what the compare called it.

### R21 — The deletions a confirmation names stop where `nameKeys` stops

"deletions named in full up to five, 'and N more' past that" is
`errors.ts`' `nameKeys` — the rule the in-use refusals already name their
referrers by. One rule and two callers, so the two places in the dashboard that
name-some-then-count stop at the same place.

### R22 — A 422's field path is shown without its `entries.N.` prefix

§9.6 places each sentence on the row it is about, and the row already says
which entry it is. What goes in mono beside it is the path *inside the body* —
`content.title`, not `entries.0.content.title`.

### R23 — The two refusal envelopes are keyed as §5.4 spells them, and the dashboard depends on it

`batch_forbidden`'s `fields` are keyed by **document key** (`landing/hero`),
never by the entry's position — that is what lets §9.6 list the keys with a
reason under each. `base_mismatch`'s conflicts are
`{ key, locale, remoteVersion, remoteHash }`; `remoteVersion` is exactly what
§9.6's "Changed in `<to>`" mark shows, so a client that cannot read it cannot
draw the mark.

### R24 — "Compare again" is derived, and it keeps what the run did until the new report lands

"Re-apply the selection to rows whose `targetHash` is unchanged" is a statement
about two reports. The hashes of the report being replaced are remembered and
the selection is filtered against the new one **at render**: pruning it when
the refetch lands would be `setState` inside an effect, which this dashboard
refuses, and would have no answer for the window while the refetch is in
flight. For the same reason the results and the "Stopped at chunk N of M"
banner stay on screen until the fresh report actually arrives — they are the
only record that some of the run's transactions committed, and a screen that
wiped them on the click would take that record away before it had anything to
put in its place.

### R25 — A promotion record's timestamp is rendered in UTC

`12 Sep 2026, 09:14` is formatted from the record's instant in UTC, from a
month table rather than through a locale: `en-GB` renders September as "Sept"
and nothing else short, and a locale-dependent format would make one audit row
read two ways on two machines. The exact instant is on the `<time>` element's
`dateTime` and `title`, as every other timestamp in this dashboard carries it.

### R26 — A recent-promotions row omits the counts that are zero

"3 added, 10 changed, 1 deleted" names only the counts that happened; a record
that changed nothing reads "nothing changed". A row that spelled out every zero
would be four fifths noise on the promotions people actually look at.

### R27 — An absent side is a sentence in place of a pane, not a pane holding a sentence

§9.4 puts "Nothing in main." *as the left document* for an `added` row,
which reads as if the sentence were the pane's content. It cannot be: an
editor holding that string and an editor holding a document that genuinely
says it look identical, so "this key does not exist in `prod`" would be
indistinguishable from "this key exists in `prod` and reads 'Nothing in
prod.'". `BodyDiff` therefore builds no `MergeView` at all when a side is
absent — it draws the sentence where that side's editor would have been, and
one read-only pane beside it. A side is absent when the caller says so in
words (`absent`), never because of what is in `body`: `null` is a valid JSON
document.

### R28 — The row action is **Clone**; "Promote into…" was not built

§9.1 names three ways in and the third is "the 'Promote into…' action on an
environment row". §9.8, written later in the same document, gives the row a
**Clone** action and the header a "Compare & promote" button. The two
sentences describe one row and cannot both be the design; §9.8 is the one
that shipped. The ways into the promote screen are therefore **Promote** in
`ProjectNav`, for every role, and "Compare & promote" in the environments
panel header, for an owner — carrying the shell's `?env=` as the target, and
omitting it when the target is the project's default environment, as every
link in the shell does. The row's action is Clone, and it is an owner's too.

### R29 — A promotion that publishes can make its own next compare read `changed`

`publish: true` runs `assertPublishable` inside the promotion's transaction,
on versions `writeInSession` wrote moments earlier, and that check
*sanitises*: it rewrites `content` and `contentHash` where the **published**
schema's `richtext` paths say so, while the draft was measured against the
draft schema's. Where the two schemas agree — the ordinary case — nothing
moves. Where they differ, the promoted version's `contentHash` can differ
from the source's for a reason the report cannot see, and the next compare of
that pair calls the key `changed` although nobody touched it. This is not new
and it is not promotion's: saving and publishing in the target by hand today
has exactly the same effect. It is recorded because promotion is the first
screen that shows somebody a diff of the result.

### R30 — The drain asks for whole pages, and a page that fails keeps the ones that landed

§9.3 drains the report, and §10 sizes the budget from **forty** pages of five
hundred rows. The dashboard therefore sends `limit: 500` rather than letting
the route's default of two hundred decide: a drain that quietly paged at two
hundred would be a hundred requests against a budget that was arithmetic about
forty, and the two sentences would have been describing different software.

The other half of the same ruling: a page that is refused — a 429 most of all —
does **not** take the pages before it off the screen. Two pages of a real
comparison are worth more than a screen that says only what went wrong, and the
report a person is reading is not made untrue by a fortieth page that did not
arrive. The refusal is a banner over the table carrying the API's own sentence
and a Try again; `ErrorState` is for a drain with nothing behind it. This is the
same rule §9.2's refused re-compare already follows.

### R31 — The audit trail is refetched once a run is over, not once a chunk

Recent promotions (§9.7) is mounted beside the table for the whole of a
promotion, so invalidating it from the promote mutation would refetch it once
per chunk — forty times for the forty-chunk run §10's budget is sized for, and a
second unit of that budget spent for every chunk. The trail is asked for once
instead, when the run ends: after the last chunk, or after the one that stopped
it, because the chunks before a refusal committed and are on the trail too.

### Not changed by this re-validation

- The transaction boundary of §5.2 (validate → read source → folder policy →
  bases → writes → deletions → publish → record, all or none) is exactly the
  shape `SyncService.bulk` and `PublishingService.apply` still have, including
  the three-attempt lost-race loop around a fresh session per attempt.
- `sync/bulk`'s vocabulary — the scope, the three states of `baseHash`, the five
  statuses, `base_mismatch`/`in_use`/`batch_forbidden` — is unchanged in the
  code and is still the right thing to reuse.
- The 20 000-document bound, the 500-entry batch cap, the 500-document clone
  chunk and the per-actor rate limit stand as written.
- §13's CLI remains out of scope: nothing in these rulings forecloses
  `quillet promote`, and no CLI work is planned for this slice.

## Confirmed at implementation

What the sentences above turned out to mean once there was code under them.
Nothing here contradicts the design — a contradiction is an `R` item in the
section above — and nothing here was decided by this section: each line was
settled while a task was being written and is gathered here so the design
describes what shipped rather than what was expected.

### The API

- **§4.5 — the 20 000 bound is checked on the first page only.** The scope
  cannot change while a report is being drained, so asking again on page two
  would buy nothing and cost a client draining 20 000 rows forty more pairs of
  `countDocuments`. The check sits beside the summary, which already walks
  both sides once, on the one page that pays for it.
- **§4.2 — a row with no current version is excluded in the query, not after
  it.** Absent by §4.3 either way, but a row dropped after the read would
  still have spent one of the `limit + 1` slots, and a drop landing on the
  probe row would have ended a drain with rows left unread.
- **§10 — the 429 body is deliberately generic.** `Too many attempts. Try
  again in a minute.` is one message for every budget in the API, and one
  budget here covers compare, promote and clone (§10), so the envelope cannot
  say which of the three was refused without saying something the other two
  would have to repeat. A client that wants to name the operation writes its
  own sentence over it — which is what §9.6 does for the promote screen and
  what §9.8 deliberately does not do for the clone dialog.
- **§7 — the promotions listing takes a strict query object.** An unknown
  parameter is 422, as it is on compare, and *unlike* the documents listing
  and the work queue, whose schemas ignore one. That is this feature's
  convention and it is what shipped; whether the API should hold one line
  across every listing is a question for the API as a whole and not for this
  design.
- **§5.5 — a `_schemas/` key promoted and published raises `SCHEMA_CHANGED`
  twice**, once for the draft rule and once for the published one. Not
  deduplicated the way `PUBLISH_CHANGED` is: the event carries no version, its
  subscriber forgets a compiled validator, and the two really are two facts.
- **§5.5 — the four publishing types `PublishBatchArgs` names are `@internal`.**
  `TransitionState`, `Transition`, `ResolvedTarget` and `VersionLookup` are
  exported because the argument type names them, not because a caller may
  assemble a publish out of them.

### The Promote screen

- **§9.2 — the two selects hide each other's environment rather than offering a
  swap.** Comparing an environment with itself is not a mistake worth allowing
  and then reporting; `Choose a different environment to compare with.` stays
  for addresses that arrive already saying it.
- **§9.2 — the folders are a draft and the environments are not.** To *is* the
  environment switcher, so it moves `?env=` at once; the scope is written to
  `?scope=` when Compare is pressed. A compare runs on Compare, or on arriving
  at an address that already named a scope — never on changing a select,
  because a compare costs both environments a walk.
- **§9.2 — the cap sentence is `A compare covers at most 50 folders.`**,
  rendered always and revealed by `hidden`, with the button `aria-disabled`
  and describing it.
- **§9.2 — an entry whose locales are all of the project's is sent without
  `locales`.** A scope that listed them would go stale the moment a locale was
  added.
- **§9.2 — a refusal about a folder keeps the report it was run over.** The
  sentences land under their inputs and the last good report stays mounted: a
  typo in a folder must not cost somebody the comparison they already have.
- **§9.3 — the thousands separator in `Loading 1 200 of 3 400…` is an ordinary
  space**, and the line carries `whitespace-nowrap`.
- **§9.3 — the filters and the key box are component state, not the address.**
  They are a view of an answer that is already here; what is in the address is
  what was compared.
- **§9.4 — the two bodies are read per environment through `qk.document`**, and
  a side the report calls absent is never requested: a 404 here means *deleted
  since the compare*, and asking for a key that `added` means would make that
  sentence unreachable.
- **§9.4 — the metadata table's columns are Field, `<to>`, `<from>` and the
  mark**, with `differs` on the rows whose two values disagree.
- **§9.4 — the two labels are a pair above the panes.** `MergeView` owns both
  panes' DOM, so a label cannot be interleaved between them; at 1024 px
  (§9.10) the labels and the panes stack together.
- **§9.4 — the merge view collapses long unchanged stretches** (`margin: 3`,
  `minSize: 4`) and shows no revert controls, both sides being read-only.
- **§9.4 — the component stays behind a lazy boundary.** `BodyDiff` is reached
  through `React.lazy` from the version viewer and from the promote row, which
  is what keeps `@codemirror/merge` in a chunk of its own. A static import
  anywhere else under `src/` is a lint error, exactly as TipTap and the
  CodeMirror grammars are.
- **§9.9 — "Compare with draft" is a toggle with `aria-pressed`**, keeping its
  name in both states, and `VersionViewer` takes the draft body as a prop from
  the document the version screen already holds. Nothing new is fetched.
- **§4.2 / §3.1 — a promotion's record spells its entries with
  `published: boolean`** while the promote *response* spells them
  `publishStatus: 'published' | 'unchanged' | null`. Both are in
  `openapi.json`; §7's example is the record's spelling.

### The clone dialog

- **§9.8 — the "From" line is a read-only input, not static text.** That is what
  gives the `cloneFrom` 422 a field to land under; as a paragraph it would have
  become a banner about a line nobody chose.
- **§9.8 — "Include unpublished drafts" is not a form field.** The one 422 the
  API raises on `includeDrafts` is `Choose an environment to clone first.`,
  which this dialog cannot provoke, so a form holding the path would file that
  message silently under a checkbox instead of saying it in the banner.
- **§9.8 — a clone refused by the budget shows the API's own sentence**, `Too
  many attempts. Try again in a minute.`, and not §9.6's wording, which is
  about promoting.
- **§9.8 — "for that session" means for as long as the panel stays mounted.**
  The "Cloned from staging" note is the panel's own state: the API records
  what an environment was cloned from on the `promotions` trail and not on the
  environment row, so a reload has nothing to read it back from.
- **§9.8 — creating an environment, cloned or empty, refetches the environment
  list and invalidates the router**, so the new environment is in the switcher
  immediately. The shell reads that list through `ensureQueryData`, and a mark
  alone left the switcher offering everything but the environment just made.
