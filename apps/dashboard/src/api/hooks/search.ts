import { useMutation } from '@tanstack/react-query'
import { api } from '../client'
import type { components } from '../schema'

type SearchReindexView = components['schemas']['SearchReindexView']

/**
 * Rebuilds one environment's search index.
 *
 * No cache to invalidate: the index is not something this dashboard reads, and
 * the only observable result is the sentence the button reports. Five an hour
 * per environment, which is why the 429 has a sentence of its own.
 */
export function useReindexSearch(slug: string, env: string) {
  return useMutation({
    mutationFn: async (): Promise<SearchReindexView> =>
      (
        await api.POST('/api/v1/projects/{project}/envs/{env}/search/reindex', {
          params: { path: { project: slug, env } },
        })
      ).data!,
  })
}
