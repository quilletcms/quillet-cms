import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, paths } from '../schema'

export type FolderView = components['schemas']['FolderView']
export type FolderList = components['schemas']['FolderList']

type CreateFolderBody = NonNullable<
  paths['/api/v1/projects/{project}/folders']['post']['requestBody']
>['content']['application/json']
type PatchFolderBody = NonNullable<
  paths['/api/v1/projects/{project}/folders/{folderId}']['patch']['requestBody']
>['content']['application/json']

const LIST = '/api/v1/projects/{project}/folders'
const ONE = '/api/v1/projects/{project}/folders/{folderId}'

/**
 * A project's folders, flat. Not paged and not filtered — a project's folders
 * are made by hand and number in the dozens, and every screen that shows them
 * (a picker, a sidebar tree) wants the whole thing to assemble itself from.
 */
export const foldersQuery = (slug: string) =>
  queryOptions({
    queryKey: qk.folders(slug),
    queryFn: async (): Promise<FolderList> =>
      (await api.GET(LIST, { params: { path: { project: slug } } })).data!,
  })

export function useFolders(slug: string) {
  return useQuery(foldersQuery(slug))
}

/** Adds a folder, at the root or nested under `parentId`. */
export function useCreateFolder(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: CreateFolderBody): Promise<FolderView> =>
      (await api.POST(LIST, { params: { path: { project: slug } }, body })).data!,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.folders(slug) }),
  })
}

/** Renames a folder, moves it, or both. */
export function useUpdateFolder(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      body,
    }: {
      id: string
      body: PatchFolderBody
    }): Promise<FolderView> =>
      (await api.PATCH(ONE, { params: { path: { project: slug, folderId: id } }, body })).data!,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.folders(slug) }),
  })
}

/** Deletes an empty folder; the API refuses with 409 while it still holds anything. */
export function useDeleteFolder(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      await api.DELETE(ONE, { params: { path: { project: slug, folderId: id } } })
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.folders(slug) }),
  })
}
