import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { useCreateFolder, useDeleteFolder, useFolders } from '@/api/hooks/folders'
import { fx } from '../msw/fixtures'
import { renderHookWithProviders, renderRoute } from '../render'
import { server } from '../msw/server'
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

describe('browsing folders', () => {
  it('shows folder tiles at the root and navigates into one', async () => {
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('button', { name: 'Brand' }))
    // Inside Brand: its child is there, and the breadcrumb offers the way back.
    expect(await screen.findByRole('button', { name: 'Logos' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All files' })).toBeInTheDocument()
  })

  it('uploads into the folder being viewed', async () => {
    const seen: (string | null)[] = []
    server.use(
      http.post('/api/v1/projects/:project/assets', async ({ request }) => {
        const form = await request.formData()
        seen.push(form.get('folder') as string | null)
        return HttpResponse.json(fx.assetView(), { status: 201 })
      }),
    )
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('button', { name: 'Brand' }))
    await userEvent.upload(
      screen.getByTestId('media-file-input'),
      new File([fx.pngBytes], 'in-folder.png', { type: 'image/png' }),
    )
    const brand = state.folders.find((f) => f.name === 'Brand')!
    await waitFor(() => expect(seen).toEqual([brand.id]))
  })

  it('creates a folder inside the folder being viewed', async () => {
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('button', { name: 'Brand' }))
    await userEvent.click(screen.getByRole('button', { name: 'New folder' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Icons')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    const brand = state.folders.find((f) => f.name === 'Brand')!
    await waitFor(() =>
      expect(state.folders.some((f) => f.name === 'Icons' && f.parentId === brand.id)).toBe(true),
    )
  })

  // The API's `?folder=` has no filter at all when it is left off, and only
  // the literal `root` narrows to the unfoldered files (see `AssetFilters` in
  // `api/hooks/assets.ts`). "All files" is this page's own promise — the copy
  // under the heading says so — so the top of the breadcrumb must not send
  // `root` on its own: doing that would hide a file the moment it was filed
  // into a folder, from the one view whose name claims otherwise.
  it('shows a file even after it is filed into a folder, while "All files" is showing', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    state.assets[0].folderId = brand.id
    await renderRoute('/p/acme/media')
    const list = await screen.findByRole('list', { name: 'Files' })
    expect(within(list).getByRole('button', { name: 'dot.png' })).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: 'note.pdf' })).toBeInTheDocument()
  })

  it('narrows the file list to what is directly inside the folder being viewed', async () => {
    const brand = state.folders.find((f) => f.name === 'Brand')!
    state.assets[0].folderId = brand.id
    await renderRoute('/p/acme/media')
    await userEvent.click(await screen.findByRole('button', { name: 'Brand' }))
    const list = await screen.findByRole('list', { name: 'Files' })
    expect(await within(list).findByRole('button', { name: 'dot.png' })).toBeInTheDocument()
    expect(within(list).queryByRole('button', { name: 'note.pdf' })).not.toBeInTheDocument()
  })
})
