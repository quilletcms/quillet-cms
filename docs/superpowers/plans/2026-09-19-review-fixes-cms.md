# CMS review fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the three CMS defects in the 2026-09-19 review (a forged archived size evading the quota, a bound key operating on another environment's import, overlapping imports overwriting committed asset bytes) and add the one listing flag the CLI's backup needs to find an empty folder's `_index`.

**Architecture:** The listing gains an `includeIndex` query flag (Task 1, first, because the CLI lane consumes the regenerated `openapi.json`). `receive` compares the measured length with the archived one (Task 2). `rowOf` re-applies the environment binding `stage` already checks (Task 3). The asset store gains `move` (Task 4) so that an import's bytes arrive under a per-import staging key and are promoted to their final key at commit, which is what makes two overlapping imports unable to touch each other's objects (Task 5).

**Tech Stack:** NestJS, Mongoose (MongoDB transactions), zod, Jest e2e suites under `apps/api/test` against the shared local Mongo, disk and S3 (MinIO) asset stores.

**Spec:** `docs/reviews/2026-09-19-cms-sdk-cli-review.md` — findings 2, 4, 6 and 10.

## Global Constraints

- Work in `/Users/iegorkozakov/orca/workspaces/quillet-cms/review-fixes` on branch `feat/review-fixes`. Never `cd` to the main checkout or another worktree. Do not start Docker containers: Mongo (27017), Redis (6381) and MinIO (9002) are already running and shared.
- Run one API test file while iterating: `npm test -w apps/api -- test/import.e2e-spec.ts`. For the store contract with the S3 half: `TEST_S3_ENDPOINT=http://localhost:9002 npm test -w apps/api -- test/store.contract.spec.ts`. Before the final commit: `npm test -w apps/api -- --maxWorkers=3`, `npm run lint`, `npm run openapi && npm run api:types` producing no diff.
- One commit per task, message in the repo's style (`fix(import): …`, imperative). End every commit message with `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- Never `git stash`. Never touch `main`.
- Comments explain a decision, not what the code does; match the voice of the surrounding comments, which is dense and specific.
- The `openapi.json` at the repo root and `apps/dashboard/src/api/schema.d.ts` are generated and committed; regenerate them with `npm run openapi && npm run api:types` in any task that changes a route.

---

### Task 1: The listing can include folder `_index` rows (finding 10)

**Files:**
- Modify: `apps/api/src/documents/documents.controller.ts:57-70` (`listQuerySchema`) and the `documents.list` route description
- Modify: `apps/api/src/documents/documents-query.service.ts:35-42` (`ListQuery`) and the `conditions` in `list()` around line 343
- Modify: `apps/api/test/helpers/factory.ts:360-366` (`ListDocumentsQuery`)
- Test: `apps/api/test/documents.e2e-spec.ts`
- Regenerate: `openapi.json`, `apps/dashboard/src/api/schema.d.ts`

**Interfaces:**
- Produces: `GET /api/v1/projects/{project}/envs/{env}/documents?includeIndex=true` lists `_index` documents as rows; absent or `false` keeps them hidden. The CLI lane reads this from `openapi.json` at this worktree's root.

- [ ] **Step 1: Write the failing test**

In `apps/api/test/documents.e2e-spec.ts`, find the `it('lists documents under a prefix without their bodies', …)` test and add after it, in the same `describe`:

```ts
    it('lists a folder’s `_index` only when asked, so a backup can find an empty folder', async () => {
      await fx.api
        .put('empty/_index', undefined, { type: 'json', content: { title: 'Empty' } })
        .expect(200)
      const hidden = await fx.api.list({ prefix: 'empty/' }).expect(200)
      expect(hidden.body.items).toEqual([])
      const shown = await fx.api.list({ prefix: 'empty/', includeIndex: 'true' }).expect(200)
      expect(shown.body.items.map((item: { key: string }) => item.key)).toEqual(['empty/_index'])
      const off = await fx.api.list({ prefix: 'empty/', includeIndex: 'false' }).expect(200)
      expect(off.body.items).toEqual([])
    })
```

If the `put` of `empty/_index` is refused with 422 because of a folder-settings rule, use `content: {}` instead; the point is a folder with nothing but its `_index`.

In `apps/api/test/helpers/factory.ts`, add `includeIndex?: 'true' | 'false'` to `ListDocumentsQuery`.

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w apps/api -- test/documents.e2e-spec.ts -t "lists a folder"`
Expected: FAIL — `shown.body.items` is `[]` (an unknown query field is ignored).

- [ ] **Step 3: Add the flag**

In `apps/api/src/documents/documents.controller.ts`, add to `listQuerySchema` after `cursor`:

```ts
  includeIndex: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true')
    .meta({
      description:
        'When `true`, folder `_index` documents are listed as rows of their own. A backup ' +
        'needs this to find a folder that holds nothing else; a tree does not.',
    }),
```

In the `documents.list` route description, change the sentence `Folder \`_index\` documents are not content and never appear here.` to:

```
'Folder `_index` documents are not content and appear only under `includeIndex=true`. '
```

In `apps/api/src/documents/documents-query.service.ts`, add to `ListQuery`:

```ts
  /** Folder `_index` rows too. Off by default: they are settings, not content. */
  includeIndex?: boolean
```

and in `list()`, replace the `key: { $not: INDEX_KEY },` line (keep the comment above it) with:

```ts
        ...(query.includeIndex ? {} : { key: { $not: INDEX_KEY } }),
```

- [ ] **Step 4: Run the file to verify it passes**

Run: `npm test -w apps/api -- test/documents.e2e-spec.ts`
Expected: PASS, whole file.

- [ ] **Step 5: Regenerate the contract**

```bash
npm run openapi && npm run api:types
git status --short
grep -c includeIndex openapi.json
npm test -w apps/api -- test/openapi.spec.ts
```

Expected: `openapi.json` and `apps/dashboard/src/api/schema.d.ts` changed, the grep is at least 1, the openapi spec passes.

- [ ] **Step 6: Commit — the CLI lane is waiting for this file**

```bash
git add apps/api/src/documents/documents.controller.ts apps/api/src/documents/documents-query.service.ts apps/api/test/helpers/factory.ts apps/api/test/documents.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "feat(documents): includeIndex lists folder settings rows for a backup

The listing hides every _index, and the CLI's backup inferred folders
from the keys it saw, so a folder holding nothing but its _index had no
path to be found by. The flag is off by default; nothing else changes.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: The bytes must be as long as the archive says (finding 2)

**Files:**
- Modify: `apps/api/src/import/imports.service.ts` (`receive`, after the hash check)
- Modify: `apps/api/src/import/import.controller.ts` (`import.bytes` description)
- Test: `apps/api/test/import.e2e-spec.ts`

**Interfaces:** none new.

- [ ] **Step 1: Write the failing test**

In `apps/api/test/import.e2e-spec.ts`, inside `describe('uploading bytes', …)`, after `'refuses bytes that do not hash to what the archive recorded'`:

```ts
    it('refuses bytes whose length is not the length the archive recorded', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const archived = structuredClone(body.assets) as Record<string, unknown>[]
      // The right hash and the right type, described as empty: staging charges the
      // quota nothing for it, and the row would say 0 for a file that takes real space.
      archived[0].size = 0
      const staged = await target.api.stage({ ...body, assets: archived }).expect(201)
      const assetId = String(archived[0].id)

      const answer = await target.api
        .bytes(staged.body.id as string, assetId, source.archive.bytes.get(assetId) as Buffer)
        .expect(422)
      expect(answer.body.fields.file).toContain('the archive says 0')
      const state = await target.api.get(staged.body.id as string).expect(200)
      expect(state.body.assets.received).toEqual([])
    })
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts -t "length the archive recorded"`
Expected: FAIL — the upload answers 200.

- [ ] **Step 3: Compare the measured length**

In `receive`, directly after the `if (file.sha256 !== asset.sha256) { … }` block, add:

```ts
    // The length as well as the hash: the quota was checked and the row will be
    // written from what the archive declared, and a declared 0 over a real
    // megabyte is storage the project is never charged for.
    if (file.size !== asset.size) {
      throw new FieldValidationException(
        { file: `These bytes are ${file.size} bytes long; the archive says ${asset.size}.` },
        COULD_NOT_RECEIVE,
      )
    }
```

In the `import.bytes` route description in `import.controller.ts`, after `refused unless they match the archive’s \`sha256\`;` insert ` their length must be the archive’s \`size\`;`.

- [ ] **Step 4: Run the file to verify it passes**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts`
Expected: PASS, whole file.

- [ ] **Step 5: Regenerate and commit**

```bash
npm run openapi && npm run api:types
git add apps/api/src/import/imports.service.ts apps/api/src/import/import.controller.ts apps/api/test/import.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "fix(import): refuse bytes whose length is not the archived size

The quota check and the asset row both use the size the archive
declared, and receive verified the hash and the type but never the
length, so size: 0 with the right sha256 stored a real file for free.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 3: A bound key stays bound after staging (finding 6)

**Files:**
- Modify: `apps/api/src/import/imports.service.ts` (`rowOf`)
- Test: `apps/api/test/import.e2e-spec.ts` (`describe('who may import', …)`)

**Interfaces:**
- Produces: `rowOf(ctx, id)` throws `ForbiddenException(KEY_BOUND_TO_OTHER_ENV)` when the actor is a key bound to an environment and the import names any other. Every later route (`get`, `bytes`, `commit`, `abort`) goes through `rowOf`, so they all inherit it.

- [ ] **Step 1: Write the failing tests**

In `describe('who may import', …)`, after `'refuses a key bound to another environment'`:

```ts
    it('refuses a bound key every later step of an import staged for another environment', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      // Staged by the owner's session, naming both environments.
      const staged = await target.api.stage(stageBody(source.archive)).expect(201)
      const id = staged.body.id as string
      const assetId = (staged.body.assets.needed as string[])[0]
      const auth = await keyFor(
        target,
        ['content:read', 'content:write', 'content:publish'],
        'staging',
      )
      const bound = imports(app, auth, target.project.slug)

      await bound.get(id).expect(403)
      await bound
        .bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer)
        .expect(403)
      await bound.commit(id, { environments: ['staging'] }).expect(403)
      await bound.abort(id).expect(403)
      // And nothing happened to it.
      const state = await target.api.get(id).expect(200)
      expect(state.body.assets.received).toEqual([])
    })

    it('lets a bound key finish an import that names only its environment', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const documents = body.documents as Record<string, unknown>
      const staged = await target.api
        .stage({ ...body, documents: { staging: documents.staging } })
        .expect(201)
      const id = staged.body.id as string
      const auth = await keyFor(
        target,
        ['content:read', 'content:write', 'content:publish'],
        'staging',
      )
      const bound = imports(app, auth, target.project.slug)
      for (const assetId of staged.body.assets.needed as string[]) {
        await bound.bytes(id, assetId, source.archive.bytes.get(assetId) as Buffer).expect(200)
      }
      await bound.commit(id).expect(200)
    })
```

If the archive's `documents` are keyed by environment differently from `staging` (check `makeSource`), use the environment key that is actually there and bind the key to that one.

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts -t "bound key"`
Expected: the first FAILS (200 where 403 is expected); the second passes already.

- [ ] **Step 3: Re-apply the binding in `rowOf`**

Replace `rowOf` in `imports.service.ts` with:

```ts
  /**
   * One import of this project, or the 404 that says nothing about others.
   *
   * The binding `stage` checked, checked again on every later step: an import a
   * session staged for `prod` is not one a key bound to `staging` may feed,
   * commit or abort, and the import id alone must not be the credential.
   */
  async rowOf(ctx: ImportContext, id: string): Promise<ProjectImportDocument> {
    const found = Types.ObjectId.isValid(id)
      ? await this.imports.findOne({ _id: id, projectId: ctx.project._id }).exec()
      : null
    if (!found) throw new NotFoundException(NO_SUCH_IMPORT)
    const bound = ctx.actor.kind === 'key' ? ctx.actor.envId : null
    if (
      bound !== null &&
      found.environments.some((environment) => environment.envId.toString() !== bound)
    ) {
      throw new ForbiddenException(KEY_BOUND_TO_OTHER_ENV)
    }
    return found
  }
```

`ForbiddenException` and `KEY_BOUND_TO_OTHER_ENV` are already imported in this file.

- [ ] **Step 4: Run the file to verify it passes**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts`
Expected: PASS, whole file.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/import/imports.service.ts apps/api/test/import.e2e-spec.ts
git commit -m "fix(import): a bound key may not touch an import staged for another environment

Staging refused a key bound elsewhere, but get, bytes, commit and abort
looked the import up by project and id alone, so a staging-bound key
that knew a production import's id could feed, commit or abort it.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 4: The store can move an object

**Files:**
- Modify: `apps/api/src/assets/store/asset-store.ts` (`AssetStore` interface; new `importPrefix`, `importKey`)
- Modify: `apps/api/src/assets/store/disk.store.ts`, `apps/api/src/assets/store/s3.store.ts`
- Test: `apps/api/test/store.contract.spec.ts`

**Interfaces:**
- Produces: `AssetStore.move(from: string, to: string): Promise<void>` — moves one object; `to` is overwritten if present; a missing `from` throws. `importPrefix(projectId, importId)` = `` `${projectId}/imports/${importId}/` `` and `importKey(projectId, importId, assetId)` = `` `${importPrefix(projectId, importId)}${assetId}` ``. `imports` can never collide with an asset id segment (ids are 26 base32 characters).

- [ ] **Step 1: Write the failing contract test**

In `apps/api/test/store.contract.spec.ts`, inside `describe.each(ADAPTERS)`, after `'overwrites idempotently'`:

```ts
  it('moves an object, replacing what was at the destination', async () => {
    await store.put('p/m1/staged', await file('m1-staged', Buffer.from('moved')))
    await store.put('p/m1/original', await file('m1-old', Buffer.from('old')))
    await store.move('p/m1/staged', 'p/m1/original')
    expect(await store.head('p/m1/staged')).toBeNull()
    expect((await drain((await store.get('p/m1/original'))!.stream)).toString()).toBe('moved')
    // Into a directory that does not exist yet, as an import's first promotion is.
    await store.put('p/m2/staged', await file('m2-staged', Buffer.from('fresh')))
    await store.move('p/m2/staged', 'p/m2-final/original')
    expect((await drain((await store.get('p/m2-final/original'))!.stream)).toString()).toBe('fresh')
  })

  it('refuses to move what is not there', async () => {
    await expect(store.move('p/missing/staged', 'p/missing/original')).rejects.toThrow()
    expect(await store.head('p/missing/original')).toBeNull()
  })
```

- [ ] **Step 2: Run it to verify it fails**

Run: `TEST_S3_ENDPOINT=http://localhost:9002 npm test -w apps/api -- test/store.contract.spec.ts`
Expected: FAIL on both adapters with `store.move is not a function`. If the S3 run fails in `beforeAll` because the MinIO bucket or credentials are not what `s3Config` expects, note it in your report and go on with the disk run only; do not change `s3Config`.

- [ ] **Step 3: Add `move` to the interface and both adapters**

In `asset-store.ts`, add to `AssetStore` after `put`:

```ts
  /**
   * Moves one object. `to` is replaced if something is there; a missing `from`
   * is an error, because a caller that moves what it never wrote has a bug.
   */
  move(from: string, to: string): Promise<void>
```

and after `variantKey`:

```ts
/**
 * `{projectId}/imports/{importId}/` — where an import's bytes wait until its
 * commit. Under the project, so a project's own prefix still holds everything
 * of its; `imports` can never be mistaken for an asset id, which is 26 base32
 * characters (§4.2).
 */
export const importPrefix = (projectId: string, importId: string): string =>
  `${projectId}/imports/${importId}/`

export const importKey = (projectId: string, importId: string, assetId: string): string =>
  `${importPrefix(projectId, importId)}${assetId}`
```

In `disk.store.ts`, after `put`:

```ts
  async move(from: string, to: string): Promise<void> {
    const source = this.pathOf(from)
    const target = this.pathOf(to)
    await this.assertWithinRoot(dirname(source))
    await this.assertWithinRoot(dirname(target))
    await mkdir(dirname(target), { recursive: true })
    // One `rename`, which is the same atomic step `put` ends with: a reader sees
    // the old object or the new one, never a half-copied one.
    await rename(source, target)
  }
```

In `s3.store.ts`, add `CopyObjectCommand` and `DeleteObjectCommand` to the `@aws-sdk/client-s3` import and, after `put`:

```ts
  async move(from: string, to: string): Promise<void> {
    // A server-side copy and a delete: S3 has no rename, and the bytes never
    // travel through this process. `CopySource` is bucket/key, URL-encoded.
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.config.bucket,
        CopySource: encodeURI(`${this.config.bucket}/${this.keyOf(from)}`),
        Key: this.keyOf(to),
      }),
    )
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.config.bucket, Key: this.keyOf(from) }),
    )
  }
```

Check how `keyOf` is used in `head` to confirm the key is already prefixed the same way; `CopySource` needs the *full* key including the adapter's prefix, which `keyOf` gives.

If `apps/api/test/store.contract.spec.ts` or any other test builds a fake `AssetStore` object literal (search `apps/api/test` and `apps/api/src` for `implements AssetStore` and `AssetStore = {`), give each fake a `move` too, mirroring its `put`.

- [ ] **Step 4: Run the contract to verify it passes**

Run: `TEST_S3_ENDPOINT=http://localhost:9002 npm test -w apps/api -- test/store.contract.spec.ts`
Expected: PASS for disk, and for S3 where the MinIO run is available.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/assets/store/asset-store.ts apps/api/src/assets/store/disk.store.ts apps/api/src/assets/store/s3.store.ts apps/api/test/store.contract.spec.ts
git commit -m "feat(assets): the store can move an object, and an import has a prefix of its own

A rename on disk and a server-side copy plus delete on S3, for the
import commit that will promote staged bytes to their final key.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 5: An import's bytes wait under their own key until the commit (finding 4)

**Files:**
- Modify: `apps/api/src/import/schemas/import.schema.ts` (`ImportAsset`: new `promoted`)
- Modify: `apps/api/src/import/imports.service.ts` (`receive`, `discard`, `existingAssets`, `finish`, plus a new `markPromoted`)
- Modify: `apps/api/src/import/import-commit.service.ts` (`commit`, new `promoteAssets`)
- Test: `apps/api/test/import.e2e-spec.ts`

**Interfaces:**
- Consumes: `store.move`, `importKey`, `importPrefix` from Task 4.
- Produces: `receive` writes to `importKey(projectId, importId, assetId)`. `ImportCommitService.commit` calls `promoteAssets` after claiming the import and before the first environment, which throws `AssetConflictException` (409 `asset_conflict`) when a committed row holds different bytes under an archived id. `ImportsService.markPromoted(record, assetId)` sets `assets.$.promoted`. `discard` removes the import's own prefix always, and a final-key prefix only for an asset this import promoted and no row names.

- [ ] **Step 1: Write the failing tests**

In `apps/api/test/import.e2e-spec.ts`, add `import { createHash } from 'node:crypto'` and `importKey` to the `asset-store` import. In `describe('committing', …)`, after `'refuses to commit while an asset’s bytes are missing'`:

```ts
    it('refuses a second import that names a committed id for different bytes, and leaves those bytes alone', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive) as Record<string, unknown>
      const first = await target.api.stage(body).expect(201)
      const assetId = (first.body.assets.needed as string[])[0]
      const original = source.archive.bytes.get(assetId) as Buffer
      // The same file with a byte appended: it still sniffs as the type the
      // archive records, and hashes to something else.
      const altered = Buffer.concat([original, Buffer.from([0])])
      const archived = structuredClone(body.assets) as Record<string, unknown>[]
      const entry = archived.find((one) => one.id === assetId) as Record<string, unknown>
      entry.sha256 = createHash('sha256').update(altered).digest('hex')
      entry.size = altered.length
      // Both staged before either commits: neither can see the other's id.
      const second = await target.api.stage({ ...body, assets: archived }).expect(201)
      expect(second.body.assets.needed).toContain(assetId)

      for (const id of first.body.assets.needed as string[]) {
        await target.api
          .bytes(first.body.id as string, id, source.archive.bytes.get(id) as Buffer)
          .expect(200)
      }
      await target.api.commit(first.body.id as string).expect(200)

      // The second import's bytes land in its own area, not on the live object …
      await target.api.bytes(second.body.id as string, assetId, altered).expect(200)
      const store = app.get<AssetStore>(ASSET_STORE)
      expect((await store.head(originalKey(target.project.id, assetId)))?.size).toBe(
        original.length,
      )
      // … and its commit is refused for the id it cannot have.
      const answer = await target.api.commit(second.body.id as string).expect(409)
      expect(answer.body.error).toBe('asset_conflict')
      expect((await store.head(originalKey(target.project.id, assetId)))?.size).toBe(
        original.length,
      )
      // Aborting it removes its own area and nothing else.
      await target.api.abort(second.body.id as string).expect(204)
      expect((await store.head(originalKey(target.project.id, assetId)))?.size).toBe(
        original.length,
      )
      expect(
        await store.head(importKey(target.project.id, second.body.id as string, assetId)),
      ).toBeNull()
    })

    it('lets two imports of the same archive race without one removing the other’s bytes', async () => {
      const source = await makeSource()
      const target = await makeTarget()
      const body = stageBody(source.archive)
      const first = await target.api.stage(body).expect(201)
      const second = await target.api.stage(body).expect(201)
      const upload = async (importId: string) => {
        for (const id of first.body.assets.needed as string[]) {
          await target.api.bytes(importId, id, source.archive.bytes.get(id) as Buffer).expect(200)
        }
      }
      await upload(first.body.id as string)
      await upload(second.body.id as string)
      await target.api.commit(first.body.id as string).expect(200)
      await target.api.abort(second.body.id as string).expect(204)

      const store = app.get<AssetStore>(ASSET_STORE)
      for (const id of first.body.assets.needed as string[]) {
        expect(await store.head(originalKey(target.project.id, id))).not.toBeNull()
      }
    })
```

If the altered bytes are refused at upload with a 422 about the sniffed type, the fixture behind `needed[0]` is a format whose sniffer minds a trailing byte; pick the other needed id (`needed[1]`) or alter by appending the byte to a fixture that is a PNG or JPEG, and say so in the test's comment.

Also, in `describe('uploading bytes', …)` and `describe('aborting and expiry', …)`, any existing assertion that inspects the store at `originalKey(...)` **before a commit** now has to look at `importKey(projectId, importId, assetId)` instead; an assertion that bytes are gone at `originalKey` after an abort still holds. Read each of `'deletes the staged rows and the bytes it received'`, `'leaves the bytes of a row a half-finished commit already wrote'` and `'reclaims a commit whose process died, bytes and all'` and adjust only the key they inspect, never what they claim.

- [ ] **Step 2: Run them to verify they fail**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts -t "different bytes|race"`
Expected: the first FAILS — the second upload overwrites the live object (size becomes `original.length + 1`) and the commit answers 200 or 207 instead of 409.

- [ ] **Step 3: The schema**

In `apps/api/src/import/schemas/import.schema.ts`, on the `ImportAsset` class beside `received`, add:

```ts
  /**
   * Whether this import moved the bytes to their final key. Set *before* the
   * move, so a crash between the two leaves an abort that removes the final
   * prefix (finding nothing) rather than one that leaves bytes nobody names.
   */
  @Prop({ default: false })
  promoted!: boolean
```

(Match the decorator style of `received` on the same class.)

- [ ] **Step 4: `receive` writes under the import's key**

In `imports.service.ts`, add `importKey`, `importPrefix` to the import from `'../assets/store/asset-store'`. Replace the doc comment of `receive` (the paragraph that begins `Under the **final** key rather than a staging one`) with:

```ts
   * Under a key of this **import's** own, not the final one. Two imports may be
   * staged at once naming the same asset id — the same backup restored twice, or
   * a crafted archive — and only committed rows are checked at staging, so
   * writing straight to the final key let the second overwrite what the first
   * had just made live. The commit moves each object once, server-side on S3
   * and a rename on disk, and an abort removes the import's prefix and never
   * anything a row names.
```

and in the body change `const key = originalKey(record.projectId.toString(), asset.id)` to:

```ts
    const key = importKey(record.projectId.toString(), record._id.toString(), asset.id)
```

Remove `originalKey` from this file's imports if nothing else in the file uses it.

- [ ] **Step 5: `markPromoted`, and what `finish` and `discard` remove**

In `imports.service.ts`, add beside `markCommitted`:

```ts
  /** Recorded before the move, for the reason the field's comment gives. */
  async markPromoted(record: ProjectImportDocument, assetId: string): Promise<void> {
    await this.imports
      .updateOne({ _id: record._id, 'assets.id': assetId }, { $set: { 'assets.$.promoted': true } })
      .exec()
  }
```

In `finish` (the method a clean commit calls to delete the import), add before the row deletions:

```ts
    // The staging area is surplus once every environment is written: whatever
    // was promoted now sits under its final key, and a reused asset never came
    // through here at all.
    await this.store.deletePrefix(importPrefix(record.projectId.toString(), record._id.toString()))
```

Replace the loop in `discard` with:

```ts
    const written = await this.existingAssets(record)
    for (const asset of record.assets) {
      // Only what this import itself moved into place and no row has claimed: a
      // final key another import committed is theirs, whatever this one staged.
      if (asset.reused || !asset.promoted || written.has(asset.id)) continue
      try {
        await this.store.deletePrefix(assetPrefix(projectId, asset.id))
      } catch (err) {
        // (keep the existing catch body and its comment)
      }
    }
    try {
      await this.store.deletePrefix(importPrefix(projectId, record._id.toString()))
    } catch (err) {
      this.logger.error(
        `Could not remove the staging area of import ${record._id.toString()}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
```

and in `existingAssets`, change the candidate filter to `!asset.reused && asset.promoted`.

- [ ] **Step 6: The commit promotes before it writes**

In `import-commit.service.ts`, add `AssetConflictException` and `AssetsMissingException` to the import from `'./errors'` (add the import line if the file has none), and `importKey` to the import from `'../assets/store/asset-store'`. Add to the class:

```ts
  /**
   * Every received object moved from the import's own key to the one its row
   * will name — once, before the first environment, and inside the claim so
   * two commits cannot both move.
   *
   * A row already under an archived id is another import's, or a retry of this
   * one: the same bytes mean nothing to do, different bytes mean the archive
   * cannot be committed at all, which is the 409 staging would have given had
   * the row existed then. An object missing from both keys is one this
   * process lost between the flag and the move; the asset goes back to
   * `needed` so the client can send it again.
   */
  private async promoteAssets(ctx: ImportContext, record: ProjectImportDocument): Promise<void> {
    const projectId = ctx.project._id.toString()
    const pending = record.assets.filter((asset) => !asset.reused && asset.received)
    if (pending.length === 0) return
    const rows = await this.assets
      .find({ _id: { $in: pending.map((asset) => asset.id) } })
      .select({ _id: 1, sha256: 1 })
      .lean<{ _id: string; sha256: string }[]>()
      .exec()
    const held = new Map(rows.map((row) => [row._id, row.sha256]))
    const conflicts = pending
      .filter((asset) => held.has(asset.id) && held.get(asset.id) !== asset.sha256)
      .map((asset) => ({
        id: asset.id,
        reason: 'This project already holds a different file under that id.',
      }))
    if (conflicts.length > 0) throw new AssetConflictException(conflicts)

    const lost: string[] = []
    for (const asset of pending) {
      if (held.has(asset.id)) continue
      const from = importKey(projectId, record._id.toString(), asset.id)
      const to = originalKey(projectId, asset.id)
      if ((await this.store.head(from)) === null) {
        if ((await this.store.head(to)) === null) lost.push(asset.id)
        continue
      }
      await this.imports.markPromoted(record, asset.id)
      await this.store.move(from, to)
    }
    if (lost.length > 0) {
      for (const id of lost) await this.imports.markMissing(record, id)
      throw new AssetsMissingException(lost)
    }
  }
```

`this.store` must be injected here as it is in `ImportsService` (`@Inject(ASSET_STORE) private readonly store: AssetStore` in the constructor; add the imports). Add `markMissing` beside `markPromoted` in `imports.service.ts`:

```ts
  /** Back to `needed`: the bytes are gone and only the client has them. */
  async markMissing(record: ProjectImportDocument, assetId: string): Promise<void> {
    await this.imports
      .updateOne(
        { _id: record._id, 'assets.id': assetId },
        { $set: { 'assets.$.received': false, 'assets.$.promoted': false } },
      )
      .exec()
  }
```

In `commit`, inside the `try` and before `const folders = await this.restoreFolders(ctx, record)`, add:

```ts
      // Before any environment: the rows each environment writes name the final
      // keys, so the objects have to be there first. A refusal here leaves the
      // import staged, as the `finally` below arranges.
      await this.promoteAssets(ctx, record)
```

Check that `commit`'s `try … finally` is what wraps this call, so `setState(record, 'staging')` runs on a throw; the thrown `AssetConflictException` then reaches the controller as 409 `asset_conflict` and `AssetsMissingException` as 409 `assets_missing`.

Also read `writeAssets` (the `existing`/`held`/`missing` block): with promotion done, its behaviour is unchanged and correct — a held row is skipped, a missing one is created naming `originalKey`, which is now where the bytes are.

- [ ] **Step 7: Run the import suite**

Run: `npm test -w apps/api -- test/import.e2e-spec.ts`
Expected: PASS, whole file — the two new tests and every existing one, including the abort, sweep and reclaim tests with the key adjustments from Step 1.

- [ ] **Step 8: Run what else touches the store**

Run: `npm test -w apps/api -- test/assets.e2e-spec.ts test/assets-delivery.e2e-spec.ts test/store.contract.spec.ts test/disk-store.spec.ts`
Expected: PASS.

- [ ] **Step 9: Regenerate and commit**

```bash
npm run openapi && npm run api:types
git status --short
git add -A apps/api/src/import apps/api/src/assets/store apps/api/test/import.e2e-spec.ts openapi.json apps/dashboard/src/api/schema.d.ts
git commit -m "fix(import): an import's bytes wait under their own key until the commit promotes them

Two imports staged at once could name the same asset id — the same
backup restored twice, or a crafted archive — and only committed rows
were checked at staging, so the second upload wrote over what the first
had just made live. Bytes now arrive under the import's own prefix and
are moved once at commit; a committed row with different bytes is a
409 there, and an abort removes only what it promoted and nothing a row
names.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 6: Whole suite, contract regeneration, lint

- [ ] **Step 1: Run everything**

```bash
npm run openapi && npm run api:types && git status --short
npm test -w apps/api -- --maxWorkers=3
npm test -w apps/dashboard
npm run lint
```

Expected: no diff from the regeneration, every suite green, lint clean. `npm run format` then re-run lint if prettier complains. Fix any failure in a further commit named for what it fixes.

- [ ] **Step 2: Write the report**

Write `/private/tmp/claude-501/review-fixes-cms-report.md` with: the commit list (`git log --oneline main..HEAD`), the tails of the test/lint output, whether the S3 half of the store contract ran, and anything you deviated from in this plan and why.
