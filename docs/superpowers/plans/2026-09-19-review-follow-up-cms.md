# CMS review follow-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the three CMS items of the 2026-09-19 follow-up review: a commit retry accepting another import's equal-length bytes, an abort or sweep deleting bytes a sibling import is committing, and schema blockers carrying no `target` so a CLI batch cannot waive them.

**Architecture:** All inside the import and publishing services. The promotion retry branch hashes the final object before trusting it. Abort and sweep of an import that has promoted anything take the same per-project commit lock a commit takes (the partial unique index on `committing`), and `discard` leaves a final key alone when any other staged import has the same id promoted. The two `publishSchemaFirst` sites register `_schemas/<name>` as the blocker's target.

**Tech Stack:** NestJS, Mongoose, Jest e2e suites under `apps/api/test` against the shared local Mongo; disk and S3 asset stores.

**Spec:** `docs/reviews/2026-09-19-cms-sdk-cli-follow-up.md` — the two P1 CMS items and the CMS half of the P2 CLI item.

## Global Constraints

- Work in `/Users/iegorkozakov/orca/workspaces/quillet-cms/review-fixes` on branch `feat/review-follow-up` (branched from the merged `main`, dependencies installed). Never `cd` elsewhere. Do not start Docker containers; Mongo (27017), Redis (6381) and MinIO (9002) are already running and shared.
- Prefix every npm command with `PATH="$HOME/.nvm/versions/node/v26.8.2/bin:$PATH"`; the API suite fails under the default Node 22.
- Iterate on one file: `npm test -w apps/api -- test/import.e2e-spec.ts`. Before the final commit: `npm test -w apps/api -- --maxWorkers=3`, `npm run lint`, and `npm run openapi && npm run api:types` producing no diff.
- One commit per task, repo style (`fix(import): …`), ending with `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. Never `git stash`. Never touch `main`.
- Comments explain a decision in the dense, specific voice of the surrounding code.

---

### Task 1: A retry trusts the final object only after hashing it

**Files:**
- Modify: `apps/api/src/import/import-commit.service.ts` (`promoteAssets`, the `from` missing / `to` present branch; new module-level `sha256Of`)
- Test: `apps/api/test/import.e2e-spec.ts` (`describe('committing', …)`)

**Interfaces:**
- Consumes: `AssetStore.get(key)` → `{ stream: Readable, size, range }`.
- Produces: the branch throws `AssetConflictException` unless `promoted` is set, the length matches, **and** the object hashes to the archive's `sha256`.

- [ ] **Step 1: Write the failing test**

Beside `'finishes a commit that had already moved a file when it died'`, add:

```ts
    it('refuses a retry whose final object another import replaced with bytes of the same length', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const first = await target.api.stage(body).expect(201)
      const assetId = (first.body.assets.needed as string[])[0]
      const original = source.archive.bytes.get(assetId) as Buffer
      // The same length, one byte different at the very end: sniffs the same,
      // measures the same, hashes differently — the one shape a length check
      // cannot tell apart.
      const altered = Buffer.from(original)
      altered[altered.length - 1] ^= 0xff
      const archived = structuredClone(body.assets) as Record<string, unknown>[]
      const entry = archived.find((one) => one.id === assetId) as Record<string, unknown>
      entry.sha256 = createHash('sha256').update(altered).digest('hex')
      const second = await target.api.stage({ ...body, assets: archived }).expect(201)
      const bytesOf = (id: string) => (id === assetId ? altered : (source.archive.bytes.get(id) as Buffer))
      for (const id of first.body.assets.needed as string[]) {
        await target.api.bytes(first.body.id as string, id, source.archive.bytes.get(id) as Buffer).expect(200)
        await target.api.bytes(second.body.id as string, id, bytesOf(id)).expect(200)
      }

      // Both promoted, both then lost every environment: the first moved its
      // bytes to the final key, the second moved its own over them. Made here
      // through the services, because no request sequence pauses a commit
      // between its move and its rows.
      const service = app.get(ImportsService)
      const store = app.get<AssetStore>(ASSET_STORE)
      const model = app.get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
      for (const importId of [first.body.id as string, second.body.id as string]) {
        const record = await model.findById(new Types.ObjectId(importId)).exec()
        await service.markPromoted(record as ProjectImportDocument, assetId)
        await store.move(
          importKey(target.project.id, importId, assetId),
          originalKey(target.project.id, assetId),
        )
      }

      // The first import's retry finds its flag set and an object of the right
      // length — and it is not its file.
      const refused = await target.api.commit(first.body.id as string).expect(409)
      expect(refused.body.error).toBe('asset_conflict')
      // The second import's retry is looking at its own bytes.
      await target.api.commit(second.body.id as string).expect(200)
      const row = await app
        .get<Model<AssetDocument>>(getModelToken(Asset.name))
        .findById(assetId)
        .lean<{ sha256: string }>()
        .exec()
      expect(row?.sha256).toBe(entry.sha256)
    })
```

If the altered bytes are refused at upload with 422 about the sniffed type, alter a byte further from the end (for a PNG, anything after the IHDR chunk; for a JPEG, anything after the first 32 bytes) and keep the length equal.

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts -t "same length"`
Expected: FAIL — the first commit answers 200 and the row's sha256 is the first import's.

- [ ] **Step 3: Hash the object on that branch**

In `import-commit.service.ts`, add `import { createHash } from 'node:crypto'` and `import type { Readable } from 'node:stream'` if absent, and a module-level helper:

```ts
/** The whole object through sha256, on the one path that has to read it. */
async function sha256Of(stream: Readable): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of stream) hash.update(chunk as Buffer)
  return hash.digest('hex')
}
```

In `promoteAssets`, replace the paragraph of the comment that begins `Equal length and different bytes is the one thing this cannot tell apart` with:

```ts
        // Equal length and different bytes is what a sibling that promoted the
        // same id and then lost every environment leaves behind, and two such
        // failures in a row are an ordinary afternoon, not tampering. So the
        // object is read and hashed — on this branch only, which is a retry
        // after a crash, so the cost is paid rarely and never by a commit that
        // went right the first time.
```

and replace the `if (!asset.promoted || there.size !== asset.size) { throw … }` block with:

```ts
        const foreign = () =>
          new AssetConflictException([
            { id: asset.id, reason: 'Another import left different bytes under that id.' },
          ])
        if (!asset.promoted || there.size !== asset.size) throw foreign()
        const object = await this.store.get(to)
        if (object === null || (await sha256Of(object.stream)) !== asset.sha256) throw foreign()
```

- [ ] **Step 4: Run the file to verify it passes**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts`
Expected: PASS, whole file, including `'finishes a commit that had already moved a file when it died'` (its object hashes correctly).

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/import/import-commit.service.ts apps/api/test/import.e2e-spec.ts
git commit -m "fix(import): a retry hashes the final object before trusting it

Two imports that each promoted the same id and then lost every
environment leave one's bytes under the key with the other's flag set,
and a length check cannot tell them apart. The retry branch now reads
and hashes the object; it is the one path that has to.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: Cleanup takes the commit lock and leaves a sibling's promotion alone

**Files:**
- Modify: `apps/api/src/import/imports.service.ts` (`abort`, `sweep`, `discard`; new `BUSY_PROJECT`, `hasPromoted`, `promotedElsewhere`)
- Test: `apps/api/test/import.e2e-spec.ts` (`describe('aborting and expiry', …)`)

**Interfaces:**
- Consumes: `claim(record, now)` (returns null when another import of the project is `committing`, via the partial unique index), `reclaim`, `discard`.
- Produces: `abort` answers 409 with `BUSY_PROJECT` while a sibling commits and this import has promoted anything; `sweep` skips such an import until the next pass and returns the number actually swept; `discard` never deletes a final key another staged import has `promoted`.

- [ ] **Step 1: Write the failing tests**

In `describe('aborting and expiry', …)`, after `'takes back a file it promoted before the rows that would have named it'`:

```ts
    /** An import with every needed file received and one of them moved to its final key. */
    async function promoted(target: Target, source: Source) {
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      for (const assetId of staged.body.assets.needed as string[]) {
        await target.api.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      const assetId = (staged.body.assets.needed as string[])[0]
      const model = app.get<Model<ProjectImportDocument>>(getModelToken(ProjectImport.name))
      const record = await model.findById(new Types.ObjectId(id)).exec()
      await app.get(ImportsService).markPromoted(record as ProjectImportDocument, assetId)
      await app
        .get<AssetStore>(ASSET_STORE)
        .move(importKey(target.project.id, id, assetId), originalKey(target.project.id, assetId))
      return { id, assetId, model }
    }

    it('refuses to abort an import that promoted while a sibling of the project is committing', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const first = await promoted(target, source)
      const second = await target.api.stage(stageBody(source.archive)).expect(201)
      // The sibling is mid-commit: it may be moving onto, or writing rows for,
      // the very key the abort would delete.
      await first.model
        .updateOne(
          { _id: new Types.ObjectId(second.body.id as string) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()
      const answer = await target.api.abort(first.id).expect(409)
      expect(answer.body.message).toContain('Another import of this project')
      expect(await stored(target.project.id, first.assetId)).toBe(true)

      await first.model
        .updateOne({ _id: new Types.ObjectId(second.body.id as string) }, { $set: { state: 'staging' } })
        .exec()
      await target.api.abort(first.id).expect(204)
      expect(await stored(target.project.id, first.assetId)).toBe(false)
    })

    it('leaves a final key that a staged sibling has promoted too', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const first = await promoted(target, source)
      const second = await promoted(target, source)
      expect(second.assetId).toBe(first.assetId)
      // The sibling's move landed after ours, so the key is its to keep.
      await target.api.abort(first.id).expect(204)
      expect(await stored(target.project.id, first.assetId)).toBe(true)
      await target.api.commit(second.id).expect(200)
      await target.files.get(second.assetId).expect(200)
    })

    it('sweeps an expired import that promoted only once no sibling is committing', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const first = await promoted(target, source)
      const second = await target.api.stage(stageBody(source.archive)).expect(201)
      const past = new Date(Date.now() - 1)
      await first.model
        .updateOne({ _id: new Types.ObjectId(first.id) }, { $set: { expiresAt: past } })
        .exec()
      await first.model
        .updateOne(
          { _id: new Types.ObjectId(second.body.id as string) },
          { $set: { state: 'committing', committingSince: new Date() } },
        )
        .exec()
      const service = app.get(ImportsService)
      expect(await service.sweep(new Date())).toBe(0)
      await target.api.get(first.id).expect(200)
      expect(await stored(target.project.id, first.assetId)).toBe(true)

      await first.model
        .updateOne({ _id: new Types.ObjectId(second.body.id as string) }, { $set: { state: 'staging' } })
        .exec()
      expect(await service.sweep(new Date())).toBe(1)
      await target.api.get(first.id).expect(404)
      expect(await stored(target.project.id, first.assetId)).toBe(false)
    })
```

Read the existing `sweep` tests first: if one asserts `sweep()`'s return value counts *expired* rows rather than *swept* rows, the new meaning (swept) must still satisfy it; adjust only if a test literally depends on the old meaning, and say so in the commit message.

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts -t "sibling"`
Expected: the first FAILS (204 where 409 is expected), the second FAILS (`stored` is false after the abort), the third FAILS (sweep returns 1 on the first pass).

- [ ] **Step 3: The lock and the sibling check**

In `imports.service.ts`, beside `BUSY_COMMITTING` add:

```ts
/** What an abort is told while a sibling import of the same project is being committed. */
export const BUSY_PROJECT =
  'Another import of this project is being committed; abort this one when it has finished.'
```

Add two module-level helpers near `isAbandoned`:

```ts
/** Whether this import has moved any bytes to a final key. */
function hasPromoted(record: ProjectImportDocument): boolean {
  return record.assets.some((asset) => asset.promoted && !asset.reused)
}
```

and a private method beside `existingAssets`:

```ts
  /**
   * Whether another staged import of this project has promoted the same id.
   *
   * Its move landed after ours, or its retry will meet whatever is there: either
   * way the final key is that import's to keep or to answer for, and this one
   * removing it would hand that commit rows naming nothing.
   */
  private async promotedElsewhere(record: ProjectImportDocument, assetId: string): Promise<boolean> {
    const other = await this.imports
      .exists({
        projectId: record.projectId,
        _id: { $ne: record._id },
        assets: { $elemMatch: { id: assetId, promoted: true, reused: false } },
      })
      .exec()
    return other !== null
  }
```

In `abort`, replace the last two lines (`await this.reclaim(record)` / `await this.discard(record)`) with:

```ts
    await this.reclaim(record)
    // What this import promoted sits under final keys a sibling's commit may be
    // moving onto or writing rows for at this very moment. The same lock a
    // commit takes, taken for the same reason, and released with the row that
    // `discard` deletes; an import that promoted nothing has no final key to
    // protect and needs none.
    if (hasPromoted(record) && (await this.claim(record, now)) === null) {
      throw new WriteConflictException(BUSY_PROJECT)
    }
    await this.discard(record)
```

In `sweep`, replace the loop and return with:

```ts
    let swept = 0
    for (const record of expired) {
      await this.reclaim(record)
      // The same lock an abort takes, for the same reason; a pass that cannot
      // have it leaves the import for the next one.
      if (hasPromoted(record) && (await this.claim(record, now)) === null) {
        this.logger.warn(
          `Import ${record._id.toString()} has expired but a sibling is committing; next pass.`,
        )
        continue
      }
      await this.discard(record)
      swept += 1
    }
    return swept
```

In `discard`, change the skip line to:

```ts
      if (asset.reused || !asset.promoted || written.has(asset.id)) continue
      if (await this.promotedElsewhere(record, asset.id)) continue
```

and extend the comment above it with one sentence: `A sibling that promoted the same id owns the key now, see promotedElsewhere.`

Check `claim`'s signature takes `(record, now)`; if `now` is optional there, pass it anyway. If `discard` throws after the claim, the row stays `committing` until the grace period makes it reclaimable — say so in a comment on the claim in `abort`.

- [ ] **Step 4: Run the file to verify it passes**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts`
Expected: PASS, whole file.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/import/imports.service.ts apps/api/test/import.e2e-spec.ts
git commit -m "fix(import): an abort or sweep takes the commit lock before touching a final key

Promotion was serialised per project but cleanup was not, and cleanup
decided by asset rows a sibling's commit had not written yet, so an
abort could delete the object that commit had just moved into place.
Cleanup of an import that promoted anything now takes the same lock,
and a final key another staged import has promoted is left to it.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 3: A schema blocker names the schema

**Files:**
- Modify: `apps/api/src/documents/publishing.service.ts` (the two `publishSchemaFirst` sites inside `assertPublishable`)
- Test: `apps/api/test/publish-impact.e2e-spec.ts`

**Interfaces:**
- Produces: a `publish-impact` blocker whose message is `Publish the schema "<name>" first.` carries `target: "_schemas/<name>"`, so a client that publishes the schema in the same batch can waive it.

- [ ] **Step 1: Write the failing test**

After `'names the document a blocker is about'`:

```ts
  it('names the schema a blocker asks to publish first', async () => {
    const it = await fixture()
    await it.api
      .put('_schemas/page', 'en-US', {
        type: 'json',
        content: { type: 'object', properties: { title: { type: 'string' } } },
      })
      .expect(200)
    await it.api
      .put('pages/about', 'en-US', { type: 'json', content: { title: 'About' }, schema: 'page' })
      .expect(200)
    const res = await impact(it, 'pages/about').expect(200)
    expect(res.body.blockers).toEqual([
      { path: 'schema', message: 'Publish the schema "page" first.', target: '_schemas/page' },
    ])
  })
```

Look at how `fixture()` names its locales and whether `put` takes `'en-US'` or `undefined`; mirror the neighbouring tests. If the fixture already has a published `page` schema, use another name.

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w apps/api -- test/publish-impact.e2e-spec.ts -t "names the schema"`
Expected: FAIL — `target` is `null`.

- [ ] **Step 3: Register the target at both sites**

In `assertPublishable` (which takes `report?: BlockerTargets`), at the site

```ts
          fields[`${at}.content.${ref.path.join('.')}`] ??= publishSchemaFirst(ref.name)
```

change it to:

```ts
          const path = `${at}.content.${ref.path.join('.')}`
          fields[path] ??= publishSchemaFirst(ref.name)
          // The schema is a document too, and a batch may carry it.
          report?.targets.set(path, `${SCHEMAS_PREFIX}${ref.name}`)
```

and at the site

```ts
        case 'missing':
          fields[`${at}.schema`] = publishSchemaFirst(effectiveSchema)
          break
```

change it to:

```ts
        case 'missing':
          fields[`${at}.schema`] = publishSchemaFirst(effectiveSchema)
          report?.targets.set(`${at}.schema`, `${SCHEMAS_PREFIX}${effectiveSchema}`)
          break
```

Add `SCHEMAS_PREFIX` to the import from `'../schemas/schema-key'`. If `report` is not in scope at either site, thread it from `assertPublishable`'s parameter the way `assertTargetsLive` receives it; do not invent a second map.

- [ ] **Step 4: Run the publishing files**

Run: `npm test -w apps/api -- test/publish-impact.e2e-spec.ts test/publishing.e2e-spec.ts test/references.e2e-spec.ts test/schemas.e2e-spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/documents/publishing.service.ts apps/api/test/publish-impact.e2e-spec.ts
git commit -m "fix(publishing): a schema blocker names the schema as its target

The impact view carried a target for a referenced document but not for
the schema a document is bound to, so a client publishing the schema in
the same batch could not tell that the blocker was satisfied.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 4: Whole suite, contract, lint

- [ ] **Step 1: Run everything**

```bash
npm run openapi && npm run api:types && git status --short
npm test -w apps/api -- --maxWorkers=3
npm run lint
```

Expected: no diff from the regeneration, every suite green, lint clean apart from the five pre-existing react-refresh warnings. Fix any failure in a further commit named for what it fixes.

- [ ] **Step 2: Report**

Write `/private/tmp/claude-501/review-follow-up-cms-report.md` with the commit list (`git log --oneline origin/main..HEAD`), output tails, and every deviation with its reason.
