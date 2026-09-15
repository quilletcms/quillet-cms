import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { useCreateFolder, useDeleteFolder, useFolders } from '@/api/hooks/folders'
import { renderHookWithProviders } from '../render'
import { state } from '../msw/state'

describe('the folders double', () => {
  it('lists the seeded folders', async () => {
    const { result } = renderHookWithProviders(() => useFolders('acme'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.items.map((f) => f.name)).toContain('Brand')
  })

  it('refuses a duplicate name in one place', async () => {
    const { result } = renderHookWithProviders(() => useCreateFolder('acme'))
    await waitFor(() => expect(result.current).toBeDefined())
    await expect(result.current.mutateAsync({ name: 'Brand', parentId: null })).rejects.toBeDefined()
  })

  it('allows the same name under a different parent', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    const { result } = renderHookWithProviders(() => useCreateFolder('acme'))
    await waitFor(() => expect(result.current).toBeDefined())
    await expect(
      result.current.mutateAsync({ name: 'Brand', parentId: brand.id }),
    ).resolves.toBeDefined()
  })

  it('refuses deleting a folder that still holds a file', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    state.assets[0].folderId = brand.id
    const { result } = renderHookWithProviders(() => useDeleteFolder('acme'))
    await waitFor(() => expect(result.current).toBeDefined())
    await expect(result.current.mutateAsync(brand.id)).rejects.toBeDefined()
  })
})
