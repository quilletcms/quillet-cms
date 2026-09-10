import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

type EnvironmentView = components['schemas']['EnvironmentView']
type CreateBody = operations['environments.create']['requestBody']['content']['application/json']

/**
 * A project's environments, in the order the API lists them.
 *
 * Loaded alongside the project itself by the shell route, because the whole
 * dashboard below it is scoped to one of them: without the list there is no
 * telling which environment `?env=` names, or which one to fall back to.
 */
export const environmentsQuery = (slug: string) =>
  queryOptions({
    queryKey: qk.environments(slug),
    queryFn: async (): Promise<EnvironmentView[]> =>
      (
        await api.GET('/api/v1/projects/{project}/environments', {
          params: { path: { project: slug } },
        })
      ).data!,
  })

/**
 * Adds an environment. Never the default one — that is decided when the project
 * is created — so nothing else in the cache changes shape and invalidating the
 * list is enough.
 */
export function useCreateEnvironment(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: CreateBody) =>
      (
        await api.POST('/api/v1/projects/{project}/environments', {
          params: { path: { project: slug } },
          body,
        })
      ).data!,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.environments(slug) }),
  })
}
