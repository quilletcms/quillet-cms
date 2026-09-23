import { queryOptions, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

type EnvironmentView = components['schemas']['EnvironmentView']
type EnvironmentDetailView = components['schemas']['EnvironmentDetailView']
type EnvironmentDeletion = components['schemas']['EnvironmentDeletion']
type CreateBody = operations['environments.create']['requestBody']['content']['application/json']
type UpdateBody = operations['environments.update']['requestBody']['content']['application/json']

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
 * Adds an environment, empty or as a copy of another (§6, §9.8).
 *
 * One mutation for both, because the API has one route for both: `cloneFrom`
 * names the environment to start from and `includeDrafts` says whether its
 * unpublished drafts come too. The answer is the new environment either way —
 * the request is synchronous, and a clone is not visible until the copy has
 * finished.
 *
 * Never the default one — that is decided when the project is created — so
 * nothing else in the cache changes shape and the list is the only thing to
 * bring up to date. Refetched rather than invalidated, for the reason
 * `useDeleteEnvironment` spells out: the shell route reads the list through
 * `ensureQueryData`, which hands back whatever is cached without asking
 * whether it is stale, so a mark alone would leave the environment switcher
 * offering everything but the environment that was just created. The caller
 * invalidates the router after this resolves, which is what makes the loader
 * read the list this refetch put there.
 */
export function useCreateEnvironment(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: CreateBody) =>
      (await api.POST(ENVIRONMENTS, { params: { path: { project: slug } }, body })).data!,
    onSuccess: () => queryClient.refetchQueries({ queryKey: qk.environments(slug) }),
  })
}

/**
 * Renames an environment, or points it at a preview URL.
 *
 * The answer is written straight into the detail query and the list is
 * invalidated: the list is what the switcher and the settings table draw, and
 * the detail is what the dialog reopens on. Neither is refetched eagerly —
 * nothing reads the environment list through a loader between a save and the
 * next render, which is the case `useDeleteEnvironment` has and this does not.
 */
export function useUpdateEnvironment(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      env,
      body,
    }: {
      env: string
      body: UpdateBody
    }): Promise<EnvironmentView> =>
      (await api.PATCH(ENVIRONMENT, { params: { path: { project: slug, env } }, body })).data!,
    onSuccess: (environment) => {
      // Merged rather than replaced: the detail query holds the counts as well,
      // and a `PATCH` answers the plain view. Writing the answer whole would
      // leave the delete confirmation reopening on a row with no counts at all.
      queryClient.setQueryData(qk.environment(slug, environment.key), (previous: unknown) =>
        previous && typeof previous === 'object' ? { ...previous, ...environment } : previous,
      )
      return queryClient.invalidateQueries({ queryKey: qk.environments(slug) })
    },
  })
}

/**
 * Deletes an environment, by key, with everything in it.
 *
 * Everything cached under that environment is dropped rather than invalidated:
 * an invalidated document query would refetch and get a 404 for an
 * environment that no longer exists, which is a spinner followed by an error
 * for a page nobody can reach any more. The list itself is kept, because it is
 * what still exists.
 *
 * Kept and refetched, not merely invalidated, and that distinction is the
 * point: the shell route reads the list through `ensureQueryData`, which hands
 * back whatever is cached without asking whether it is stale. An invalidation
 * only *marks* it, and is turned into a request by whoever is watching the
 * query — so a delete from a screen that happens to be watching the list looks
 * right, and the same delete from anywhere else leaves the environment
 * switcher offering an environment the API no longer has until something else
 * navigates. A refetch is the answer either way.
 *
 * The key list is invalidated, because nothing reads it through a loader: it
 * has one screen, and a mark is what makes that screen fetch again the next
 * time it is opened. Refetching it here would be a request for a table nobody
 * is looking at on every delete.
 *
 * The keys matter because the delete changes them without being asked to: the
 * API revokes every key bound to the environment and leaves it in the listing
 * with a `revokedAt` and no environment at all. A cached key list would show
 * those keys as live, and scoped to something that no longer exists, on the
 * screen an owner is most likely to open next.
 */
export function useDeleteEnvironment(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (env: string): Promise<EnvironmentDeletion> =>
      (await api.DELETE(ENVIRONMENT, { params: { path: { project: slug, env } } })).data!,
    onSuccess: (_deleted, env) => {
      forgetEnvironment(queryClient, slug, env)
      return Promise.all([
        queryClient.refetchQueries({ queryKey: qk.environments(slug) }),
        queryClient.invalidateQueries({ queryKey: qk.keys(slug) }),
      ])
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
