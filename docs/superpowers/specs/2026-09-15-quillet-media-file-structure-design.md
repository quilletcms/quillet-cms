# Media file structure: drag to file, upload through a dialog

**Status:** approved design
**Supersedes, in part:** `2026-09-15-quillet-asset-folders-design.md` §8 (see §11)
**Surface:** dashboard only. No API change, no new endpoint, no migration.

---

## 1. What this changes and why

Asset folders shipped with folders you can make, enter and delete, and one way
to file something: open a file's sheet and pick a folder from a `<select>`.
Three things follow from that which this design fixes.

**Filing is invisible.** Nothing on the Media page says a file can move. The
one control that moves it is two clicks deep inside a sheet somebody opens for
other reasons. A library you cannot rearrange by looking at it is a library
people stop arranging.

**Folders cannot be rearranged at all.** `useUpdateFolder` has existed since
the folders branch with zero callers. Rename and re-parent are both plumbed to
the API and unreachable from any screen. The API enforces cycle, depth-cap and
sibling-name rules that no UI has ever been able to trip.

**Upload has no settings.** Today a file's privacy is chosen by a toggle
*beside* the Upload button, before the file picker opens, and applies to the
whole batch; the destination folder is wherever the page happens to be
standing; alt text cannot be set at all until after the file exists. The
`alt` field is already in `UploadArgs` and on the wire, and nothing has ever
sent it.

So: drag becomes the fast path for filing, a dialog becomes the place upload
settings live, and the dialog shows the project's folders as a tree rather
than a flat list of slash-joined paths.

---

## 1a. Amendment, 2026-09-15 — uploads start in the dialog, nowhere else

Everything below about **where an upload begins** was superseded the day it
shipped. As built, three gestures opened the dialog: the Upload button, a drop
anywhere on the page, and a drop onto a folder tile or a breadcrumb crumb.
That last pair is what made the trouble — a listing that accepts a dropped
file starts an upload whenever a drag goes slightly wrong, and the page-level
zone made the whole screen that hazard.

What is true now:

- The Upload button opens the dialog **empty and immediately**. There is no OS
  file chooser in front of it, and neither the Media page nor the asset picker
  has a file input of its own.
- Files are added **inside** the dialog: dropped onto it, or chosen with its
  Add files button. It has an empty state saying so.
- **No surface outside the dialog takes a dropped file.** Not the page
  background, not a folder tile, not a crumb. `DropZone` has exactly one
  consumer, the dialog's own body.

What is unchanged: everything about *moving* things already in the library.
Dragging an asset onto a folder, a folder onto a folder, or either onto a
crumb all work as §6 and §7 describe. `use-drag-move.ts`, `use-move-into.ts`,
`folder-rules.ts` and `MoveAlert` are untouched.

Read §3.1, §4, §6.4 and §9 with that in mind: their reasoning about the
dialog's contents, the refusals and the move rules all stands; only the list
of gestures that *open* it has shrunk to one.

---

## 1b. Amendment, 2026-09-15 — folders live in the sidebar

§6 and §9 describe folders as **tiles above the file grid**, one level at a
time. They are now a tree in the shell's sidebar, mounted through
`SidebarSlot` — the same portal the Content route puts its document tree
through — and the content area holds only files.

What follows from that:

- **The folder tiles are gone from the Media page.** Everything they carried
  moved to the sidebar row: the `⋯` menu, and **New folder**, which now sits
  at the head of the tree beside the folders it makes.
- **Sidebar rows are the drop targets** that tiles used to be, and they are
  strictly better at it: a file can be filed into *any* folder without
  navigating to its parent first, which a one-level row of tiles could never
  offer. Rows are drag sources too, so a folder is re-parented by dragging it.
- **The breadcrumb stays**, path and drop targets both. The sidebar says where
  you are in the structure; the crumb says it above the content.
- **The root row is called "All files"**, not `ROOT_LABEL`'s "No folder".
  Same row, two honest claims: in the dialogs it means *this file is in no
  folder*, here it means *show me everything*. `useFolderTree` takes a
  `rootLabel` for exactly this.
- **`aria-current="page"`, not `aria-selected`.** The sidebar says where you
  are; the picker says what you chose.
- **The asset picker is unchanged** — it is a dialog with no sidebar, so it
  still navigates by tiles. `FolderTile` survives for it, minus the drag
  source, the move target and `manageable`, which the picker never used.

The keyboard contract in §5.3 is unchanged and is now shared: it lives in
`use-tree-roving.ts`, which both the picker and the sidebar call. Only the
answer to Enter differs — the picker chooses, the sidebar navigates.

---

## 2. Decisions taken before this document

These were settled in brainstorming and are not reopened here.

| Question | Decision |
|---|---|
| Dropping OS files on the page | ~~Opens the upload dialog with those files loaded.~~ **Superseded (§1a): the page takes no dropped file at all.** |
| Dropping OS files on a folder tile | ~~Same, with that folder pre-selected.~~ **Superseded (§1a): a folder tile takes no dropped file.** |
| Drag scope | Files **and** folders. An asset onto a folder files it; a folder onto a folder re-parents it. |
| Dialog settings | One destination folder and one visibility for the whole batch; alt text per file; a preview per file. |
| Tree placement | Upload dialog and the "Move to…" dialog. The asset sheet keeps its flat `<select>`. |
| Keyboard path for moving a folder | A **Move to…** item on the folder tile's menu, opening the same tree. Drag is the shortcut, not the only way. |
| Picker | The asset picker's Upload button opens the same upload dialog, nested on top of the picker. |
| Progress | Confirming closes the dialog; the existing `UploadPanel` shows progress, exactly as today. |

---

## 3. Architecture

### 3.1 The upload path, before and after

**Before.** Three entry points — the Upload button, the hidden file input, and
a drop anywhere on the page — all call `queue.add(files)` directly. The queue
runs pre-flight checks, captures the page's current visibility and folder onto
each row, and starts sending immediately.

**After.** The same three entry points all call `openUpload(files, folderId)`,
which puts the files into dialog state. Nothing is sent. The dialog is the
only caller of `queue.add`, and it calls it once, on confirm, with everything
already decided per file.

```
Upload button ─┐
OS file drop  ─┼─→ pending files ─→ UploadDialog ─→ queue.add(items) ─→ UploadPanel
drop on tile  ─┘                    (settings,          │
                                     preview,           └─ dialog closes
                                     per-file alt)
```

The queue stops being a gate and becomes a sender. This is a deliberate
simplification: with the dialog in front of it, a file that reaches the queue
has already been checked, so keeping a second copy of the checks inside the
queue would be a branch nothing can ever take.

### 3.2 Where pre-flight checks go

`fieldRefusal`, `overCapMessage`, `rowName` and the `matches` helper move out
of `use-upload-queue.ts` into a new pure module, `upload-checks.ts`, which
exports one entry point:

```ts
export interface CheckOptions {
  /** The deployment's cap, from `useAssetMaxBytes`. */
  cap?: number
  /** The field's own type list, where a field opened the dialog. */
  accept?: string[]
  /** The field's own size bound, which is never the deployment's cap. */
  maxBytes?: number
  /** Which widget is asking, for the sentence when a type is refused with no `accept`. */
  widget?: FileWidget
}

/** Why this file cannot be uploaded, in the API's own words — or `null`. */
export function refuseUpload(file: File, name: string, options: CheckOptions): string | null
```

`refuseUpload` keeps the existing precedence exactly: the deployment cap
first (it is true of the whole project, so a file over it is over it whichever
field asked), then the field's `accept`/`widget`, then the field's `maxBytes`.
Every sentence it returns is one that already exists today, character for
character. The tests that assert those sentences move with the code.

`use-upload-queue.ts` loses `accept`, `maxBytes`, `widget` and
`useAssetMaxBytes` entirely. `upload-dialog.tsx` gains all four.

### 3.3 New and changed files

**New**

| File | Responsibility |
|---|---|
| `media/upload-checks.ts` | The pure pre-flight refusals, moved out of the queue. |
| `media/upload-dialog.tsx` | The dialog: destination, visibility, per-file rows, confirm. |
| `media/upload-row.tsx` | One file's row inside the dialog: preview, name, size, alt, remove. |
| `media/folder-tree.tsx` | The Finder-style `role="tree"` folder picker. |
| `media/use-folder-tree.ts` | Flat `FolderView[]` → the tree's rows, plus expansion state. |
| `media/use-file-preview.ts` | An object URL for an image `File`, revoked on unmount. |
| `media/use-drag-move.ts` | The one drag-and-drop contract both tile kinds and the breadcrumb use. |
| `media/move-folder-dialog.tsx` | "Move to…" — `FolderTree` with the moved folder's own subtree disabled. |
| `media/rename-folder-dialog.tsx` | "Rename" — the first UI caller of `useUpdateFolder`. |
| `media/folder-actions.tsx` | The folder tile's `⋯` menu: Rename, Move to…, Delete. |
| `media/move-alert.tsx` | The `role="alert"` line that reports a refused move. |

**Changed**

| File | Change |
|---|---|
| `media/use-upload-queue.ts` | `add(items)` instead of `add(files)`; `alt` on the row and on the wire; pre-flight and its options removed. |
| `media/drop-zone.tsx` | `onFiles` now hands files to a caller that opens a dialog. Overlay copy changes. Ignores internal drags. |
| `media/folder-tile.tsx` | Draggable; a drop target; `⋯` menu replaces the bare Delete button. |
| `media/asset-tile.tsx` | Draggable. `TypeGlyph` extracted out of `AssetThumb` for the dialog's non-image rows. |
| `media/folder-breadcrumb.tsx` | Each crumb is a drop target, so things can move *up* by drag. |
| `routes/_app/p.$project/media.tsx` | Holds the dialog's pending state; visibility toggle moves into the dialog; renders `MoveAlert`. |
| `media/asset-picker.tsx` | Same dialog, nested; same pending state; its own visibility toggle moves into the dialog. |

**Unchanged, deliberately:** `folder-select.tsx`, `asset-details-form.tsx`,
`asset-sheet.tsx`, `new-folder.tsx`, `asset-grid.tsx`, `asset-table.tsx`, and
every file under `apps/api/`.

---

## 4. The upload dialog

### 4.1 Shape

```
┌─ Upload files ──────────────────────────────────────────┐
│ Choose where these files go and how they are served.    │
│                                                          │
│ Destination                     Visibility               │
│ ┌──────────────────────────┐    ( ) Public  ( ) Private  │
│ │ ▸ No folder              │                             │
│ │ ▾ Brand                  │                             │
│ │     Logos                │                             │
│ │   ▸ Icons                │                             │
│ │ ▸ Screenshots            │                             │
│ └──────────────────────────┘                             │
│                                                          │
│ 3 files                                  [ Add files ]   │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ [img] hero.png        1.2 MB                         │ │
│ │       Alt text  [ A wide shot of the lobby        ]  │ │
│ │                                            [Remove] │ │
│ ├──────────────────────────────────────────────────────┤ │
│ │ [PDF] terms.pdf       84 KB                          │ │
│ │       Alt text  [                                 ]  │ │
│ │                                            [Remove] │ │
│ ├──────────────────────────────────────────────────────┤ │
│ │ [img] huge.png        too big                        │ │
│ │       Files may be at most 25 MB.        [Remove]   │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│                       [ Cancel ]  [ Upload 2 files ]     │
└──────────────────────────────────────────────────────────┘
```

### 4.2 Props

```ts
interface UploadDialogProps {
  slug: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The files the dialog opened with. Replaced, not merged, each time it opens. */
  files: File[]
  /** Where the dialog starts pointing — the open folder, or the tile that was dropped on. */
  defaultFolderId: string | null
  /** The project's folders, flat, as `useFolders` hands them back. */
  folders: FolderView[]
  /** The field's own type list, where a form field's picker opened this. */
  accept?: string[]
  /** The field's own size bound. */
  maxBytes?: number
  /** Which widget is asking, for the refusal sentence when there is no `accept`. */
  widget?: FileWidget
  /** Confirm: every row that can go, with its settings already resolved. */
  onConfirm: (items: QueuedUpload[]) => void
}
```

### 4.3 Behaviour

- **Mounting.** The dialog body is mounted only while `open`, the same
  `PickerBody` trick `asset-picker.tsx` uses, so a closed dialog costs nothing
  and a reopened one is a fresh one. Object URLs are therefore created and
  revoked with the body, never leaked across opens.
- **Rows.** One row per file, in the order the files arrived. A row shows its
  preview, its name as `rowName(file)` would leave it, its size via
  `formatBytes`, and an alt-text input. A refused row shows its refusal
  sentence in place of the alt input and is excluded from the confirm count.
- **Preview.** An image `File` gets an object URL, drawn `object-contain` in
  the same `TILE_THUMB` box the grid uses. Anything else gets `TypeGlyph` —
  the icon-plus-extension half of `AssetThumb`, extracted so the two draw the
  same PDF. Previews are `alt=""` / `role="presentation"`: the row is already
  named by the file's name.
- **Alt text.** Optional, per file, `maxLength={500}` — the same cap
  `asset-details-form.tsx` already states, so the two places alt text is
  written agree. Labelled per row through a generated id, so ten rows are ten
  distinctly named inputs rather than ten fields called "Alt text". An input
  left empty sends no `alt` at all rather than `""`, which the API would store
  as an alt of nothing — the same distinction the details form already draws
  when it sends `null` for a cleared field. One help sentence sits above the
  list rather than under every row: *"Describe what each image shows. Leave
  blank for decoration."*
- **Add files.** A hidden `<input type="file" multiple>`; chosen files append
  to the rows and are checked on arrival. Its `value` is cleared after each
  change so the same file can be chosen twice.
- **Remove.** Drops one row. Named `Remove <file name>` through `aria-label`,
  the rule the upload panel already follows for its Dismiss buttons.
- **Confirm.** Disabled when no row can go. Its label counts the rows that
  can: `Upload 2 files`, `Upload 1 file`. On press it calls `onConfirm` with
  those rows and closes.
- **Cancel / Escape.** Closes and discards. Nothing was sent, so there is
  nothing to undo and no confirmation to ask for.
- **Every file refused.** The dialog still opens and still lists them with
  their sentences — being told why is the entire point — with the confirm
  button disabled.

### 4.4 The queue's new interface

```ts
export interface QueuedUpload {
  file: File
  /** The alt text typed in the dialog, or undefined for none. */
  alt?: string
  visibility?: 'public' | 'private'
  folderId?: string | null
}

export interface UploadRow {
  id: string
  file: File
  name: string
  status: UploadStatus
  progress: number
  message: string | null
  retryable: boolean
  visibility?: 'public' | 'private'
  folderId?: string | null
  /** Captured at enqueue with the rest, and replayed by `retry()` for free. */
  alt?: string
}

interface Options {
  slug: string
  onUploaded?: (asset: AssetView, existed: boolean) => void
}

// add(items: QueuedUpload[]): void
```

Every row still enters `queued`, because the dialog is what refuses things
now. `send()` gains `alt: row.alt` alongside the visibility and folder it
already passes. The capture-at-enqueue rule and its reasoning are unchanged
and its comments stay — they now also cover `alt`.

---

## 5. The folder tree

### 5.1 Why a tree here and a `<select>` there

The folders spec argued for a `<select>`, and that argument still holds
*where it was made*: moving one file from its own sheet is a rare, deliberate
act, and a native select is reachable by keyboard and screen reader without a
custom widget's worth of ARIA. The sheet keeps it.

The upload dialog is a different question. Choosing where a batch of files
lands is the dialog's main job, not an afterthought inside it, and a flat list
of `Brand / Logos / Icons` strings is a tree that has been flattened into
prose and handed back to the reader to re-assemble. The cost is a real ARIA
tree, and this design pays it properly rather than half-way.

### 5.2 Data

`useFolders` already returns the whole flat list, unpaged, and `FolderView`
carries `parentId`. The tree is assembled client-side from that one query,
which is already on both screens. **No new endpoint and no lazy loading.**

`use-folder-tree.ts` turns the flat list into rows:

```ts
export interface TreeRow {
  folder: FolderView | null   // `null` is the "No folder" root row
  id: string | null
  depth: number               // 0 for root and top-level folders
  hasChildren: boolean
  expanded: boolean
  /** Why this row cannot be chosen, or `null`. Disabled rows still render. */
  disabledReason: string | null
}
```

It owns:

- **Ordering.** Siblings by `name.localeCompare(name)`, depth-first. The API's
  insertion order is not a useful order for a tree.
- **Expansion.** A local `Set<string>`. Every ancestor of the initial value is
  expanded on mount, so a dialog opened inside `Brand / Logos` opens showing
  it rather than collapsed at the top.
- **Cycle safety.** The walk carries a visited set, the same bounded walk
  `folder-breadcrumb.tsx` and `folder-select.tsx` already use, so a malformed
  parent chain stops the walk rather than hanging the dialog.
- **Disabling.** Callers pass a predicate; `move-folder-dialog.tsx` passes one
  that disables the moved folder and everything under it (a cycle) and any
  target whose depth would push the moved subtree past the cap. See §7.2.

### 5.3 Widget

`role="tree"` with `aria-label`, one `role="treeitem"` per row, and a roving
`tabIndex` — one tab stop for the whole tree, arrows to move within it. The
keyboard contract is the ARIA tree pattern:

| Key | Does |
|---|---|
| ↓ / ↑ | Next / previous **visible** row |
| → | Expand a collapsed row; on an expanded row, move to its first child |
| ← | Collapse an expanded row; on a collapsed or leaf row, move to its parent |
| Home / End | First / last visible row |
| Enter / Space | Select the focused row as the destination |
| Type-ahead | Not implemented. Out of scope. |

`docs/use-tree-keyboard.ts` is **not** reused. It is built for a tree that
shows one level at a time keyed on a URL prefix, where → navigates into a
folder and replaces every row; this tree unfolds in place, where → expands.
Those are different meanings for the same key with different focus
consequences, and bending one hook to serve both would make both harder to
read. The pattern is borrowed; the code is not.

Selection is `aria-selected` on the chosen row, with `aria-expanded` on rows
that have children and `aria-level` / `aria-setsize` / `aria-posinset` on
every row. A disabled row carries `aria-disabled="true"` and stays focusable,
so a keyboard user can read why it cannot be chosen rather than finding it
silently absent.

### 5.4 The root row

The first row is "No folder", `id: null`, `depth: 0`, never disabled. It uses
the same three words `folder-select.tsx` chose, and for the same reason: on
these screens "All files" already means the *unfiltered* view, so the root
option has to say "this file is in no folder" without borrowing a phrase that
means "everything" two clicks away.

---

## 6. Drag and drop

### 6.1 Approach

Native HTML5 drag-and-drop, extending what `drop-zone.tsx` already does. No
new dependency. `@dnd-kit` was considered and rejected: it cannot handle OS
file drops, so we would keep the HTML5 path regardless and run two drag
systems side by side, and its main benefit — keyboard dragging — is already
covered by the "Move to…" menu and the sheet's select.

All of it lives in `use-drag-move.ts`, one hook with one set of handlers,
rather than scattered across three components. Native DnD is fiddly enough
(`dragover` must `preventDefault` or the drop never fires; `dragleave` fires
on every child crossed; Safari is strict about `setData` during `dragstart`)
that having exactly one copy of it is the whole point.

### 6.2 The payload

Two internal MIME types on `dataTransfer`:

- `application/x-quillet-asset` — the asset id
- `application/x-quillet-folder` — the folder id

An OS file drag carries `Files` in `types` and neither of ours, which is how
every target tells the two apart. `drop-zone.tsx` already keys on `Files`
exactly; it now also *ignores* drags carrying one of ours, so dragging a tile
across the page does not raise the "Drop files to upload" overlay.

### 6.3 Reading the drag before the drop

`dataTransfer.getData` returns `''` outside a `drop` handler — by design, so
a page cannot read what is being dragged over it. `types` is readable
throughout, which gives every target the drag's *kind* on `dragover` but not
its *id*. Deciding "this folder cannot be dropped into itself" needs the id.

So `use-drag-move.ts` keeps a module-scoped record of the drag it started:

```ts
let dragging: { kind: 'asset' | 'folder'; id: string } | null = null
```

set on `dragstart`, cleared on `dragend`. Every same-document drag passes
through our own `dragstart`, so this is always populated for the drags whose
ids we need; a drag from outside the document has no id of ours to want. The
`drop` handler re-reads `dataTransfer` as the source of truth and does not
trust the module variable — that variable exists only to decide how a target
should *look* while a drag is overhead.

### 6.4 Targets and what a drop means

| Target | Asset dropped on it | Folder dropped on it | OS files dropped on it |
|---|---|---|---|
| Folder tile | `PATCH /assets/:id { folderId: <tile> }` | `PATCH /folders/:id { parentId: <tile> }` | Opens the dialog, destination pre-set to `<tile>` |
| Breadcrumb crumb | `PATCH /assets/:id { folderId: <crumb> }` | `PATCH /folders/:id { parentId: <crumb> }` | Opens the dialog, destination pre-set to `<crumb>` |
| "All files" crumb | `{ folderId: null }` | `{ parentId: null }` | Opens the dialog, destination `null` |
| Page background | — | — | **Nothing (§1a)** |

Breadcrumb crumbs are targets because otherwise nothing can move *up* by
drag: from inside `Brand / Logos` there is no tile for `Brand` on screen. This
is how every desktop file manager behaves and it costs one more consumer of
the same hook.

A drop that would change nothing — an asset onto the folder it is already in,
a folder onto its current parent — is a no-op: no request, no alert.

### 6.5 What a target looks like

- **Valid and hovered:** `border-primary bg-primary/5` on the tile, plus
  `dataTransfer.dropEffect = 'move'`.
- **Invalid and hovered:** nothing, and `dropEffect = 'none'`, so the cursor
  says no before the person lets go.
- Hover uses the same depth-counter idiom `drop-zone.tsx` uses, for the same
  reason: `dragleave` fires on every child crossed and a boolean flickers.
- Drag source while dragging: `opacity-50`.

All of it is decoration. `aria-hidden` where it is an overlay, and no
assistive-technology contract depends on any of it — every move drag has a
keyboard equivalent (§8).

---

## 7. Refusals

Three rules the API enforces. Each is handled where it can best be handled.

### 7.1 Cycle (`WOULD_CYCLE`)

**Prevented, never reported.** A folder is not a valid drop target for itself
or for any of its descendants, and `move-folder-dialog.tsx` disables those
rows in the tree. The client has the whole folder list, so it can compute this
exactly.

### 7.2 Depth cap (`TOO_DEEP`, `MAX_FOLDER_DEPTH = 5`)

**Prevented where the client can see it, reported when it cannot.** With the
flat list in hand the client computes `depth(target) + 1 + height(moved) > 5`
and marks those targets invalid; the tree gives such a row a
`disabledReason` of `"Too deep — folders nest at most 5 levels."`

The client's list can still be stale — somebody else nested a folder a moment
ago — so the API's `TOO_DEEP` is a real possibility and is surfaced like any
other refusal (§7.4).

### 7.3 Duplicate sibling name (`DUPLICATE_NAME`)

**Not preventable, always reported.** Dropping `Logos` into a folder that
already contains a `Logos` is a legitimate-looking gesture that the API
refuses with `A folder of that name is already here.` Nothing about the tile
can warn beforehand without duplicating a uniqueness rule that belongs to the
database, so this is the refusal the reporting surface exists for.

### 7.4 Reporting

**On the Media page and in the picker:** `MoveAlert`, a `role="alert"` line
rendered directly under the breadcrumb, showing the last failed move's
sentence. It clears when the next move succeeds and when the person navigates
to another folder. Success shows nothing — the tile moving *is* the feedback.

**In the "Move to…" dialog:** the sentence appears inside the dialog and the
dialog stays open, so the tree is still there to choose differently from.

The sentence is the API's own, read off `ApiError.message`, falling back to
`copy.somethingWentWrong` for anything that is not one. No new copy is
invented for a refusal the server already words.

**No optimistic updates.** Both mutations invalidate their query and the grid
re-renders from the server's answer. A move is one small request; an
optimistic tile that springs back is worse than a tile that waits a beat.

---

## 8. Keyboard and assistive technology

Every action drag offers has a keyboard equivalent, and drag is never the only
way to do anything.

| Action | Pointer | Keyboard |
|---|---|---|
| Move a file into a folder | Drag the tile onto the tile | Open its sheet → Folder select |
| Move a file to the root | Drag onto "All files" | Open its sheet → "No folder" |
| Move a folder | Drag the tile onto the tile | Folder tile `⋯` → **Move to…** → tree |
| Rename a folder | `⋯` → Rename | `⋯` → Rename |
| Delete a folder | `⋯` → Delete | `⋯` → Delete |
| Upload into a folder | Drop files on the tile | Upload files → tree |

The folder tile's bare Delete button becomes a `⋯` menu holding Rename, Move
to… and Delete, using the existing `dropdown-menu` wrapper. It keeps the
tile's current reveal-on-hover-or-focus behaviour and is named
`Actions for <folder name>` — several sit on one screen, and "Actions" alone
would give a screen reader the same name for every one of them, the same trade
the current Delete button already makes.

The picker passes `deletable={false}` today. That prop becomes
`manageable?: boolean` with the same default and the same reasoning, and now
gates the whole menu: a dialog whose contract is "choose a file" should not
carry rename, move and delete for a sibling object nobody opened it to manage.

---

## 9. Testing

The dashboard's conventions hold throughout: `renderRoute(path)`, MSW `state`
and `fx` fixtures, and `watchPatchBodies()` where what matters is that a field
was *sent* rather than omitted.

**`upload-checks.test.ts`** — the moved pre-flight tests, unchanged in
substance: cap precedence, `accept` matching, widget family, size bound,
untyped files let through.

**`folder-tree.test.tsx`** — a flat list becomes the right nested rows;
siblings sort by name; expand and collapse; arrows, Home/End, Enter;
ancestors of the initial value start expanded; a malformed parent chain does
not hang; disabled rows are focusable, announce `aria-disabled`, and cannot be
selected.

**`upload-dialog.test.tsx`** — rows appear for the files it opened with; an
image row gets an object URL and a PDF row gets a glyph; per-file alt reaches
`onConfirm`; one destination and one visibility apply to every row; a file
over the cap shows its sentence and is left out of both the count and the
confirmed items; Add files appends; Remove drops one; Cancel confirms nothing;
all-refused disables the button but still lists the reasons.

**`use-upload-queue.test.ts`** — `add(items)` sends `alt` on the wire (proved
against the MSW multipart parser, which already reads an `alt` part); `retry`
replays alt along with visibility and folder; the pre-flight tests are gone
from here, having moved.

**`media.test.tsx`** — an OS drop on the page opens the dialog and uploads
nothing until confirmed; a drop on a folder tile opens it with that folder
pre-selected; confirming closes the dialog and the upload panel shows
progress; dragging an asset tile onto a folder tile `PATCH`es
`{ folderId: <id> }`; dragging a folder tile onto another `PATCH`es
`{ parentId: <id> }`; dropping onto "All files" sends `null` rather than
omitting the field; dropping a folder on itself or a descendant sends nothing;
a 409 renders the alert with the API's sentence; the alert clears on the next
successful move.

**`folder-actions.test.tsx`** — Rename issues the PATCH and shows the API's
refusal on a duplicate name; Move to… opens the tree with the folder's own
subtree disabled; the picker renders no menu at all.

**`asset-picker.test.tsx`** — the Upload button opens the dialog on top of the
picker; confirming returns focus sensibly and leaves the picker open.

Drag events are dispatched by hand, the way `drop-zone`'s tests already do it,
with a `dataTransfer` double carrying `types`, `getData`, `setData` and
`dropEffect`.

---

## 10. Out of scope

Excluded here, and excluded by the folders spec §10 unless noted:

- Multi-select and bulk move. One drag moves one thing.
- Reordering folders or files by drag. Order is name and upload time.
- Dropping onto rows *inside* the tree. The tree is a picker, not a drop
  target.
- Type-ahead in the tree.
- A tree anywhere outside the two dialogs — no sidebar, no persistent tree on
  the Media page.
- Drag in the table layout. The grid is the drag surface; the table stays a
  table.
- Auto-expanding a folder you hover over mid-drag ("spring-loaded folders").
- Moving a file by dragging it out of the browser, or into one.
- Any API change. Every request this design makes already exists.

---

## 11. Amendment to the asset-folders spec

That spec's §8 says:

> **Asset sheet.** A folder picker, so one file can be moved. A `<select>` of
> the flat folder list with its paths rendered, not a tree widget: moving a
> file is a rare, deliberate act, and a select is reachable by keyboard and by
> screen reader without a custom widget's worth of ARIA.

That remains true and remains in force **for the asset sheet**, which keeps
its `<select>` unchanged. What this design adds is a tree in the two dialogs
whose primary job is choosing a folder, where the flattened paths are the
thing being read rather than a detail beside other work. A note to that effect
is added to §8 of the folders spec rather than rewriting it: the argument was
sound for the surface it was made about.
