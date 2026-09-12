import { queryOptions, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

type EnvironmentView = components['schemas']['EnvironmentView']
type EnvironmentDetailView = components['schemas']['EnvironmentDetailView']
type EnvironmentDeletion = components['schemas']['EnvironmentDeletion']
type CreateBody = operations['environments.create']['requestBody']['content']['application/json']

const ENVIRONMENTS = '/api/v1/projects/{project}/environments'
const ENVIRONMENT = '/api/v1/projects/{project}/environments/{env}'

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
      (await api.GET(ENVIRONMENTS, { params: { path: { project: slug } } })).data!,
  })

/**
 * One environment with what it holds — the counts a confirmation names before
 * asking. Asked for only when a dialog opens, so the list never pays for it.
 */
export const environmentQuery = (slug: string, env: string) =>
  queryOptions({
    queryKey: qk.environment(slug, env),
    queryFn: async (): Promise<EnvironmentDetailView> =>
      (await api.GET(ENVIRONMENT, { params: { path: { project: slug, env } } })).data!,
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
      (await api.POST(ENVIRONMENTS, { params: { path: { project: slug } }, body })).data!,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.environments(slug) }),
  })
}

/**
 * Deletes an environment, by key, with everything in it.
 *
 * Everything cached under that environment is dropped rather than invalidated:
 * an invalidated document query would refetch and get a 404 for an
 * environment that no longer exists, which is a spinner followed by an error
 * for a page nobody can reach any more. The list is invalidated, because it is
 * what still exists.
 *
 * So is the key list, which the delete changes without being asked to: the API
 * revokes every key bound to the environment and leaves it in the listing with
 * a `revokedAt` and no environment at all. A cached key list would show those
 * keys as live, and scoped to something that no longer exists, on the screen an
 * owner is most likely to open next.
 */
export function useDeleteEnvironment(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (env: string): Promise<EnvironmentDeletion> =>
      (await api.DELETE(ENVIRONMENT, { params: { path: { project: slug, env } } })).data!,
    onSuccess: (_deleted, env) => {
      forgetEnvironment(queryClient, slug, env)
      return Promise.all(
        [qk.environments(slug), qk.keys(slug)].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
    },
  })
}

/**
 * Drops every cached answer addressed to an environment that no longer exists.
 *
 * By family, because `qk` puts the environment third in every content key —
 * `['documents', slug, env, …]` — and a partial key matches everything under
 * it. Listed here rather than derived so a new family has to be added by hand,
 * with this comment to say why.
 */
export function forgetEnvironment(queryClient: QueryClient, slug: string, env: string): void {
  queryClient.removeQueries({ queryKey: qk.environment(slug, env) })
  for (const family of ['documents', 'document', 'folder', 'versions', 'schemas', 'references']) {
    queryClient.removeQueries({ queryKey: [family, slug, env] })
  }
}
