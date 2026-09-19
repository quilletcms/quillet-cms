# CMS third-review fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every abort and sweep of an import takes the commit claim before discarding anything, so a cleanup whose snapshot predates a concurrent commit can no longer delete the staged rows, staging bytes and import record that commit is using.

**Architecture:** `abort` and `sweep` in `imports.service.ts` already take the per-project claim when the import has promoted assets; the condition goes, so the claim is unconditional. The conditional write inside `claim` fails when a commit has since set the row to `committing`, and `lostClaimTo` already labels that refusal as this import's own commit. `hasPromoted` becomes unused and is removed.

**Tech Stack:** NestJS, Mongoose, Jest e2e under `apps/api/test`.

**Spec:** `docs/reviews/2026-09-19-cms-sdk-cli-third-review.md`, the P1 item.

## Global Constraints

- Work in `/Users/iegorkozakov/orca/workspaces/quillet-cms/review-third` on branch `feat/review-third` (from the merged `main`). Never `cd` elsewhere. Do not start Docker containers.
- Wait for the dependency install before any npm command: `until grep -q '^cms exit' /tmp/claude-501/cms3-install.log; do sleep 10; done; tail -1 /tmp/claude-501/cms3-install.log` must print `cms exit 0`.
- Prefix every npm command with `PATH="$HOME/.nvm/versions/node/v26.8.2/bin:$PATH"`. Iterate with `npm test -w apps/api -- test/import.e2e-spec.ts`; finish with `npm test -w apps/api -- --maxWorkers=3`, `npm run lint`, and `npm run openapi && npm run api:types` producing no diff.
- One commit per task, repo style, ending with `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. Never `git stash`. Never touch `main`.

---

### Task 1: Every cleanup takes the claim

**Files:**
- Modify: `apps/api/src/import/imports.service.ts` (`abort` ~800-828, `sweep` ~983-1005, remove `hasPromoted`)
- Test: `apps/api/test/import.e2e-spec.ts` (`describe('aborting and expiry', …)`)

**Interfaces:**
- Consumes: `claim(record, now)` (null when this import's own commit holds the row, or a sibling holds the project), `lostClaimTo`, `reclaim`, `discard`.
- Produces: `abort` answers 409 `BUSY_COMMITTING` when its snapshot predates a commit that has since claimed the import, and deletes nothing; `sweep` defers an unpromoted expired import while a sibling commits.

- [ ] **Step 1: Write the failing tests**

After `'refuses to abort an import that is being committed'` (~line 1447):

```ts
    it('refuses an abort whose snapshot predates a commit that has since claimed the import', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      const assetId = (staged.body.assets.needed as string[])[0]
      const model = app.get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
      const service = app.get(ImportsService)
      // The abort reads the import at `staging` …
      const snapshot = (await model.findById(new Types.ObjectId(id)).exec()) as ProjectImportDocument
      // … and a commit claims it before the abort gets any further. Nothing has
      // promoted, so until now the abort took no claim of its own and went on
      // to delete the rows and bytes that commit was reading.
      await model
        .updateOne(
          { _id: new Types.ObjectId(id) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()
      const stale = jest.spyOn(service, 'rowOf').mockResolvedValueOnce(snapshot)
      try {
        const answer = await target.api.abort(id).expect(409)
        expect(answer.body.message).toBe(BUSY_COMMITTING)
      } finally {
        stale.mockRestore()
      }
      // Nothing was removed: the staged rows, the staging bytes, the import.
      const rows = app.get<Model<ImportDocumentDocument>>(getModelToken(ImportDocument.name))
      expect(await rows.countDocuments({ importId: new Types.ObjectId(id) }).exec()).toBeGreaterThan(0)
      expect(await staging(target.project.id, id, assetId)).toBe(true)
      await release(model, id)
      await target.api.get(id).expect(200)
    })

    it('leaves an expired import that promoted nothing while a sibling is committing', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      const second = await target.api.stage(stageBody(source.archive)).expect(201)
      const model = app.get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
      await model
        .updateOne({ _id: new Types.ObjectId(id) }, { $set: { expiresAt: new Date(Date.now() - 1) } })
        .exec()
      await model
        .updateOne(
          { _id: new Types.ObjectId(second.body.id as string) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()
      const service = app.get(ImportsService)
      // The sibling's commit reads staged rows of its own, not this import's —
      // but the lock is the project's, and a sweep that cannot have it waits.
      await service.sweep(new Date())
      await target.api.get(id).expect(200)
      expect(await staging(target.project.id, id, assetId)).toBe(true)

      await release(model, second.body.id as string)
      expect(await service.sweep(new Date())).toBeGreaterThanOrEqual(1)
      await target.api.get(id).expect(404)
      expect(await staging(target.project.id, id, assetId)).toBe(false)
    })
```

`BUSY_COMMITTING` is exported from `../src/import/imports.service`; add it to that import line. `release(model, id)` is the helper the previous round added in this describe (it calls `ImportsService.setState(record, 'staging')`); `staging(projectId, importId, assetId)` and `ImportDocument` already exist in the file. If `jest.spyOn` on `rowOf` does not intercept the controller's call (the controller calls `imports.state`/`abort` on the same singleton, so it should), say so and instead simulate the race by calling `service.abort(ctx, id)` directly with a context built like the controller's and expect it to reject with `WriteConflictException`.

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts -t "snapshot predates|promoted nothing while"`
Expected: both FAIL — the abort answers 204 and deletes everything; the sweep removes the import on its first pass.

- [ ] **Step 3: Make the claim unconditional**

In `abort`, replace the comment paragraph beginning `What this import promoted sits under final keys` and the `if (hasPromoted(record) && …)` with:

```ts
    // The same lock a commit takes, taken for the same reason and released with
    // the row that `discard` deletes. Every abort, not only one that promoted:
    // `discard` removes the staged rows and the import itself, which a commit
    // that claimed this import a moment after the read above is now working
    // from — and the conditional write inside `claim` is what notices that
    // claim. A throw out of `discard` leaves the row `committing` until the
    // grace period makes it reclaimable, the state a process that died
    // mid-commit leaves, cleared by the same paths.
    if ((await this.claim(record, now)) === null) {
      throw new WriteConflictException(
        (await this.lostClaimTo(record)) === 'self' ? BUSY_COMMITTING : BUSY_PROJECT,
      )
    }
```

In `sweep`, change `if (hasPromoted(record) && (await this.claim(record, now)) === null) {` to `if ((await this.claim(record, now)) === null) {` and reword its comment to `// The same lock an abort takes, for every import, for the same reason; a pass that cannot have it leaves the import for the next one.`

Delete the `hasPromoted` function and its doc comment; `grep -n hasPromoted apps/api/src` must then print nothing.

- [ ] **Step 4: Run the file**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts`
Expected: PASS, whole file. `'sweeps an import that has run out of time, bytes and all'` and `'leaves an import that is being committed for the next pass'` are the regression guards for the sweep.

- [ ] **Step 5: Route description**

In `apps/api/src/import/import.controller.ts`, the abort route's description says the 409 is answered while a commit of the project is in flight; make sure it does not say "when this import has promoted" or similar; if the `importBusy` description in `apps/api/src/openapi/errors.ts` limits itself to "the objects an abort would delete", widen it to "the rows and objects an abort would delete". Regenerate: `npm run openapi && npm run api:types`.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/import apps/api/src/openapi apps/api/test/import.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "fix(import): every abort and sweep takes the commit claim before discarding

The claim was taken only for an import that had promoted assets, on the
reasoning that only a final key needed protecting. But discard also
removes the staged rows and the import record, which a commit that
claimed the import a moment after the cleanup's read is working from.
The claim is now unconditional; its conditional write is what notices
the commit.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: Whole suite

- [ ] **Step 1: Run everything**

```bash
npm run openapi && npm run api:types && git status --short
npm test -w apps/api -- --maxWorkers=3
npm run lint
```

Expected: no diff, every suite green, lint clean apart from the five pre-existing react-refresh warnings.

- [ ] **Step 2: Report**

Write `/private/tmp/claude-501/review-third-cms-report.md` with the commit list (`git log --oneline origin/main..HEAD`), output tails, and every deviation with its reason.
