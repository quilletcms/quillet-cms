# CMS, SDK and CLI review — 2026-09-19

Reviewed security, user-facing workflows, and code quality across these local revisions:

| Repository | Revision | Location |
| --- | --- | --- |
| CMS | `3c5514d` | `/Users/iegorkozakov/orca/workspaces/quillet-cms/main-4` |
| CLI | `320579b` | `/Users/iegorkozakov/projects/Quillet/quillet-cli` |
| SDK | `ee20cbb` | `/Users/iegorkozakov/projects/Quillet/quillet-js` |

Found **12 actionable defects: three P1, eight P2 and one P3**. P1 means fix before relying on the affected feature in production; P2 means a concrete defect that should be scheduled; P3 means a real gap that no realistic project will hit before it is fixed in passing. This is a focused source review with targeted reproductions, not a certification of the complete system.

**Trust boundary.** Every CMS finding below (2, 4 and 6) needs an actor who already holds `content:write` on the same project; none is reachable by an unauthenticated caller or by a member of another project. Two CLI findings (5 and 8) need an untrusted working tree or backup directory on the operator's own machine. Only finding 1 is reachable by anyone who can send a request. On a single-tenant self-hosted deployment the quota and integrity findings are defects rather than attacks, and the P1 labels should be read with that in mind.

**1. P1 · SDK security — An unauthenticated request can crash the Node asset server.**

Location: [listener.ts:19](/Users/iegorkozakov/projects/Quillet/quillet-js/src/node/listener.ts:19), lines 19–22.

The listener constructs a Fetch `Request` before entering its promise error handler. Node's HTTP server accepts `TRACE`, but the `Request` constructor throws for that method. With the documented `http.createServer(nodeAssetListener(q))` integration, one unauthenticated request therefore produces an uncaught exception and terminates the process. Invalid `Host` values can also cause synchronous URL-construction failures. Framework middleware may catch these errors; the plain Node integration does not.

Validation: an actual loopback `TRACE` request to an isolated child process using the current listener source caused exit code 1. Reject unsupported methods before construction, use a fixed internal origin, and catch synchronous adapter errors as well as asynchronous failures.

**2. P1 · CMS security — A forged archived size bypasses storage quota accounting.**

Location: [imports.service.ts:663](/Users/iegorkozakov/orca/workspaces/quillet-cms/main-4/apps/api/src/import/imports.service.ts:663), lines 663–692; accounting persists the archive's value at [import-commit.service.ts:449](/Users/iegorkozakov/orca/workspaces/quillet-cms/main-4/apps/api/src/import/import-commit.service.ts:449).

An importer can supply `size: 0` with the correct SHA-256 of a substantial allowed file. Staging accepts zero and computes quota usage from that declared size. Receiving verifies hash and MIME but never compares measured `file.size` with `asset.size`. Commit then persists and charges the false size. Repeating this permits storage consumption without consuming the configured project quota; the per-file upload limit still applies. Incorrect stored sizes also undermine byte-range calculations.

Validation: isolated execution of the actual quota and receive methods accepted a measured 1,000,000-byte upload with archived size zero and a one-byte project quota. Dependencies were mocked, so this was not an HTTP/database integration test. Reject any measured-size mismatch before storage: compare `file.size` with `asset.size` in `receive`, beside the hash check. Reused assets need nothing further, because the commit skips rows that already exist and so never rewrites their stored size.

**3. P1 · CLI UX/data loss — Pull silently discards metadata-only local edits.**

Location: [pull.ts:187](/Users/iegorkozakov/projects/Quillet/quillet-cli/src/sync/pull.ts:187), lines 187–206.

`localChanged` compares only document-body hashes. If someone edits the title, tags, schema binding, or other fields in the `.meta.json` sidecar while leaving the body unchanged, a normal pull replaces that sidecar with remote metadata and advances the lock. The advertised protection for local work therefore misses a supported class of edits.

Validation: a current-source reproduction returned `kept=0`, `written=1` and replaced `edited locally` with `remote title`, without force. Compare normalized local metadata against `lock.meta` and preserve/report metadata changes before writing either file.

**4. P2 · CMS integrity — Overlapping imports can overwrite committed asset bytes.**

Location: [imports.service.ts:690](/Users/iegorkozakov/orca/workspaces/quillet-cms/main-4/apps/api/src/import/imports.service.ts:690), lines 690–692; the stale ownership decision is at lines 656–661.

Stage imports A and B before either commits, with the same new asset ID and different valid bytes/hashes. Both pass classification because only committed asset rows are checked. Upload and commit A, then upload B: B still trusts its staged `reused: false` flag and writes to A's final object key. A's now-live asset serves B's bytes while retaining A's database hash, MIME, and other metadata. The second import does not need to commit for the corruption to occur.

P2 rather than P1: asset bytes are immutable in the CMS, so two honest backups of one project can never carry the same asset ID with different bytes. Reaching this needs a deliberately edited archive, staged by a writer on the same project, inside the window before the other import commits, and it damages only that project. The abort and sweep path does not make it worse: `discard` rechecks committed rows before removing bytes, so abandoning B leaves A's object in place.

Validation: isolated execution of the actual `receive`, `rowOf`, and `stateOf` method bodies, with storage/database/sniffing mocked, showed both imports writing the same final key and B replacing A's bytes. The disk store also explicitly replaces the destination on write. Use import-specific staging keys with coordinated promotion, or transactionally reserve asset IDs across imports. Recheck ownership and hash when promoting and cleaning up assets.

**5. P2 · CLI security — Normal pull follows symlinks outside the content directory.**

Location: [layout.ts:342](/Users/iegorkozakov/projects/Quillet/quillet-cli/src/sync/layout.ts:342), lines 342–347.

The local scan ignores symbolic links, but `writeDoc()` follows them through `writeFileSync`. A checked-out link such as `content/docs/intro.en-US.md` pointing outside `contentDir` appears to be absent local content, so ordinary pull overwrites its external target without `--force`. Symlinked parent directories and sidecars need the same protection. This gives an untrusted working tree a path to overwrite other files writable by the CLI user.

P2 rather than P1: the precondition is running `pull` inside a tree somebody else planted a link in, which is the exposure most file-writing tools share and which git already warns about on checkout. Worth closing, not an emergency.

Validation: calling current-source `pull()` against a fake API with temporary files changed an external canary from `ORIGINAL` to `REMOTE BODY`. Reject symlinks in destination components and use safe file creation/replacement that cannot follow the leaf link.

**6. P2 · CMS authorization — Environment-bound keys can operate on another environment's staged import.**

Location: [imports.service.ts:711](/Users/iegorkozakov/orca/workspaces/quillet-cms/main-4/apps/api/src/import/imports.service.ts:711), lines 711–716; [import-commit.service.ts:180](/Users/iegorkozakov/orca/workspaces/quillet-cms/main-4/apps/api/src/import/import-commit.service.ts:180), lines 180–204.

Environment restrictions are enforced when staging, but later import lookups constrain only project and import ID. A development-bound CLI key with the necessary write/publish scopes **and knowledge of a production import ID** can upload to, abort, or commit that production import. Commit processes the stored targets without rechecking the current actor's environment. This finding does not assume import IDs can be freely enumerated.

Validation: the actual lookup method accepted a development-bound actor for a production import; inspection of the controller, guards, and commit path found no later binding check. Enforce environment authorization whenever resolving an import and before committing targets, using environment IDs.

**7. P2 · CLI backup integrity — Overwriting a directory backup retains deleted content.**

Location: [archive.ts:153](/Users/iegorkozakov/projects/Quillet/quillet-cli/src/backup/archive.ts:153), lines 153–162.

The command asks whether to overwrite an existing destination, but the directory writer only overlays files. Documents, assets, and environments absent from the new backup remain in the directory. Restore enumerates those files rather than an authoritative manifest of members, so removed documents can be resurrected and omitted environments can remain eligible for restoration.

Validation: after two directory backups, the latest manifest reported zero documents while `stageBody()` still staged one obsolete document. Build a complete replacement in a fresh directory and replace the old archive only after successful completion.

**8. P2 · CLI security — Directory restore can read and upload files outside the archive.**

Location: [archive.ts:209](/Users/iegorkozakov/projects/Quillet/quillet-cli/src/backup/archive.ts:209), lines 209–211; upload consumer: [restore.ts:299](/Users/iegorkozakov/projects/Quillet/quillet-cli/src/backup/restore.ts:299).

The reader validates lexical paths but follows symbolic links. An untrusted directory backup can contain `assets/<valid-id>` as a link to a local file outside the backup. The lossy restore path reads those bytes and submits them as an asset, exposing local data to the target CMS. This requires using the supplied directory backup; it is not a remote read available to an unauthenticated CMS caller.

Validation: the current reader returned `LOCAL_SECRET_CANARY` from an external temporary file through a valid asset ID. The installed tar extractor rejected the escaping-link reproduction, so this finding is specifically about directory backups. Reject symlinks or enforce resolved containment for every read, including directory components.

**9. P2 · CLI/CMS workflow — Per-document preflight rejects valid batch publishing.**

Location: [publish.ts:57](/Users/iegorkozakov/projects/Quillet/quillet-cli/src/commands/publish.ts:57), lines 57–62.

The CLI requests impact for each document separately and aborts the whole operation if any individual result has blockers. The CMS intentionally validates publishing against the complete batch, allowing a page and its referenced component, or a schema and its dependent documents, to become live together. For example, `quillet publish pages/home components/hero-a` is rejected because the page's individual preflight says to publish `components/hero-a` first, even though it is in the same requested release.

Validation: a current-source CLI reproduction using API-contract-shaped responses exited 1 without sending the publish POST. CMS source and its existing reference test explicitly support this batch ([references.e2e-spec.ts:416](/Users/iegorkozakov/orca/workspaces/quillet-cms/main-4/apps/api/test/references.e2e-spec.ts:416)); that CMS test was inspected, not executed in this review. The cheapest fix needs no API change: drop any blocker whose `target` is one of the keys in the same `publish` invocation, since the impact view already names the target for exactly this purpose. A batch-aware dry run on the CMS would be the fuller answer, but is not needed to unblock this case.

**10. P2 · CLI/CMS backup completeness — Empty-folder settings are silently omitted.**

Location: [export.ts:170](/Users/iegorkozakov/projects/Quillet/quillet-cli/src/backup/export.ts:170), lines 170–176.

Backup obtains `_index` documents only for the root and ancestors inferred from listed content. The CMS document list explicitly hides `_index` rows. A folder containing only `empty/_index` therefore has no discovery path, so its settings and history are omitted without a `skipped` warning. The project `/folders` archive is the media-folder tree and does not recover these content-folder documents. Restoring loses settings such as sync ownership and default schema for those folders.

Validation: source inspection of the CMS listing filter and CLI discovery loop, plus a fake-API request trace confirming only inferred ancestors and root were requested. Provide an explicit complete enumeration of content settings documents, or an export-mode listing that includes them; deriving folders from visible documents cannot make a complete backup.

**11. P2 · SDK compatibility — Valid singleton listings fail local validation.**

Location: [keys.ts:11](/Users/iegorkozakov/projects/Quillet/quillet-js/src/core/keys.ts:11).

The prefix regex excludes `_singletons/` even though individual singleton document reads are supported and the CMS expressly accepts this reserved folder prefix. `q.list('_singletons/')`, `q.tree(...)`, and `q.walk(...)` fail with `invalid_prefix` before making a request, preventing enumeration of singleton content through these helpers.

Validation: reproduced the local rejection and compared it with CMS `isFolderPrefix`. Align the SDK's prefix validation with the delivery contract and add shared contract cases for reserved prefixes.

**12. P3 · SDK completeness — Default `walk()` omits deep documents.**

Location: [client.ts:136](/Users/iegorkozakov/projects/Quillet/quillet-js/src/core/client.ts:136), lines 136–139.

`walk()` makes one listing call with `depth=10` and processes only the returned items. The CMS permits 16-segment document keys and filters out items beyond the requested depth. Although it supplies boundary folders, the SDK never traverses them, so callers expecting every document under a prefix receive an incomplete result without an error. P3: it bites only for content more than ten folders below the listed prefix, which no known project approaches.

Validation: an API-contract-shaped listing for `a/b/c/d/e/f/g/h/i/j/k` yielded zero documents and exactly one listing request. Traverse boundary folders recursively when the caller has not specified a depth limit; preserve explicit caller limits.

**Code quality assessment**

The clients have useful separations between transport, command/UI output, and domain operations; both expose injectable I/O suitable for deterministic tests. The recurring defects are at boundaries those tests do not cover: filesystem paths versus resolved filesystem objects, staged metadata versus authoritative bytes and authorization, and client-side approximations versus full API behavior. Some comments assert guarantees that these paths do not enforce—for example, lexical archive safety and the assumption that final asset keys remain unreachable until commit. Prioritize behavioral regression cases over cosmetic refactors.

The most valuable additional tests are a real HTTP adapter test for unexpected methods, filesystem tests with symlinks and metadata-only edits, overlapping import tests against actual database/storage adapters, and cross-repository fixtures for batch publishing, reserved prefixes, deep listings, and complete backup/restore.

**Validation and limits**

- CLI: `npm test` — 281 passed, 10 skipped; `npm run typecheck` passed.
- SDK: `npm test` — 125 passed, 2 skipped; `npm run typecheck` passed.
- Reproductions used current source, temporary local files, fake API responses, and an isolated loopback server. CMS reproductions executed actual extracted service method bodies with mocked dependencies.
- No complete CMS HTTP/database suite or live three-repository integration was run. Skipped integration/smoke tests are not passing integration evidence.
- Dashboard destructive flows were inspected in source; no interactive browser UX audit was performed. Dependency advisory scanning was outside this review.
- No implementation files were changed. This report is the only repository addition.
- Second reading, 2026-09-19: every cited location was re-read at the stated revisions and each mechanism confirmed. The TRACE behaviour of the Fetch `Request` constructor was checked directly on Node 22.17.0. No reproduction or test suite was re-run. Severity was revised for findings 4, 5 and 12 (formerly 2, 4 and 11), and the suggested fixes for findings 2 and 9 (formerly 3 and 9) were corrected.
