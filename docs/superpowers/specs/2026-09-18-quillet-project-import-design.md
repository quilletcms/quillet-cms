# Quillet — Importing a project archive

Status: designed 2026-09-18. Requested by the CLI design (`quillet-cli/docs/superpowers/specs/2026-09-18-quillet-cli-design.md`, §8 and §10.2): the CLI's `backup` writes the archive this route consumes, and its `restore` is lossy until this exists. Extends the CMS design's §5.1. Recommended options are taken as decided.

## 1. The gap

Everything a project holds can be read through the management API, so the CLI can write a complete archive: every document with its version history and publish state, every asset with its bytes, folders, environments. Nothing can put it back faithfully. `sync/bulk` writes new drafts with new version numbers; `POST /assets` mints new ids, so every `{ "$asset": … }` pointer has to be rewritten; publish pointers, timestamps and authorship are lost. A backup you cannot restore as it was is a copy, not a backup.

## 2. What this adds

An import: the CLI's archive (format 1, `quillet-cli` design §8.1) goes back into a project as it was — the same keys, version numbers, content hashes, messages, authors and timestamps, the same asset ids and bytes, the same publish pointers — into an empty environment, in one transaction per environment, with the bytes uploaded ahead of the commit and verified by hash.

Not in scope: importing members, keys or the project's settings (a restore of *content* into a project that already exists and is already governed); importing into a non-empty environment (a merge is the promotion design's territory); cross-instance identity of users (`createdBy` is copied as the string it was, `user:<id>` or `key:<id>`, and may name an id this instance does not know — history shows the reference, the dashboard shows "(unknown)" as it does for a deleted key); translation review state (`Document.review` is not a field of `DocumentView`, so format 1 never carried it and a restored translation comes back with no review recorded — `needed: true`, `reason: 'never'`, which is also what it would say if the archive were right and nobody had looked. Restoring it would need the archive format to carry it first).

## 3. Vocabulary

- **Archive** — the CLI's format-1 layout: `manifest.json`, `environments.json`, `folders.json`, `assets/index.json`, `assets/<id>`, `envs/<env>/documents/<key>.<locale>.json`.
- **Import** — a server-side staging record: the archive's metadata received, asset bytes received so far, and whether it has been committed. Lives one hour.
- **Commit** — the transaction that writes one environment's documents and versions and sets its publish pointers.

## 4. Data model

```
imports
  _id, projectId, actor, createdAt, expiresAt (createdAt + 1h),
  manifest, folders[], assets[] (the index, with a `received: boolean` per row),
  environments: [{ key, documents: [<archived document>] }],
  state: 'staging' | 'committing' | 'done' | 'aborted', committed: [<env key>]
```

Metadata for a large project can reach tens of megabytes (every version of every document with bodies); it is stored as-is in one row per import, under the 16 MB document limit only when the archive is small. So the metadata is stored **per environment**: `imports` holds the manifest, folders and the asset index, and `import_documents` holds one row per `(importId, env, key, locale)` with that document's archived record. Both collections carry a TTL index on `expiresAt`, and a `done`/`aborted` import is deleted with its rows on commit or abort rather than waiting for the TTL.

Asset bytes received during staging are written to the store under a prefix belonging to the **import** (`<projectId>/imports/<importId>/<assetId>`), and moved to the final storage key the asset will have (`<projectId>/<assetId>/original` — the shape `AssetsService` uses today) once, at commit, before the first environment is written. Under the import rather than straight under the final key because two imports may be staged at once naming the same asset id — the same backup restored twice, or a crafted archive — and only *committed* rows are checked at staging, so a write to the final key would let the second overwrite what the first had just made live. The move is a rename on disk and a server-side copy on S3, so the bytes still never travel twice through this process, and one import of a project commits at a time so two promotions cannot cross. An aborted or expired import deletes its own prefix always, and a final key only where that import moved the bytes there and no row names them. An asset that already exists in the project with the same id and the same `sha256` is **reused**: no bytes are asked for and none written. The same id with a different `sha256` is a 409 at staging time, before anything is written — and again at commit, for a row written since, which is the same refusal arriving as late as the fact does.

## 5. Routes

All under `/api/v1/projects/:project/import`, management API, a person with the `editor` role or a key holding `content:write` **and** `content:publish` (the commit sets publish pointers). Each step is idempotent enough to retry.

```
POST   /import                       stage: the archive minus asset bytes
PUT    /import/:id/assets/:assetId   one asset's bytes (raw body, Content-Length required)
POST   /import/:id/commit            write one or every environment
DELETE /import/:id                   abort: delete staged rows and received bytes
GET    /import/:id                   the staging state (what is received, what is missing)
```

### 5.1 `POST /import` — stage

Body: `application/json`, the archive's `manifest.json`, `environments.json`, `folders.json`, `assets/index.json` and, per environment, the document records — the exact objects the CLI wrote, wrapped as `{ manifest, environments, folders, assets, documents: { [env]: ArchivedDocument[] } }`. The body limit for this route alone is raised to 256 MB (`IMPORT_MAX_BYTES`, environment-configurable); the CLI streams gzip-encoded JSON (`Content-Encoding: gzip`), which the API already decodes.

Validation, all before a row is written, every failure a 422 by field or a 409:

- `manifest.format === 1`; the CLI version is recorded, not checked.
- Every target environment named in `documents` exists in the project (the import does not create environments) and holds **no documents** (deleted rows included): `409 not_empty` naming the environment. An import into a fresh environment is the intended shape; `envs create` first.
- Every `(key, locale)` is a legal key and one of the project's locales; the project's locales must include every locale the archive uses (`422` on `locales`, listing the missing ones — add them to the project first).
- Every archived version has `number ≥ 1`, numbers strictly increasing oldest to newest with no gaps, `contentHash === contentHash(body)` recomputed with the CMS's own function (`422` naming the document and version), and `published` is either null or one of the version numbers.
- `assets`: every id matches `ASSET_ID_PATTERN`; an existing asset with the same id and different `sha256` is a `409 asset_conflict`; the sum of `size` of the assets to receive is checked against the project quota (`409 quota_exceeded`, the envelope every quota refusal in this API already uses).
- Every `{ "$asset": id }` pointer in every body names an id in `assets` or an asset the project already holds; otherwise `422` on the document. Every `{ "$ref": key }` names a key in the same environment's archive; otherwise `422` — a restore must not produce dangling references that `sync/bulk` would have refused.
- Folders: names and parent paths from `folders.json`; ids are not preserved. Each archived folder is matched to an existing folder by name path or created at commit; the mapping old id → new id is recorded and applied to `folderId` on the asset rows at commit.

Answer: `201 { id, expiresAt, assets: { needed: [<id>], reused: [<id>] }, environments: [<key>] }`.

### 5.2 `PUT /import/:id/assets/:assetId` — bytes

Raw body, `Content-Length` required and at most `ASSET_MAX_BYTES`. Streamed to a temporary file, hashed while streaming, compared to the index's `sha256` (`422 hash_mismatch`), sniffed for type as an upload is (`422` when the sniffed type is not on the allow-list or differs from the index's `mime`), then `store.put` under the import's own key. The length is held to the index's `size` as well as the hash (`422`): the quota was checked against what the archive declared and the asset row will be written from it, so bytes of another length are not the file it described. Marks the row `received`. Re-sending a received asset is a 200 no-op. Image dimensions are **not** re-probed and EXIF is **not** stripped: the archived `width`, `height`, `animated` are trusted and the bytes were already stripped when first uploaded — an import puts back what was there.

### 5.3 `POST /import/:id/commit` — commit

Body: `{ environments?: [<key>] }`, default every staged environment. Refused with `409 assets_missing` listing ids while any needed asset is not received.

For each environment, one `withTransaction` (the `sync/bulk` transaction shape, including its write-conflict handling):

1. Asset rows for every needed asset that does not exist yet (once per import, before the first environment): `_id` = the archived id, `storageKey` the final key the promotion moved the bytes to a moment earlier, every archived field, `folderId` remapped, `createdBy` = the archived value, `createdAt` = the archived `createdAt`. Folders created first, outside the transaction, idempotently by name path.
2. Documents: for every archived document, one `documents` row with the archived `key`, `locale`, `type`, `title`, `order`, `tags`, `schema`, `searchable`, `createdBy`, `createdAt`, `updatedAt`; then one `document_versions` row per archived version with `number`, `content`, `contentHash`, `message`, `createdBy`, `createdAt`, `publishedAt`, `unpublishedAt`; then `currentVersionId` = the newest version's id, `publishedVersionId` = the row whose `number === published` (or null), `refs`/`publishedRefs`/`assets` recomputed from the bodies with the same functions a save uses, `preview` recomputed against the schema the archive itself restores (the `_schemas/` documents are written first within the transaction, in name order, so a body's preview and binding see them).
3. After the transaction commits: the delivery cache invalidation a publish runs, for the whole environment (`INCR` the generation and purge the environment's content entries), and one `documents.imported` event for listeners.

Bodies are **not** re-validated against schemas. An import restores what was; a body that was valid when written stays as it was even if a schema has since changed in another environment. The commit answer lists, per environment, documents whose newest version fails validation against the schema now in force *after* the import (`warnings: [{ key, locale, errors }]`), so an operator sees them without the restore being refused.

Answer: `200 { committed: [<env key>], counts: { documents, versions, assets, published }, warnings }`. A failed environment aborts only its own transaction; the answer names it under `failed: [{ env, error }]` with status 207, and the import stays `staging` for a retry of that environment.

### 5.4 `DELETE /import/:id` and expiry

Abort deletes the staging rows and every received byte that belongs to an asset row that does not exist yet (a reused asset's bytes are never touched). Expiry does the same through a sweeper (`ImportsService.sweep`) that runs on its own interval, because the TTL index removes the rows but cannot remove the bytes.

## 6. What the CLI does with it

`quillet restore <archive> --env <target>` gains a full-fidelity path, which becomes the default when the server has the route (`GET /import/<any>` answering anything but 404): stage (gzip JSON), upload each needed asset (four at a time, resumable — `GET /import/:id` says what is still missing), commit, print counts and warnings. The lossy path stays as `--as-drafts` for servers without the route and for restoring into a non-empty environment. The CLI design's §8.3 sentence changes accordingly when this ships.

## 7. Security

- Same actor rules as `sync/bulk` and `publish` together: `editor` for a person, `content:write` + `content:publish` for a key. A key bound to one environment may import only into that environment — checked at staging and again on every later step (`GET`, bytes, commit, abort), because the import is looked up by project and id and an id is not a credential.
- `createdBy` is copied, never trusted for anything: authorisation is the importer's, history merely records what the archive said.
- Bytes are hashed and sniffed on the way in; nothing is served until the row exists at commit.
- A staging import that is never committed leaves no reachable content and its bytes are swept within an hour.
- The body limit is per route; the rest of the API keeps its limit.

## 8. Tests

`apps/api/test/import.e2e-spec.ts`: round trip — build a project with two environments, folders, public and private assets, documents with several versions, a published pointer not at the head, `_index` and `_schemas/`; produce the archive shape with the same code path the CLI uses (a fixture builder in the test, asserting against the CLI's `documentPath` naming); import into a fresh project and diff every collection field for field (ids of assets equal; version numbers, hashes, messages, authors, timestamps equal; publish pointers point at the same numbers; delivery answers the same bodies and the same asset URLs). Refusals: non-empty environment; missing locale; hash mismatch on a version and on bytes; asset id conflict; dangling `$ref`; missing bytes at commit; quota; a `cli` key without `content:publish`. Abort and expiry delete bytes. Commit of one environment failing leaves the other committed and the import retryable. OpenAPI contract updated; feature-status row added ("Backup and restore": partial — export in the CLI, import here).

## 9. Decisions

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Shape | Stage metadata, then bytes, then commit | One multipart upload | Assets can be gigabytes; a single request has no resume and no verification before the write |
| Target | Empty environment only | Merge into existing content | A restore reproduces a state; merging is promotion's job and has its own design |
| Asset ids | Preserved; same id + same hash reused | Always mint | Pointers in bodies stay valid and history stays honest |
| Validation | Hashes, references, pointers, locales enforced; schemas reported, not enforced | Validate bodies against current schemas | A restore must be able to put back what was valid then; warnings keep the operator informed |
| Authorship and time | Copied from the archive | Stamped with the importer and now | It is a restore; the timeline is the content |
| Staging storage | One `imports` row plus `import_documents` rows, TTL 1 h | A single row | Mongo's document limit; per-environment commit needs per-document rows anyway |
