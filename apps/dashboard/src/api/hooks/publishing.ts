import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

type VersionView = components['schemas']['VersionView']
type PublishResponse = components['schemas']['PublishResponse']

const VERSIONS = '/api/v1/projects/{project}/envs/{env}/versions/{key}'
const PUBLISH = '/api/v1/projects/{project}/envs/{env}/publish'
const UNPUBLISH = '/api/v1/projects/{project}/envs/{env}/unpublish'

/** One document a publish is about; the locale defaults to the project's. */
export interface PublishTarget {
  key: string
  locale?: string
}

/**
 * A document's whole history, newest first.
 *
 * Unpaginated, because the API serves it that way: a version list is bounded by
 * how many times a person has saved one document, and every entry carries its
 * `content` — which is what makes viewing a past version a cache read rather
 * than a second request.
 */
export const versionsQuery = (slug: string, env: string, key: string, locale: string) =>
  queryOptions({
    queryKey: qk.versions(slug, env, key, locale),
    queryFn: async (): Promise<VersionView[]> =>
      (
        await api.GET(VERSIONS, {
          params: { path: { project: slug, env, key }, query: { locale } },
        })
      ).data!,
  })

/**
 * `enabled` is for the history sheet: the list costs a request and nobody has
 * asked for it until the sheet is open.
 */
export const useVersions = (
  slug: string,
  env: string,
  key: string,
  locale: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...versionsQuery(slug, env, key, locale), ...options })

/**
 * Publishing and unpublishing, which are the same call to two paths.
 *
 * What they invalidate is the point: the document, because `publishedVersion`
 * is how every pill on screen knows what is live; the versions, because a
 * publish moves `publishedAt`/`unpublishedAt` between two of them; and the
 * listings, because a tree row says what is published too. By key rather than
 * by key and locale — the target's locale is optional, so the only honest
 * prefix is the one that covers every locale of that document.
 *
 * Nothing here writes to the cache from the response. The API answers with
 * enough to guess, and a guess is exactly what a status pill must never be
 * doing: the refetched document is the one authority on what readers get.
 */
function usePublishing(slug: string, env: string, live: boolean) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (documents: PublishTarget[]): Promise<PublishResponse> => {
      const params = { path: { project: slug, env } }
      const request = { params, body: { documents } }
      return (live ? await api.POST(PUBLISH, request) : await api.POST(UNPUBLISH, request)).data!
    },
    onSuccess: (_response, documents) => {
      for (const { key } of documents) {
        void queryClient.invalidateQueries({ queryKey: ['document', slug, env, key] })
        void queryClient.invalidateQueries({ queryKey: ['versions', slug, env, key] })
      }
      void queryClient.invalidateQueries({ queryKey: ['documents', slug, env] })
    },
  })
}

export const usePublish = (slug: string, env: string) => usePublishing(slug, env, true)

export const useUnpublish = (slug: string, env: string) => usePublishing(slug, env, false)
