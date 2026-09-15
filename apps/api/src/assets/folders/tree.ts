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
 *
 * `byParent` is indexed over the same parent/child edges the two upward
 * walks follow in reverse, so a cycle a bug produced breaks this walk too —
 * here as unbounded recursion rather than an unbounded loop. Bounded the
 * same way, by depth rather than by trusting the stored rows, via a private
 * helper: the recursion counter is bookkeeping, not part of the contract a
 * caller should be able to seed.
 */
export function heightOf(id: string, byParent: Map<string | null, FolderNode[]>): number {
  return heightFrom(id, byParent, 1)
}

function heightFrom(id: string, byParent: Map<string | null, FolderNode[]>, depth: number): number {
  if (depth > MAX_FOLDER_DEPTH + 1) return depth
  const children = byParent.get(id) ?? []
  if (children.length === 0) return 1
  return 1 + Math.max(...children.map((child) => heightFrom(child.id, byParent, depth + 1)))
}
