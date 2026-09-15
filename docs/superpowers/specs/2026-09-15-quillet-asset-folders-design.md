# Quillet — Asset folders

Status: drafted 2026-09-15 from the recommended options, every one of which is taken below as decided; the user asked for recommended options to be taken during development. Extends `2026-09-12-quillet-file-storage-design.md` (slice 3) and `2026-09-14-quillet-private-assets-design.md`; where this document is silent, those apply.

The request is one line — *"Files should be grouped in folders. That will help to organise file content"* — and slice 3 named this as deferred: *"folders or tags for assets (search by name and filter by type are enough for a first Media page)"*. A Media page has since grown a type filter, a visibility filter and a name search, and all three are ways of finding a file you already know about. None of them is a way of **putting a file somewhere**, which is what an author wants once a project holds more than a screenful.

## 1. What this adds

A project gains a tree of folders. Every asset sits in exactly one of them, or at the project root. Folders are created, renamed, moved and deleted through the management API and the dashboard; the Media page and the asset picker browse them.

**Folders are an authoring concept and nothing else.** The delivery API does not change, no published wire contract changes, and `InlinedAsset` gains no field. That is a decision rather than an omission, and §7 says why it is safe to make.

Out of scope: tags; per-folder settings or permissions; folder ordering; bulk multi-select move; and any delivery surface for listing a folder's contents.

## 2. Vocabulary

- **Folder** — a row in a new `asset_folders` collection, project-scoped, with a name and a parent. Not derived from anything; it exists because somebody made it.
- **Root** — the absence of a folder, spelled `null`. Not a row. Every asset uploaded before this design is at the root and stays there.
- **Depth** — a root-level folder is depth 1. The cap is 5.
- **Empty** — a folder holding no assets and no child folders. Only an empty folder can be deleted.

## 3. Data model

### 3.1 `asset_folders`

```ts
@Schema({ collection: 'asset_folders', timestamps: true })
export class AssetFolder {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  /** The display name, normalised (§4.3). Unique among its siblings, not project-wide. */
  @Prop({ required: true })
  name!: string

  /**
   * The folder this one sits in, or `null` for the project root.
   *
   * An adjacency list rather than a materialised path, because every operation
   * this design has is either local (list one folder's contents) or bounded by
   * the depth cap (walk to the root for a breadcrumb, check a move for a
   * cycle). A path string would buy cheap subtree queries that nothing here
   * asks for — §5.4 refuses a non-empty delete rather than recursing — and
   * would cost a rewrite of every descendant on a rename, which is the one
   * operation this shape makes free.
   */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  parentId!: Types.ObjectId | null

  /** `user:<userId>` or `key:<keyId>`, as `Asset.createdBy`. */
  @Prop({ required: true })
  createdBy!: string

  createdAt!: Date
  updatedAt!: Date
}

// Two folders may not share a name in one place. The root is `parentId: null`,
// and Mongo treats nulls as equal for a unique index, so the root is covered.
// One index, and it serves every read this collection has as well.
AssetFolderSchema.index({ projectId: 1, parentId: 1, name: 1 }, { unique: true })
```

**One index, not two.** An earlier draft of this section also prescribed a
plain `{projectId: 1, parentId: 1}` for "the listing, and the emptiness check a
delete performs". It is a strict prefix of the unique index above, in the same
ascending order, so it serves neither: the delete's `countDocuments({projectId,
parentId})` and `treeOf`'s `find({projectId})` both use the unique index, and
the listing's `sort({name: 1})` is a blocking sort under either — an equality on
`projectId` alone cannot reach the third key past an unconstrained `parentId`.
That left an index every folder write had to maintain for no read, which is the
objection `apps/api/test/migrate.spec.ts` already raises to a sixth index on
`assets`. The spec is the authority on this branch, so the prescription is
withdrawn here rather than quietly disagreed with in the code.

### 3.1.1 Why `AssetFolder` and not `Folder`

**"Folder" already means something else here.** `documents/folders.service.ts` exports a `FoldersService` about folders that are *derived* — a document at `marketing/landing/hero` is in folder `marketing/landing` because its key says so, with settings living in a reserved `_index` document. Those folders are not rows and never were.

A second `FoldersService` would be an outright class-name collision, and a second unqualified "folder" in the vocabulary would be worse: every future reader of a function called `folderOf` would have to work out which kind. So the model is `AssetFolder`, the collection `asset_folders`, the service `AssetFoldersService`, and the whole thing lives under `apps/api/src/assets/folders/` — owned by assets, named so it cannot be mistaken for the document tree.

The wire contract keeps the shorter word: the route is `/folders` under the project's asset surface and the view is `FolderView`, because from a caller's position inside `…/projects/:project/` there is no ambiguity to resolve.

### 3.2 The one field on `assets`

```ts
  /**
   * The folder this asset sits in, or `null` for the project root.
   *
   * Mutable like `name`, `alt` and `visibility`, and like them not versioned.
   * Moving a file cannot break anything (§7), so this is the cheapest kind of
   * mutable field: nothing downstream reads it.
   */
  @Prop({ type: SchemaTypes.ObjectId, default: null })
  folderId!: Types.ObjectId | null
```

and one index, mirroring the three the listing already carries:

```ts
AssetSchema.index({ projectId: 1, folderId: 1, createdAt: 1, _id: 1 })
```

### 3.3 Why nothing migrates

Every existing asset has no `folderId`, which reads as `null`, which is the root. That is not a default chosen for convenience — it is where those files already are. A project that upgrades sees its Media page exactly as it left it, with an empty folder tree above it.

The same is true of the unique index: it is created on an empty collection.

## 4. The tree's rules

Four, and each is enforced in the service rather than left to the database, so the answer is a sentence a person reads rather than a duplicate-key error.

### 4.1 Depth is capped at 5

A root-level folder is depth 1. Creating a child of a depth-5 folder is refused, and so is moving a subtree whose own height would push any of its descendants past 5.

The cap exists for the reason this codebase bounds its other recursions — `MAX_REF_DEPTH` is 5, a publish follows `REFERRER_HOPS` of 2 and no further, and the variant lock has a wait budget. An unbounded tree makes every breadcrumb, move and emptiness check unbounded with it. Five is deeper than a media library needs and shallow enough that walking to the root is never worth optimising.

### 4.2 A folder may not contain itself

Moving a folder into its own descendant is refused. The check walks up from the proposed parent looking for the folder being moved; the depth cap bounds that walk to five reads, so it needs no cycle-detection machinery beyond a loop.

This is the one rule whose absence would be silent: a cycle detached from the root makes its whole subtree unreachable from the listing without deleting anything, so the files appear to vanish while still counting against the project's quota.

### 4.3 Names

Normalised as asset names are — NFC, trimmed, internal whitespace collapsed to single spaces, control characters removed — with two additions:

- **A slash is refused**, rather than stripped. A slash in a folder name would read as a path, and this model has no paths; accepting `brand/logos` as a single folder's name would produce a tree that lies about its own shape in every breadcrumb.
- **A name that normalises to nothing is refused**, with "Enter a name." — the same sentence and the same reasoning as `PATCH /assets/:id` already uses.

Maximum length is `MAX_NAME_LENGTH`, shared with assets rather than a second constant.

### 4.4 Siblings are unique

Two folders may not share a name under one parent. Enforced by the unique index and pre-checked by the service so the caller gets `422` with a field message rather than a `409` from Mongo; the index is the backstop for the race, caught and reported as the same field message.

Uniqueness is per-parent, not per-project: `brand/logos` and `press/logos` are two different folders both sensibly called "logos".

## 5. Management API

All four folder routes sit under `api/v1/projects/:project/folders`, behind `ActorGuard` and `ProjectRoleGuard`, with the same role and scope requirements as the asset routes they sit beside: reading needs `viewer`, writing needs `editor` and `content:write`.

### 5.1 `GET /folders`

Every folder of the project, **flat**, each carrying its `parentId`. Not a nested tree.

The dashboard assembles the tree client-side. A project's folder count is bounded by what a person will make — a few dozen — so paging it would be machinery for nothing, and a flat list is what a `<select>` of move targets wants anyway. Sorted by name within each parent, so the dashboard need not sort.

### 5.2 `POST /folders`

`{ name, parentId }`. `parentId` absent or `null` creates at the root. Refuses: an unknown `parentId` (404), a duplicate sibling name (422), a name that normalises to nothing (422), and a parent already at depth 5 (422).

Answers `201` with the `FolderView`.

### 5.3 `PATCH /folders/:id`

`{ name?, parentId? }` — rename, reparent, or both, in one write. Refuses everything `POST` refuses, plus moving a folder into itself or into one of its own descendants (422).

**Renaming is one write regardless of contents**, which is the property §3.1 chose the adjacency list for. A folder holding five thousand files renames as fast as an empty one.

### 5.4 `DELETE /folders/:id`

Deletes an **empty** folder. A folder holding assets or child folders is refused with `409 in_use`, carrying the counts:

```json
{ "error": "in_use", "message": "This folder is not empty.", "contains": { "files": 12, "folders": 2 } }
```

`in_use` rather than a new code: the envelope already means "something depends on this, so it cannot be deleted", which is exactly the case, and asset deletion already answers it. Growing the error vocabulary for a synonym would make two codes a client has to learn for one situation.

**Nothing recurses.** Emptying a folder is a deliberate act the caller performs, file by file or by moving them elsewhere. Asset deletion is permanent and frees quota, so a recursive folder delete would be the one action in this API able to destroy a campaign's images with a single click and no undo. The refusal names what is inside, so the caller knows what they are being asked to deal with.

### 5.5 The asset routes

Three additions, each mirroring a shape that is already there:

- **`GET /assets?folder=`** — an id, or `root`. Absent means every asset in the project, which is what the listing does today and what a project with no folders should keep doing. It composes with `q`, `mime` and `visibility` as one more clause in the same `$and` (§6).
- **`POST /assets`** — an optional `folder` multipart part beside `alt` and `visibility`, carrying an id. Absent is the root. An unknown id is `422`, with the same field-message shape the other parts use.
- **`PATCH /assets/:id`** — `folderId`, nullable. `null` moves the asset to the root.

Dedup is untouched and keeps the promise it already makes: uploading bytes the project already holds returns the existing asset unchanged, whatever folder the new upload named. The bytes are the identity; a second upload does not get to move somebody else's file.

## 6. Filters compose

`folder` joins the listing's existing `$and` as one more clause, exactly as `visibility` did. Searching inside a folder searches **that folder**.

The alternative — a search that always spans the project and shows each result's path — is defensible and is what some media libraries do. It is not taken here because every other control on that page filters what is in front of you, and one control that silently means something else is the kind of inconsistency people learn by being surprised. If project-wide search turns out to be wanted, it is a later addition with its own affordance, not a reinterpretation of this one.

The `public` half of the visibility filter keeps its `$exists: false` arm, because `visibility: 'public'` is a real value and a row written before that field existed genuinely does not match it. `folder=root` is **not** spelled the same way. A first draft of this section prescribed `{ $or: [{ folderId: null }, { folderId: { $exists: false } }] }` for the same stated reason, and null is the one case where the `$exists` arm is not needed: in MongoDB an equality to `null` already matches a missing field as well as a stored one, so the two forms select identical documents — verified against a real mongod, including a row written before the field existed. The plain `{ folderId: null }` is what the code uses and what this spec prescribes, because it can serve as the second prefix key of `{projectId, folderId, createdAt, _id}` for the sorted scan and an `$or` cannot.

## 7. What folders deliberately do not touch

Worth stating plainly, because it is the reason this design is small.

**Content points at an asset by `{"$asset": id}`, never by path.** Moving a file between folders, renaming a folder, restructuring the whole tree — none of it can break a reference, invalidate a delivery cache entry, or change a single byte any consuming site receives. `documents.assets[]` holds ids and is untouched. The delivery resolver is untouched. `InlinedAsset` is untouched.

That is what makes "authors only" a sound boundary rather than a shortcut. If a folder path rode along on the delivered payload, a site could branch on it, and renaming a folder would become a breaking change for that site — turning an organising device into a published contract. Nothing here forecloses adding it later; it simply is not added now.

**Quota and usage are untouched.** A folder holds no bytes. `projects.assetBytes` counts the project, as it does today.

## 8. Dashboard

- **Media page.** A breadcrumb above the grid, folder tiles before the file tiles, and a "New folder" control beside the upload. The upload lands in whatever folder is being viewed — which means the existing upload controls need the current folder, not a new choice. Navigating into a folder re-runs the listing with `?folder=`.
- **Asset sheet.** A folder picker, so one file can be moved. A `<select>` of the flat folder list with its paths rendered, not a tree widget: moving a file is a rare, deliberate act, and a select is reachable by keyboard and by screen reader without a custom widget's worth of ARIA.

> **Amended 2026-09-15** by
> `2026-09-15-quillet-media-file-structure-design.md`. This still holds for the
> asset sheet, which keeps its `<select>` unchanged. What that design adds is a
> tree in the two dialogs whose whole job is choosing a folder — the upload
> dialog and Move to… — where the flattened paths are the thing being read
> rather than a detail beside other work.

- **Asset picker.** The same breadcrumb and folder tiles, so choosing an image from the editor can browse rather than scroll. The picker's own upload lands in the folder being browsed, matching the Media page.
- **Empty states.** An empty folder gets its own: "Nothing in this folder" with the upload offered, distinct from the project-wide "No files yet" that already exists. A project with no folders shows no breadcrumb and no folder row at all — the page looks exactly as it does today until somebody makes a folder.
- **Deleting a folder** shows what is inside when the API refuses, rather than a bare error: the counts the envelope carries, and a sentence saying to empty it first.

## 8.1 Indexes must be migrated, not assumed

Production runs with `autoIndex` off: indexes come from `npm run migrate`, which boots the whole `AppModule` and calls `syncIndexes()` on **every model the connection knows**. Registering `AssetFolder` through `MongooseModule.forFeature` is therefore all the migration needs — there is no hand-written index list to extend in `scripts/migrate.ts`.

What does need extending is `apps/api/test/migrate.spec.ts`, which asserts the exact index set per collection and, for `assets`, asserts there are **no unexpected ones**. Both the new `asset_folders` entry and the new `(projectId, folderId, createdAt, _id)` index on `assets` go in its `EXPECTED` map, and the unique sibling-name index goes in its `UNIQUE` list. Without that the suite fails; more importantly, the assertion is the record of what a production database is supposed to look like.

## 9. Testing

**Unit.** Name normalisation, including the refused slash and the empty-after-normalisation case. The depth calculation. The cycle check, including the self-move case and a move that would push a descendant past the cap.

**API e2e** (`folders.e2e-spec.ts`, new). Create at root and nested; duplicate sibling name refused; same name under two different parents accepted; rename; move; move into own descendant refused; depth cap refused on create and on move; delete empty; delete non-empty refused with the counts; delete then recreate the same name. Plus, in the assets suite: `?folder=` filtering and composing with `q`/`mime`/`visibility`, upload into a folder, `PATCH` to move and to root, and dedup returning the existing asset unmoved.

**Dashboard.** Navigating in and out via the breadcrumb, creating a folder, uploading into the current folder, moving a file from the sheet, the non-empty delete refusal rendering its counts, and the picker's navigation.

**One property worth a test of its own:** an asset moved between folders keeps its id and its delivery URL, and a document pointing at it resolves unchanged. That is §7's claim, and a test is what keeps it true.

## 10. Not in this design

- **Tags.** A file has one home here. Tags are a different shape — many labels per file — and answer "find everything about X" rather than "put this somewhere".
- **Per-folder settings or permissions.** Documents have `_index` for this; assets have no equivalent need yet, and inventing one before a second use exists is how a settings system grows fields nobody reads.
- **Folder ordering.** Alphabetical. A manual order needs a rank field, a reorder API and a drag affordance, and nothing has asked for it.
- **Bulk multi-select move.** One file at a time from the sheet first. The shape of the need — whole folders? filtered selections? — is not yet known, and a multi-select is easier to add than to change.
- **A delivery surface for folders.** §7.
- **Recursive delete.** §5.4.

## 11. Verification

1. A project that upgrades shows its Media page unchanged: every existing file at the root, no breadcrumb, an empty folder tree.
2. Create `brand`, then `brand/logos`; upload a file while viewing `logos`; it appears there and not at the root.
3. Rename `brand` while it holds files; the files are untouched and one write is issued.
4. Move `logos` under a second root folder; the breadcrumb follows; moving `brand` into `logos` is refused.
5. A fifth-level folder accepts files; creating a sixth level is refused.
6. Deleting `logos` while it holds a file is refused, naming one file; moving the file out and deleting again succeeds.
7. A document pointing at the moved file resolves to the same id and the same URL as before the move.
8. `?folder=root` returns exactly the files at the root, including ones uploaded before this design existed.
