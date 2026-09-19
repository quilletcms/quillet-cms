# Third review of origin/main — 2026-09-19

Reviewed fetched CMS `9a5df5f`, CLI `5101461`, and unchanged SDK `e3acf9a`. The earlier same-size import retry, sibling cleanup, and missing-schema publishing reproductions are addressed. Two related edge cases remain.

**P1 — CMS cleanup still races a commit when its initial snapshot has no promoted assets.**

Source: [imports.service.ts:823–828](https://github.com/quilletcms/quillet-cms/blob/9a5df5f2183a29b881f8f56374363767b31adb9c/apps/api/src/import/imports.service.ts#L823-L828); equivalent sweep path at [lines 994–1002](https://github.com/quilletcms/quillet-cms/blob/9a5df5f2183a29b881f8f56374363767b31adb9c/apps/api/src/import/imports.service.ts#L994-L1002).

Abort reads an import in `staging` with `promoted: false`. A concurrent commit then claims that import and starts promotion or document restoration. Abort continues using its earlier snapshot, skips the claim because `hasPromoted(record)` is false, and deletes staging objects, staged document rows, and the import record while the commit is active. Sweep has the same conditional bypass. Imports with no assets also never acquire a cleanup claim, despite having document rows a commit needs.

The new lock protects the previously reproduced sibling cleanup case, but every cleanup must exclude commits: it deletes more than final asset objects. Otherwise an active restore can lose input rows or staging bytes, fail partway through, or restore an incomplete set depending on timing.

Validation: executed the actual extracted `abort` and `discard` methods with a deterministic interleaving and mocked database/storage. A commit was simulated after the initial read and before the conditional claim. Result: `claims=0`, `discardedWhileCommitting=true`, `deletedRows=true`, `importDeleted=true`. This is a service-method reproduction, not a full concurrent HTTP test.

Acquire the conditional import/project claim for **every** abort and sweep before discarding, including unpromoted and asset-free imports. Regression tests should pause cleanup after its initial read, start the commit, then resume cleanup and verify that no rows or objects are removed.

**P2 — CLI still rejects a valid batch when its new schema removes an old named dependency.**

Source: [publish.ts:70–80](https://github.com/quilletcms/quillet-cli/blob/5101461142de9341048285eff2eb09612c92055c/src/commands/publish.ts#L70-L80).

The fix makes unnamed blockers advisory for multi-document batches, but still treats named out-of-batch targets as authoritative. Consider the published `page` schema declaring `hero` as a typed reference to an unpublished `components/hero`. Change the schema draft so that `hero` is an ordinary object, then publish `_schemas/page` and `pages/home` together. The individual page preflight uses the old published schema and reports `target: components/hero`. The new schema removes that reference requirement, so the actual CMS batch is valid, but the CLI exits before submitting it.

Validation: a temporary CMS HTTP/database integration test confirmed both the named preflight blocker and a successful schema-plus-page batch POST (200). A separate current-source CLI test fed the corresponding response shape and confirmed exit 1 with no POST. Both targeted tests passed by asserting the discrepancy.

Treat per-document preflight as advisory for batches, or provide a genuine batch-aware dry run. Inferring the result from individual blockers cannot account for changes to schemas and dependency rules.

**Checks and scope**

- CLI full suite: 292 passed, 10 integration tests skipped; exit 0. Typecheck: exit 0.
- CMS import and publish-impact suites on Node 26.8.2: 86 passed; exit 0. These include the newly committed regression tests.
- Additional temporary reproduction tests: one CMS integration test and one CLI test passed. The cleanup interleaving harness also exited 0 with the results above.
- SDK remains at the exact revision previously verified: all three original SDK findings remain closed. Its unchanged tests were not repeated.
- The equal-size fallback now hashes actual final bytes. Promoted-import cleanup now participates in project coordination and preserves objects promoted by siblings. Missing-schema blockers now identify the schema, and the CLI permits unnamed blockers to reach batch validation. These address the previous concrete reproductions.
- This pass focused on the newly merged changes and adjacent failure cases. It was not a full browser UX audit or a complete three-repository integration run.
- All execution used temporary snapshots. No implementation files or working branches were changed; this report is the only checkout addition.
