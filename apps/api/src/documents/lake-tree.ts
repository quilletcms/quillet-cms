// A data lake's fields as the nested object their dotted paths make (nested
// lake paths design §4). Pure: the delivery service hands it `[path, value]`
// pairs in stored order and serves `lakeObject(lakeTree(pairs))`.

export type LakeTreeNode<T> =
  { kind: 'leaf'; value: T } | { kind: 'group'; children: LakeTreeEntry<T>[] }
export type LakeTreeEntry<T> = readonly [segment: string, node: LakeTreeNode<T>]

/** One level under construction: its entries in order, and each by segment. */
type Level<T> = { entries: LakeTreeEntry<T>[]; bySegment: Map<string, LakeTreeNode<T>> }

/** Split each path on `.`. A group sits where its first path appears; inside it, stored order. */
export function lakeTree<T>(
  leaves: readonly (readonly [path: string, value: T])[],
): LakeTreeEntry<T>[] {
  const root: Level<T> = { entries: [], bySegment: new Map() }
  // A group's lookup is kept beside the tree rather than in it, so a segment
  // is found through a Map and never through an object property: `constructor`
  // or `toString` is an ordinary name.
  const levels = new Map<LakeTreeNode<T>, Level<T>>()

  for (const [path, value] of leaves) {
    const segments = path.split('.')
    const last = segments.length - 1
    let level = root
    let placed = true
    for (let i = 0; i < last; i++) {
      const segment = segments[i]!
      const found = level.bySegment.get(segment)
      if (found === undefined) {
        const group: LakeTreeNode<T> = { kind: 'group', children: [] }
        const next: Level<T> = { entries: group.children, bySegment: new Map() }
        level.entries.push([segment, group])
        level.bySegment.set(segment, group)
        levels.set(group, next)
        level = next
      } else if (found.kind === 'group') {
        level = levels.get(found)!
      } else {
        // Inside a leaf: the reader never yields one, and nothing is thrown.
        placed = false
        break
      }
    }
    const segment = segments[last]!
    // A leaf over an existing leaf or group is skipped for the same reason.
    if (!placed || level.bySegment.has(segment)) continue
    const leaf: LakeTreeNode<T> = { kind: 'leaf', value }
    level.entries.push([segment, leaf])
    level.bySegment.set(segment, leaf)
  }
  return root.entries
}

/** The tree as plain objects: a group is an object, a leaf its value. */
export function lakeObject(tree: readonly LakeTreeEntry<unknown>[]): Record<string, unknown> {
  const target: Record<string, unknown> = {}
  for (const [segment, node] of tree) {
    // Defined rather than assigned, so no segment, `__proto__` included, can
    // set a prototype: every object here is a plain one.
    Object.defineProperty(target, segment, {
      value: node.kind === 'leaf' ? node.value : lakeObject(node.children),
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return target
}
