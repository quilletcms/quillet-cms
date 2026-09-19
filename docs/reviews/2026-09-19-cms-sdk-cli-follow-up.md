# Follow-up review of origin/main — 2026-09-19

Fetched all three repositories and reviewed CMS `20a5469`, CLI `7f3b30a`, and SDK `e3acf9a`. The SDK assessment was updated after PR #3 merged. All three were tested from temporary snapshots of those exact revisions; the working checkouts were not updated.

**Ten of the twelve original findings are resolved and two are partially resolved.** The three remaining findings below include two separate CMS failure modes within the original overlapping-import issue.

| Original finding | Status |
| --- | --- |
| 1. SDK Node listener crash | Fixed; unsupported methods rejected before construction and synchronous errors caught |
| 2. CMS overlapping imports overwrite bytes | Partial; direct upload overwrite fixed, retry and cleanup paths remain unsafe |
| 3. CMS archived-size quota bypass | Fixed; measured and archived sizes are compared |
| 4. CLI pull follows symlinks | Original leaf/intermediate/sidecar scenarios fixed |
| 5. CLI pull loses tracked metadata edits | Fixed; metadata is compared with the lock |
| 6. CMS environment-bound import authorization | Fixed; import lookup rechecks environment binding |
| 7. CLI directory backup retains obsolete files | Fixed; a fresh tree replaces the old backup |
| 8. CLI directory restore follows external links | Fixed; resolved containment is checked, hard links also refused |
| 9. CLI rejects valid batch publishing | Partial; component targets work, schema batches still fail |
| 10. CLI omits empty-folder settings from backup | Fixed with current CMS and CLI; `includeIndex=true` is implemented and requested |
| 11. SDK walk omits deep documents | Fixed; unbounded walk recursively lists boundary folders |
| 12. SDK rejects singleton listing prefixes | Fixed; `_singletons/` prefix accepted |

**P1 — CMS import retries can accept a different import's same-size bytes.**

Source: [import-commit.service.ts:472–480](https://github.com/quilletcms/quillet-cms/blob/20a546941bb272d59291ad402138649854a3ac4b/apps/api/src/import/import-commit.service.ts#L472-L480).

Staging keys now isolate uploads, but promotion moves bytes to a shared final key before environment transactions commit. Stage A and B with the same asset ID and different bytes of equal length. A promotes, then all its environment transactions fail. B promotes, then all its transactions fail too. When A retries, its staging object is gone and no committed asset row exists. The fallback accepts the final object solely because `asset.promoted` is true and its length matches. Those bytes are B's, yet A can write its own hash and metadata over them. Both failed imports are an ordinary application path; this does not require external tampering with storage.

Verify the final object's hash or durable promotion ownership on retry. Prefer retaining immutable staged objects until commit has secured the final asset identity. Add a regression that fails both imports after promotion, then retries the first.

Validation: deterministic execution of the current promotion method with mocked database/storage accepted A's retry while the final object contained B's equal-length bytes.

**P1 — CMS abort/sweep can delete bytes another import is committing.**

Source: [imports.service.ts:840–846](https://github.com/quilletcms/quillet-cms/blob/20a546941bb272d59291ad402138649854a3ac4b/apps/api/src/import/imports.service.ts#L840-L846).

Commit promotion is serialized per project, but cleanup is not. After A has promoted and failed its environment transactions, let B promote the same asset ID and pause before its transaction commits. Aborting or sweeping A sees no committed asset row and deletes the shared final prefix, including B's newly promoted object. B can subsequently commit rows pointing at missing bytes. Checking A's own `committing` state does not protect B's commit, and checking for asset rows before deletion leaves the race open.

Use the same project-level coordination for promotion and cleanup, and delete final objects only with authoritative ownership checks. Cover abort and automatic sweep with a deterministic interleaving test.

Validation: deterministic execution of the current promotion and cleanup methods removed B's final object while B was committing, after its staging object had already been moved. These two reproductions execute extracted real service method bodies with mocked dependencies; they are not full HTTP/database tests.

**P2 — CLI still rejects publishing a schema and its dependent page together.**

Source: [publish.ts:60–66](https://github.com/quilletcms/quillet-cli/blob/7f3b30a03d02c2f2735a4c60a4c6d852e67264ef/src/commands/publish.ts#L60-L66).

The new filter ignores blockers whose `target` is in the batch. CMS schema blockers, however, have `target: null`: schema validation records a field error without adding a target to the blocker map. `quillet publish _schemas/page pages/home` therefore still exits before POST when the schema is not yet published. Publishing a changed schema together with a page valid under that new schema can fail similarly because the per-document check validates against the old published schema.

A reproduction against current CLI source and API-shaped responses returned exit 1, printed the schema-first blocker, and sent no POST. The CMS implementation explicitly validates real batches against schemas in that batch. Use batch-aware preflight or let the batch publish endpoint perform authoritative validation; filtering only named dependencies cannot reproduce it.

**SDK PR #3 verification**

Reviewed the merged listener, recursive walk, prefix validation, and regression tests. The listener answers 405 to raw HTTP TRACE and continues serving; it uses a fixed origin and catches synchronous construction errors. Default walk follows depth-ten boundary folders, matching the CMS folder listing contract, while an explicit depth remains bounded. Singleton listings now reach the API. All three original SDK findings are closed; no additional actionable defect was found in these changes.

**Validation**

- CLI `npm test`: exit 0; 291 passed, 10 skipped, 29 test files passed.
- CLI `npm run typecheck`: exit 0.
- CMS focused suites under Node 26.8.2: 171 passed, 1 skipped across import, documents, and storage contracts. The import suite passed 62 tests; documents and storage passed 109. The skipped storage test requires `TEST_S3_ENDPOINT`, so real S3/MinIO behavior was not exercised. An initial Node 22 run failed at module loading and was rerun with the project's required Node version.
- The four original CLI filesystem/metadata cases were rerun with current source and temporary files; all behaved correctly. First-pull metadata adoption without a lock remains explicitly supported behavior.
- Empty-folder backup has a passing CLI regression and matching CMS API implementation. Complete export requires the new CMS flag; older servers still cannot enumerate otherwise-invisible settings.
- SDK at `e3acf9a`: `npm test` exit 0, 130 passed and 2 smoke tests skipped; `npm run typecheck` exit 0. Passing regressions include a real socket TRACE request followed by a successful GET, deeper recursive traversal, explicit depth limits, and singleton listing. No live CMS smoke tests were run.
- No implementation files were changed. This follow-up report is the only checkout addition.
