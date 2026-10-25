import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

type ProjectView = components['schemas']['ProjectView']
type CreateBody = operations['projects.create']['requestBody']['content']['application/json']
type UpdateBody = operations['projects.update']['requestBody']['content']['application/json']

/**
 * Every project the signed-in person is a member of.
 *
 * A `queryOptions` factory rather than a hook, like `meQuery`: the list is read
 * by the projects screen with `useQuery` and, later, warmed by a route loader
 * with `ensureQueryData`. One key, one entry, one answer.
 */
export const projectsQuery = () =>
  queryOptions({
    queryKey: qk.projects(),
    queryFn: async (): Promise<ProjectView[]> => (await api.GET('/api/v1/projects')).data!,
  })

/**
 * One project, by slug — never by id. The slug is what the URL carries, what
 * the CLI names and what the API's own path takes, so it is the identity the
 * cache is keyed by too.
 */
export const projectQuery = (slug: string) =>
  queryOptions({
    queryKey: qk.project(slug),
    queryFn: async (): Promise<ProjectView> =>
      (await api.GET('/api/v1/projects/{project}', { params: { path: { project: slug } } })).data!,
  })

export const useProjects = () => useQuery(projectsQuery())

/**
 * Creating a project seeds its own cache entry from the body the API answered
 * with — the caller navigates straight into the project, and a refetch there
 * would be a second request for something we are already holding — and marks
 * the listing stale so the next visit to it sees the new row.
 */
export function useCreateProject() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: CreateBody) => (await api.POST('/api/v1/projects', { body })).data!,
    onSuccess: (project) => {
      queryClient.setQueryData(qk.project(project.slug), project)
      void queryClient.invalidateQueries({ queryKey: qk.projects() })
    },
  })
}

/**
 * A project's slug, name, locales and settings.
 *
 * A new slug renames the project, and the API keeps the old one answering as an
 * alias; the answer is cached under the slug it now has, which is the one the
 * caller moves the address to.
 */
export function useUpdateProject(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: UpdateBody) =>
      (await api.PATCH('/api/v1/projects/{project}', { params: { path: { project: slug } }, body }))
        .data!,
    onSuccess: (project) => {
      queryClient.setQueryData(qk.project(project.slug), project)
      void queryClient.invalidateQueries({ queryKey: qk.projects() })
    },
  })
}

/**
 * Deletes a project with everything in it.
 *
 * Its cache entry goes with it and the listing is refetched, so the projects
 * screen the caller moves to never draws the row that was just removed.
 */
export function useDeleteProject(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await api.DELETE('/api/v1/projects/{project}', { params: { path: { project: slug } } })
    },
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: qk.project(slug) })
      await queryClient.invalidateQueries({ queryKey: qk.projects() })
    },
  })
}

/**
 * Stops one of the project's old slugs answering for it, and frees it.
 *
 * The answer is the project as it now stands, cached like an update's.
 */
export function useForgetPreviousSlug(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (previous: string) =>
      (
        await api.DELETE('/api/v1/projects/{project}/previous-slugs/{slug}', {
          params: { path: { project: slug, slug: previous } },
        })
      ).data!,
    onSuccess: (project) => {
      queryClient.setQueryData(qk.project(project.slug), project)
      void queryClient.invalidateQueries({ queryKey: qk.projects() })
    },
  })
}
