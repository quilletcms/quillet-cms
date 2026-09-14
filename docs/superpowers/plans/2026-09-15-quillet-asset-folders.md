# Quillet Asset Folders — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a project a tree of folders, put every asset in exactly one of them or at the root, and let authors browse and organise files from the Media page and the asset picker.

**Architecture:** A new `asset_folders` collection holds one row per folder with a `parentId` (an adjacency list), and `Asset` gains a nullable `folderId`. Folders are explicit rows, so "New folder" is a real action, a folder survives being emptied, and renaming one is a single write whatever it holds. Four management routes under the project's asset surface; the delivery API is untouched, because content points at an asset by id and never by path.

**Tech Stack:** NestJS 12 (Express 5), Mongoose 9, zod 4, Jest 30 + supertest for the API; React 19, TanStack Query/Router, Vitest + Testing Library + MSW for the dashboard.

**Spec:** `docs/superpowers/specs/2026-09-15-quillet-asset-folders-design.md` (binding). It extends `2026-09-12-quillet-file-storage-design.md` and `2026-09-14-quillet-private-assets-design.md`.

## Global Constraints

- **Branch:** `feat/asset-folders`, already created from `main` and carrying the two spec commits. Never push; the user merges.
- **No new dependency.**
- **Naming, and it matters:** the model is `AssetFolder`, the collection `asset_folders`, the service `AssetFoldersService`, the controller `AssetFoldersController`, all under `apps/api/src/assets/folders/`. **A `FoldersService` already exists** in `apps/api/src/documents/` for *document* folders, which are derived from key prefixes and are not rows — a second one would be a class-name collision, and a second unqualified "folder" in the vocabulary would be worse. The wire keeps the short word: the route is `/api/v1/projects/:project/folders` and the view is `FolderView`.
- **Values pinned by the spec, verbatim:** depth cap **5** (a root-level folder is depth 1); `parentId: null` means the project root; `folderId: null` means the project root; the name length bound is the existing `MAX_NAME_LENGTH` (200), not a new constant; a slash in a folder name is **refused**, not stripped; a non-empty folder delete answers **409 `in_use`** with `contains: { files, folders }`.
- **Environment:** `source ~/.nvm/nvm.sh && nvm use 26` (Node 22 is the default and will not work). Run `npm install` if `node_modules` is absent. **Every API test run must set `TEST_REDIS_URL=redis://localhost:6392`** — seven sibling git worktrees share the default Redis on 6381 and a concurrent run there would flush our test databases. Never run two Jest runs at once. Mongo and MinIO are already running; do not restart them.
- **Dashboard tests live under `apps/dashboard/test/`** — `vitest.config.ts` sets `include: ['test/**/*.test.{ts,tsx}']`, so a test beside its component under `src/` is **never run**. Helpers come from `../render`, `../msw/fixtures`, `../msw/state`, `../msw/server`.
- **Suites:** `TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api`, `npm test -w apps/dashboard`, `npm run lint` (repo-wide, includes `prettier --check` over markdown), `npm run build` (the only thing that typechecks the dashboard).
- `npm run openapi` regenerates `openapi.json` (byte-for-byte drift test at `apps/api/test/openapi.spec.ts:195`); `npm run api:types` regenerates `apps/dashboard/src/api/schema.d.ts`. Commit both whenever they change.
- **Prettier** `{ semi: false, singleQuote: true, printWidth: 100, trailingComma: 'all' }`. Comment voice matches the surrounding code: short docblocks that say *why*, not *what*.
- **Commits:** conventional prefix, imperative subject, a body that says why, ending with:
  ```
  Co-Authored-By: <model> <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
  ```
  `<model>` is **the model actually writing that commit**, from your own session's attribution reminder — not a name copied out of this plan.
- **Never weaken an existing assertion** to make something pass. If one breaks, add the new field to its expectation or scope the query without narrowing what it proves, and say so in your report.

---

## File Structure

```
apps/api/src/assets/folders/
  schemas/asset-folder.schema.ts   NEW. AssetFolder, its two indexes
  folder-name.ts                   NEW. normaliseFolderName(), MAX_FOLDER_DEPTH, messages
  tree.ts                          NEW. depthOf / ancestorsOf / heightOf over plain maps
  asset-folders.service.ts         NEW. list / create / patch / remove, the four rules
  asset-folders.controller.ts      NEW. GET / POST / PATCH / DELETE under projects/:project/folders
  inputs.ts                        NEW. createFolderSchema, patchFolderSchema, messages
  views.ts / views.schema.ts       NEW. FolderView + its wire schema
apps/api/src/assets/
  schemas/asset.schema.ts          + folderId prop, + (projectId, folderId, createdAt, _id) index
  views.ts / views.schema.ts       AssetView + AssetRow gain folderId; InlinedAsset gains NOTHING
  inputs.ts                        list query + folder; patchAssetSchema + folderId
  upload-reader.ts                 reads the `folder` multipart part
  assets.service.ts                upload/patch honour folderId; list filters by it
  assets.controller.ts             UPLOAD_BODY documents the folder part
  assets.module.ts                 + AssetFolder model, AssetFoldersService, AssetFoldersController
apps/api/test/
  folder-name.spec.ts              NEW. unit
  asset-folder-tree.spec.ts        NEW. unit: depth, ancestry, height
  folders.e2e-spec.ts              NEW. the four routes and every refusal
  assets.e2e-spec.ts               + folder filter, upload into, patch to move, dedup unmoved
  migrate.spec.ts                  + asset_folders in EXPECTED, + the new asset index, + UNIQUE
apps/dashboard/src/
  api/hooks/folders.ts             NEW. useFolders / useCreateFolder / useUpdateFolder / useDeleteFolder
  api/keys.ts                      qk.folders(slug); qk.assets filters gain folder
  api/hooks/assets.ts              AssetFilters + folder; UploadArgs + folderId; PatchBody + folderId
  components/media/folder-tile.tsx NEW. a folder as a card, reusing TILE_FRAME
  components/media/folder-breadcrumb.tsx NEW. the path, with "All files" as the first crumb
  components/media/new-folder.tsx  NEW. the create control and its dialog
  components/media/folder-select.tsx NEW. the flat select used to move one asset
  components/media/use-upload-queue.ts  Options.folderId, captured onto the row at enqueue
  components/media/asset-details-form.tsx  + the folder field
  components/media/asset-picker.tsx        + breadcrumb, folder tiles, upload into current
  routes/_app/p.$project/media.tsx         + breadcrumb, folder tiles, New folder, upload into current
apps/dashboard/test/
  msw/fixtures.ts, msw/state.ts, msw/handlers.ts   the folders double
  media/folders.test.tsx           NEW. the double's contract, navigation, create, refusal
  media/asset-sheet.test.tsx       + moving a file from the sheet
```

---

### Task 1: The `AssetFolder` model and its name rules

**Files:**
- Create: `apps/api/src/assets/folders/schemas/asset-folder.schema.ts`
- Create: `apps/api/src/assets/folders/folder-name.ts`
- Create: `apps/api/test/folder-name.spec.ts`

**Interfaces:**
- Produces: `AssetFolder` (Mongoose class), `AssetFolderSchema`, `type AssetFolderDocument`. `MAX_FOLDER_DEPTH = 5`, `normaliseFolderName(raw: string): string | null` (null when nothing usable survives), `NAME_REQUIRED`, `NAME_HAS_SLASH`, `nameTooLong(max: number): string`.

- [ ] **Step 1: Write the failing test**

Create `apps/api/test/folder-name.spec.ts`:

```ts
import { MAX_NAME_LENGTH } from '../src/assets/asset-name'
import { normaliseFolderName } from '../src/assets/folders/folder-name'

describe('normaliseFolderName', () => {
  it('trims and collapses whitespace', () => {
    expect(normaliseFolderName('  Brand   logos  ')).toBe('Brand logos')
  })

  it('normalises to NFC, so two spellings of one name are one name', () => {
    // "e" plus a combining acute, against the single precomposed code point.
    const decomposed = 'cafe' + String.fromCharCode(0x0301)
    const precomposed = 'caf' + String.fromCharCode(0x00e9)
    expect(normaliseFolderName(decomposed)).toBe(normaliseFolderName(precomposed))
  })

  it('strips control characters', () => {
    const withNul = 'Bra' + String.fromCharCode(0) + 'nd'
    expect(normaliseFolderName(withNul)).toBe('Brand')
  })

  it('answers null for a name that survives as nothing', () => {
    expect(normaliseFolderName('   ')).toBeNull()
    expect(normaliseFolderName('')).toBeNull()
    expect(normaliseFolderName(String.fromCharCode(0))).toBeNull()
  })

  it('answers null for a name holding a slash, rather than stripping it', () => {
    // A slash would read as a path, and this model has no paths — accepting
    // "brand/logos" as one folder's name makes the tree lie about its shape.
    expect(normaliseFolderName('brand/logos')).toBeNull()
    expect(normaliseFolderName('brand\\logos')).toBeNull()
  })

  it('answers null past the length bound rather than truncating', () => {
    expect(normaliseFolderName('a'.repeat(MAX_NAME_LENGTH))).toBe('a'.repeat(MAX_NAME_LENGTH))
    expect(normaliseFolderName('a'.repeat(MAX_NAME_LENGTH + 1))).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- folder-name`
Expected: FAIL with "Cannot find module '../src/assets/folders/folder-name'".

- [ ] **Step 3: Write the name rules**

Create `apps/api/src/assets/folders/folder-name.ts`:

```ts
import { MAX_NAME_LENGTH } from '../asset-name'

/**
 * How deep folders nest. A root-level folder is depth 1.
 *
 * Bounded for the reason this codebase bounds its other recursions —
 * `MAX_REF_DEPTH` is 5, a publish follows two referrer hops and no further.
 * An unbounded tree makes every breadcrumb, move and emptiness check
 * unbounded with it.
 */
export const MAX_FOLDER_DEPTH = 5

export const NAME_REQUIRED = 'Enter a name.'
export const NAME_HAS_SLASH = 'A folder name cannot contain a slash.'
export const nameTooLong = (max: number): string => `Use at most ${max} characters.`

/**
 * Everything Unicode calls a control character.
 *
 * `\p{Cc}` rather than a hand-written range: the category is the definition,
 * and a range copied by hand is one that eventually disagrees with it.
 */
const CONTROL = /\p{Cc}/gu

/**
 * A folder's name as it is stored, or `null` when nothing usable survives.
 *
 * `null` rather than a thrown error, so the caller decides which sentence the
 * failure earns — the service turns it into a field message, and a test can
 * ask the question without a try/catch.
 *
 * A slash refuses rather than strips, which is the one place this differs from
 * `normaliseAssetName`: that one takes the basename over a slash because an
 * upload's filename legitimately carries a path, while a folder name carrying
 * one is somebody expecting a tree this model does not build.
 */
export function normaliseFolderName(raw: string): string | null {
  if (typeof raw !== 'string') return null
  if (raw.includes('/') || raw.includes('\\')) return null
  const cleaned = raw.normalize('NFC').replace(CONTROL, '').replace(/\s+/g, ' ').trim()
  if (cleaned === '') return null
  if (cleaned.length > MAX_NAME_LENGTH) return null
  return cleaned
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- folder-name`
Expected: PASS

- [ ] **Step 5: Write the schema**

Create `apps/api/src/assets/folders/schemas/asset-folder.schema.ts`:

```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'

/**
 * One folder of a project's media library.
 *
 * `AssetFolder`, not `Folder`: a *document* folder already exists in this
 * codebase and is a different thing entirely — derived from a key prefix,
 * never stored, configured by a reserved `_index` document. These are rows,
 * made by a person, and nothing derives them.
 *
 * Project-scoped like the assets in them: a logo is the same file on every
 * environment, so the folder holding it is too.
 */
@Schema({ collection: 'asset_folders', timestamps: true })
export class AssetFolder {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  /** The display name, normalised. Unique among its siblings, not project-wide. */
  @Prop({ required: true })
  name!: string

  /**
   * The folder this one sits in, or `null` for the project root.
   *
   * An adjacency list rather than a materialised path: every operation here is
   * either local (list one folder's contents) or bounded by the depth cap
   * (walk to the root for a breadcrumb, check a move for a cycle). A path
   * string would buy subtree queries nothing asks for — a non-empty delete is
   * refused rather than recursing — and would cost a rewrite of every
   * descendant on a rename, which is the operation this shape makes free.
   */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  parentId!: Types.ObjectId | null

  /** `user:<userId>` or `key:<keyId>`, as `Asset.createdBy`. */
  @Prop({ required: true })
  createdBy!: string

  createdAt!: Date
  updatedAt!: Date
}

export type AssetFolderDocument = HydratedDocument<AssetFolder>
export const AssetFolderSchema = SchemaFactory.createForClass(AssetFolder)

// Two folders may not share a name in one place. Mongo treats nulls as equal
// for a unique index, so the root is covered by the same rule as any folder.
AssetFolderSchema.index({ projectId: 1, parentId: 1, name: 1 }, { unique: true })
// The listing, and the emptiness check a delete performs.
AssetFolderSchema.index({ projectId: 1, parentId: 1 })
```

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/assets/folders apps/api/test/folder-name.spec.ts
git commit -F - <<'MSG'
feat(assets): add the AssetFolder model and its name rules

AssetFolder rather than Folder because a document folder already means
something else here — derived from a key prefix, never stored — and a
second unqualified "folder" would leave every reader working out which
kind was meant.

A slash in a name is refused rather than stripped, which is the one
place this differs from an asset's name: an upload's filename
legitimately carries a path, while a folder name carrying one is
somebody expecting a tree this model does not build.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 2: The tree's rules — depth, ancestry and height

**Files:**
- Create: `apps/api/src/assets/folders/tree.ts`
- Create: `apps/api/test/asset-folder-tree.spec.ts`

**Interfaces:**
- Consumes: `MAX_FOLDER_DEPTH` (Task 1).
- Produces: `type FolderNode = { id: string; parentId: string | null }`; `depthOf(id, byId)`; `ancestorsOf(id, byId)` (nearest parent first, root last); `heightOf(id, byParent)` (a leaf is 1).

Pure functions over plain maps, with no database access, so the rules are exhaustively testable without fixtures and the service can load the tree once and ask many questions of it.

- [ ] **Step 1: Write the failing test**

Create `apps/api/test/asset-folder-tree.spec.ts`:

```ts
import { ancestorsOf, depthOf, heightOf, type FolderNode } from '../src/assets/folders/tree'

/** `a` at the root, `b` inside it, `c` inside `b`, and `d` at the root. */
const NODES: FolderNode[] = [
  { id: 'a', parentId: null },
  { id: 'b', parentId: 'a' },
  { id: 'c', parentId: 'b' },
  { id: 'd', parentId: null },
]
const byId = new Map(NODES.map((n) => [n.id, n]))
const byParent = new Map<string | null, FolderNode[]>()
for (const n of NODES) byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), n])

describe('depthOf', () => {
  it('counts a root-level folder as depth 1', () => {
    expect(depthOf('a', byId)).toBe(1)
    expect(depthOf('d', byId)).toBe(1)
  })

  it('counts each level below it', () => {
    expect(depthOf('b', byId)).toBe(2)
    expect(depthOf('c', byId)).toBe(3)
  })
})

describe('ancestorsOf', () => {
  it('lists the nearest parent first and the root last', () => {
    expect(ancestorsOf('c', byId)).toEqual(['b', 'a'])
  })

  it('is empty for a root-level folder', () => {
    expect(ancestorsOf('a', byId)).toEqual([])
  })

  it('never includes the folder itself, which is what a cycle check asks', () => {
    expect(ancestorsOf('a', byId)).not.toContain('a')
  })
})

describe('heightOf', () => {
  it('counts a leaf as 1', () => {
    expect(heightOf('c', byParent)).toBe(1)
    expect(heightOf('d', byParent)).toBe(1)
  })

  it('counts the tallest branch below a folder', () => {
    expect(heightOf('b', byParent)).toBe(2)
    expect(heightOf('a', byParent)).toBe(3)
  })
})

describe('the rule these answer together', () => {
  it('rejects a move whose subtree would push a descendant past the cap', () => {
    // Moving `a` (height 3) under `c` (depth 3) lands its deepest descendant
    // at 3 + 3 = 6. The cap is checked as depth(new parent) + height(moved).
    expect(depthOf('c', byId) + heightOf('a', byParent)).toBeGreaterThan(5)
  })

  it('allows a move that lands exactly on the cap', () => {
    // `d` is a leaf (height 1) and `c` is at depth 3, so it lands at 4.
    expect(depthOf('c', byId) + heightOf('d', byParent)).toBeLessThanOrEqual(5)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- asset-folder-tree`
Expected: FAIL with "Cannot find module '../src/assets/folders/tree'".

- [ ] **Step 3: Write the tree helpers**

Create `apps/api/src/assets/folders/tree.ts`:

```ts
import { MAX_FOLDER_DEPTH } from './folder-name'

/** The two fields every tree question needs, and nothing else. */
export type FolderNode = { id: string; parentId: string | null }

/**
 * How deep a folder sits. A root-level folder is 1.
 *
 * The walk is bounded rather than trusting the stored rows: a cycle — which
 * the move check exists to prevent, but which a bug or a hand-edited database
 * could still produce — would otherwise spin here forever on a route anybody
 * can call.
 */
export function depthOf(id: string, byId: Map<string, FolderNode>): number {
  let depth = 1
  let at = byId.get(id)?.parentId ?? null
  while (at !== null && depth <= MAX_FOLDER_DEPTH + 1) {
    depth += 1
    at = byId.get(at)?.parentId ?? null
  }
  return depth
}

/** Every folder above this one, nearest parent first, root last. */
export function ancestorsOf(id: string, byId: Map<string, FolderNode>): string[] {
  const found: string[] = []
  let at = byId.get(id)?.parentId ?? null
  while (at !== null && found.length <= MAX_FOLDER_DEPTH + 1) {
    found.push(at)
    at = byId.get(at)?.parentId ?? null
  }
  return found
}

/**
 * How tall the subtree rooted at a folder is. A leaf is 1.
 *
 * What a move has to know: dropping a subtree of height H under a folder at
 * depth D puts its deepest descendant at D + H. The moved folder's own depth
 * says nothing about what is underneath it, which is the half a naive check
 * misses.
 */
export function heightOf(id: string, byParent: Map<string | null, FolderNode[]>): number {
  const children = byParent.get(id) ?? []
  if (children.length === 0) return 1
  return 1 + Math.max(...children.map((child) => heightOf(child.id, byParent)))
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- asset-folder-tree`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/assets/folders/tree.ts apps/api/test/asset-folder-tree.spec.ts
git commit -F - <<'MSG'
feat(assets): add the folder tree's depth, ancestry and height helpers

Pure functions over plain maps, so the rules are exhaustively testable
without fixtures and the service can load a project's folders once and
ask many questions of them.

A move is checked as depth(new parent) + height(moved subtree), not
against the moved folder's own depth — that says nothing about what is
underneath it, which is the half that would push descendants past the
cap. Both walks are bounded rather than trusting the stored rows: a
cycle a bug produced would otherwise spin forever on a route anybody can
call.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 3: `folderId` on the asset, and the migration's record

**Files:**
- Modify: `apps/api/src/assets/schemas/asset.schema.ts`
- Modify: `apps/api/src/assets/views.ts`
- Modify: `apps/api/src/assets/views.schema.ts`
- Modify: `apps/api/src/assets/assets.module.ts`
- Modify: `apps/api/test/migrate.spec.ts`

**Interfaces:**
- Consumes: `AssetFolder`, `AssetFolderSchema` (Task 1).
- Produces: `Asset.folderId: Types.ObjectId | null`; `AssetView.folderId: string | null`; `AssetRow` gains `'folderId'`. **`InlinedAsset` gains nothing.**

- [ ] **Step 1: Write the failing test**

In `apps/api/test/migrate.spec.ts`, add the new asset index to `EXPECTED.assets` and a new collection entry. Read the file around those constants first — the surrounding prose explains what each list is for, and the `assets` assertion is the one that also forbids *unexpected* indexes:

```ts
  assets: [
    { projectId: 1, sha256: 1 },
    { projectId: 1, createdAt: 1, _id: 1 },
    { projectId: 1, mime: 1, createdAt: 1, _id: 1 },
    { projectId: 1, visibility: 1, createdAt: 1, _id: 1 },
    { projectId: 1, folderId: 1, createdAt: 1, _id: 1 },
  ],
  asset_folders: [
    { projectId: 1, parentId: 1, name: 1 },
    { projectId: 1, parentId: 1 },
  ],
```

and add the unique one to `UNIQUE`:

```ts
  // Two folders may not share a name in one place.
  { projectId: 1, parentId: 1, name: 1 },
```

- [ ] **Step 2: Run test to verify it fails**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- migrate`
Expected: FAIL — `asset_folders` has no indexes (the model is not registered yet) and `assets` is missing the `folderId` one.

- [ ] **Step 3: Add the field and the index**

In `apps/api/src/assets/schemas/asset.schema.ts`, add after `visibility`:

```ts
  /**
   * The folder this asset sits in, or `null` for the project root.
   *
   * Mutable like `name`, `alt` and `visibility`, and like them not versioned.
   * The cheapest kind of mutable field: content points at an asset by id and
   * never by path, so moving one cannot break a reference, invalidate a
   * delivery cache entry, or change a byte any site receives.
   */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  folderId!: Types.ObjectId | null
```

and beside the other indexes:

```ts
// The Media page's folder listing, within a project, on the listing's own order.
AssetSchema.index({ projectId: 1, folderId: 1, createdAt: 1, _id: 1 })
```

Update the class docblock, which lists the mutable fields, to name `folderId` among them.

- [ ] **Step 4: Widen the views**

In `apps/api/src/assets/views.ts`, add to `AssetView` after `visibility`:

```ts
  /** The folder this file sits in, or `null` for the project root. */
  folderId: string | null
```

add `'folderId'` to the `AssetRow` `Pick` list, and set it in `toAssetView` — **not** in `toInlinedAsset`:

```ts
export function toAssetView(asset: AssetRow, url: string, widths: number[]): AssetView {
  return {
    ...toInlinedAsset(asset, url, widths),
    url,
    // Deliberately not on `InlinedAsset`: a folder is an authoring concept, and
    // putting it on the delivered payload would let a site branch on it, which
    // would make renaming a folder a breaking change for that site.
    folderId: asset.folderId === null ? null : String(asset.folderId),
    sha256: asset.sha256,
    animated: asset.animated,
    createdBy: asset.createdBy,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
  }
}
```

In `apps/api/src/assets/views.schema.ts`, add `folderId: z.string().nullable(),` to `assetViewSchema` after `visibility`, and extend its `.meta` description to name `folderId` among the mutable fields. Leave `inlinedAssetSchema` untouched.

- [ ] **Step 5: Register the model so the migration sees it**

In `apps/api/src/assets/assets.module.ts`, add to the `MongooseModule.forFeature` list:

```ts
      { name: AssetFolder.name, schema: AssetFolderSchema },
```

importing both from `./folders/schemas/asset-folder.schema`. `scripts/migrate.ts` boots the whole `AppModule` and calls `syncIndexes()` on every model the connection knows, so registration is the whole of what the migration needs — there is no hand-written index list there to extend.

- [ ] **Step 6: Run the tests**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- migrate`
Expected: PASS

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api`
Expected: PASS. If a test asserts an exact `AssetView` object, add `folderId: null` to its expectation — do **not** loosen it to `objectContaining`.

- [ ] **Step 7: Regenerate and commit**

```bash
npm run openapi
git add apps/api openapi.json
git commit -F - <<'MSG'
feat(assets): give an asset a folder, and record its index

folderId defaults to null, which is the project root — not a default
chosen for convenience but where every existing file already is, so
nothing migrates.

InlinedAsset deliberately does not gain it. A folder is an authoring
concept; on the delivered payload a site could branch on it, and
renaming a folder would become a breaking change for that site.

migrate.spec.ts learns both the new collection and the new asset index:
production runs autoIndex off, and that assertion is the record of what
a production database is supposed to look like.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 4: The folders service and its four rules

**Files:**
- Create: `apps/api/src/assets/folders/inputs.ts`
- Create: `apps/api/src/assets/folders/views.ts`
- Create: `apps/api/src/assets/folders/views.schema.ts`
- Create: `apps/api/src/assets/folders/asset-folders.service.ts`
- Create: `apps/api/test/folders.e2e-spec.ts`
- Modify: `apps/api/src/assets/assets.module.ts`

**Interfaces:**
- Consumes: `normaliseFolderName`, `MAX_FOLDER_DEPTH`, the messages (Task 1); `depthOf`, `ancestorsOf`, `heightOf`, `FolderNode` (Task 2); `Asset` model, `AssetFolder` model (Tasks 1, 3).
- Produces: `FolderView = { id, name, parentId, createdBy, createdAt, updatedAt }`; `folderViewSchema`, `folderListSchema`; `AssetFoldersService` with `list(ctx)`, `create(ctx, input)`, `patch(ctx, id, input)`, `remove(ctx, id)`, and `assertExists(projectId, id)` for Task 6; `CreateFolderInput`, `PatchFolderInput`; messages `COULD_NOT_CREATE_FOLDER`, `COULD_NOT_SAVE_FOLDER`, `NO_SUCH_FOLDER`, `DUPLICATE_NAME`, `TOO_DEEP`, `WOULD_CYCLE`, `NOT_EMPTY`.

`AssetContext` is the existing `{ project, actor }` exported from `assets.service.ts`; reuse it rather than defining a second.

- [ ] **Step 1: Write the failing test**

Create `apps/api/test/folders.e2e-spec.ts`:

```ts
import request from 'supertest'
import { createProject, registerAndLogin } from './helpers/factory'
import { withTestApp, type TestApp } from './setup'

describe('asset folders', () => {
  let ctx: TestApp
  let cookie: string[]
  let slug: string

  const base = () => `/api/v1/projects/${slug}/folders`
  const create = (body: unknown) =>
    request(ctx.app.getHttpServer()).post(base()).set('Cookie', cookie).send(body)
  const patch = (id: string, body: unknown) =>
    request(ctx.app.getHttpServer()).patch(`${base()}/${id}`).set('Cookie', cookie).send(body)
  const remove = (id: string) =>
    request(ctx.app.getHttpServer()).delete(`${base()}/${id}`).set('Cookie', cookie)
  const list = () => request(ctx.app.getHttpServer()).get(base()).set('Cookie', cookie)

  beforeAll(async () => {
    ctx = await withTestApp()
    const user = await registerAndLogin(ctx.app)
    cookie = user.cookie
    slug = (await createProject(ctx.app, cookie)).slug
  })

  afterAll(async () => {
    await ctx.close()
  })

  it('creates at the root and nested, and lists them flat', async () => {
    const brand = await create({ name: 'Brand' }).expect(201)
    expect(brand.body.parentId).toBeNull()

    const logos = await create({ name: 'Logos', parentId: brand.body.id }).expect(201)
    expect(logos.body.parentId).toBe(brand.body.id)

    const all = await list().expect(200)
    const ids = all.body.items.map((f: { id: string }) => f.id)
    expect(ids).toContain(brand.body.id)
    expect(ids).toContain(logos.body.id)
  })

  it('refuses a name that is only a slash away from a path', async () => {
    const refused = await create({ name: 'brand/logos' }).expect(422)
    expect(refused.body.fields.name).toBe('A folder name cannot contain a slash.')
  })

  it('refuses two folders sharing a name in one place, and allows it in two', async () => {
    const press = await create({ name: 'Press' }).expect(201)
    await create({ name: 'Press' }).expect(422)

    // The same name under a different parent is a different folder.
    await create({ name: 'Shared', parentId: press.body.id }).expect(201)
    await create({ name: 'Shared' }).expect(201)
  })

  it('renames and reparents in one write', async () => {
    const home = await create({ name: 'Home' }).expect(201)
    const child = await create({ name: 'Child', parentId: home.body.id }).expect(201)
    const other = await create({ name: 'Other' }).expect(201)

    const moved = await patch(child.body.id, {
      name: 'Renamed',
      parentId: other.body.id,
    }).expect(200)
    expect(moved.body.name).toBe('Renamed')
    expect(moved.body.parentId).toBe(other.body.id)
  })

  it('refuses a folder moved into itself or into its own descendant', async () => {
    const a = await create({ name: 'A' }).expect(201)
    const b = await create({ name: 'B', parentId: a.body.id }).expect(201)

    const intoSelf = await patch(a.body.id, { parentId: a.body.id }).expect(422)
    expect(intoSelf.body.fields.parentId).toBe('A folder cannot be moved inside itself.')
    await patch(a.body.id, { parentId: b.body.id }).expect(422)
  })

  it('refuses past the depth cap, on create and on move', async () => {
    let parentId: string | null = null
    const chain: string[] = []
    for (let level = 1; level <= 5; level++) {
      const made = await create({ name: `L${level}`, parentId }).expect(201)
      parentId = made.body.id as string
      chain.push(parentId)
    }
    const refused = await create({ name: 'L6', parentId }).expect(422)
    expect(refused.body.fields.parentId).toBe('Folders cannot nest more than 5 deep.')

    // And a move whose SUBTREE would breach it: a two-deep pair cannot go
    // under the fourth level, because its child would land at six.
    const pair = await create({ name: 'Pair' }).expect(201)
    await create({ name: 'PairChild', parentId: pair.body.id }).expect(201)
    await patch(pair.body.id, { parentId: chain[3] }).expect(422)
  })

  it('deletes an empty folder, and refuses one that is not', async () => {
    const holder = await create({ name: 'Holder' }).expect(201)
    const held = await create({ name: 'Held', parentId: holder.body.id }).expect(201)

    const refused = await remove(holder.body.id).expect(409)
    expect(refused.body.error).toBe('in_use')
    expect(refused.body.contains).toEqual({ files: 0, folders: 1 })

    await remove(held.body.id).expect(204)
    await remove(holder.body.id).expect(204)
    // The name is free again once the folder is gone.
    await create({ name: 'Holder' }).expect(201)
  })

  it('answers 404 for a folder of another project, not 403', async () => {
    const other = (await createProject(ctx.app, cookie)).slug
    const mine = await create({ name: 'Mine' }).expect(201)
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/projects/${other}/folders/${mine.body.id}`)
      .set('Cookie', cookie)
      .send({ name: 'Theirs' })
      .expect(404)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- folders.e2e`
Expected: FAIL — every route 404s; nothing is mounted yet.

- [ ] **Step 3: Write the inputs**

Create `apps/api/src/assets/folders/inputs.ts`:

```ts
import { z } from 'zod'
import { MAX_FOLDER_DEPTH } from './folder-name'

export const COULD_NOT_CREATE_FOLDER = 'Could not create the folder.'
export const COULD_NOT_SAVE_FOLDER = 'Could not save the folder.'
export const NO_SUCH_FOLDER = 'No such folder.'

export const DUPLICATE_NAME = 'A folder of that name is already here.'
export const TOO_DEEP = `Folders cannot nest more than ${MAX_FOLDER_DEPTH} deep.`
export const WOULD_CYCLE = 'A folder cannot be moved inside itself.'
export const NOT_EMPTY = 'This folder is not empty.'

/** A parent is an id, or `null` for the root; absent means the root too. */
const parentId = z.string().nullable().optional()

export const createFolderSchema = z.strictObject({
  name: z.string('Enter a name.'),
  parentId,
})
export type CreateFolderInput = z.infer<typeof createFolderSchema>

export const patchFolderSchema = z.strictObject({
  name: z.string('Enter a name.').optional(),
  parentId,
})
export type PatchFolderInput = z.infer<typeof patchFolderSchema>
```

- [ ] **Step 4: Write the views**

Create `apps/api/src/assets/folders/views.ts`:

```ts
import type { AssetFolder } from './schemas/asset-folder.schema'

export type FolderView = {
  id: string
  name: string
  /** `null` for a folder at the project root. */
  parentId: string | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

/** The row fields a view reads; structural so a lean row and a hydrated one both fit. */
export type FolderRow = Pick<
  AssetFolder,
  'name' | 'parentId' | 'createdBy' | 'createdAt' | 'updatedAt'
> & { _id: unknown }

export function toFolderView(folder: FolderRow): FolderView {
  return {
    id: String(folder._id),
    name: folder.name,
    parentId: folder.parentId === null ? null : String(folder.parentId),
    createdBy: folder.createdBy,
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
  }
}

export type FolderList = { items: FolderView[] }
```

Create `apps/api/src/assets/folders/views.schema.ts`:

```ts
import { z } from 'zod'
import { isoDateTime } from '../../openapi/wire'

export const folderViewSchema = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    /** `null` for a folder at the project root. */
    parentId: z.string().nullable(),
    createdBy: z.string(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({
    description:
      'One folder of a project’s media library. Folders organise files for authors; ' +
      'nothing about them reaches the delivery API, and moving a file between them ' +
      'cannot change what any site receives.',
  })

export const folderListSchema = z.strictObject({ items: z.array(folderViewSchema) }).meta({
  description:
    'Every folder of the project, flat, each carrying its `parentId` — the tree is ' +
    'assembled by the caller. Not paged: a project’s folders are made by hand and ' +
    'number in the dozens, and a flat list is what a picker of move targets wants.',
})
```

- [ ] **Step 5: Write the service**

Create `apps/api/src/assets/folders/asset-folders.service.ts`. Read `apps/api/src/assets/assets.service.ts` first and match its shape — the same `AssetContext`, the same `FieldValidationException` usage, the same comment voice.

The skeleton, with the shared tree read that every rule asks of:

```ts
@Injectable()
export class AssetFoldersService {
  constructor(
    @InjectModel(AssetFolder.name) private readonly folders: Model<AssetFolderDocument>,
    @InjectModel(Asset.name) private readonly assets: Model<AssetDocument>,
  ) {}

  /**
   * Every folder of the project, as the maps the tree helpers take.
   *
   * One read per call rather than one per question: a create checks a depth, a
   * move checks a depth, a height and an ancestry, and each of those is a
   * question about the whole tree. Loading it once is both fewer round trips
   * and the only way the rules see one consistent picture.
   */
  private async treeOf(projectId: Types.ObjectId) {
    const rows = await this.folders
      .find({ projectId })
      .select({ name: 1, parentId: 1 })
      .lean()
      .exec()
    const nodes: FolderNode[] = rows.map((r) => ({
      id: String(r._id),
      parentId: r.parentId === null ? null : String(r.parentId),
    }))
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const byParent = new Map<string | null, FolderNode[]>()
    for (const n of nodes) byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), n])
    return { byId, byParent }
  }

  async list(ctx: AssetContext): Promise<FolderList> {
    const rows = await this.folders.find({ projectId: ctx.project._id }).sort({ name: 1 }).exec()
    return { items: rows.map(toFolderView) }
  }
}
```

Then write the four methods to these rules. Each refusal is a `FieldValidationException` on the named field with the named message, except the delete's, which is a `ConflictException`.

**`assertExists(projectId, id): Promise<AssetFolderDocument>`** — a folder of *this project*, or `NotFoundException(NO_SUCH_FOLDER)`. A malformed id is the same 404, not a 500: guard the `ObjectId` construction. A folder of another project is also this 404 — the caller has no business learning it exists.

**`create`** — normalise the name. A raw value containing a slash refuses `name: NAME_HAS_SLASH`; anything else that normalises to nothing refuses `name: NAME_REQUIRED` (check the slash first, so the message names the rule actually hit). Resolve the parent through `assertExists` when one is given. Load the tree; if a parent is given and `depthOf(parent) >= MAX_FOLDER_DEPTH`, refuse `parentId: TOO_DEEP`. Pre-check the sibling name and refuse `name: DUPLICATE_NAME`. Create — and catch a duplicate-key error from the unique index, reporting it as the same `name: DUPLICATE_NAME`: the index is the backstop for the race between the check and the write, and the caller should get one sentence either way.

**`patch`** — load through `assertExists`. Compute the parent the folder will have *after* this call (the given one, or its current one). When `name` is given, normalise it and check siblings **under that after-parent**, not the current one — a rename and a move in one request can each pass a check the result fails. When `parentId` is given: refuse `parentId: WOULD_CYCLE` if it equals the folder's own id, or if the folder's id appears in `ancestorsOf(newParent)` — that is, if the folder being moved is an ancestor of where it is going; and refuse `parentId: TOO_DEEP` when `depthOf(newParent) + heightOf(moved) > MAX_FOLDER_DEPTH`. Assign both fields and `save()` once.

**`remove`** — load through `assertExists`. Count both in one `Promise.all`: `this.assets.countDocuments({ projectId, folderId: id })` and `this.folders.countDocuments({ projectId, parentId: id })`. If either is non-zero, throw `new ConflictException({ error: 'in_use', message: NOT_EMPTY, contains: { files, folders } })` — the envelope asset deletion already answers with, so a client learns one code for "something depends on this". Otherwise `deleteOne`.

- [ ] **Step 6: Register the service**

In `apps/api/src/assets/assets.module.ts` add `AssetFoldersService` to `providers` and to `exports` — Task 6's asset routes inject it to validate a `folderId`.

- [ ] **Step 7: Run the tests**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- folders.e2e`
Expected: still FAIL — there is no controller yet, so the routes remain 404. That is Task 5; the service is what this task delivers.

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api`
Expected: PASS (nothing regressed).

- [ ] **Step 8: Commit**

```bash
git add apps/api/src/assets apps/api/test/folders.e2e-spec.ts
git commit -F - <<'MSG'
feat(assets): add the folders service and its four rules

The tree is loaded once per call and the rules asked of it in memory: a
create checks a depth, a move checks a depth, a height and an ancestry,
and each is a question about the whole tree rather than one row.

A rename that also moves checks its siblings under the parent it will
have after the call, not the one it has now — otherwise the two halves
can each pass a check the result fails. The unique index stays as the
backstop for the race between the sibling check and the write, and its
duplicate-key error is reported as the same field message so a caller
gets one sentence either way.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 5: The folders controller

**Files:**
- Create: `apps/api/src/assets/folders/asset-folders.controller.ts`
- Modify: `apps/api/src/assets/assets.module.ts`
- Modify: wherever `assetViewSchema` is registered for the OpenAPI document

**Interfaces:**
- Consumes: `AssetFoldersService`, `folderViewSchema`, `folderListSchema`, the input schemas and messages (Task 4).
- Produces: routes `folders.list`, `folders.create`, `folders.patch`, `folders.delete`.

- [ ] **Step 1: Run the existing failing test**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- folders.e2e`
Expected: FAIL — the routes 404. Task 4 wrote this test; this task is what makes it pass.

- [ ] **Step 2: Write the controller**

Create `apps/api/src/assets/folders/asset-folders.controller.ts`, modelling it on `apps/api/src/assets/assets.controller.ts` — the same `@UseGuards(ActorGuard, ProjectRoleGuard)`, the same `contextOf(req)` helper, the same `@ApiRoute` metadata style, the same `safeParse` + `zodToFields` body parsing. **Read that file before writing this one**; it is the pattern, not this sketch:

```ts
@Controller('api/v1/projects/:project/folders')
@UseGuards(ActorGuard, ProjectRoleGuard)
@ApiResource('folders')
export class AssetFoldersController {
  constructor(private readonly folders: AssetFoldersService) {}

  @Get()
  @RequireRole('viewer')
  @RequireScope('content:read')
  async list(@Req() req: Request): Promise<FolderList>

  @Post()
  @HttpCode(201)
  @RequireRole('editor')
  @RequireScope('content:write')
  async create(@Req() req: Request, @Body() body: unknown): Promise<FolderView>

  @Patch(':id')
  @RequireRole('editor')
  @RequireScope('content:write')
  async patch(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<FolderView>

  @Delete(':id')
  @HttpCode(204)
  @RequireRole('editor')
  @RequireScope('content:write')
  async remove(@Req() req: Request, @Param('id') id: string): Promise<void>
}
```

Each `@ApiRoute` names its id (`folders.list`, `folders.create`, `folders.patch`, `folders.delete`), its auth (`[SESSION_AUTH, KEY_AUTH]`), its `params: ['project']`, its response (`view('FolderList')` / `view('FolderView')`), and its errors — `['forbidden', 'notFound', 'validation']` for the writes, plus `'inUse'` on the delete. Follow how `assets.controller.ts` spells each of those; the OpenAPI contract test refuses an operation id it did not name.

Register `folderViewSchema` and `folderListSchema` wherever `assetViewSchema` is registered, so `view('FolderView')` and `view('FolderList')` resolve. Find that registration by following `view('AssetView')` from `assets.controller.ts`.

- [ ] **Step 3: Register the controller**

Add `AssetFoldersController` to the `controllers` array in `apps/api/src/assets/assets.module.ts`.

- [ ] **Step 4: Run the tests**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- folders.e2e`
Expected: PASS, all eight cases.

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api`
Expected: PASS

- [ ] **Step 5: Regenerate and commit**

```bash
npm run openapi
git add apps/api openapi.json
git commit -F - <<'MSG'
feat(assets): mount the folder routes

Four routes beside the asset ones, behind the same guards and the same
role and scope requirements: reading needs viewer, writing needs editor
and content:write.

A non-empty delete answers 409 in_use with the counts, reusing the
envelope asset deletion already answers with rather than growing the
error vocabulary for a synonym. Nothing recurses: asset deletion is
permanent and frees quota, so a recursive folder delete would be the one
call in this API able to destroy a campaign's images in a click.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 6: The asset routes learn about folders

**Files:**
- Modify: `apps/api/src/assets/inputs.ts`
- Modify: `apps/api/src/assets/upload-reader.ts`
- Modify: `apps/api/src/assets/assets.service.ts`
- Modify: `apps/api/src/assets/assets.controller.ts`
- Modify: `apps/api/test/helpers/factory.ts`
- Modify: `apps/api/test/assets.e2e-spec.ts`

**Interfaces:**
- Consumes: `AssetFoldersService.assertExists` (Task 4); `Asset.folderId` (Task 3).
- Produces: `ListAssetsQuery.folder: string | null` (`'root'` or an id); `PatchAssetInput.folderId?: string | null`; `UploadRead` carries `folder: string | undefined`; the test factory's `UploadParts` gains `folder?: string` and its `ListAssetsQuery` gains `folder?: string`.

- [ ] **Step 1: Write the failing test**

Append to `apps/api/test/assets.e2e-spec.ts`, in a **new `describe` block with its own project**. This file shares one project across its tests and asset dedup is scoped to `(projectId, sha256)`, so re-uploading a fixture an earlier block stored answers 200 with that block's asset instead of 201 with yours:

```ts
describe('folders', () => {
  let folderSlug: string
  let brandId: string

  beforeAll(async () => {
    folderSlug = (await createProject(app, cookie)).slug
    const made = await request(app.getHttpServer())
      .post(`/api/v1/projects/${folderSlug}/folders`)
      .set('Cookie', cookie)
      .send({ name: 'Brand' })
      .expect(201)
    brandId = made.body.id as string
  })

  it('uploads into a folder, and to the root by default', async () => {
    const client = assets(app, cookie, folderSlug)
    const inFolder = await client.upload('pixel.png', { folder: brandId }).expect(201)
    expect(inFolder.body.folderId).toBe(brandId)

    const atRoot = await client.upload('wide.png').expect(201)
    expect(atRoot.body.folderId).toBeNull()
  })

  it('refuses an upload naming a folder that is not there', async () => {
    const refused = await assets(app, cookie, folderSlug)
      .upload('noise.jpg', { folder: '65f0000000000000000000aa' })
      .expect(422)
    expect(refused.body.fields.folder).toBe('No such folder.')
  })

  it('filters the listing by folder, and composes with the other filters', async () => {
    const client = assets(app, cookie, folderSlug)
    const inFolder = await client.upload('photo.jpg', { folder: brandId }).expect(201)

    const listed = await client.list({ folder: brandId }).expect(200)
    expect(listed.body.items.map((i: { id: string }) => i.id)).toContain(inFolder.body.id)

    const root = await client.list({ folder: 'root' }).expect(200)
    expect(root.body.items.map((i: { id: string }) => i.id)).not.toContain(inFolder.body.id)

    // photo.jpg is a JPEG, so a PNG filter inside the same folder excludes it.
    const narrowed = await client.list({ folder: brandId, mime: 'image/png' }).expect(200)
    expect(narrowed.body.items.map((i: { id: string }) => i.id)).not.toContain(inFolder.body.id)
  })

  it('moves a file with PATCH, and back to the root', async () => {
    const client = assets(app, cookie, folderSlug)
    const made = await client.upload('still.gif').expect(201)

    const moved = await client.patch(made.body.id, { folderId: brandId }).expect(200)
    expect(moved.body.folderId).toBe(brandId)

    const home = await client.patch(made.body.id, { folderId: null }).expect(200)
    expect(home.body.folderId).toBeNull()
  })

  it('keeps dedup’s promise: the same bytes return the existing asset, unmoved', async () => {
    const client = assets(app, cookie, folderSlug)
    const first = await client.upload('sample.pdf').expect(201)
    const again = await client.upload('sample.pdf', { folder: brandId }).expect(200)
    expect(again.body.id).toBe(first.body.id)
    expect(again.body.folderId).toBeNull()
  })
})
```

**Check every fixture before using it.** `apps/api/test/fixtures/assets/generate.mjs` is the authority: `renamed.png` is an MS-DOS executable, `unknown.bin` is unrecognisable bytes, `scripted.svg` is an unsafe SVG and `truncated.jpg` is corrupt — all four are deliberate *refusal* fixtures that answer 422, not 201.

- [ ] **Step 1b: Write the property test the spec asks for by name**

Spec §9 singles this out: *"an asset moved between folders keeps its id and its delivery URL, and a document pointing at it resolves unchanged. That is §7's claim, and a test is what keeps it true."* §7 is the reason folders are cheap — content points at an asset by id, never by path — so it is the one claim on this branch worth a test of its own rather than an argument.

Add it to `apps/api/test/assets-references.e2e-spec.ts` (or `assets-delivery.e2e-spec.ts`, whichever already has the publish-a-document-pointing-at-an-asset helper — read both and reuse rather than building a third):

```ts
it('a file moved between folders resolves unchanged for a reader', async () => {
  // Publish a document pointing at the asset, read it, move the asset into a
  // folder, read it again. The id and the URL must not have moved with it.
  const before = await deliveryRead()
  const inlined = before.body.content.hero

  const folder = await createFolder('Brand')
  await assetsClient.patch(assetId, { folderId: folder.id }).expect(200)

  const after = await deliveryRead()
  expect(after.body.content.hero.id).toBe(inlined.id)
  expect(after.body.content.hero.url).toBe(inlined.url)
  // And nothing about the folder leaked onto the delivered payload.
  expect(after.body.content.hero).not.toHaveProperty('folderId')
})
```

Use the suite's real helpers and spellings — `deliveryRead`, `createFolder` and `assetsClient` above are placeholders for whatever that file already has. If the read is cached, note that a `PATCH` to an asset raises `ASSET_CHANGED` and the delivery cache purges its referrers, so the second read should reflect the move without pinning; if it does not, that is a finding worth reporting rather than working around with `at:`.

- [ ] **Step 2: Widen the test factory**

In `apps/api/test/helpers/factory.ts`:

```ts
export type UploadParts = { alt?: string; visibility?: string; folder?: string }
```

append the part in the `upload` implementation beside `visibility`:

```ts
      if (parts.folder !== undefined) req = req.field('folder', parts.folder)
```

and add `folder?: string` to the factory's `ListAssetsQuery`. Its `list` implementation already walks `Object.entries(params)`, so it needs no other change.

- [ ] **Step 3: Run test to verify it fails**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- assets.e2e`
Expected: FAIL — `folderId` is absent from the response and the `folder` part is ignored.

- [ ] **Step 4: Read the part, parse the query, widen the patch**

In `apps/api/src/assets/upload-reader.ts`, carry `folder` exactly as `visibility` is carried: declare `let folder: string | undefined`, read it in the field handler (`if (name === 'folder') folder = value`), add it to the `UploadRead` variants that carry `alt`, and pass it on **all three** `resolve(...)` calls. A path that forgets one silently drops the caller's choice.

In `apps/api/src/assets/inputs.ts`, add to `listAssetsQuerySchema`:

```ts
  folder: z
    .string()
    .optional()
    .meta({ description: 'A folder id, or `root`. Absent returns every file in the project.' }),
```

add `folder: string | null` to `ListAssetsQuery`, `folder: parsed.data.folder ?? null` to `parseListAssetsQuery`, and add to `patchAssetSchema`:

```ts
  folderId: z.string().nullable().optional(),
```

- [ ] **Step 5: Apply it in the service**

In `apps/api/src/assets/assets.service.ts`, inject `AssetFoldersService`. The dependency is one-directional — `AssetFoldersService` does not import `AssetsService` — so there is no cycle.

- `upload(ctx, file, alt, visibility, folder)` — validate the folder **before anything is stored**, beside the `visibility` check, so every reason a multipart upload can be refused lives in one place. An unknown or malformed id is `FieldValidationException({ folder: NO_SUCH_FOLDER }, COULD_NOT_UPLOAD)`. Set `folderId` on the `create`. **Leave the dedup branch untouched**: it returns the existing asset, the bytes are the identity, and a second upload does not get to move somebody else's file.
- `patch` — `if (input.folderId !== undefined)`, validate unless `null`, then assign.
- `list` — add the clause after the `mime` one:

```ts
    // A row written before this field existed has no value and IS at the root,
    // so the root filter has to take those too — the same reasoning the public
    // visibility filter two clauses above uses.
    if (query.folder === 'root') {
      clauses.push({ $or: [{ folderId: null }, { folderId: { $exists: false } }] })
    } else if (query.folder !== null) {
      clauses.push({ folderId: await this.folderObjectId(ctx, query.folder) })
    }
```

where `folderObjectId` turns a malformed or unknown id into a `422` on `folder` rather than a 500 from `new Types.ObjectId(...)`.

- [ ] **Step 6: Document the part and pass it through**

In `apps/api/src/assets/assets.controller.ts`, add to `UPLOAD_BODY.properties`:

```ts
    folder: {
      type: 'string',
      description: 'The id of the folder to upload into. Absent uploads to the project root.',
    },
```

extend the route description to name it beside `alt` and `visibility`, and pass `read.folder` as `upload`'s fifth argument.

- [ ] **Step 7: Run the tests**

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api -- assets.e2e folders.e2e`
Expected: PASS

Run: `source ~/.nvm/nvm.sh && nvm use 26 && TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api`
Expected: PASS

- [ ] **Step 8: Regenerate and commit**

```bash
npm run openapi && npm run api:types
git add apps/api openapi.json apps/dashboard/src/api/schema.d.ts
git commit -F - <<'MSG'
feat(assets): upload into a folder, filter by one, and move between them

The folder is validated before anything is stored, beside the visibility
check, so every reason a multipart upload can be refused lives in one
place.

The root filter matches a missing field as well as an explicit null: a
row written before this field existed has no value and is at the root,
which is precisely the set that filter exists to return. Dedup is
untouched — the bytes are the identity, and a second upload does not get
to move somebody else's file.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 7: The dashboard's API double and hooks

**Files:**
- Modify: `apps/dashboard/src/api/keys.ts`
- Modify: `apps/dashboard/src/api/hooks/assets.ts`
- Create: `apps/dashboard/src/api/hooks/folders.ts`
- Modify: `apps/dashboard/test/msw/fixtures.ts`
- Modify: `apps/dashboard/test/msw/state.ts`
- Modify: `apps/dashboard/test/msw/handlers.ts`
- Create: `apps/dashboard/test/media/folders.test.tsx`

**Interfaces:**
- Consumes: the regenerated `schema.d.ts` (Task 6).
- Produces: `qk.folders(slug)`; `qk.assets(slug, filters)` filters gain `folder?: string`; `useFolders(slug)`, `useCreateFolder(slug)`, `useUpdateFolder(slug)`, `useDeleteFolder(slug)`; `AssetFilters` gains `folder`; `UploadArgs` gains `folderId?: string | null`; `PatchBody` gains `folderId`.

**The double must mirror the API, or every dashboard test built on it proves the wrong thing.** That is this task's whole job, and it is why it lands before any UI.

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/media/folders.test.tsx`. Read `apps/dashboard/test/media/asset-sheet.test.tsx` first and match this suite's conventions for rendering and for reaching `state`:

```tsx
import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { useCreateFolder, useDeleteFolder, useFolders } from '@/api/hooks/folders'
import { renderHookWithProviders } from '../render'
import { state } from '../msw/state'

describe('the folders double', () => {
  it('lists the seeded folders', async () => {
    const { result } = renderHookWithProviders(() => useFolders('acme'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.items.map((f) => f.name)).toContain('Brand')
  })

  it('refuses a duplicate name in one place', async () => {
    const { result } = renderHookWithProviders(() => useCreateFolder('acme'))
    await waitFor(() => expect(result.current).toBeDefined())
    await expect(result.current.mutateAsync({ name: 'Brand', parentId: null })).rejects.toBeDefined()
  })

  it('allows the same name under a different parent', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    const { result } = renderHookWithProviders(() => useCreateFolder('acme'))
    await waitFor(() => expect(result.current).toBeDefined())
    await expect(
      result.current.mutateAsync({ name: 'Brand', parentId: brand.id }),
    ).resolves.toBeDefined()
  })

  it('refuses deleting a folder that still holds a file', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    state.assets[0].folderId = brand.id
    const { result } = renderHookWithProviders(() => useDeleteFolder('acme'))
    await waitFor(() => expect(result.current).toBeDefined())
    await expect(result.current.mutateAsync(brand.id)).rejects.toBeDefined()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/dashboard -- folders`
Expected: FAIL — `@/api/hooks/folders` does not exist.

- [ ] **Step 3: Teach the double**

In `apps/dashboard/test/msw/fixtures.ts` add a `folderView(overrides)` factory matching `FolderView`. In `state.ts` add `folders: FolderView[]`, seeded with `Brand` at the root and `Logos` inside it, reset by `resetFixtures()` alongside the assets, and give every seeded asset `folderId: null`.

In `handlers.ts`, add the four routes beside the assets section and mirror the API's refusals — including the ones a lazy double would skip, because a double more permissive than the API is what makes later tests optimistic:

- `GET /api/v1/projects/:project/folders` → `{ items }`, sorted by name
- `POST` → 201; refuses a duplicate sibling name (422 on `name`), a slash (422 on `name`), an unknown parent (404), and a parent already at depth 5 (422 on `parentId`)
- `PATCH /:id` → 200; refuses all of those, plus a self- or descendant-move (422 on `parentId`)
- `DELETE /:id` → 204; **409 `in_use` with `contains: { files, folders }`** when it still holds anything

Extend the existing asset handlers too: the upload's `folder` part, the `PATCH` body's `folderId`, and the listing's `?folder=` including the `root` spelling.

- [ ] **Step 4: Write the hooks**

Create `apps/dashboard/src/api/hooks/folders.ts` following `hooks/assets.ts`'s shape — a `useQuery` for the list keyed by `qk.folders(slug)`, and three `useMutation`s that invalidate it on success.

Add `qk.folders` to `api/keys.ts`, and add `folder` to `qk.assets`'s filter object — without it, two folder views share a cache entry and show each other's files. Add `folder` to `AssetFilters`, `folderId` to `UploadArgs` (appended as a multipart part **only when defined**, exactly as `visibility` is, so the API's own default stays the only default), and `folderId` to `PatchBody`.

- [ ] **Step 5: Run the tests**

Run: `npm test -w apps/dashboard -- folders`
Expected: PASS

Run: `npm test -w apps/dashboard`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/dashboard
git commit -F - <<'MSG'
feat(dashboard): teach the API double and the hooks about folders

The double mirrors the API's refusals rather than only its happy path —
duplicate sibling names, a slash, an unknown parent, the depth cap, a
descendant move, and the non-empty delete with its counts. A double more
permissive than the API makes every test built on it optimistic, which
is why this lands before any UI.

qk.assets gains folder, so two folder views cannot share a cache entry
and show each other's files.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 8: Browsing — breadcrumb, folder tiles, and the Media page

**Files:**
- Create: `apps/dashboard/src/components/media/folder-tile.tsx`
- Create: `apps/dashboard/src/components/media/folder-breadcrumb.tsx`
- Create: `apps/dashboard/src/components/media/new-folder.tsx`
- Modify: `apps/dashboard/src/components/media/use-upload-queue.ts`
- Modify: `apps/dashboard/src/routes/_app/p.$project/media.tsx`
- Modify: `apps/dashboard/test/media/folders.test.tsx`

**Interfaces:**
- Consumes: the hooks and the double (Task 7).
- Produces: `FolderTile({ folder, onOpen })`, `FolderBreadcrumb({ folders, at, onNavigate })`, `NewFolder({ slug, parentId })`; `useUploadQueue`'s `Options` gains `folderId?: string | null`.

- [ ] **Step 1: Write the failing test**

Append to `apps/dashboard/test/media/folders.test.tsx`. Read `media-page.test.tsx` first and reuse its helpers — it already has `getByTestId('media-file-input')` and `fx.pngBytes`:

```tsx
describe('browsing folders', () => {
  it('shows folder tiles at the root and navigates into one', async () => {
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('button', { name: 'Brand' }))
    // Inside Brand: its child is there, and the breadcrumb offers the way back.
    expect(await screen.findByRole('button', { name: 'Logos' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All files' })).toBeInTheDocument()
  })

  it('uploads into the folder being viewed', async () => {
    const seen: (string | null)[] = []
    server.use(
      http.post('/api/v1/projects/:project/assets', async ({ request }) => {
        const form = await request.formData()
        seen.push(form.get('folder') as string | null)
        return HttpResponse.json(fx.assetView(), { status: 201 })
      }),
    )
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('button', { name: 'Brand' }))
    await userEvent.upload(
      screen.getByTestId('media-file-input'),
      new File([fx.pngBytes], 'in-folder.png', { type: 'image/png' }),
    )
    const brand = state.folders.find((f) => f.name === 'Brand')!
    await waitFor(() => expect(seen).toEqual([brand.id]))
  })

  it('creates a folder inside the folder being viewed', async () => {
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('button', { name: 'Brand' }))
    await userEvent.click(screen.getByRole('button', { name: 'New folder' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Icons')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    const brand = state.folders.find((f) => f.name === 'Brand')!
    await waitFor(() =>
      expect(state.folders.some((f) => f.name === 'Icons' && f.parentId === brand.id)).toBe(true),
    )
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/dashboard -- folders`
Expected: FAIL — no folder tiles are rendered.

- [ ] **Step 3: Build the three components**

`FolderTile` is a button shaped like `AssetTile` — reuse `TILE_FRAME` from `asset-tile.tsx` so a folder and a file read as the same card, with a folder icon from `lucide-react` (that file already imports `File`, `FileText`, `Film`, `Music` and `Type` from there) and the folder's name. Its accessible name is the folder's name, so `getByRole('button', { name: 'Brand' })` finds it.

`FolderBreadcrumb` takes the flat folder list, the current folder id and an `onNavigate`. Its first crumb is **"All files"** — the root has no row and so no name to take from data — followed by each ancestor down to the current folder, every one a button except the last. Walking up uses the same parent chain the API does, bounded by the depth cap at five.

`NewFolder` is the create control and its dialog, using the existing `Dialog` from `components/ui/dialog.tsx` and the form primitives the settings forms use. It creates in whatever folder is being viewed, which is what keeps "the current folder" a single notion on the page.

- [ ] **Step 4: Wire the Media page**

In `media.tsx`: hold `const [folderId, setFolderId] = useState<string | null>(null)`; pass `folder: folderId ?? 'root'` into `useAssets`; pass `folderId` into `useUploadQueue`; render the breadcrumb above the filter row and the folder tiles before the asset grid; and put `NewFolder` beside the upload control **inside the existing `uploadControls` block**, so it is reachable on an empty project exactly as the visibility toggle already is.

In `use-upload-queue.ts`, add `folderId` to `Options` and **capture it onto the `UploadRow` in `add()`**, sending `row.folderId` — the same capture-at-enqueue rule visibility already follows, and for the same reason: navigating to another folder mid-batch must not redirect the files still queued.

- [ ] **Step 5: Run the tests**

Run: `npm test -w apps/dashboard -- folders media-page`
Expected: PASS

Run: `npm test -w apps/dashboard`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/dashboard
git commit -F - <<'MSG'
feat(dashboard): browse folders on the Media page

A folder is drawn as the same card a file is, so the grid reads as one
thing. The breadcrumb's first crumb is "All files" rather than a folder
name, because the root is the absence of a folder and has no row to take
a name from.

The upload's folder is captured onto the row when it is queued, not read
when it is sent: navigating to another folder mid-batch must not
redirect the files still waiting.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 9: Moving a file, the picker, and the refusal a person reads

**Files:**
- Create: `apps/dashboard/src/components/media/folder-select.tsx`
- Modify: `apps/dashboard/src/components/media/asset-details-form.tsx`
- Modify: `apps/dashboard/src/components/media/asset-picker.tsx`
- Modify: `apps/dashboard/src/components/media/folder-tile.tsx`
- Modify: `apps/dashboard/test/media/folders.test.tsx`
- Modify: `apps/dashboard/test/media/asset-sheet.test.tsx`

**Interfaces:**
- Consumes: everything from Tasks 7 and 8.
- Produces: `FolderSelect({ folders, value, onChange, id })`.

- [ ] **Step 1: Write the failing test**

Append to `asset-sheet.test.tsx`, **scoped with `within(sheet)`** — the page now carries several controls and an unscoped query silently matches the wrong one:

```tsx
it('moves a file to another folder from the sheet', async () => {
  const sheet = await openSheet()
  const brand = state.folders.find((f) => f.name === 'Brand')!
  await userEvent.selectOptions(within(sheet).getByLabelText('Folder'), brand.id)
  await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(state.assets[0].folderId).toBe(brand.id))
})
```

and to `folders.test.tsx`:

```tsx
it('says what is inside when a folder will not delete', async () => {
  const brand = state.folders.find((f) => f.name === 'Brand')!
  state.assets[0].folderId = brand.id
  await renderRoute('/p/acme/media')
  await userEvent.click(await screen.findByRole('button', { name: 'Delete Brand' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/1 file/)
})
```

Adjust the delete affordance's accessible name to whatever you build; the requirement is that the refusal's **counts** reach the screen rather than a generic error.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -w apps/dashboard -- folders asset-sheet`
Expected: FAIL — no Folder control on the sheet, no delete affordance on a folder tile.

- [ ] **Step 3: Build `FolderSelect` and put it on the sheet**

`FolderSelect` is a `NativeSelect` over the flat folder list, each option labelled with its path (`Brand / Logos`) built from the parent chain, plus a first option for the root labelled "All files". A select rather than a tree widget: moving a file is a rare, deliberate act, and a select is reachable by keyboard and by screen reader without a custom widget's worth of ARIA.

Add it to `asset-details-form.tsx` beside the visibility control — in the form's schema, its default values, the mutation body and the `onSuccess` reset — following exactly what `visibility` does there, **including resetting from the server's response** rather than the values sent.

- [ ] **Step 4: Give the picker the same browsing**

In `asset-picker.tsx`, add the breadcrumb and folder tiles above the options, hold the picker's own current folder, and pass it to both the picker's `useAssets` and its `useUploadQueue`. The picker already has its own upload panel and its own visibility state; folder follows the same pattern. Pass an explicit `id` to anything that takes one — there are now several instances of these controls on one screen.

- [ ] **Step 5: Show the refusal**

Give a folder tile a delete affordance and render the API's `contains` counts when the 409 comes back — "This folder is not empty. It holds 1 file and 2 folders. Empty it first." — rather than the generic error banner. The counts are already in the envelope; "empty it first" is only actionable if you know what is in there.

- [ ] **Step 6: Run everything**

Run: `npm test -w apps/dashboard`
Expected: PASS

Run: `npm run lint && npm run build`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add apps/dashboard
git commit -F - <<'MSG'
feat(dashboard): move a file between folders, and browse them in the picker

The move control is a select over the flat list with each option showing
its path, not a tree widget: moving a file is a rare deliberate act, and
a select is reachable by keyboard and by screen reader without a custom
widget's worth of ARIA.

A refused delete shows what is inside rather than a generic error. The
counts are already in the envelope, and "empty it first" is only
actionable if you know what is in there.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

### Task 10: The README, and the promise folders do not make

**Files:**
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-09-12-quillet-file-storage-design.md`

- [ ] **Step 1: Mark what is superseded**

The slice-3 design lists "folders or tags for assets" among what it defers. Annotate that clause the way the private-assets branch annotated its §10 — a short blockquote naming this design and its date, **preserving the original reasoning rather than deleting it**, since that reasoning is what led here. Read the surrounding prose and match its register.

The README's "Not in this slice" line currently reads folders, tags and video transcoding. Narrow it to tags and video.

- [ ] **Step 2: Document folders where a reader looks for them**

Add a short section to the README's "Files and images", covering: folders organise a project's files for authors; a file lives in exactly one folder or at the root; folders nest up to five deep; a folder that still holds anything will not delete, and says what is in it.

**And one sentence that earns its place:** moving a file between folders, or restructuring the tree, cannot change anything a website receives — content points at a file by id, never by path. That is *why* folders are an authoring concept, and it is the question a reader will otherwise ask.

Do not claim folders appear in the delivery API. They do not, deliberately.

- [ ] **Step 3: Verify**

Run: `npm run lint`
Expected: PASS (`prettier --check` covers markdown).

- [ ] **Step 4: Commit**

```bash
git add README.md docs
git commit -F - <<'MSG'
docs(assets): document folders, and narrow what is still deferred

Slice 3 deferred folders and tags together; folders have landed, so the
deferral is narrowed rather than left to contradict the feature.

The README says plainly that moving a file cannot change what a site
receives, because content points at a file by id and never by path. That
is the reason folders stay an authoring concept, and it is the question
a reader will otherwise ask.

Co-Authored-By: <model> <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01F6UUcdcV8jmQQdEV415KfG
MSG
```

---

## Final verification

Run from the repo root, on a tree with no other agent working in it:

- [ ] `docker compose up -d` — Mongo, Redis, MinIO
- [ ] `npm run lint`
- [ ] `TEST_REDIS_URL=redis://localhost:6392 npm test -w apps/api`
- [ ] `npm test -w apps/dashboard`
- [ ] `npm run build`
- [ ] `npm run openapi && git diff --exit-code openapi.json`
- [ ] `npm run api:types && git diff --exit-code apps/dashboard/src/api/schema.d.ts`

Then walk the spec's §11 by hand:

- [ ] A project with no folders shows its Media page unchanged — every file at the root, no breadcrumb
- [ ] Create `Brand`, then `Logos` inside it; upload while viewing `Logos`; the file is there and not at the root
- [ ] Rename `Brand` while it holds files; the files are untouched
- [ ] Move `Logos` under a second root folder; the breadcrumb follows; moving `Brand` into `Logos` is refused
- [ ] A fifth-level folder accepts files; a sixth level is refused
- [ ] Deleting `Logos` while it holds a file is refused, naming one file; moving the file out and deleting again succeeds
- [ ] A document pointing at the moved file resolves to the same id and the same URL as before the move
- [ ] `?folder=root` returns exactly the files at the root, including ones uploaded before this branch existed
