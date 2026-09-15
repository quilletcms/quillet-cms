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

  it('excludes the pivot even when the parent chain loops back to it', () => {
    const looped = [
      { id: 'x', name: 'x', parentId: 'y' },
      { id: 'y', name: 'y', parentId: 'x' },
    ] as FolderView[]
    expect(ancestorIds('x', looped)).toEqual(['y'])
  })
})

describe('descendantIds', () => {
  it('names everything under a folder but not the folder', () => {
    expect([...descendantIds('brand', world)].sort()).toEqual(['icons', 'logos'])
    expect([...descendantIds('icons', world)]).toEqual([])
  })

  it('excludes the pivot and terminates on cyclic trees', () => {
    const looped = [
      { id: 'x', name: 'x', parentId: 'y' },
      { id: 'y', name: 'y', parentId: 'x' },
    ] as FolderView[]
    const descendants = descendantIds('x', looped)
    expect(descendants.has('x')).toBe(false)
    expect([...descendants]).toEqual(['y'])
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
