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
  /**
   * What the root row is called. Defaults to `ROOT_LABEL`.
   *
   * The left panel overrides it with "All files", because there the root means
   * *show me everything* — the unfiltered view the Media page has always
   * called that — while in the dialogs it means *this file is in no folder*.
   * Same row, two honestly different claims; see `ROOT_LABEL`.
   */
  rootLabel?: string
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
export function useFolderTree({ folders, value, refuse, rootLabel = ROOT_LABEL }: Options): {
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
    name: rootLabel,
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
