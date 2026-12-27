import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

export type AccessView = components['schemas']['AccessView']
export type AccessGroupView = components['schemas']['AccessGroupView']
export type AccessLimitView = components['schemas']['AccessLimitView']
export type SetLimitBody =
  operations['access.setLimit']['requestBody']['content']['application/json']

const ACCESS = '/api/v1/projects/{project}/access'
const GROUPS = '/api/v1/projects/{project}/access/groups'
const GROUP = '/api/v1/projects/{project}/access/groups/{group}'
const LIMITS = '/api/v1/projects/{project}/access/limits'

/**
 * A project's access groups and the limits that name them.
 *
 * Every role may read it — an editor deciding where content goes has to know
 * who reads it there — and only an owner changes it, which the API enforces
 * whatever the screens offer.
 */
export const accessQuery = (slug: string) =>
  queryOptions({
    queryKey: qk.access(slug),
    queryFn: async (): Promise<AccessView> =>
      (await api.GET(ACCESS, { params: { path: { project: slug } } })).data!,
  })

export const useAccess = (slug: string) => useQuery(accessQuery(slug))

export function useCreateGroup(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (name: string): Promise<AccessGroupView> =>
      (await api.POST(GROUPS, { params: { path: { project: slug } }, body: { name } })).data!,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.access(slug) }),
  })
}

/**
 * Renames a group. Keys and limits hold it by id, so both follow it — which
 * is why the keys listing, which names each key's group, is asked again too.
 */
export function useRenameGroup(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ group, name }: { group: string; name: string }) =>
      (await api.PATCH(GROUP, { params: { path: { project: slug, group } }, body: { name } }))
        .data!,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.keys(slug) })
      return queryClient.invalidateQueries({ queryKey: qk.access(slug) })
    },
  })
}

/**
 * Deletes a group. The API refuses one a live key or a limit still uses with
 * `group_in_use`, and its sentence says what to move first; the caller shows it
 * where the button was.
 */
export function useDeleteGroup(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (group: string): Promise<void> => {
      await api.DELETE(GROUP, { params: { path: { project: slug, group } } })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.access(slug) }),
  })
}

/**
 * Makes a folder or a lake public, or limits it to groups. The API answers
 * with the whole of the project's access after the change, which is written
 * straight into the cache: it is exactly what a fresh read would return.
 */
export function useSetLimit(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: SetLimitBody): Promise<AccessView> =>
      (await api.PUT(LIMITS, { params: { path: { project: slug } }, body })).data!,
    onSuccess: (view) => queryClient.setQueryData(qk.access(slug), view),
  })
}
