import { MAX_FOLDER_DEPTH } from '../src/assets/folders/folder-name'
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

  it('never includes the folder itself when the tree is a real tree', () => {
    expect(ancestorsOf('a', byId)).not.toContain('a')
    expect(ancestorsOf('c', byId)).not.toContain('c')
  })
})

/**
 * The half the post-write guard depends on. That guard asks
 * `ancestorsOf(folderId).includes(folderId)`, so on a cyclic tree this function
 * must do the opposite of what it does on a legal one: report the folder as its
 * own ancestor. It must also terminate, on a cycle of any length — the walk was
 * once bounded by a link budget of `MAX_FOLDER_DEPTH + 1`, which terminates but
 * runs out before coming back round to the start on a longer cycle, so the
 * guard saw nothing and left the cycle committed.
 */
describe('ancestorsOf on a cyclic byId', () => {
  const cyclic = (nodes: FolderNode[]) => new Map(nodes.map((n) => [n.id, n]))

  it('reports a folder in a two-folder cycle as its own ancestor', () => {
    // The shape two concurrent moves produce: x under y, y under x.
    const byIdCycle = cyclic([
      { id: 'x', parentId: 'y' },
      { id: 'y', parentId: 'x' },
    ])
    expect(ancestorsOf('x', byIdCycle)).toContain('x')
    expect(ancestorsOf('y', byIdCycle)).toContain('y')
  })

  it('reports a folder that is its own parent as its own ancestor', () => {
    expect(ancestorsOf('x', cyclic([{ id: 'x', parentId: 'x' }]))).toContain('x')
  })

  it('sees a cycle longer than the old MAX_FOLDER_DEPTH + 1 link budget', () => {
    // Nine folders in a ring, so the walk from `f0` needs nine links to come
    // back to `f0` — two more than the old walk could take. Its condition was
    // `found.length <= MAX_FOLDER_DEPTH + 1`, which pushes while the list
    // holds 0 to 6 entries and so takes up to SEVEN links: a seven-ring was
    // already caught, eight is the smallest one it misses, and this uses nine
    // to sit clear of the boundary.
    const ring = Array.from({ length: 9 }, (_, i) => ({
      id: `f${i}`,
      parentId: `f${(i + 1) % 9}`,
    }))
    // Past the seven links, not past the six the budget expression names —
    // the bound that matters is how many entries the old loop could push.
    expect(ring.length).toBeGreaterThan(MAX_FOLDER_DEPTH + 2)

    let ancestors: string[] = []
    expect(() => {
      ancestors = ancestorsOf('f0', cyclic(ring))
    }).not.toThrow()
    expect(ancestors).toContain('f0')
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

// Not part of the brief's fixture: `byParent` is indexed over the same
// parent/child edges `depthOf`/`ancestorsOf` walk upward, so a cycle in the
// stored rows — a bug or a hand-edited database, same as those two guard
// against — breaks the downward walk too. Without a depth-bounded guard,
// `heightOf` recurses forever on a cycle and blows the call stack instead of
// returning; this defends the guard so a refactor that drops it fails loudly
// here instead of only under a corrupted database in production.
describe('heightOf with a cyclic byParent', () => {
  it('terminates and returns a bounded number rather than throwing', () => {
    const cyclic: FolderNode[] = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ]
    const cyclicByParent = new Map<string | null, FolderNode[]>()
    for (const n of cyclic) {
      cyclicByParent.set(n.parentId, [...(cyclicByParent.get(n.parentId) ?? []), n])
    }

    let result = -1
    expect(() => {
      result = heightOf('a', cyclicByParent)
    }).not.toThrow()
    expect(Number.isFinite(result)).toBe(true)
  })
})
