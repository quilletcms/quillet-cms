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
  // Seed with the starting id so it does not appear in its own ancestors,
  // even when the parent chain is corrupt and loops back to it. This ensures
  // depthOf reports a bounded value for self-referencing folders.
  if (id !== null) seen.add(id)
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
  // Seed the seen set with the pivot so that even if the tree cycles back to it,
  // the pivot is never added to descendants, honoring the contract. This also
  // ensures the walk terminates on cyclic trees.
  const seen = new Set<string>([id])
  const queue = [id]
  while (queue.length > 0) {
    const at = queue.pop()!
    for (const child of childrenOf(at, folders)) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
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
export function heightOf(id: string, folders: FolderView[], seen = new Set<string>()): number {
  if (seen.has(id)) return 1
  seen.add(id)
  let tallest = 1
  for (const child of childrenOf(id, folders)) {
    tallest = Math.max(tallest, 1 + heightOf(child.id, folders, seen))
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
