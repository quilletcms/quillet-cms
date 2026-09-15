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
    const { result } = renderHookWithProviders(() => useFolderTree({ folders: world, value: null }))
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
    const { result } = renderHookWithProviders(() => useFolderTree({ folders: world, value: null }))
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
