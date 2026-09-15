# Media File Structure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Media library rearrangeable by dragging — an asset onto a folder files it, a folder onto a folder re-parents it, a breadcrumb crumb takes either back up — and move every upload setting into a dialog that opens instead of uploading, with a real folder tree, a preview per file and alt text per file.

**Architecture:** Dashboard-only. Native HTML5 drag-and-drop, extending the idiom `drop-zone.tsx` and `builder/field-row.tsx` already use, with the whole contract in one hook (`use-drag-move.ts`) that three consumers call. The upload queue stops being a gate and becomes a sender: its pre-flight checks move to a pure module the new dialog owns, and `add()` takes fully-resolved items instead of raw files. The folder tree is assembled client-side from the flat list `useFolders` already returns — no new endpoint, no lazy loading, no API change of any kind.

**Tech Stack:** React 19, TanStack Router + Query, radix-ui (unified package), Tailwind v4, Vitest + Testing Library + MSW, TypeScript.

**Spec:** `docs/superpowers/specs/2026-09-15-quillet-media-file-structure-design.md`

## Global Constraints

- **No API change.** Nothing under `apps/api/` is touched by any task. Every request this plan makes already exists: `PATCH /assets/:id`, `PATCH /folders/:folderId`, `POST /assets`.
- **No new dependency.** No `@dnd-kit`, no `react-dnd`, no `react-dropzone`, no toast library.
- **`npm run lint` from the repo root is the gate.** It runs `turbo lint && npm run format:check`. `npx eslint .` is *not* the gate and has let Prettier-dirty files through before. Run the root command before every commit.
- **Test command:** `npm test --workspace apps/dashboard -- <path>` for one file, `npm test --workspace apps/dashboard` for all of them.
- **`MAX_FOLDER_DEPTH = 5`**, a root folder is depth 1 (`apps/api/src/assets/folders/folder-name.ts`).
- **Alt text is capped at 500 characters**, the number `asset-details-form.tsx` already states.
- **Refusal sentences are the API's own**, read off `ApiError.message`, never reworded. The fallback for a non-`ApiError` is `copy.somethingWentWrong`.
- **The asset sheet keeps its flat `<select>`.** `folder-select.tsx`, `asset-details-form.tsx` and `asset-sheet.tsx` are not modified by any task.
- **Drag-to-move is Media-page only.** The asset picker accepts OS file drops but offers no internal move and no folder management.
- **Every drag action has a keyboard equivalent.** Drag is a shortcut, never the only way.
- **Never `git add -A`.** Stage the exact files each task's commit step names.

---

## File Structure

**New — `apps/dashboard/src/components/media/`**

| File | Responsibility |
|---|---|
| `upload-checks.ts` | Pure pre-flight refusals, moved out of the queue. |
| `folder-rules.ts` | Pure depth / descendant / move-refusal arithmetic over the flat folder list. |
| `use-file-preview.ts` | An object URL for an image `File`, revoked on unmount. |
| `use-folder-tree.ts` | Flat `FolderView[]` → ordered, indented, expandable rows. |
| `folder-tree.tsx` | The `role="tree"` widget: ARIA, roving tab stop, keyboard. |
| `upload-row.tsx` | One file inside the dialog: preview, name, size, alt, remove. |
| `upload-dialog.tsx` | The dialog: destination, visibility, rows, confirm. |
| `use-drag-move.ts` | The drag payload, the drag source props, the drop target hook. |
| `use-move-into.ts` | Both move mutations, the no-op check, the client-side refusal, the message. |
| `move-alert.tsx` | The `role="alert"` line that reports a refused move. |
| `folder-actions.tsx` | The folder tile's `⋯` menu: Rename, Move to…, Delete. |
| `rename-folder-dialog.tsx` | Rename — the first UI caller of `useUpdateFolder`. |
| `move-folder-dialog.tsx` | Move to… — `FolderTree` with the moved subtree disabled. |

**Modified**

| File | Change |
|---|---|
| `media/use-upload-queue.ts` | `add(items)`, `alt` on the row and the wire, pre-flight and its options removed. |
| `media/drop-zone.tsx` | Overlay copy; a comment saying why an internal drag never raises it. |
| `media/asset-tile.tsx` | `TypeGlyph` extracted from `AssetThumb`; `draggable` prop. |
| `media/asset-grid.tsx` | Passes `draggable` down to its tiles. |
| `media/folder-tile.tsx` | `deletable` → `manageable`; the `⋯` menu; a drop target. |
| `media/folder-breadcrumb.tsx` | Each crumb a drop target, "All files" included. |
| `routes/_app/p.$project/media.tsx` | Dialog state; visibility toggle moves into the dialog; `MoveAlert`. |
| `media/asset-picker.tsx` | The same dialog, nested; `manageable={false}`. |

**Untouched, deliberately:** `folder-select.tsx`, `asset-details-form.tsx`, `asset-sheet.tsx`, `new-folder.tsx`, `asset-table.tsx`, everything under `apps/api/`.

---

## Task Dependency Order

```
1 upload-checks ─┐
2 folder-rules  ─┤
3 use-file-preview + TypeGlyph ─┐
4 use-folder-tree ──→ 5 folder-tree ─┤
                                     ├─→ 6 upload-dialog ─→ 7 queue add(items)
                                     │                        ─→ 8 media wiring
                                     │                        ─→ 9 picker wiring
                                     └─→ 12 folder actions
10 use-drag-move + use-move-into + move-alert + asset→folder
11 folder→folder + breadcrumb crumbs
13 docs
```

---

### Task 1: Pre-flight checks as a pure module

**Files:**
- Create: `apps/dashboard/src/components/media/upload-checks.ts`
- Modify: `apps/dashboard/src/components/media/use-upload-queue.ts`
- Create: `apps/dashboard/test/media/upload-checks.test.ts`

**Interfaces:**
- Consumes: `FileWidget`, `WIDGET_FAMILY`, `WIDGET_NOUN` from `@/lib/mime`; `formatBytes` from `@/lib/format-bytes`.
- Produces:
  ```ts
  export const UNNAMED: string
  export function rowName(file: File): string
  export function overCapMessage(maxBytes: number): string
  export interface CheckOptions {
    cap?: number
    accept?: string[]
    maxBytes?: number
    widget?: FileWidget
  }
  export function refuseUpload(file: File, name: string, options: CheckOptions): string | null
  ```

This task is a **pure move**. Every sentence stays byte-identical; no behaviour changes; the queue keeps working exactly as it does today by importing the moved functions. Tasks 6 and 7 are what actually relocate the gate.

- [ ] **Step 1: Create the module by moving code out of the queue**

Create `apps/dashboard/src/components/media/upload-checks.ts`. Move `UNNAMED`, `rowName`, `overCapMessage`, `matches` and `fieldRefusal` out of `use-upload-queue.ts` **with their doc comments unchanged**, then add the one new entry point:

```ts
import { formatBytes } from '@/lib/format-bytes'
import { WIDGET_FAMILY, WIDGET_NOUN, type FileWidget } from '@/lib/mime'

// … UNNAMED, rowName, overCapMessage, matches and fieldRefusal move here
// verbatim, doc comments included. `fieldRefusal` and `matches` stay
// unexported: `refuseUpload` is the module's one way in.

/** What a check has to know to refuse a file, and every part of it optional. */
export interface CheckOptions {
  /** The deployment's cap, from `useAssetMaxBytes`. Undefined until the project loads. */
  cap?: number
  /** The field's own type list (§8.2), where a form field's picker opened this. */
  accept?: string[]
  /** The field's own size bound (§8.2), which is never the deployment's cap. */
  maxBytes?: number
  /** Which widget is asking, for the sentence when a type is refused with no `accept`. */
  widget?: FileWidget
}

/**
 * Why this file cannot go up, in the API's own words — or `null`.
 *
 * The deployment's cap comes first: it is the one refusal that is true of the
 * whole project, so a file over it is over it whichever field asked. The
 * field's own rules follow.
 */
export function refuseUpload(file: File, name: string, options: CheckOptions): string | null {
  const { cap, accept, maxBytes, widget } = options
  if (cap !== undefined && file.size > cap) return overCapMessage(cap)
  return fieldRefusal(file, name, widget, accept, maxBytes)
}
```

- [ ] **Step 2: Point the queue at the module**

In `use-upload-queue.ts`, delete the moved definitions and import instead:

```ts
import { refuseUpload, rowName, type CheckOptions } from './upload-checks'
```

Re-export the two names other modules still read from the queue so nothing else has to change yet:

```ts
// Re-exported for the panel and the tests that already read them from here.
// Task 7 moves those readers to `upload-checks` and drops this line.
export { rowName, overCapMessage, UNNAMED } from './upload-checks'
```

Replace the body of `add`'s message computation with:

```ts
const message = refuseUpload(file, name, { cap, accept, maxBytes, widget })
```

- [ ] **Step 3: Write the moved tests**

Create `apps/dashboard/test/media/upload-checks.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { overCapMessage, refuseUpload, rowName, UNNAMED } from '@/components/media/upload-checks'

const file = (name: string, type: string, size: number) => {
  const made = new File([new Uint8Array(1)], name, { type })
  Object.defineProperty(made, 'size', { value: size })
  return made
}

describe('refuseUpload', () => {
  it("answers the deployment's cap before the field's own bound", () => {
    const big = file('hero.png', 'image/png', 30_000_000)
    expect(refuseUpload(big, 'hero.png', { cap: 25_000_000, maxBytes: 1_000 })).toBe(
      overCapMessage(25_000_000),
    )
  })

  it("names the field's accept list when the declared type is not on it", () => {
    const pdf = file('terms.pdf', 'application/pdf', 10)
    expect(refuseUpload(pdf, 'terms.pdf', { accept: ['image/png', 'image/jpeg'] })).toBe(
      '"terms.pdf" is not one of: image/png, image/jpeg.',
    )
  })

  it("falls back to the widget's noun when there is no accept list", () => {
    const pdf = file('terms.pdf', 'application/pdf', 10)
    expect(refuseUpload(pdf, 'terms.pdf', { widget: 'image' })).toBe('"terms.pdf" is not an image.')
  })

  it("answers the field's own size bound in the field's own words", () => {
    const png = file('hero.png', 'image/png', 2_000)
    expect(refuseUpload(png, 'hero.png', { maxBytes: 1_000 })).toBe(
      '"hero.png" is 2 KB; this field allows at most 1 KB.',
    )
  })

  it('lets a file with no declared type through rather than guessing about it', () => {
    const blank = file('mystery', '', 10)
    expect(refuseUpload(blank, 'mystery', { accept: ['image/png'], widget: 'image' })).toBeNull()
  })

  it('accepts a family pattern', () => {
    const png = file('hero.png', 'image/png', 10)
    expect(refuseUpload(png, 'hero.png', { accept: ['image/*'] })).toBeNull()
  })
})

describe('rowName', () => {
  it('cleans a name the way §3.1 will', () => {
    expect(rowName(file('  a  b.png ', 'image/png', 1))).toBe('a b.png')
  })

  it('names a file whose own name says nothing', () => {
    expect(rowName(file('  ', 'image/png', 1))).toBe(UNNAMED)
  })
})
```

> The exact byte strings above (`2 KB`, `1 KB`, `25 MB`) come from `formatBytes`. If a run disagrees with one, trust `formatBytes` and fix the expectation — do not change `formatBytes`.

- [ ] **Step 4: Run the new tests and the queue's existing ones**

```bash
npm test --workspace apps/dashboard -- test/media/upload-checks.test.ts test/media/upload-queue.test.tsx
```
Expected: both files PASS. The queue's behaviour is unchanged, so every existing test there must still pass untouched. If one fails, the move was not faithful.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/upload-checks.ts \
        apps/dashboard/src/components/media/use-upload-queue.ts \
        apps/dashboard/test/media/upload-checks.test.ts
git commit -m "refactor(media): lift the upload pre-flight into a module of its own"
```

---

### Task 2: Folder arithmetic

**Files:**
- Create: `apps/dashboard/src/components/media/folder-rules.ts`
- Create: `apps/dashboard/test/media/folder-rules.test.ts`

**Interfaces:**
- Consumes: `FolderView` from `@/api/hooks/folders`.
- Produces:
  ```ts
  export const MAX_FOLDER_DEPTH = 5
  export const CANNOT_NEST_IN_SELF: string
  export const CANNOT_NEST_IN_OWN: string
  export const TOO_DEEP: string
  export function childrenOf(id: string | null, folders: FolderView[]): FolderView[]
  export function ancestorIds(id: string | null, folders: FolderView[]): string[]
  export function descendantIds(id: string, folders: FolderView[]): Set<string>
  export function depthOf(id: string | null, folders: FolderView[]): number
  export function heightOf(id: string, folders: FolderView[]): number
  export function moveRefusal(moved: FolderView, into: string | null, folders: FolderView[]): string | null
  ```

- [ ] **Step 1: Write the failing tests**

Create `apps/dashboard/test/media/folder-rules.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import type { FolderView } from '@/api/hooks/folders'
import {
  ancestorIds,
  CANNOT_NEST_IN_OWN,
  CANNOT_NEST_IN_SELF,
  depthOf,
  descendantIds,
  heightOf,
  moveRefusal,
  TOO_DEEP,
} from '@/components/media/folder-rules'

/** A chain `a → b → c → …`, each inside the one before it. */
function chain(...names: string[]): FolderView[] {
  return names.map((name, index) => ({
    id: name,
    name,
    parentId: index === 0 ? null : names[index - 1],
  })) as FolderView[]
}

const brand = { id: 'brand', name: 'Brand', parentId: null } as FolderView
const logos = { id: 'logos', name: 'Logos', parentId: 'brand' } as FolderView
const icons = { id: 'icons', name: 'Icons', parentId: 'logos' } as FolderView
const shots = { id: 'shots', name: 'Screenshots', parentId: null } as FolderView
const world = [brand, logos, icons, shots]

describe('depthOf', () => {
  it('counts the root as 0 and a top-level folder as 1', () => {
    expect(depthOf(null, world)).toBe(0)
    expect(depthOf('brand', world)).toBe(1)
    expect(depthOf('icons', world)).toBe(3)
  })

  it('stops on a cycle rather than counting for ever', () => {
    const looped = [
      { id: 'x', name: 'x', parentId: 'y' },
      { id: 'y', name: 'y', parentId: 'x' },
    ] as FolderView[]
    expect(depthOf('x', looped)).toBe(2)
  })
})

describe('heightOf', () => {
  it('counts a leaf as 1 and a chain as its length', () => {
    expect(heightOf('icons', world)).toBe(1)
    expect(heightOf('brand', world)).toBe(3)
  })
})

describe('ancestorIds', () => {
  it('names the chain above a folder, nearest last', () => {
    expect(ancestorIds('icons', world)).toEqual(['brand', 'logos'])
    expect(ancestorIds('brand', world)).toEqual([])
    expect(ancestorIds(null, world)).toEqual([])
  })
})

describe('descendantIds', () => {
  it('names everything under a folder but not the folder', () => {
    expect([...descendantIds('brand', world)].sort()).toEqual(['icons', 'logos'])
    expect([...descendantIds('icons', world)]).toEqual([])
  })
})

describe('moveRefusal', () => {
  it('refuses a folder into itself', () => {
    expect(moveRefusal(brand, 'brand', world)).toBe(CANNOT_NEST_IN_SELF)
  })

  it('refuses a folder into one of its own', () => {
    expect(moveRefusal(brand, 'icons', world)).toBe(CANNOT_NEST_IN_OWN)
  })

  it('allows a move that changes nothing, leaving the no-op to the caller', () => {
    expect(moveRefusal(logos, 'brand', world)).toBeNull()
  })

  it('allows a legal move and a move to the root', () => {
    expect(moveRefusal(logos, 'shots', world)).toBeNull()
    expect(moveRefusal(logos, null, world)).toBeNull()
  })

  it('refuses a move that would push the subtree past the cap', () => {
    // a → b → c → d → e is already five deep; nothing fits under `e`.
    const deep = chain('a', 'b', 'c', 'd', 'e')
    const loose = { id: 'loose', name: 'loose', parentId: null } as FolderView
    const folders = [...deep, loose]
    expect(moveRefusal(loose, 'e', folders)).toBe(TOO_DEEP)
    expect(moveRefusal(loose, 'd', folders)).toBeNull()
  })

  it('measures the whole subtree, not just the folder being moved', () => {
    // `brand` is three tall; under `c` (depth 3) its deepest would be 6.
    const folders = [...chain('a', 'b', 'c'), brand, logos, icons]
    expect(moveRefusal(brand, 'c', folders)).toBe(TOO_DEEP)
    expect(moveRefusal(brand, 'b', folders)).toBeNull()
  })
})
```

- [ ] **Step 2: Run to verify it fails**

```bash
npm test --workspace apps/dashboard -- test/media/folder-rules.test.ts
```
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Write the implementation**

Create `apps/dashboard/src/components/media/folder-rules.ts`:

```ts
import type { FolderView } from '@/api/hooks/folders'

/** `MAX_FOLDER_DEPTH` in `apps/api/src/assets/folders/folder-name.ts`. A root folder is depth 1. */
export const MAX_FOLDER_DEPTH = 5

export const CANNOT_NEST_IN_SELF = 'A folder cannot go inside itself.'
export const CANNOT_NEST_IN_OWN = 'A folder cannot go inside one of its own folders.'
export const TOO_DEEP = `Too deep — folders nest at most ${MAX_FOLDER_DEPTH} levels.`

const index = (folders: FolderView[]) => new Map(folders.map((folder) => [folder.id, folder]))

/** The folders directly inside one, or at the root when `id` is `null`. */
export function childrenOf(id: string | null, folders: FolderView[]): FolderView[] {
  return folders.filter((folder) => folder.parentId === id)
}

/**
 * The chain above a folder, outermost first.
 *
 * Bounded by what it has already seen rather than by a depth budget, the same
 * walk `folder-breadcrumb.tsx` and the API's own `ancestorsOf` make: a cycle
 * the API should never have allowed stops the walk instead of hanging it, and
 * a `parentId` naming no folder stops it too.
 */
export function ancestorIds(id: string | null, folders: FolderView[]): string[] {
  const byId = index(folders)
  const found: string[] = []
  const seen = new Set<string>()
  let at = id === null ? null : (byId.get(id)?.parentId ?? null)
  while (at !== null && !seen.has(at)) {
    found.unshift(at)
    seen.add(at)
    at = byId.get(at)?.parentId ?? null
  }
  return found
}

/** Everything under a folder, the folder itself excluded. */
export function descendantIds(id: string, folders: FolderView[]): Set<string> {
  const found = new Set<string>()
  const queue = [id]
  while (queue.length > 0) {
    const at = queue.pop()!
    for (const child of childrenOf(at, folders)) {
      if (found.has(child.id)) continue
      found.add(child.id)
      queue.push(child.id)
    }
  }
  return found
}

/** How deep a folder sits: 0 for the root, 1 for a top-level folder. */
export function depthOf(id: string | null, folders: FolderView[]): number {
  if (id === null) return 0
  return ancestorIds(id, folders).length + 1
}

/** How tall a folder's subtree is, counting the folder: a leaf is 1. */
export function heightOf(id: string, folders: FolderView[]): number {
  let tallest = 1
  for (const child of childrenOf(id, folders)) {
    tallest = Math.max(tallest, 1 + heightOf(child.id, folders))
  }
  return tallest
}

/**
 * Why this folder cannot move into that one, or `null`.
 *
 * Two of the three rules the API enforces, computed here because the client
 * holds the whole folder list and can therefore refuse before asking: a cycle,
 * and a subtree that would not fit under the cap. The third —
 * a folder of that name already being there — is the database's to know, so it
 * stays the API's refusal to give (spec §7.3).
 *
 * A move that changes nothing answers `null`. It is not a refusal; it is
 * simply nothing to do, and the caller is the one that knows to skip it.
 */
export function moveRefusal(
  moved: FolderView,
  into: string | null,
  folders: FolderView[],
): string | null {
  if (into === moved.id) return CANNOT_NEST_IN_SELF
  if (into !== null && descendantIds(moved.id, folders).has(into)) return CANNOT_NEST_IN_OWN
  if (depthOf(into, folders) + heightOf(moved.id, folders) > MAX_FOLDER_DEPTH) return TOO_DEEP
  return null
}
```

`heightOf` recurses without a visited set. On a cycle it would not terminate — but `moveRefusal` calls `descendantIds` first, which *is* bounded, and a cycle containing `moved` makes `into` a descendant of itself and is refused before `heightOf` runs. The one call that reaches `heightOf` on a cyclic tree is `moveRefusal(moved, null, …)`, where the cycle is not under `moved`. Guard it anyway:

```ts
export function heightOf(id: string, folders: FolderView[], seen = new Set<string>()): number {
  if (seen.has(id)) return 1
  seen.add(id)
  let tallest = 1
  for (const child of childrenOf(id, folders)) {
    tallest = Math.max(tallest, 1 + heightOf(child.id, folders, seen))
  }
  return tallest
}
```

Use the guarded version.

- [ ] **Step 4: Run to verify it passes**

```bash
npm test --workspace apps/dashboard -- test/media/folder-rules.test.ts
```
Expected: PASS, all cases.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/folder-rules.ts \
        apps/dashboard/test/media/folder-rules.test.ts
git commit -m "feat(media): compute what the folder tree already knows about depth and cycles"
```

---

### Task 3: A preview for a local file

**Files:**
- Create: `apps/dashboard/src/components/media/use-file-preview.ts`
- Modify: `apps/dashboard/src/components/media/asset-tile.tsx`
- Create: `apps/dashboard/test/media/file-preview.test.tsx`

**Interfaces:**
- Consumes: `familyOf`, `extensionOf` from `@/lib/mime`.
- Produces:
  ```ts
  export function useFilePreview(file: File): string | null
  export function TypeGlyph({ mime, name, className }: {
    mime: string; name: string; className?: string
  }): ReactElement
  ```
  `TypeGlyph` is exported from `asset-tile.tsx`, beside `AssetThumb`.

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/media/file-preview.test.tsx`:

```ts
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TypeGlyph } from '@/components/media/asset-tile'
import { useFilePreview } from '@/components/media/use-file-preview'

function Preview({ file }: { file: File }) {
  const url = useFilePreview(file)
  return url === null ? <span>no preview</span> : <img src={url} alt="" data-testid="preview" />
}

describe('useFilePreview', () => {
  it('makes an object URL for an image and revokes it on unmount', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:made')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const png = new File([new Uint8Array(1)], 'hero.png', { type: 'image/png' })

    const view = render(<Preview file={png} />)
    expect(screen.getByTestId('preview')).toHaveAttribute('src', 'blob:made')
    expect(create).toHaveBeenCalledTimes(1)

    view.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:made')
  })

  it('makes none for a file that is not an image', () => {
    const create = vi.spyOn(URL, 'createObjectURL')
    const pdf = new File([new Uint8Array(1)], 'terms.pdf', { type: 'application/pdf' })
    render(<Preview file={pdf} />)
    expect(screen.getByText('no preview')).toBeInTheDocument()
    expect(create).not.toHaveBeenCalled()
  })
})

describe('TypeGlyph', () => {
  it('shows the extension a file will be stored under', () => {
    render(<TypeGlyph mime="application/pdf" name="terms.pdf" />)
    expect(screen.getByText('PDF')).toBeInTheDocument()
  })
})
```

> `extensionOf` decides the visible string. If it renders something other than `PDF` for `terms.pdf`, trust `extensionOf` and fix the expectation.

- [ ] **Step 2: Run to verify it fails**

```bash
npm test --workspace apps/dashboard -- test/media/file-preview.test.tsx
```
Expected: FAIL — neither `useFilePreview` nor `TypeGlyph` exists.

- [ ] **Step 3: Write `use-file-preview.ts`**

```ts
import { useEffect, useState } from 'react'

/**
 * A blob URL for a picture that is not on the server yet, or `null`.
 *
 * Images only: the dialog draws everything else as its type glyph, and minting
 * a URL for a 40 MB video nobody is going to look at costs memory for nothing.
 * The URL is revoked when the row goes — a dialog opened and closed ten times
 * would otherwise leave ten batches of them pinned for the life of the tab.
 */
export function useFilePreview(file: File): string | null {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!file.type.startsWith('image/')) {
      setUrl(null)
      return
    }
    const made = URL.createObjectURL(file)
    setUrl(made)
    return () => {
      URL.revokeObjectURL(made)
      setUrl(null)
    }
  }, [file])

  return url
}
```

- [ ] **Step 4: Extract `TypeGlyph` from `AssetThumb`**

In `asset-tile.tsx`, pull the non-image branch out into an exported component and have `AssetThumb` call it, so a PDF is drawn by one piece of code in both places:

```ts
/**
 * The stand-in for a picture: a type icon and the extension, both hidden from
 * assistive technology because whatever draws this is already named by the
 * file's name.
 *
 * Takes a mime and a name rather than an `AssetView`, so the upload dialog can
 * draw a file that does not exist on the server yet with the same glyph the
 * grid will draw it with once it does.
 */
export function TypeGlyph({
  mime,
  name,
  className,
}: {
  mime: string
  name: string
  className?: string
}) {
  const Icon = ICONS[familyOf(mime)] ?? FileIcon
  return (
    <div
      aria-hidden="true"
      className={cn('flex size-full flex-col items-center justify-center gap-1', className)}
    >
      {/* `text-on-muted` rather than `text-muted-foreground`: this sits on
          `bg-muted`, where that pairing measures 4.35:1. The token carries the
          measurement (styles.css). The icon keeps `foreground/60` — 5.11:1,
          and a glyph owes 3:1 rather than 4.5:1 anyway. */}
      <Icon className="size-8 text-foreground/60" />
      <span className="text-xs font-medium text-on-muted">{extensionOf({ name, mime })}</span>
    </div>
  )
}
```

and in `AssetThumb`, replace the old branch with:

```ts
return <TypeGlyph mime={asset.mime} name={asset.name} className={className} />
```

- [ ] **Step 5: Run to verify it passes, and that nothing else moved**

```bash
npm test --workspace apps/dashboard -- test/media/file-preview.test.tsx test/media
```
Expected: PASS. Every existing media test must still pass — `AssetThumb` renders exactly what it rendered before.

- [ ] **Step 6: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/use-file-preview.ts \
        apps/dashboard/src/components/media/asset-tile.tsx \
        apps/dashboard/test/media/file-preview.test.tsx
git commit -m "feat(media): draw a file that is not here yet the way the grid will draw it"
```

---

### Task 4: The tree's rows

**Files:**
- Create: `apps/dashboard/src/components/media/use-folder-tree.ts`
- Create: `apps/dashboard/test/media/folder-tree-rows.test.ts`

**Interfaces:**
- Consumes: `childrenOf`, `ancestorIds` from `./folder-rules`; `FolderView`.
- Produces:
  ```ts
  export interface TreeRow {
    /** `null` is the root row, "No folder". */
    id: string | null
    name: string
    /** 0 for the root row, 1 for a top-level folder. */
    depth: number
    hasChildren: boolean
    expanded: boolean
    /** Why this row cannot be chosen, or `null`. Disabled rows still render. */
    disabledReason: string | null
    posInSet: number
    setSize: number
  }
  export const ROOT_LABEL = 'No folder'
  export function useFolderTree(options: {
    folders: FolderView[]
    value: string | null
    refuse?: (folder: FolderView) => string | null
  }): { rows: TreeRow[]; toggle: (id: string | null) => void }
  ```

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/media/folder-tree-rows.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { act } from '@testing-library/react'
import type { FolderView } from '@/api/hooks/folders'
import { useFolderTree } from '@/components/media/use-folder-tree'
import { renderHookWithProviders } from '../render'

const f = (id: string, name: string, parentId: string | null = null) =>
  ({ id, name, parentId }) as FolderView

// Deliberately out of alphabetical order and out of tree order, the way the
// API's own insertion order hands them back.
const world = [
  f('shots', 'Screenshots'),
  f('icons', 'Icons', 'logos'),
  f('brand', 'Brand'),
  f('logos', 'Logos', 'brand'),
]

const names = (rows: { name: string }[]) => rows.map((row) => row.name)

describe('useFolderTree', () => {
  it('puts the root first and its top-level folders under it, sorted by name', () => {
    const { result } = renderHookWithProviders(() =>
      useFolderTree({ folders: world, value: null }),
    )
    expect(names(result.current.rows)).toEqual(['No folder', 'Brand', 'Screenshots'])
    const [root, brand] = result.current.rows
    expect(root).toMatchObject({ id: null, depth: 0, hasChildren: true, expanded: true })
    expect(brand).toMatchObject({ id: 'brand', depth: 1, hasChildren: true, expanded: false })
  })

  it('expands the path to the folder it opened pointing at', () => {
    const { result } = renderHookWithProviders(() =>
      useFolderTree({ folders: world, value: 'icons' }),
    )
    expect(names(result.current.rows)).toEqual([
      'No folder',
      'Brand',
      'Logos',
      'Icons',
      'Screenshots',
    ])
    expect(result.current.rows[3]).toMatchObject({ id: 'icons', depth: 3, hasChildren: false })
  })

  it('opens and closes a folder, hiding everything under it', () => {
    const { result } = renderHookWithProviders(() =>
      useFolderTree({ folders: world, value: 'icons' }),
    )
    act(() => result.current.toggle('brand'))
    expect(names(result.current.rows)).toEqual(['No folder', 'Brand', 'Screenshots'])
    act(() => result.current.toggle('brand'))
    expect(names(result.current.rows)).toContain('Icons')
  })

  it('collapses the root, leaving one row', () => {
    const { result } = renderHookWithProviders(() =>
      useFolderTree({ folders: world, value: null }),
    )
    act(() => result.current.toggle(null))
    expect(names(result.current.rows)).toEqual(['No folder'])
  })

  it('counts a row among its own siblings rather than among every row', () => {
    const { result } = renderHookWithProviders(() =>
      useFolderTree({ folders: world, value: 'logos' }),
    )
    const logos = result.current.rows.find((row) => row.id === 'logos')!
    expect(logos).toMatchObject({ posInSet: 1, setSize: 1 })
    const shots = result.current.rows.find((row) => row.id === 'shots')!
    expect(shots).toMatchObject({ posInSet: 2, setSize: 2 })
  })

  it('carries the caller’s refusal onto the row it is about', () => {
    const { result } = renderHookWithProviders(() =>
      useFolderTree({
        folders: world,
        value: null,
        refuse: (folder) => (folder.id === 'brand' ? 'Not there.' : null),
      }),
    )
    expect(result.current.rows.find((row) => row.id === 'brand')?.disabledReason).toBe('Not there.')
    expect(result.current.rows[0].disabledReason).toBeNull()
  })

  it('does not hang on a parent chain that loops', () => {
    const looped = [f('x', 'X', 'y'), f('y', 'Y', 'x')]
    const { result } = renderHookWithProviders(() => useFolderTree({ folders: looped, value: 'x' }))
    // Neither is reachable from the root, so the tree shows the root alone
    // rather than walking round for ever.
    expect(names(result.current.rows)).toEqual(['No folder'])
  })
})
```

- [ ] **Step 2: Run to verify it fails**

```bash
npm test --workspace apps/dashboard -- test/media/folder-tree-rows.test.ts
```
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Write the implementation**

Create `apps/dashboard/src/components/media/use-folder-tree.ts`:

```ts
import { useCallback, useState } from 'react'
import type { FolderView } from '@/api/hooks/folders'
import { ancestorIds, childrenOf } from './folder-rules'

/**
 * What the root row is called.
 *
 * "No folder" rather than "All files", the same three words `folder-select.tsx`
 * settled on and for the same reason: on these screens "All files" already
 * means the *unfiltered* view — every file of the project, the ones inside
 * folders included — while this row means the file sits in no folder at all.
 * Two clicks apart, one phrase would have meant "everything" in one place and
 * "nothing" in the other.
 */
export const ROOT_LABEL = 'No folder'

export interface TreeRow {
  /** `null` is the root row. */
  id: string | null
  name: string
  /** 0 for the root row, 1 for a top-level folder. */
  depth: number
  hasChildren: boolean
  expanded: boolean
  /** Why this row cannot be chosen, or `null`. A disabled row still renders. */
  disabledReason: string | null
  posInSet: number
  setSize: number
}

interface Options {
  folders: FolderView[]
  /** What the tree opened pointing at — the path to it starts open. */
  value: string | null
  /** Why a folder cannot be chosen. Only the root is never asked about. */
  refuse?: (folder: FolderView) => string | null
}

/**
 * A flat folder list as a tree's visible rows.
 *
 * The root is a row of its own, holding every top-level folder, so the tree has
 * one top-level item and `aria-setsize` means what it says. Siblings are sorted
 * by name rather than left in the API's insertion order: a tree is read by
 * scanning, and creation time is not an order anybody scans by.
 *
 * Only rows whose every ancestor is open are emitted, which is what makes this
 * an unfolding tree rather than an indented list of everything.
 */
export function useFolderTree({ folders, value, refuse }: Options): {
  rows: TreeRow[]
  toggle: (id: string | null) => void
} {
  // The root starts open: a tree whose only row is "No folder" shows nothing
  // of the thing it exists to choose from.
  const [expanded, setExpanded] = useState<ReadonlySet<string | null>>(() => new Set([null]))
  const [seeded, setSeeded] = useState(false)

  // A render-phase update, the pattern `use-tree-keyboard.ts` already uses:
  // the folders arrive a beat after the dialog opens, and the path to the
  // initial selection has to be open in the *first* frame that can draw it
  // rather than after one where it is collapsed.
  if (!seeded && folders.length > 0) {
    setSeeded(true)
    setExpanded(new Set<string | null>([null, ...ancestorIds(value, folders)]))
  }

  const toggle = useCallback((id: string | null) => {
    setExpanded((was) => {
      const next = new Set(was)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [])

  const rows: TreeRow[] = []
  const byName = (a: FolderView, b: FolderView) => a.name.localeCompare(b.name)

  /** Emits one level, then each open child's. `seen` stops a looped chain. */
  function walk(parentId: string | null, depth: number, seen: Set<string>) {
    const siblings = childrenOf(parentId, folders).sort(byName)
    siblings.forEach((folder, index) => {
      if (seen.has(folder.id)) return
      const children = childrenOf(folder.id, folders)
      const open = expanded.has(folder.id)
      rows.push({
        id: folder.id,
        name: folder.name,
        depth,
        hasChildren: children.length > 0,
        expanded: open && children.length > 0,
        disabledReason: refuse?.(folder) ?? null,
        posInSet: index + 1,
        setSize: siblings.length,
      })
      if (open && children.length > 0) walk(folder.id, depth + 1, new Set(seen).add(folder.id))
    })
  }

  const top = childrenOf(null, folders)
  const rootOpen = expanded.has(null)
  rows.push({
    id: null,
    name: ROOT_LABEL,
    depth: 0,
    hasChildren: top.length > 0,
    expanded: rootOpen && top.length > 0,
    disabledReason: null,
    posInSet: 1,
    setSize: 1,
  })
  if (rootOpen) walk(null, 1, new Set())

  return { rows, toggle }
}
```

- [ ] **Step 4: Run to verify it passes**

```bash
npm test --workspace apps/dashboard -- test/media/folder-tree-rows.test.ts
```
Expected: PASS, all cases.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/use-folder-tree.ts \
        apps/dashboard/test/media/folder-tree-rows.test.ts
git commit -m "feat(media): turn the flat folder list into a tree's visible rows"
```

---

### Task 5: The tree widget

**Files:**
- Create: `apps/dashboard/src/components/media/folder-tree.tsx`
- Create: `apps/dashboard/test/media/folder-tree.test.tsx`

**Interfaces:**
- Consumes: `useFolderTree`, `TreeRow`, `ROOT_LABEL` from `./use-folder-tree`.
- Produces:
  ```ts
  export interface FolderTreeProps {
    folders: FolderView[]
    value: string | null
    onChange: (next: string | null) => void
    /** The tree's accessible name, e.g. "Destination folder". */
    label: string
    /** Why a folder cannot be chosen, or null. */
    refuse?: (folder: FolderView) => string | null
  }
  export function FolderTree(props: FolderTreeProps): ReactElement
  ```

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/media/folder-tree.test.tsx`:

```ts
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FolderView } from '@/api/hooks/folders'
import { FolderTree } from '@/components/media/folder-tree'

const f = (id: string, name: string, parentId: string | null = null) =>
  ({ id, name, parentId }) as FolderView

const world = [
  f('brand', 'Brand'),
  f('logos', 'Logos', 'brand'),
  f('shots', 'Screenshots'),
]

function draw(overrides: Partial<ComponentProps<typeof FolderTree>> = {}) {
  const onChange = vi.fn()
  render(
    <FolderTree
      folders={world}
      value={null}
      onChange={onChange}
      label="Destination folder"
      {...overrides}
    />,
  )
  return { onChange }
}

const rowNames = () =>
  screen.getAllByRole('treeitem').map((row) => row.getAttribute('aria-label') ?? row.textContent)

describe('FolderTree', () => {
  it('is one named tree of rows, with the root selected and holding the rest', () => {
    draw()
    const tree = screen.getByRole('tree', { name: 'Destination folder' })
    expect(tree).toBeInTheDocument()
    const root = screen.getByRole('treeitem', { name: 'No folder' })
    expect(root).toHaveAttribute('aria-selected', 'true')
    expect(root).toHaveAttribute('aria-level', '1')
    expect(root).toHaveAttribute('aria-expanded', 'true')
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    expect(brand).toHaveAttribute('aria-level', '2')
    expect(brand).toHaveAttribute('aria-posinset', '1')
    expect(brand).toHaveAttribute('aria-setsize', '2')
  })

  it('is one tab stop, not one per row', () => {
    draw()
    const rows = screen.getAllByRole('treeitem')
    expect(rows.filter((row) => row.getAttribute('tabindex') === '0')).toHaveLength(1)
    expect(rows[0]).toHaveAttribute('tabindex', '0')
  })

  it('chooses a folder on click', async () => {
    const { onChange } = draw()
    await userEvent.click(screen.getByRole('treeitem', { name: 'Brand' }))
    expect(onChange).toHaveBeenCalledWith('brand')
  })

  it('opens a folder with the right arrow and closes it with the left', async () => {
    draw()
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    brand.focus()
    expect(brand).toHaveAttribute('aria-expanded', 'false')
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveAttribute('aria-expanded', 'true')
    expect(rowNames()).toContain('Logos')
    await userEvent.keyboard('{ArrowLeft}')
    expect(rowNames()).not.toContain('Logos')
  })

  it('walks into an open folder with the right arrow and back out with the left', async () => {
    draw({ value: 'logos' })
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    brand.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('treeitem', { name: 'Logos' })).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveFocus()
  })

  it('moves down and up the visible rows, and to the ends', async () => {
    draw()
    screen.getByRole('treeitem', { name: 'No folder' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveFocus()
    await userEvent.keyboard('{End}')
    expect(screen.getByRole('treeitem', { name: 'Screenshots' })).toHaveFocus()
    await userEvent.keyboard('{Home}')
    expect(screen.getByRole('treeitem', { name: 'No folder' })).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getByRole('treeitem', { name: 'No folder' })).toHaveFocus()
  })

  it('chooses with Enter and with Space', async () => {
    const { onChange } = draw()
    screen.getByRole('treeitem', { name: 'Screenshots' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenCalledWith('shots')
    await userEvent.keyboard(' ')
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('shows a refused folder, says why, and will not choose it', async () => {
    const { onChange } = draw({ refuse: (folder) => (folder.id === 'brand' ? 'Not there.' : null) })
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    expect(brand).toHaveAttribute('aria-disabled', 'true')
    expect(brand).toHaveTextContent('Not there.')
    await userEvent.click(brand)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps a refused row reachable, so its reason can be read', async () => {
    draw({ refuse: (folder) => (folder.id === 'brand' ? 'Not there.' : null) })
    screen.getByRole('treeitem', { name: 'No folder' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveFocus()
  })
})
```

- [ ] **Step 2: Run to verify it fails**

```bash
npm test --workspace apps/dashboard -- test/media/folder-tree.test.tsx
```
Expected: FAIL — the component does not exist.

- [ ] **Step 3: Write the implementation**

Create `apps/dashboard/src/components/media/folder-tree.tsx`:

```tsx
import { useRef, useState, type KeyboardEvent } from 'react'
import { cn } from 'cn'
import { ChevronRight, Folder, FolderOpen } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'
import { useFolderTree, type TreeRow } from './use-folder-tree'

export interface FolderTreeProps {
  /** The project's folders, flat — the same list `useFolders` hands back. */
  folders: FolderView[]
  /** The folder chosen, or `null` for no folder at all. */
  value: string | null
  onChange: (next: string | null) => void
  /** The tree's accessible name: "Destination folder", "Move into". */
  label: string
  /** Why a folder cannot be chosen, or `null`. The root is never refused. */
  refuse?: (folder: FolderView) => string | null
}

/**
 * The project's folders as a tree (spec §5), for the two dialogs whose whole
 * job is choosing one.
 *
 * A flat list of `treeitem`s carrying `aria-level`, `aria-posinset` and
 * `aria-setsize` rather than nested `group`s: both spellings are valid ARIA,
 * and this one keeps the keyboard's idea of "the next row" and the DOM's idea
 * of it the same thing, which is most of what goes wrong in a hand-written
 * tree.
 *
 * One tab stop for the whole widget, moved by the arrows — the roving
 * `tabIndex` the ARIA tree pattern asks for. A dialog whose tree cost one tab
 * press per folder would be a dialog nobody tabs past.
 *
 * `docs/tree.tsx` is deliberately not reused. That tree shows one level at a
 * time keyed on a URL prefix, where the right arrow *navigates* and replaces
 * every row; this one unfolds in place, where the right arrow *expands*. Same
 * key, different meaning, different focus consequences.
 */
export function FolderTree({ folders, value, onChange, label, refuse }: FolderTreeProps) {
  const { rows, toggle } = useFolderTree({ folders, value, refuse })
  const [active, setActive] = useState(0)
  const items = useRef<(HTMLDivElement | null)[]>([])

  // A row can vanish under the tab stop when a folder is collapsed.
  const at = rows.length === 0 ? 0 : Math.min(active, rows.length - 1)

  const move = (index: number) => {
    const next = Math.max(0, Math.min(index, rows.length - 1))
    setActive(next)
    items.current[next]?.focus()
  }

  const choose = (row: TreeRow) => {
    if (row.disabledReason !== null) return
    onChange(row.id)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number, row: TreeRow) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        move(index + 1)
        break
      case 'ArrowUp':
        event.preventDefault()
        move(index - 1)
        break
      case 'Home':
        event.preventDefault()
        move(0)
        break
      case 'End':
        event.preventDefault()
        move(rows.length - 1)
        break
      case 'ArrowRight':
        event.preventDefault()
        // Closed: open it. Already open: step into it, which is always the
        // very next visible row, because that is what "open" put there.
        if (row.hasChildren && !row.expanded) toggle(row.id)
        else if (row.expanded) move(index + 1)
        break
      case 'ArrowLeft':
        event.preventDefault()
        // Open: close it. Otherwise out to the row that contains it — the
        // nearest row above at a shallower depth.
        if (row.expanded) {
          toggle(row.id)
          break
        }
        for (let up = index - 1; up >= 0; up -= 1) {
          if (rows[up].depth < row.depth) {
            move(up)
            break
          }
        }
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        choose(row)
        break
      default:
        break
    }
  }

  return (
    <div
      role="tree"
      aria-label={label}
      className="max-h-64 overflow-y-auto rounded-lg border p-1"
    >
      {rows.map((row, index) => {
        const selected = row.id === value
        const disabled = row.disabledReason !== null
        const Glyph = row.expanded ? FolderOpen : Folder
        return (
          <div
            key={row.id ?? 'root'}
            ref={(node) => {
              items.current[index] = node
            }}
            role="treeitem"
            aria-label={row.name}
            aria-level={row.depth + 1}
            aria-posinset={row.posInSet}
            aria-setsize={row.setSize}
            aria-selected={selected}
            {...(row.hasChildren ? { 'aria-expanded': row.expanded } : {})}
            {...(disabled ? { 'aria-disabled': true } : {})}
            {...(disabled ? { 'aria-describedby': `${rowId(row)}-why` } : {})}
            tabIndex={index === at ? 0 : -1}
            onFocus={() => setActive(index)}
            onKeyDown={(event) => onKeyDown(event, index, row)}
            onClick={() => choose(row)}
            style={{ paddingLeft: `${row.depth * 16 + 4}px` }}
            className={cn(
              'flex items-center gap-1 rounded-md py-1 pr-2 text-sm outline-none',
              'focus-visible:ring-3 focus-visible:ring-ring/50',
              selected && 'bg-accent text-accent-foreground',
              disabled ? 'opacity-60' : 'cursor-default hover:bg-muted/60',
            )}
          >
            {row.hasChildren ? (
              <ChevronRight
                aria-hidden="true"
                onClick={(event) => {
                  // The chevron opens; the row chooses. Without this a click
                  // meant to unfold a folder would also file the batch in it.
                  event.stopPropagation()
                  toggle(row.id)
                }}
                className={cn('size-4 shrink-0 transition-transform', row.expanded && 'rotate-90')}
              />
            ) : (
              <span aria-hidden="true" className="size-4 shrink-0" />
            )}
            <Glyph aria-hidden="true" className="size-4 shrink-0 text-foreground/60" />
            <span className="truncate">{row.name}</span>
            {disabled ? (
              <span id={`${rowId(row)}-why`} className="ml-auto pl-2 text-xs text-muted-foreground">
                {row.disabledReason}
              </span>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/** A stable id per row, for the `aria-describedby` a refused row needs. */
const rowId = (row: TreeRow) => `folder-tree-${row.id ?? 'root'}`
```

- [ ] **Step 4: Run to verify it passes**

```bash
npm test --workspace apps/dashboard -- test/media/folder-tree.test.tsx
```
Expected: PASS, all cases.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/folder-tree.tsx \
        apps/dashboard/test/media/folder-tree.test.tsx
git commit -m "feat(media): show a project's folders as a tree you can walk"
```

---

### Task 6: The upload dialog

**Files:**
- Create: `apps/dashboard/src/components/media/upload-row.tsx`
- Create: `apps/dashboard/src/components/media/upload-dialog.tsx`
- Create: `apps/dashboard/test/media/upload-dialog.test.tsx`

**Interfaces:**
- Consumes: `refuseUpload`, `rowName` from `./upload-checks`; `useFilePreview`; `TypeGlyph`, `TILE_THUMB` from `./asset-tile`; `FolderTree`; `VisibilityToggle`; `useAssetMaxBytes` from `@/api/hooks/assets`; `formatBytes`; the `Dialog` wrappers from `@/components/ui/dialog`.
- Produces:
  ```ts
  export interface QueuedUpload {
    file: File
    alt?: string
    visibility?: 'public' | 'private'
    folderId?: string | null
  }
  export interface UploadDialogProps {
    slug: string
    open: boolean
    onOpenChange: (open: boolean) => void
    files: File[]
    defaultFolderId: string | null
    folders: FolderView[]
    accept?: string[]
    maxBytes?: number
    widget?: FileWidget
    onConfirm: (items: QueuedUpload[]) => void
  }
  export function UploadDialog(props: UploadDialogProps): ReactElement
  ```
  `QueuedUpload` lives in `upload-dialog.tsx` and is re-exported by `use-upload-queue.ts` in Task 7.

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/media/upload-dialog.test.tsx`:

```tsx
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FolderView } from '@/api/hooks/folders'
import { UploadDialog, type QueuedUpload } from '@/components/media/upload-dialog'
import { fx } from '../msw/fixtures'
import { renderWithProviders } from '../render'

const f = (id: string, name: string, parentId: string | null = null) =>
  ({ id, name, parentId }) as FolderView
const folders = [f('brand', 'Brand'), f('logos', 'Logos', 'brand')]

const png = (name: string) => new File([fx.pngBytes2x2], name, { type: 'image/png' })
const pdf = (name: string) => new File([new Uint8Array(4)], name, { type: 'application/pdf' })
const huge = (name: string) => {
  const made = png(name)
  Object.defineProperty(made, 'size', { value: 99_000_000_000 })
  return made
}

async function open(files: File[], overrides: Record<string, unknown> = {}) {
  const onConfirm = vi.fn<(items: QueuedUpload[]) => void>()
  const onOpenChange = vi.fn()
  await renderWithProviders(
    <UploadDialog
      slug="acme"
      open
      onOpenChange={onOpenChange}
      files={files}
      defaultFolderId={null}
      folders={folders}
      onConfirm={onConfirm}
      {...overrides}
    />,
  )
  await screen.findByRole('dialog', { name: 'Upload files' })
  return { onConfirm, onOpenChange }
}

const confirm = () => screen.getByRole('button', { name: /^Upload \d+ file/ })

describe('the upload dialog', () => {
  it('lists a row per file and counts them on the button', async () => {
    await open([png('hero.png'), pdf('terms.pdf')])
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('hero.png')).toBeInTheDocument()
    expect(confirm()).toHaveAccessibleName('Upload 2 files')
  })

  it('says "1 file" rather than "1 files"', async () => {
    await open([png('hero.png')])
    expect(confirm()).toHaveAccessibleName('Upload 1 file')
  })

  it('sends the destination, the visibility and each row’s own alt text', async () => {
    const { onConfirm } = await open([png('hero.png'), pdf('terms.pdf')])
    await userEvent.click(screen.getByRole('treeitem', { name: 'Brand' }))
    await userEvent.selectOptions(screen.getByLabelText('Visibility'), 'private')
    const [first, second] = screen.getAllByLabelText(/^Alt text for /)
    await userEvent.type(first, 'A wide shot of the lobby')
    await userEvent.type(second, 'The terms')
    await userEvent.click(confirm())
    expect(onConfirm).toHaveBeenCalledWith([
      {
        file: expect.objectContaining({ name: 'hero.png' }),
        alt: 'A wide shot of the lobby',
        visibility: 'private',
        folderId: 'brand',
      },
      {
        file: expect.objectContaining({ name: 'terms.pdf' }),
        alt: 'The terms',
        visibility: 'private',
        folderId: 'brand',
      },
    ])
  })

  it('leaves alt out entirely when nobody typed one', async () => {
    const { onConfirm } = await open([png('hero.png')])
    await userEvent.click(confirm())
    expect(onConfirm.mock.calls[0][0][0].alt).toBeUndefined()
  })

  it('opens pointing at the folder it was told to', async () => {
    await open([png('hero.png')], { defaultFolderId: 'logos' })
    expect(screen.getByRole('treeitem', { name: 'Logos' })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows a refused file with its reason and leaves it out of the upload', async () => {
    const { onConfirm } = await open([png('hero.png'), huge('enormous.png')], {
      maxBytes: 1_000,
    })
    const rows = screen.getAllByRole('listitem')
    expect(within(rows[1]).getByRole('alert')).toHaveTextContent(
      'this field allows at most 1 KB',
    )
    expect(confirm()).toHaveAccessibleName('Upload 1 file')
    await userEvent.click(confirm())
    expect(onConfirm.mock.calls[0][0]).toHaveLength(1)
  })

  it('lists every reason and offers no upload when nothing can go', async () => {
    await open([huge('a.png'), huge('b.png')], { maxBytes: 1_000 })
    expect(screen.getAllByRole('alert')).toHaveLength(2)
    expect(screen.getByRole('button', { name: /^Upload/ })).toBeDisabled()
  })

  it('drops one row without touching the others', async () => {
    await open([png('hero.png'), pdf('terms.pdf')])
    await userEvent.click(screen.getByRole('button', { name: 'Remove hero.png' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(confirm()).toHaveAccessibleName('Upload 1 file')
  })

  it('appends files chosen from Add files', async () => {
    await open([png('hero.png')])
    const input = screen
      .getByRole('dialog')
      .querySelector('input[type="file"]') as HTMLInputElement
    await userEvent.upload(input, pdf('terms.pdf'))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
  })

  it('confirms nothing on Cancel', async () => {
    const { onConfirm, onOpenChange } = await open([png('hero.png')])
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('closes itself once it has confirmed', async () => {
    const { onOpenChange } = await open([png('hero.png')])
    await userEvent.click(confirm())
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
```

> `renderWithProviders` may not exist under that name in `test/render.tsx`. Read the file first and use whatever it exports for rendering a bare component inside the QueryClient and router providers; if only `renderRoute` exists, add a sibling export rather than rendering without providers — `useAssetMaxBytes` needs the QueryClient.

- [ ] **Step 2: Run to verify it fails**

```bash
npm test --workspace apps/dashboard -- test/media/upload-dialog.test.tsx
```
Expected: FAIL — the component does not exist.

- [ ] **Step 3: Write `upload-row.tsx`**

```tsx
import { useId } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatBytes } from '@/lib/format-bytes'
import { TILE_THUMB, TypeGlyph } from './asset-tile'
import { useFilePreview } from './use-file-preview'

/** The API's own cap, the number `asset-details-form.tsx` already states. */
const MAX_ALT = 500

export interface UploadRowProps {
  file: File
  /** The name as §3.1 will leave it — never the raw one, never empty. */
  name: string
  /** Why this file cannot go up, or `null`. */
  refusal: string | null
  alt: string
  onAlt: (next: string) => void
  onRemove: () => void
}

/**
 * One file waiting to be uploaded: what it looks like, what it is called, how
 * big it is, and what to say about it.
 *
 * Both controls are named by their file. Ten rows mean ten alt boxes and ten
 * Remove buttons, and a list of identically named controls is a list nobody
 * can navigate by name — the same trade `upload-panel.tsx` already makes.
 *
 * A refused row keeps its preview and its name and loses its alt box: there is
 * nothing to describe, because nothing is going anywhere. The sentence is
 * `role="alert"` so it is heard once, where the file is.
 */
export function UploadRow({ file, name, refusal, alt, onAlt, onRemove }: UploadRowProps) {
  const preview = useFilePreview(file)
  const altId = useId()

  return (
    <li className="flex items-start gap-3 border-b p-3 last:border-b-0">
      <div className={cn('w-20 shrink-0', TILE_THUMB)}>
        {preview === null ? (
          <TypeGlyph mime={file.type} name={file.name} />
        ) : (
          // Decorative: the row is already named by the file's name, and
          // reading the picture as well would announce the file twice.
          <img src={preview} alt="" role="presentation" className="size-full object-contain" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium" title={name}>
            {name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatBytes(file.size)}
          </span>
        </div>
        {refusal === null ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={altId} className="text-xs font-medium text-muted-foreground">
              {`Alt text for ${name}`}
            </label>
            <Input
              id={altId}
              value={alt}
              maxLength={MAX_ALT}
              onChange={(event) => onAlt(event.target.value)}
            />
          </div>
        ) : (
          <p role="alert" className="text-sm text-destructive">
            {refusal}
          </p>
        )}
      </div>
      <Button size="sm" variant="ghost" aria-label={`Remove ${name}`} onClick={onRemove}>
        Remove
      </Button>
    </li>
  )
}
```

- [ ] **Step 4: Write `upload-dialog.tsx`**

```tsx
import { useState } from 'react'
import { useAssetMaxBytes } from '@/api/hooks/assets'
import type { FolderView } from '@/api/hooks/folders'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { FileWidget } from '@/lib/mime'
import { FolderTree } from './folder-tree'
import { refuseUpload, rowName } from './upload-checks'
import { UploadRow } from './upload-row'
import { VisibilityToggle, type AssetVisibility } from './visibility-toggle'

/** One file with everything about it already decided. What the queue takes. */
export interface QueuedUpload {
  file: File
  /** What the dialog's alt box holds, or absent when it holds nothing. */
  alt?: string
  visibility?: 'public' | 'private'
  folderId?: string | null
}

export interface UploadDialogProps {
  slug: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The files this dialog opened with. Replaced, not merged, on each open. */
  files: File[]
  /** Where it starts pointing: the open folder, or the tile that was dropped on. */
  defaultFolderId: string | null
  folders: FolderView[]
  /** The field's own type list, where a form field's picker opened this. */
  accept?: string[]
  /** The field's own size bound. */
  maxBytes?: number
  /** Which widget is asking, for the refusal sentence when there is no `accept`. */
  widget?: FileWidget
  onConfirm: (items: QueuedUpload[]) => void
}

/**
 * Where an upload is decided (spec §4): one destination, one privacy, and a
 * preview and an alt box per file.
 *
 * Everything lives in `Body`, which Radix mounts on open and unmounts on
 * close — the same trick `asset-picker.tsx` uses, and not a detail here: the
 * previews are object URLs, and a dialog that kept its body between opens
 * would pin every URL of every batch anybody ever cancelled for the life of
 * the tab. Unmounting is also what makes a reopened dialog a fresh one rather
 * than the last batch left where somebody abandoned it.
 *
 * Nothing is sent from here. Confirming hands the rows to the queue and
 * closes; the panel behind is what reports what happens next.
 */
export function UploadDialog({ open, onOpenChange, ...rest }: UploadDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl" bodyClassName="flex flex-col overflow-hidden">
        <Body onOpenChange={onOpenChange} {...rest} />
      </DialogContent>
    </Dialog>
  )
}

interface Row {
  /** Stable for the life of the dialog, so typing in one row does not remount another. */
  key: string
  file: File
  name: string
  alt: string
}

let nextKey = 0

function Body({
  slug,
  files,
  defaultFolderId,
  folders,
  accept,
  maxBytes,
  widget,
  onConfirm,
  onOpenChange,
}: Omit<UploadDialogProps, 'open'>) {
  const cap = useAssetMaxBytes(slug)
  const [rows, setRows] = useState<Row[]>(() => files.map(toRow))
  const [folderId, setFolderId] = useState<string | null>(defaultFolderId)
  const [visibility, setVisibility] = useState<AssetVisibility>('public')

  const checked = rows.map((row) => ({
    row,
    refusal: refuseUpload(row.file, row.name, { cap, accept, maxBytes, widget }),
  }))
  const sendable = checked.filter((entry) => entry.refusal === null)

  const add = (chosen: File[]) => setRows((was) => [...was, ...chosen.map(toRow)])

  return (
    <>
      <DialogHeader>
        <DialogTitle>Upload files</DialogTitle>
        <DialogDescription>Choose where these files go and how they are served.</DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-4 overflow-y-auto">
        <div className="flex flex-wrap items-start gap-6">
          <div className="flex min-w-60 flex-1 flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">Destination</span>
            <FolderTree
              folders={folders}
              value={folderId}
              onChange={setFolderId}
              label="Destination folder"
            />
          </div>
          <VisibilityToggle
            id="upload-dialog-visibility"
            value={visibility}
            onChange={setVisibility}
          />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              Describe what each image shows. Leave blank for decoration.
            </p>
            <Button variant="outline" size="sm" asChild>
              <label>
                Add files
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  onChange={(event) => {
                    add(Array.from(event.target.files ?? []))
                    // So the same file can be chosen twice: a `change` only
                    // fires when the value changes.
                    event.target.value = ''
                  }}
                />
              </label>
            </Button>
          </div>
          <ul className="rounded-xl border">
            {checked.map(({ row, refusal }) => (
              <UploadRow
                key={row.key}
                file={row.file}
                name={row.name}
                refusal={refusal}
                alt={row.alt}
                onAlt={(next) =>
                  setRows((was) => was.map((r) => (r.key === row.key ? { ...r, alt: next } : r)))
                }
                onRemove={() => setRows((was) => was.filter((r) => r.key !== row.key))}
              />
            ))}
          </ul>
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button
          disabled={sendable.length === 0}
          onClick={() => {
            onConfirm(
              sendable.map(({ row }) => ({
                file: row.file,
                // An empty box sends no alt at all rather than `""`, which the
                // API would store as an alt of nothing — the same distinction
                // `asset-details-form.tsx` draws when it sends `null`.
                ...(row.alt.trim() === '' ? {} : { alt: row.alt }),
                visibility,
                folderId,
              })),
            )
            onOpenChange(false)
          }}
        >
          {`Upload ${sendable.length} file${sendable.length === 1 ? '' : 's'}`}
        </Button>
      </DialogFooter>
    </>
  )
}

const toRow = (file: File): Row => ({
  key: `f${(nextKey += 1)}`,
  file,
  name: rowName(file),
  alt: '',
})
```

> The `Button asChild` + `<label>` pairing above is how this repo opens a file input from a styled control if `Button` forwards `asChild`. Check `@/components/ui/button` first: if it has no `asChild`, use a plain `<Button onClick={() => inputRef.current?.click()}>` beside a hidden `<input ref={inputRef} type="file" multiple hidden />`, matching what `media.tsx` already does.

- [ ] **Step 5: Run to verify it passes**

```bash
npm test --workspace apps/dashboard -- test/media/upload-dialog.test.tsx
```
Expected: PASS, all cases.

- [ ] **Step 6: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/upload-dialog.tsx \
        apps/dashboard/src/components/media/upload-row.tsx \
        apps/dashboard/test/media/upload-dialog.test.tsx
git commit -m "feat(media): decide an upload before it starts, not after"
```

---

### Task 7: The queue takes decided items

**Files:**
- Modify: `apps/dashboard/src/components/media/use-upload-queue.ts`
- Modify: `apps/dashboard/test/media/upload-queue.test.tsx`

**Interfaces:**
- Consumes: `QueuedUpload` from `./upload-dialog`.
- Produces:
  ```ts
  export type { QueuedUpload } from './upload-dialog'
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
    alt?: string
  }
  // useUploadQueue({ slug, onUploaded }) → { rows, add, dismiss, retry, summary }
  // add(items: QueuedUpload[]): void
  ```

**Breaking change.** Every existing caller passes `File[]`. Tasks 8 and 9 fix `media.tsx` and `asset-picker.tsx`; this task fixes the queue and its own tests. Between this commit and Task 8's the app does not typecheck — that is expected and the two tasks land back to back.

- [ ] **Step 1: Change the queue**

In `use-upload-queue.ts`:

1. Delete `accept`, `maxBytes`, `widget`, `visibility` and `folderId` from `Options`, leaving `{ slug, onUploaded? }`.
2. Delete the `useAssetMaxBytes` import and the `cap` line.
3. Delete the `refuseUpload` import and the re-export line added in Task 1; keep `rowName`.
4. Add `alt?: string` to `UploadRow`, documented beside the two fields that already follow the same rule:

```ts
  /**
   * What the dialog's alt box held, fixed when `add()` created the row — the
   * same capture-at-enqueue rule `visibility` and `folderId` follow. `retry()`
   * replays it for free.
   */
  alt?: string
```

5. Replace `add`:

```ts
  /**
   * Rows for files somebody has already decided about.
   *
   * No checks here any more: the upload dialog is the gate (spec §3.1), and it
   * is the only thing that calls this. A second copy of the refusals in the
   * sender would be a branch nothing could ever take.
   */
  function add(items: QueuedUpload[]) {
    const fresh: UploadRow[] = items.map(({ file, alt, visibility, folderId }) => ({
      id: `u${(nextRow += 1)}`,
      file,
      name: rowName(file),
      status: 'queued',
      progress: 0,
      message: null,
      retryable: false,
      // Fixed now, at enqueue: see `UploadRow.visibility`.
      visibility,
      folderId,
      alt,
    }))
    commit([...queue.current, ...fresh])
    pump()
  }
```

6. In `send`, pass the alt:

```ts
    mutateAsync({
      file: row.file,
      alt: row.alt,
      visibility: row.visibility,
      folderId: row.folderId,
      signal: controller.signal,
      onProgress: (loaded, total) =>
        patch(row.id, { progress: total > 0 ? Math.round((loaded / total) * 100) : 0 }),
    })
```

7. Re-export the item type so callers have one import:

```ts
export type { QueuedUpload } from './upload-dialog'
```

- [ ] **Step 2: Add the alt test to the queue's own suite**

The queue's page-level tests move to Task 8. What belongs here is the one thing only the queue can prove — that `alt` reaches the wire and survives a retry. Add to `test/media/upload-queue.test.tsx`, using `renderHookWithProviders` so the dialog is not in the way:

```tsx
it('sends the alt text it was handed, and again on a retry', async () => {
  let attempt = 0
  server.use(
    http.post(ASSETS, async ({ request }) => {
      attempt += 1
      if (attempt === 1) return new HttpResponse(null, { status: 503 })
      return undefined
    }),
  )
  const { result } = renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))
  const seen: string[] = []
  server.events.on('request:start', ({ request }) => {
    if (request.method !== 'POST') return
    void request
      .clone()
      .formData()
      .then((form) => seen.push(String(form.get('alt') ?? '')))
  })

  act(() => result.current.add([{ file: png2('hero.png'), alt: 'The lobby' }]))
  await waitFor(() => expect(result.current.rows[0].status).toBe('failed'))
  act(() => result.current.retry(result.current.rows[0].id))
  await waitFor(() => expect(result.current.rows[0].status).toBe('done'))

  expect(seen).toEqual(['The lobby', 'The lobby'])
})
```

> `request.formData()` 500s in jsdom for the *handler*, which is why the MSW double hand-parses multipart. Reading it off a cloned request in a test listener is a different path — if it throws here too, read the body with the double's own `parseMultipart` helper from `test/msw/handlers.ts` instead, or assert through `state.assets[0].alt` after the upload lands.

- [ ] **Step 3: Rewrite the queue tests that went through the page**

Every test in `upload-queue.test.tsx` that calls `openMedia()` and then `userEvent.upload(input, …)` now opens a dialog instead of uploading. Two choices per test:

- **Tests about the queue** (concurrency, abort on dismiss, retry, the summary sentence, the 429 sentence): convert to `renderHookWithProviders(() => useUploadQueue({ slug: 'acme' }))` and drive `add` / `dismiss` / `retry` directly. They are clearer for it.
- **Tests about the page** (a drop opening the dialog, the panel appearing, the grid refreshing): move to `test/media/media-page.test.tsx` in Task 8.
- **Tests about pre-flight refusals** (over the cap, the field's accept): delete. Task 1 moved them to `upload-checks.test.ts`, and Task 6 covers the dialog's rendering of them.

- [ ] **Step 4: Run**

```bash
npm test --workspace apps/dashboard -- test/media/upload-queue.test.tsx
```
Expected: PASS. `npm test --workspace apps/dashboard` as a whole will still be red — `media.tsx` and `asset-picker.tsx` do not compile yet. That is Task 8 and Task 9.

- [ ] **Step 5: Commit** (lint after Task 8, when the tree compiles again)

```bash
git add apps/dashboard/src/components/media/use-upload-queue.ts \
        apps/dashboard/test/media/upload-queue.test.tsx
git commit -m "refactor(media): make the queue a sender rather than a gate"
```

---

### Task 8: The Media page opens the dialog

**Files:**
- Modify: `apps/dashboard/src/routes/_app/p.$project/media.tsx`
- Modify: `apps/dashboard/src/components/media/drop-zone.tsx`
- Modify: `apps/dashboard/test/media/media-page.test.tsx`

**Interfaces:**
- Consumes: `UploadDialog`, `QueuedUpload`; the queue's new `add(items)`.
- Produces: the page's `openUpload(files, folderId)` shape, which Task 10 reuses for drops on tiles.

- [ ] **Step 1: Change the page**

In `media.tsx`:

1. Delete `uploadVisibility` / `setUploadVisibility` and the `VisibilityToggle` from `uploadControls`, which becomes:

```tsx
  const uploadControls = (
    <div className="flex items-end gap-3">
      {uploadButton}
      <NewFolder slug={project.slug} parentId={folderId} />
    </div>
  )
```

2. Add the pending state and the one way in:

```tsx
  // What the dialog is about to ask about: the files somebody chose or
  // dropped, and where the gesture said they should go. `null` is "no dialog".
  // The files and the destination travel together because a drop on a folder
  // tile decides both at once (spec §3.1).
  const [pending, setPending] = useState<{ files: File[]; folderId: string | null } | null>(null)
  const openUpload = (files: File[], into: string | null = folderId) => {
    if (files.length > 0) setPending({ files, folderId: into })
  }
```

3. `useUploadQueue({ slug: project.slug })` — no visibility, no folder.
4. The Upload button and the hidden input both feed `openUpload`:

```tsx
        onChange={(event) => {
          openUpload(Array.from(event.target.files ?? []))
          event.target.value = ''
        }}
```

5. `<DropZone onFiles={(files) => openUpload(files)} …>` — the page's own folder is the default, which is what the old queue captured anyway.
6. Render the dialog just before `<AssetSheet>`:

```tsx
      {pending === null ? null : (
        <UploadDialog
          slug={project.slug}
          open
          onOpenChange={(next) => {
            if (!next) setPending(null)
          }}
          files={pending.files}
          defaultFolderId={pending.folderId}
          folders={allFolders}
          onConfirm={queue.add}
        />
      )}
```

- [ ] **Step 2: Change the drop zone's copy**

In `drop-zone.tsx`, the overlay reads `Drop files to upload` rather than `Drop to upload` — a drag of a tile is now also a drop somebody might be making, and the sentence has to say which kind this target takes. Add, above `carriesFiles`:

```ts
/**
 * Whether a drag carries files from outside the page, rather than text, a
 * link, or one of this page's own tiles.
 *
 * `Files` is the browser's own entry and nothing but an OS drag has it: a tile
 * picked up by `use-drag-move.ts` carries `application/x-quillet-asset` or
 * `application/x-quillet-folder` and nothing else, so dragging a file across
 * the page never raises this overlay.
 */
```

- [ ] **Step 3: Write the page's tests**

In `test/media/media-page.test.tsx`, add a describe block. `openMedia` and the `png2` helpers come across from `upload-queue.test.tsx`:

```tsx
describe('uploading through the dialog', () => {
  it('opens the dialog for a chosen file and uploads nothing until it is confirmed', async () => {
    const { input } = await openMedia()
    let posted = 0
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST') posted += 1
    })

    await userEvent.upload(input, png2('hero.png'))
    await screen.findByRole('dialog', { name: 'Upload files' })
    expect(posted).toBe(0)
    expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }))
    const row = await screen.findByRole('listitem', { name: 'hero.png' })
    await waitFor(() => expect(within(row).getByText('Uploaded')).toBeInTheDocument())
    expect(screen.queryByRole('dialog', { name: 'Upload files' })).toBeNull()
  })

  it('opens the dialog for a drop over the page, and says so while dragging', async () => {
    await openMedia()
    const target = screen.getByTestId('media-drop-target')
    const transfer = { files: [png2('dropped.png')], types: ['Files'] }
    target.dispatchEvent(
      Object.assign(new Event('dragenter', { bubbles: true }), { dataTransfer: transfer }),
    )
    expect(await screen.findByText('Drop files to upload')).toBeInTheDocument()
    target.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
        dataTransfer: transfer,
      }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Upload files' })
    expect(within(dialog).getByText('dropped.png')).toBeInTheDocument()
    expect(screen.queryByText('Drop files to upload')).toBeNull()
  })

  it('starts the dialog pointing at the folder being viewed', async () => {
    const { input } = await openMedia()
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    await userEvent.upload(input, png2('hero.png'))
    await screen.findByRole('dialog', { name: 'Upload files' })
    expect(screen.getByRole('treeitem', { name: 'Brand' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('files an upload where the dialog says, not where the page stands', async () => {
    const { input } = await openMedia()
    await userEvent.upload(input, png2('hero.png'))
    await screen.findByRole('dialog', { name: 'Upload files' })
    await userEvent.click(screen.getByRole('treeitem', { name: 'Brand' }))
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }))
    await waitFor(() => {
      const made = state.assets.find((asset) => asset.name === 'hero.png')
      expect(made?.folderId).toBe(state.folders[0].id)
    })
  })
})
```

> `state.folders[0]` is `Brand` — `state.ts` seeds `Brand` then `Logos` inside it. Confirm with `state.folders.find(f => f.name === 'Brand')` if the order ever changes.

- [ ] **Step 4: Run the whole dashboard suite**

```bash
npm test --workspace apps/dashboard
```
Expected: everything except `asset-picker.test.tsx` PASSES. The picker is Task 9.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/routes/_app/p.\$project/media.tsx \
        apps/dashboard/src/components/media/drop-zone.tsx \
        apps/dashboard/test/media/media-page.test.tsx
git commit -m "feat(media): a drop asks where the files go instead of answering for you"
```

---

### Task 9: The picker opens the same dialog

**Files:**
- Modify: `apps/dashboard/src/components/media/asset-picker.tsx`
- Modify: `apps/dashboard/test/media/asset-picker.test.tsx`

- [ ] **Step 1: Change the picker**

The same five edits Task 8 made to `media.tsx`, with two differences:

- The dialog carries the field's own limits through: `accept={accept}`, `maxBytes={maxBytes}`, `widget={widget}`.
- It renders nested inside the picker's `DialogContent`. Radix stacks dialogs; the upload dialog takes focus and Escape closes it back to the picker rather than closing both.

Delete the picker's `uploadVisibility` state and its `VisibilityToggle`, and keep the Upload button where it is — it now calls `fileInput.current?.click()`, whose `onChange` calls `openUpload`.

- [ ] **Step 2: Update the picker's tests**

Its two upload tests (around `asset-picker.test.tsx:47` and `:418`) now go through the dialog. Add the confirm step, and one new test:

```tsx
it('uploads through the same dialog, on top of the picker, and leaves the picker open', async () => {
  await openPicker()
  const input = screen.getByRole('dialog').querySelector('input[type="file"]') as HTMLInputElement
  await userEvent.upload(input, png2('hero.png'))
  await screen.findByRole('dialog', { name: 'Upload files' })
  await userEvent.click(screen.getByRole('button', { name: 'Upload 1 file' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Upload files' })).toBeNull())
  // The picker is still there, now listing the file that just landed.
  expect(await screen.findByRole('dialog', { name: /Choose/ })).toBeInTheDocument()
})
```

> `openPicker` and the picker dialog's accessible name are already in that file — reuse them rather than inventing new ones.

- [ ] **Step 3: Run the whole suite**

```bash
npm test --workspace apps/dashboard
```
Expected: all green.

- [ ] **Step 4: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/asset-picker.tsx \
        apps/dashboard/test/media/asset-picker.test.tsx
git commit -m "feat(media): give the picker's Upload the same dialog the page has"
```

---

### Task 10: Drag a file into a folder

**Files:**
- Create: `apps/dashboard/src/components/media/use-drag-move.ts`
- Create: `apps/dashboard/src/components/media/use-move-into.ts`
- Create: `apps/dashboard/src/components/media/move-alert.tsx`
- Modify: `apps/dashboard/src/components/media/asset-tile.tsx`
- Modify: `apps/dashboard/src/components/media/asset-grid.tsx`
- Modify: `apps/dashboard/src/components/media/folder-tile.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/media.tsx`
- Create: `apps/dashboard/test/media/drag-move.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  // use-drag-move.ts
  export const ASSET_TYPE = 'application/x-quillet-asset'
  export const FOLDER_TYPE = 'application/x-quillet-folder'
  export interface DragPayload { kind: 'asset' | 'folder'; id: string }
  export function draggingNow(): DragPayload | null
  export function dragSourceProps(payload: DragPayload): {
    draggable: true
    onDragStart: (event: DragEvent<HTMLElement>) => void
    onDragEnd: () => void
  }
  export interface DropTargetOptions {
    accepts: (payload: DragPayload) => boolean
    onMove: (payload: DragPayload) => void
    onFiles?: (files: File[]) => void
  }
  export function useDropTarget(options: DropTargetOptions): {
    over: boolean
    props: Record<string, (event: DragEvent<HTMLElement>) => void>
  }

  // use-move-into.ts
  export function useMoveInto(
    slug: string,
    folders: FolderView[],
    assetFolderId?: (id: string) => string | null | undefined,
  ): {
    moveInto: (payload: DragPayload, into: string | null) => void
    /** Whether this drop is one the client already knows is legal. */
    canMoveInto: (payload: DragPayload, into: string | null) => boolean
    refusal: string | null
    clearRefusal: () => void
  }

  // move-alert.tsx
  export function MoveAlert({ message }: { message: string | null }): ReactElement | null
  ```
- `FolderTile` gains `onMoveInto?`, `canMoveInto?` and `onFilesDropped?`.
- `AssetTile` and `AssetGrid` gain `draggable?: boolean` (default `false`).

**A ruling this task settles.** Spec §7.1 says a cycle is *prevented, never
reported*. So a target that the client already knows cannot take a drag simply
does not accept it: no highlight, `dropEffect` none, nothing happens on
release, and no alert. `CANNOT_NEST_IN_SELF`, `CANNOT_NEST_IN_OWN` and
`TOO_DEEP` are therefore the **tree's disabled-row reasons** (Task 12), never
the alert's text. `MoveAlert` only ever shows a refusal the server gave —
which in practice means a duplicate sibling name, and a depth the client's
list was too stale to see.

A consequence worth knowing before writing tests: **"a folder inside its own
descendant" is unreachable by drag on this page.** Tiles show only the direct
children of the folder being viewed, so an ancestor's tile and a descendant's
tile are never on screen together, and the breadcrumb's crumbs are drop
targets rather than drag sources. The only cycle a drag can attempt is a
folder onto its own tile, which `canMoveInto` refuses silently. The
descendant case is covered by `folder-rules.test.ts` (Task 2) and reachable in
the UI only through Move to… (Task 12), where the row is disabled.

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/media/drag-move.test.tsx`:

```tsx
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { dataTransfer } from '../builder/world'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const ASSET_TYPE = 'application/x-quillet-asset'

async function openMedia() {
  const utils = await renderRoute('/p/acme/media')
  await screen.findByRole('list', { name: 'Files' })
  return utils
}

/** The folder called this, from the seeded world. */
const folderNamed = (name: string) => state.folders.find((folder) => folder.name === name)!

/** A folder's card — the wrapper that carries the drop handlers, not its button. */
const folderTile = (name: string) =>
  screen.getByRole('button', { name }).closest('[data-testid="folder-tile"]')!

/** A file's card. The tile's accessible name is the file's name plus its meta. */
const assetTile = (name: string) => screen.getByRole('button', { name: new RegExp(name) })

/** Pick a card up, drag it over a target, and let go. Answers the transfer. */
function dragOnto(source: Element, target: Element) {
  const data = dataTransfer()
  fireEvent.dragStart(source, { dataTransfer: data })
  fireEvent.dragEnter(target, { dataTransfer: data })
  fireEvent.dragOver(target, { dataTransfer: data })
  fireEvent.drop(target, { dataTransfer: data })
  fireEvent.dragEnd(source, { dataTransfer: data })
  return data
}

/**
 * How many PATCHes the double has been sent, by kind.
 *
 * Counted off the request rather than off `state`, because what several of
 * these tests pin is that *nothing was asked* — and a request that changes
 * nothing leaves `state` looking exactly like a request that was never made.
 */
function countPatches(): { assets: number; folders: number } {
  const seen = { assets: 0, folders: 0 }
  server.events.on('request:start', ({ request }) => {
    if (request.method !== 'PATCH') return
    const { pathname } = new URL(request.url)
    if (/\/assets\/[^/]+$/.test(pathname)) seen.assets += 1
    if (/\/folders\/[^/]+$/.test(pathname)) seen.folders += 1
  })
  return seen
}

// The listeners above are per-test and msw keeps them across one, so a later
// test would otherwise be counting into an object nobody reads.
afterEach(() => server.events.removeAllListeners())

/** Long enough for a request this test says must not exist to have been made. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('dragging a file into a folder', () => {
  it('files it there', async () => {
    await openMedia()
    dragOnto(assetTile(state.assets[0].name), folderTile('Brand'))
    await waitFor(() => expect(state.assets[0].folderId).toBe(folderNamed('Brand').id))
  })

  it('carries the asset id, and nothing a browser would take for a file drag', async () => {
    await openMedia()
    const data = dragOnto(assetTile(state.assets[0].name), folderTile('Brand'))
    expect(data.getData(ASSET_TYPE)).toBe(state.assets[0].id)
    expect([...data.types]).not.toContain('Files')
  })

  it('asks nothing when the file is already in that folder', async () => {
    state.assets[0].folderId = folderNamed('Brand').id
    await openMedia()
    const patches = countPatches()
    dragOnto(assetTile(state.assets[0].name), folderTile('Brand'))
    await settle()
    expect(patches.assets).toBe(0)
  })

  it('takes a file back to the root through the All files crumb', async () => {
    state.assets[0].folderId = folderNamed('Brand').id
    await openMedia()
    dragOnto(assetTile(state.assets[0].name), screen.getByRole('button', { name: 'All files' }))
    await waitFor(() => expect(state.assets[0].folderId).toBeNull())
  })

  it('leaves a file alone when it is dropped on nothing in particular', async () => {
    await openMedia()
    const patches = countPatches()
    const grid = screen.getByRole('list', { name: 'Files' })
    dragOnto(assetTile(state.assets[0].name), grid)
    await settle()
    expect(patches.assets).toBe(0)
  })
})
```

> Two things about the seeded world this file leans on: `state.ts` creates
> `Brand` at the root and `Logos` inside it, so both the tile and the
> breadcrumb have something to be; and the `All files` crumb renders only once
> the project has a folder, which it does.
>
> The `takes a file back to the root` case needs Task 11's breadcrumb targets.
> Leave it in the file and expect it red until Task 11 — or, if a red test in a
> committed task is unacceptable, move that one `it` into Task 11's step and
> commit the rest here.

- [ ] **Step 2: Run to verify it fails**

```bash
npm test --workspace apps/dashboard -- test/media/drag-move.test.tsx
```
Expected: FAIL — nothing is draggable and no tile takes a drop.

- [ ] **Step 3: Write `use-drag-move.ts`**

```ts
import { useRef, useState, type DragEvent } from 'react'

export const ASSET_TYPE = 'application/x-quillet-asset'
export const FOLDER_TYPE = 'application/x-quillet-folder'

export interface DragPayload {
  kind: 'asset' | 'folder'
  id: string
}

/**
 * The drag this document started, or `null`.
 *
 * `dataTransfer.getData` answers `''` anywhere but a `drop` handler — by
 * design, so a page cannot read what is merely passing over it — while
 * `types` stays readable throughout. That gives a target the drag's *kind* on
 * `dragover` but never its *id*, and "this folder cannot go inside itself"
 * needs the id to decide how the target should look before anybody lets go.
 *
 * Every same-document drag passes through `dragSourceProps` below, so this is
 * always populated for exactly the drags whose id we want. The `drop` handler
 * still re-reads `dataTransfer` and trusts that: this is for appearances.
 */
let dragging: DragPayload | null = null

export function draggingNow(): DragPayload | null {
  return dragging
}

/** What an element spreads to be picked up. */
export function dragSourceProps(payload: DragPayload) {
  return {
    draggable: true as const,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      dragging = payload
      const type = payload.kind === 'asset' ? ASSET_TYPE : FOLDER_TYPE
      // Safari refuses to start a drag that sets nothing, and the type is what
      // every target reads to tell our drags from an OS file drop.
      event.dataTransfer.setData(type, payload.id)
      event.dataTransfer.effectAllowed = 'move'
    },
    onDragEnd: () => {
      dragging = null
    },
  }
}

/** Whether a drag carries files from outside the page. */
const carriesFiles = (event: DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files')

/** The payload a drop actually carried, read the one moment it can be. */
function readPayload(event: DragEvent): DragPayload | null {
  const asset = event.dataTransfer?.getData(ASSET_TYPE)
  if (asset) return { kind: 'asset', id: asset }
  const folder = event.dataTransfer?.getData(FOLDER_TYPE)
  if (folder) return { kind: 'folder', id: folder }
  return null
}

export interface DropTargetOptions {
  /** Whether this target takes the drag now in progress. */
  accepts: (payload: DragPayload) => boolean
  /** Something from this page landed here. */
  onMove: (payload: DragPayload) => void
  /** Files from outside landed here. Absent means this target ignores them. */
  onFiles?: (files: File[]) => void
}

/**
 * An element that things can be dropped onto (spec §6).
 *
 * Every handler stops propagation. These targets sit inside the page's own
 * `DropZone`, and without it a file dropped on the Logos tile would open the
 * dialog twice — once for the tile, once for the page behind it — and the
 * page's overlay would stay up over the tile that is trying to highlight
 * itself. Stopping `dragenter` and `dragleave` in the same breath keeps the
 * page's depth counter balanced: crossing into a tile reads as leaving the
 * page, and crossing out reads as entering it again.
 *
 * `over` is a counter rather than a flag for the reason `drop-zone.tsx` gives:
 * `dragleave` fires on every child the pointer crosses.
 */
export function useDropTarget({ accepts, onMove, onFiles }: DropTargetOptions) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)

  /** Whether this target would take what is being dragged right now. */
  const welcome = (event: DragEvent) => {
    if (carriesFiles(event)) return onFiles !== undefined
    const payload = draggingNow()
    return payload !== null && accepts(payload)
  }

  const leave = () => {
    depth.current = 0
    setOver(false)
  }

  return {
    over,
    props: {
      onDragEnter: (event: DragEvent<HTMLElement>) => {
        if (!welcome(event)) return
        event.stopPropagation()
        depth.current += 1
        setOver(true)
      },
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!welcome(event)) return
        event.stopPropagation()
        // Without this the drop never fires and the browser opens the file.
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (!welcome(event)) return
        event.stopPropagation()
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (!welcome(event)) return
        event.stopPropagation()
        event.preventDefault()
        leave()
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (files.length > 0) {
          onFiles?.(files)
          return
        }
        const payload = readPayload(event)
        if (payload !== null) onMove(payload)
      },
    },
  }
}

/** What a target looks like while something it takes is over it. */
export const DROP_OVER = 'border-primary bg-primary/5'
```

- [ ] **Step 4: Write `use-move-into.ts` and `move-alert.tsx`**

```ts
// use-move-into.ts
import { useCallback, useState } from 'react'
import { isApiError } from '@/api/errors'
import { useUpdateAsset } from '@/api/hooks/assets'
import { useUpdateFolder, type FolderView } from '@/api/hooks/folders'
import { copy } from '@/lib/copy'
import { moveRefusal } from './folder-rules'
import type { DragPayload } from './use-drag-move'

/**
 * Filing something somewhere, however the gesture arrived (spec §6.4, §7).
 *
 * One place for both mutations, the no-op, the two refusals the client can
 * compute and the one it can only be told. A drag and a menu item reach the
 * same code, so a refusal reads the same either way.
 *
 * Nothing is optimistic. Both mutations invalidate their query and the grid
 * redraws from the server's answer: a move is one small request, and a tile
 * that springs back is worse than a tile that waits a beat.
 *
 * `assetFolderId` is how the caller answers "where is this file now?", so a
 * file dropped on the folder it already lives in costs no request. Optional,
 * because a caller that cannot answer is only giving up an optimisation: the
 * API takes a patch that changes nothing perfectly happily.
 */
export function useMoveInto(
  slug: string,
  folders: FolderView[],
  assetFolderId?: (id: string) => string | null | undefined,
) {
  const patchAsset = useUpdateAsset(slug)
  const patchFolder = useUpdateFolder(slug)
  const [refusal, setRefusal] = useState<string | null>(null)
  const clearRefusal = useCallback(() => setRefusal(null), [])

  /**
   * Whether this drop is one the client already knows is legal.
   *
   * What a target asks before lighting up. A cycle and an over-deep move are
   * *prevented* rather than reported (spec §7.1, §7.2): a target that cannot
   * take a folder never offers to, so nobody ever lets go over one and nobody
   * is ever told off for trying. An asset goes anywhere — including the folder
   * it is already in, where the drop is simply nothing to do.
   */
  const canMoveInto = useCallback(
    (payload: DragPayload, into: string | null) => {
      if (payload.kind === 'asset') return true
      const moved = folders.find((folder) => folder.id === payload.id)
      return moved !== undefined && moveRefusal(moved, into, folders) === null
    },
    [folders],
  )

  const moveInto = useCallback(
    (payload: DragPayload, into: string | null) => {
      setRefusal(null)
      if (payload.kind === 'asset') {
        const already = assetFolderId?.(payload.id)
        if (already !== undefined && already === into) return
        patchAsset.mutate(
          { id: payload.id, body: { folderId: into } },
          { onError: (error) => setRefusal(sentence(error)) },
        )
        return
      }
      const moved = folders.find((folder) => folder.id === payload.id)
      if (moved === undefined) return
      // Nothing to do, rather than a refusal: the thing is already there.
      if (moved.parentId === into) return
      patchFolder.mutate(
        { id: payload.id, body: { parentId: into } },
        { onError: (error) => setRefusal(sentence(error)) },
      )
    },
    [assetFolderId, folders, patchAsset, patchFolder],
  )

  return { moveInto, canMoveInto, refusal, clearRefusal }
}

/** The API's own words, or the general apology for anything that is not an answer. */
const sentence = (error: unknown) => (isApiError(error) ? error.message : copy.somethingWentWrong)
```

```tsx
// move-alert.tsx
/**
 * Why the last move did not happen (spec §7.4).
 *
 * Only a refusal is announced. A move that worked is announced by the tile
 * being somewhere else, which is the whole of the feedback anybody needs, and
 * a line saying "moved" under every successful drag would be a line people
 * learn to stop reading.
 */
export function MoveAlert({ message }: { message: string | null }) {
  if (message === null) return null
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  )
}
```

`isApiError`'s asset-move error is a 409 `in_use` or a 422; both carry `message`. An asset move cannot be refused for a cycle or a depth, which is why the asset branch has no client-side check.

- [ ] **Step 5: Make the tiles draggable and the folder tile a target**

`asset-tile.tsx` — add the prop and spread the source props on the tile's button:

```tsx
  /** Whether this tile can be picked up and dropped into a folder. */
  draggable?: boolean
```
```tsx
  {...(draggable ? dragSourceProps({ kind: 'asset', id: asset.id }) : {})}
```

`asset-grid.tsx` — accept `draggable?: boolean` as its own prop (not part of `AssetListProps`, which `AssetTable` also takes and which does not drag, spec §10) and pass it to each `AssetTile`.

`folder-tile.tsx` — rename `deletable` to `manageable` (same default `true`, same doc comment, updated to say it gates management rather than deletion alone) and add the target:

```tsx
  /** Something from this page was dropped on this folder. Absent: no moves here. */
  onMoveInto?: (payload: DragPayload) => void
  /**
   * Whether this folder would take that drag. Absent means it takes any move
   * `onMoveInto` is offered for; the Media page answers with the client's own
   * cycle and depth rules, so a folder that cannot take one never lights up.
   */
  canMoveInto?: (payload: DragPayload) => boolean
  /** Files from outside were dropped on this folder. */
  onFilesDropped?: (files: File[]) => void
```
```tsx
  const target = useDropTarget({
    accepts: (payload) =>
      onMoveInto !== undefined && (canMoveInto === undefined || canMoveInto(payload)),
    onMove: (payload) => onMoveInto?.(payload),
    ...(onFilesDropped ? { onFiles: onFilesDropped } : {}),
  })
```
spread `{...target.props}` on the wrapper `<div>` and add `target.over && DROP_OVER` to its `cn(...)`.

- [ ] **Step 6: Wire the page**

In `media.tsx`:

```tsx
  const { moveInto, canMoveInto, refusal, clearRefusal } = useMoveInto(
    project.slug,
    allFolders,
    (id) => assets.items.find((asset) => asset.id === id)?.folderId,
  )
```

Clear the refusal when the person walks somewhere else — the sentence was about where they were:

```tsx
              <FolderTile
                folder={folder}
                onOpen={(next) => {
                  clearRefusal()
                  setFolderId(next.id)
                }}
                slug={project.slug}
                onMoveInto={(payload) => moveInto(payload, folder.id)}
                canMoveInto={(payload) => canMoveInto(payload, folder.id)}
                onFilesDropped={(files) => openUpload(files, folder.id)}
              />
```

Render `<MoveAlert message={refusal} />` directly under the breadcrumb, and pass `draggable` to the grid:

```tsx
      ) : layout === 'grid' ? (
        <AssetGrid {...listProps} draggable />
      ) : (
```

Also clear the refusal from the breadcrumb's `onNavigate`:

```tsx
        <FolderBreadcrumb
          folders={allFolders}
          at={folderId}
          onNavigate={(next) => {
            clearRefusal()
            setFolderId(next)
          }}
        />
```

- [ ] **Step 7: Run**

The "All files" crumb case in the test belongs to Task 11 — mark it `it.skip` for now with a comment naming the task, or move it there. Everything else must pass.

```bash
npm test --workspace apps/dashboard -- test/media/drag-move.test.tsx test/media
```
Expected: PASS.

- [ ] **Step 8: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/use-drag-move.ts \
        apps/dashboard/src/components/media/use-move-into.ts \
        apps/dashboard/src/components/media/move-alert.tsx \
        apps/dashboard/src/components/media/asset-tile.tsx \
        apps/dashboard/src/components/media/asset-grid.tsx \
        apps/dashboard/src/components/media/folder-tile.tsx \
        apps/dashboard/src/routes/_app/p.\$project/media.tsx \
        apps/dashboard/test/media/drag-move.test.tsx
git commit -m "feat(media): file a file by dragging it onto a folder"
```

---

### Task 11: Drag a folder, and drag back up

**Files:**
- Modify: `apps/dashboard/src/components/media/folder-tile.tsx`
- Modify: `apps/dashboard/src/components/media/folder-breadcrumb.tsx`
- Modify: `apps/dashboard/src/routes/_app/p.$project/media.tsx`
- Modify: `apps/dashboard/src/components/media/asset-picker.tsx`
- Modify: `apps/dashboard/test/media/drag-move.test.tsx`

**Interfaces:**
- `FolderBreadcrumb` gains:
  ```ts
  /** Something from this page was dropped on a crumb. `null` is All files. */
  onMoveInto?: (payload: DragPayload, into: string | null) => void
  /** Whether that crumb would take that drag. Absent: it takes any of them. */
  canMoveInto?: (payload: DragPayload, into: string | null) => boolean
  /** Files from outside were dropped on a crumb. */
  onFilesDropped?: (files: File[], into: string | null) => void
  ```

- [ ] **Step 1: Write the failing tests**

Add to `test/media/drag-move.test.tsx`, and un-skip the "All files" case from Task 10:

```tsx
describe('dragging a folder', () => {
  it('re-parents it', async () => {
    // A second folder at the root, so there are two tiles to drag between.
    state.folders.push(fx.folderView({ name: 'Screenshots' }))
    await openMedia()
    dragOnto(folderTile('Screenshots'), folderTile('Brand'))
    await waitFor(() =>
      expect(folderNamed('Screenshots').parentId).toBe(folderNamed('Brand').id),
    )
  })

  it('asks nothing when a folder is dropped on itself', async () => {
    await openMedia()
    const patches = countPatches()
    dragOnto(folderTile('Brand'), folderTile('Brand'))
    await settle()
    expect(patches.folders).toBe(0)
    // Prevented, not reported (spec §7.1): no target lit up, so nothing to say.
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it("says the API's own words when the name is already taken there", async () => {
    // A second `Logos` at the root. `Brand` already holds one, so moving this
    // one in collides on a rule only the database knows (spec §7.3).
    state.folders.push(fx.folderView({ name: 'Logos' }))
    await openMedia()
    const rootLogos = screen
      .getAllByRole('button', { name: 'Logos' })
      .map((button) => button.closest('[data-testid="folder-tile"]')!)[0]
    dragOnto(rootLogos, folderTile('Brand'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A folder of that name is already here.',
    )
  })

  it('clears the refusal once the next move works', async () => {
    state.folders.push(fx.folderView({ name: 'Logos' }))
    await openMedia()
    const rootLogos = screen
      .getAllByRole('button', { name: 'Logos' })
      .map((button) => button.closest('[data-testid="folder-tile"]')!)[0]
    dragOnto(rootLogos, folderTile('Brand'))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    dragOnto(assetTile(state.assets[0].name), folderTile('Brand'))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

describe('dropping on a breadcrumb', () => {
  it('takes a folder back to the root', async () => {
    await openMedia()
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    // Inside Brand: its Logos tile, and All files as the only crumb button.
    dragOnto(folderTile('Logos'), screen.getByRole('button', { name: 'All files' }))
    await waitFor(() => expect(folderNamed('Logos').parentId).toBeNull())
  })

  it('opens the upload dialog pointing at the crumb', async () => {
    await openMedia()
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    const crumb = screen.getByRole('button', { name: 'All files' })
    const transfer = { files: [png2('dropped.png')], types: ['Files'] }
    crumb.dispatchEvent(
      Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
        dataTransfer: transfer,
      }),
    )
    await screen.findByRole('dialog', { name: 'Upload files' })
    expect(screen.getByRole('treeitem', { name: 'No folder' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('does not offer the crumb you are already standing on', async () => {
    await openMedia()
    await userEvent.click(screen.getByRole('button', { name: 'Brand' }))
    // `Brand` is `aria-current="page"` here, a span rather than a button, so
    // there is nothing to drop on — dropping a thing where it already is has
    // nothing to do.
    expect(screen.queryByRole('button', { name: 'Brand' })).toBeNull()
  })
})
```

Add `fx` and `png2` to this file's imports:

```ts
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'

const png2 = (name = 'two.png') => new File([fx.pngBytes2x2], name, { type: 'image/png' })
```

> **There is deliberately no depth test here, and that is a finding rather than
> an omission.** The cap is unreachable by drag for the same structural reason
> the descendant cycle is: making a move too deep needs a *deeper* destination
> than the source, and a deeper folder is never on screen beside a shallower
> one — tiles show one level, and a crumb is always an ancestor, so dropping
> on one only ever makes things shallower. The cap is tested by
> `folder-rules.test.ts` (Task 2) and reached in the UI only through Move to…
> (Task 12), where the row is disabled. Do not invent a drag test for it.
>
> Before writing the rest, check that `state.folders.push(...)` before
> `renderRoute` is how other tests seed folders — `folders.test.tsx` is the one
> to copy. If the double's depth arithmetic disagrees with `folder-rules.ts`,
> `folder-rules.test.ts` is the authority on the arithmetic and the double is
> the authority on the API's answer; make them agree before moving on.

- [ ] **Step 2: Run to verify it fails**

```bash
npm test --workspace apps/dashboard -- test/media/drag-move.test.tsx
```
Expected: FAIL — folder tiles are not draggable and crumbs take nothing.

- [ ] **Step 3: Make the folder tile draggable**

In `folder-tile.tsx`, spread the source props on the wrapper `<div>` alongside the target props, gated on `manageable` — the picker offers no moves:

```tsx
      {...(manageable ? dragSourceProps({ kind: 'folder', id: folder.id }) : {})}
```

A draggable wrapper containing a button is fine: the browser starts the drag from the wrapper, and a click still reaches the button.

- [ ] **Step 4: Make each crumb a target**

In `folder-breadcrumb.tsx`, extract the crumb into a small component so each one can own a hook, then give it the target:

```tsx
function Crumb({
  label,
  into,
  onNavigate,
  onMoveInto,
  canMoveInto,
  onFilesDropped,
}: {
  label: string
  into: string | null
  onNavigate: (id: string | null) => void
  onMoveInto?: (payload: DragPayload, into: string | null) => void
  canMoveInto?: (payload: DragPayload, into: string | null) => boolean
  onFilesDropped?: (files: File[], into: string | null) => void
}) {
  const target = useDropTarget({
    accepts: (payload) =>
      onMoveInto !== undefined && (canMoveInto === undefined || canMoveInto(payload, into)),
    onMove: (payload) => onMoveInto?.(payload, into),
    ...(onFilesDropped ? { onFiles: (files: File[]) => onFilesDropped(files, into) } : {}),
  })
  return (
    <button
      type="button"
      className={cn(crumbClass, target.over && 'bg-primary/10 text-foreground')}
      onClick={() => onNavigate(into)}
      {...target.props}
    >
      {label}
    </button>
  )
}
```

The current crumb is `aria-current="page"` and not a button, so it is not a target either — dropping something where it already is has nothing to do.

- [ ] **Step 5: Wire both surfaces**

`media.tsx`:

```tsx
        <FolderBreadcrumb
          folders={allFolders}
          at={folderId}
          onNavigate={(next) => {
            clearRefusal()
            setFolderId(next)
          }}
          onMoveInto={moveInto}
          canMoveInto={canMoveInto}
          onFilesDropped={(files, into) => openUpload(files, into)}
        />
```

`asset-picker.tsx` passes only `onFilesDropped` — no `onMoveInto`, so `accepts` answers `false` and the picker's crumbs take files and nothing else. Its folder tiles likewise get `onFilesDropped` and no `onMoveInto`.

- [ ] **Step 6: Run**

```bash
npm test --workspace apps/dashboard
```
Expected: all green.

- [ ] **Step 7: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/folder-tile.tsx \
        apps/dashboard/src/components/media/folder-breadcrumb.tsx \
        apps/dashboard/src/routes/_app/p.\$project/media.tsx \
        apps/dashboard/src/components/media/asset-picker.tsx \
        apps/dashboard/test/media/drag-move.test.tsx
git commit -m "feat(media): move folders by dragging them, and move anything back up"
```

---

### Task 12: Rename and Move to… on the folder tile

**Files:**
- Create: `apps/dashboard/src/components/media/rename-folder-dialog.tsx`
- Create: `apps/dashboard/src/components/media/move-folder-dialog.tsx`
- Create: `apps/dashboard/src/components/media/folder-actions.tsx`
- Modify: `apps/dashboard/src/components/media/folder-tile.tsx`
- Create: `apps/dashboard/test/media/folder-actions.test.tsx`
- Modify: `apps/dashboard/test/media/folder-tile.test.tsx`
- Modify: `apps/dashboard/test/media/asset-picker.test.tsx` (one assertion, step 1)

**Interfaces:**
- Consumes: `FolderTree`, `moveRefusal`, `useUpdateFolder`, the `dropdown-menu` wrappers, `ConfirmDialog`, `folderInUseMessage`.
- Produces: `FolderActions({ folder, slug, folders })`, which replaces the bare `DeleteFolder` inside `folder-tile.tsx`.

- [ ] **Step 1: Write the failing test**

Create `apps/dashboard/test/media/folder-actions.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { state } from '../msw/state'

async function openMedia() {
  const view = await renderRoute('/p/acme/media')
  await screen.findByRole('list', { name: 'Files' })
  return view
}

const menuFor = (name: string) => screen.getByRole('button', { name: `Actions for ${name}` })

/** Open a folder's menu and choose one of its items. */
async function choose(folder: string, item: string) {
  await userEvent.click(menuFor(folder))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('the folder tile’s menu', () => {
  it('offers rename, move and delete', async () => {
    await openMedia()
    await userEvent.click(menuFor('Brand'))
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Move to…' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument()
  })

  it('renames a folder', async () => {
    await openMedia()
    await choose('Brand', 'Rename')
    const box = await screen.findByLabelText('Name')
    await userEvent.clear(box)
    await userEvent.type(box, 'Branding')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(state.folders.some((folder) => folder.name === 'Branding')).toBe(true),
    )
    expect(await screen.findByRole('button', { name: 'Branding' })).toBeInTheDocument()
  })

  it("says the API's own words when the new name is taken, and stays open", async () => {
    // A sibling of `Brand`, so renaming onto it collides. `Logos` would not:
    // it is *inside* Brand, and the rule is about siblings.
    state.folders.push(fx.folderView({ name: 'Archive' }))
    await openMedia()
    await choose('Brand', 'Rename')
    const box = await screen.findByLabelText('Name')
    await userEvent.clear(box)
    await userEvent.type(box, 'Archive')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('A folder of that name is already here.')).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toBeInTheDocument()
    expect(state.folders.some((folder) => folder.name === 'Brand')).toBe(true)
  })

  it('will not offer a folder its own subtree as somewhere to move to', async () => {
    await openMedia()
    await choose('Brand', 'Move to…')
    await screen.findByRole('tree', { name: 'Move into' })
    const brand = screen.getByRole('treeitem', { name: 'Brand' })
    expect(brand).toHaveAttribute('aria-disabled', 'true')
    // Brand sits at the root, so the tree opens with it closed — its own
    // subtree is the thing being asserted about, so unfold it first.
    brand.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('treeitem', { name: 'Logos' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    // The root always takes anything back.
    expect(screen.getByRole('treeitem', { name: 'No folder' })).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  it('moves a folder through the tree', async () => {
    state.folders.push(fx.folderView({ name: 'Archive' }))
    await openMedia()
    await choose('Archive', 'Move to…')
    await screen.findByRole('tree', { name: 'Move into' })
    await userEvent.click(screen.getByRole('treeitem', { name: 'Brand' }))
    await userEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => {
      const brand = state.folders.find((folder) => folder.name === 'Brand')!
      const archive = state.folders.find((folder) => folder.name === 'Archive')!
      expect(archive.parentId).toBe(brand.id)
    })
  })
})
```

And one assertion belongs in `asset-picker.test.tsx` rather than here, because
that is where the helper for opening the picker lives — add it beside the
picker's existing folder tests:

```tsx
it('manages no folders: a dialog for choosing a file offers no menu on one', async () => {
  await openPicker()
  expect(screen.queryByRole('button', { name: /^Actions for / })).toBeNull()
})
```

- [ ] **Step 2: Run to verify it fails**

```bash
npm test --workspace apps/dashboard -- test/media/folder-actions.test.tsx
```
Expected: FAIL — there is no menu, only a Delete button.

- [ ] **Step 3: Write `rename-folder-dialog.tsx`**

A controlled dialog with one text input, `maxLength={200}` (`MAX_NAME_LENGTH` in `folder-name.ts`), a Cancel and a Save. On submit it calls `useUpdateFolder(slug).mutateAsync({ id, body: { name } })`; on error it renders `isApiError(error) ? (error.fields.name ?? error.message) : copy.somethingWentWrong` inside the dialog and stays open. Follow `new-folder.tsx` for the form shape and the error placement — it is the same dialog with a different verb, and the two should read alike.

- [ ] **Step 4: Write `move-folder-dialog.tsx`**

```tsx
/**
 * Where a folder goes (spec §8), for everybody who is not dragging it.
 *
 * The same tree the upload dialog uses, with the two refusals the client can
 * compute already on the rows: the folder's own row and everything under it,
 * and anything that would push the subtree past the cap. A target that is
 * disabled cannot be chosen, so the only refusal this dialog ever has to
 * *report* is the one the database owns — a name already taken there.
 */
export function MoveFolderDialog({ folder, slug, folders, open, onOpenChange }: {
  folder: FolderView
  slug: string
  folders: FolderView[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [into, setInto] = useState<string | null>(folder.parentId)
  const [failure, setFailure] = useState<string | null>(null)
  const patch = useUpdateFolder(slug)
  // …
  <FolderTree
    folders={folders}
    value={into}
    onChange={setInto}
    label="Move into"
    refuse={(candidate) => moveRefusal(folder, candidate.id, folders)}
  />
  // … a Cancel and a confirm button labelled `Move`. It calls
  //   patch.mutateAsync({ id: folder.id, body: { parentId: into } }), closes on
  //   success, and on error sets `failure` to the API's own message and leaves
  //   the dialog open with the tree still there to choose differently from.
}
```

Note `refuse` is asked about a *candidate destination*, so it passes `candidate.id` as `moveRefusal`'s `into` — not the other way round. The root row is never refused, which is correct: any folder can always go back to the root.

- [ ] **Step 5: Write `folder-actions.tsx`**

```tsx
/**
 * Everything you can do to a folder from its tile.
 *
 * One `⋯` rather than three buttons in a corner: the tile is a card the size
 * of a thumbnail, and rename, move and delete do not fit beside each other on
 * it. Named `Actions for <folder name>` — several of these sit on one screen,
 * and "Actions" alone would give a screen reader the same name for every one
 * of them, the same trade the delete button it replaces already made.
 *
 * The dialogs are rendered here, beside the menu that opens them, and their
 * `open` state is this component's: a Radix menu item unmounts the menu when
 * it is chosen, so a dialog rendered *inside* the item would go with it.
 */
export function FolderActions({ folder, slug, folders }: {
  folder: FolderView
  slug: string
  folders: FolderView[]
}) {
  const [renaming, setRenaming] = useState(false)
  const [moving, setMoving] = useState(false)
  // …
}
```

Keep the existing `DeleteFolder` body — the `ConfirmDialog`, the `folderInUseMessage` handling, all of it — and drive it from a `Delete` menu item instead of its own trigger button. The reveal-on-hover-or-focus classes move from the delete button to the `⋯` trigger unchanged.

- [ ] **Step 6: Change the tile**

`folder-tile.tsx` renders `{manageable ? <FolderActions folder={folder} slug={slug} folders={folders} /> : null}` and takes a new required-when-manageable `folders: FolderView[]` prop. Give it a default of `[]` so the picker does not have to pass one, and document that the move dialog is the only thing that reads it.

Update `folder-tile.test.tsx`: every `Delete Brand` lookup becomes `Actions for Brand` → open → `Delete`, and `deletable={false}` becomes `manageable={false}`.

- [ ] **Step 7: Run**

```bash
npm test --workspace apps/dashboard
```
Expected: all green.

- [ ] **Step 8: Lint and commit**

```bash
npm run lint
git add apps/dashboard/src/components/media/folder-actions.tsx \
        apps/dashboard/src/components/media/rename-folder-dialog.tsx \
        apps/dashboard/src/components/media/move-folder-dialog.tsx \
        apps/dashboard/src/components/media/folder-tile.tsx \
        apps/dashboard/test/media/folder-actions.test.tsx \
        apps/dashboard/test/media/folder-tile.test.tsx \
        apps/dashboard/test/media/asset-picker.test.tsx
git commit -m "feat(media): let a folder be renamed and moved without a mouse"
```

---

### Task 13: Say what changed

**Files:**
- Modify: `docs/superpowers/specs/2026-09-15-quillet-asset-folders-design.md`
- Modify: `README.md`

- [ ] **Step 1: Amend the folders spec's §8**

Directly under the paragraph that argues for the `<select>`, add:

```markdown
> **Amended 2026-09-15** by
> `2026-09-15-quillet-media-file-structure-design.md`. This still holds for the
> asset sheet, which keeps its `<select>` unchanged. What that design adds is a
> tree in the two dialogs whose whole job is choosing a folder — the upload
> dialog and Move to… — where the flattened paths are the thing being read
> rather than a detail beside other work.
```

Do not rewrite the original paragraph. The argument was sound for the surface it was made about, and a spec that quietly changes its mind teaches nobody anything.

- [ ] **Step 2: Update the README's media paragraph**

Find the sentence describing the Media page's folders and extend it to say that files and folders are filed by dragging them onto a folder or a breadcrumb crumb, that uploading opens a dialog where the destination, the privacy and each file's alt text are chosen, and that a folder can be renamed or moved from its tile's menu. Match the surrounding prose — read the paragraph before writing the replacement.

- [ ] **Step 3: Run the whole suite and the build**

```bash
npm run lint
npm test --workspace apps/dashboard
npm run build --workspace apps/dashboard
```
Expected: all three PASS. The build runs `tsc` over both configs, which is what catches a type that only the router's generated tree sees.

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/2026-09-15-quillet-asset-folders-design.md README.md
git commit -m "docs(media): say that files are filed by dragging them now"
```

---

### Task 14: Repair the browser suite

**Files:**
- Modify: `apps/dashboard/e2e/media.spec.ts`
- Modify: any other `apps/dashboard/e2e/*.spec.ts` that uploads a file or asserts the drop overlay's copy

**Added after Task 9**, which surfaced the gap: this plan never mentioned the
Playwright suite, and `npm test` does not run it (`vitest run` only), so nine
tasks landed against a green suite that never exercised these files. The
branch breaks them in at least three ways — `Upload files` now opens a dialog
that must be confirmed before anything is sent, the drop overlay reads "Drop
files to upload" rather than "Drop to upload", and the visibility toggle has
left the page for the dialog.

`npm run build` runs `tsc -p tsconfig.e2e.json`, so a *type* error in these
files is already caught. Stale selectors, stale copy and stale flows are not
type errors, which is exactly why they survived.

Placed last so it sees the final state of every surface: Tasks 10 to 12 change
the Media page again, and repairing the browser suite before them would mean
repairing it twice.

**Interfaces:**
- Consumes: the finished Media page and asset picker.
- Produces: nothing other code reads.

- [ ] **Step 1: Find every stale interaction**

Read `apps/dashboard/e2e/media.spec.ts` in full, then search the whole `e2e`
directory for the three known breakages:

```bash
grep -rn "Drop to upload\|Upload files\|media-upload-visibility" apps/dashboard/e2e/
```

List what you find before changing anything. Other specs (`a11y.spec.ts`,
`flow.spec.ts`, `references.spec.ts`) may upload a file as a fixture step
rather than as the thing under test; those count too.

- [ ] **Step 2: Bring each interaction up to date**

Every `Upload files` click now needs the dialog step after it. The shape, in
Playwright:

```ts
await page.getByRole('button', { name: 'Upload files' }).click()
await page.locator('input[type="file"]').setInputFiles(fixture)
await expect(page.getByRole('dialog', { name: 'Upload files' })).toBeVisible()
await page.getByRole('button', { name: /^Upload \d+ file/ }).click()
```

Where a spec chose a visibility before uploading, that choice now lives inside
the dialog — set it there, on the dialog's own `Visibility` select, not on the
page. Where a spec asserts `Drop to upload`, change it to `Drop files to
upload`.

Do not add new coverage for the drag-to-file or folder-menu features this
branch adds. This task restores what the branch broke; new browser coverage
for new features is its own decision, not a repair.

- [ ] **Step 3: Type-check**

```bash
npm run build --workspace apps/dashboard
```
Expected: PASS. This runs `tsc -p tsconfig.e2e.json` over the spec files.

- [ ] **Step 4: Run the browser suite if the environment allows**

```bash
npm run e2e --workspace apps/dashboard -- media.spec.ts --project=wide
```

Playwright's `webServer` starts the API and Vite itself, but the stack also
needs Mongo and Redis from `docker compose`, and the config expects the ports
the main checkout holds. If they are not up, or the run fails for a reason
that is plainly environmental (a port in use, a container not running, a
registration timing out), **say so plainly in your report and do not fake a
pass**. A specific honest "could not run, here is the error" is worth more
than a claim nobody can check. The type-check in Step 3 is the gate this task
is actually held to.

- [ ] **Step 5: Commit**

```bash
npm run lint
git add apps/dashboard/e2e/
git commit -m "test(media): teach the browser suite that uploading opens a dialog"
```

---

## Self-Review

**Spec coverage.**

| Spec section | Task |
|---|---|
| §3.1 upload path | 7, 8, 9 |
| §3.2 pre-flight moves out | 1 |
| §3.3 file inventory | every task's Files block |
| §4 upload dialog | 6 |
| §4.4 queue interface | 7 |
| §5 folder tree | 4, 5 |
| §6.1–6.3 drag approach and payload | 10 |
| §6.4 targets table | 10 (tile, page), 11 (crumbs, folder→folder) |
| §6.5 target appearance | 10 (`DROP_OVER`) |
| §7.1 cycle | 2 (`moveRefusal`), 11 (surface), 12 (tree disabling) |
| §7.2 depth | 2, 12 |
| §7.3 duplicate name | 11 (drag), 12 (rename, move dialog) |
| §7.4 reporting | 10 (`MoveAlert`, `useMoveInto`) |
| §8 keyboard table | 12 (menu), 5 (tree keys), sheet unchanged |
| §9 testing | each task's test step |
| §10 out of scope | no task; the table layout gets no `draggable` (Task 10 step 5) |
| §11 spec amendment | 13 |

**One finding the review turned up, and what it changed.**

Writing Task 11's tests showed that **a folder can never be dropped into its
own descendant on this page** — tiles show only direct children, so an
ancestor's tile and a descendant's tile are never on screen at once, and
crumbs are targets rather than sources. The only cycle a drag can attempt is a
folder onto its own tile. Combined with spec §7.1's "prevented, never
reported", that settled a design question the spec had left implicit: the
three client-computable refusals (`CANNOT_NEST_IN_SELF`, `CANNOT_NEST_IN_OWN`,
`TOO_DEEP`) are the **tree's disabled-row reasons**, and a target that cannot
take a drag simply never lights up. `MoveAlert` is therefore only ever for a
refusal the *server* gave. Task 10 states this as a ruling, `useMoveInto`
gained `canMoveInto` for it, and every test that would have asserted an alert
for a cycle now asserts silence and no request instead.

**Known rough edges, named rather than hidden.**

- **Task 7 leaves the tree not compiling** between its commit and Task 8's. Deliberate, and stated in the task.
- **`renderWithProviders`** in Task 6 is assumed, not verified. Task 6 says to read `test/render.tsx` first and use whatever it actually exports.
- **`Button asChild`** in Task 6 is assumed. Task 6 gives the fallback.
- **The exact `formatBytes` strings** in Task 1's expectations are the plan's guesses at a real function's output; the task says to trust the function.
- **Task 10's "back to the root" test needs Task 11's crumbs.** The task says so and offers both ways to handle it.
- **The MSW double's depth arithmetic** is asserted by `apps/dashboard/test/msw/handlers.ts`, not by this plan. Task 11 says to make `folder-rules.ts` and the double agree before moving on if they disagree.

**Type consistency.** `QueuedUpload` is defined once (Task 6, `upload-dialog.ts`) and re-exported by the queue (Task 7). `DragPayload`, `ASSET_TYPE`, `FOLDER_TYPE`, `useDropTarget`, `dragSourceProps` and `DROP_OVER` all come from `use-drag-move.ts` (Task 10) and are consumed under those names in Tasks 10, 11 and 12. `moveRefusal(moved, into, folders)` keeps that argument order at all three call sites. `deletable` becomes `manageable` in exactly one task (**10**, where the tile first needs it as a gate for drag and drop) and Task 12 only consumes it. `TreeRow`, `ROOT_LABEL` and `useFolderTree` are defined in Task 4 and used under those names in Task 5 only.
