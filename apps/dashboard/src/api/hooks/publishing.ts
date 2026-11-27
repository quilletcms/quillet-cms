import { useEffect, useMemo } from 'react'
import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

type VersionPage = components['schemas']['VersionPage']
type PublishResponse = components['schemas']['PublishResponse']
type PublishImpactView = components['schemas']['PublishImpactView']

const VERSIONS = '/api/v1/projects/{project}/envs/{env}/versions/{key}'
const PUBLISH = '/api/v1/projects/{project}/envs/{env}/publish'
const UNPUBLISH = '/api/v1/projects/{project}/envs/{env}/unpublish'
const IMPACT = '/api/v1/projects/{project}/envs/{env}/publish-impact/{key}'

/** One document a publish is about; the locale defaults to the project's. */
export interface PublishTarget {
  key: string
  locale?: string
  /**
   * The version the caller reviewed, on a publish.
   *
   * A precondition rather than a choice of what to publish: a draft that has
   * moved past it is refused with a 409 rather than published over a summary
   * nobody read. Left out — as every unpublish leaves it out — whatever is
   * current is published.
   */
  version?: number
}

/**
 * One page of a document's history, newest first.
 *
 * The route pages and leaves the bodies out unless they are asked for, so this
 * is the same infinite query `useAllDocuments` is: drained rather than paged
 * through, because a history is read as a whole list of dates.
 *
 * `bodies` joins the query key rather than being a fetch option, because it
 * changes what the cached entry *contains*: a page fetched for the sheet holds
 * no `content`, and handing it to the viewer would show an empty document.
 */
export const versionsQuery = (
  slug: string,
  env: string,
  key: string,
  locale: string,
  bodies: boolean,
) =>
  infiniteQueryOptions({
    // Appended to `qk.versions`, not folded into it: every invalidation is a
    // prefix of that key and has to keep reaching both variants.
    queryKey: [...qk.versions(slug, env, key, locale), bodies] as const,
    queryFn: async ({ pageParam }): Promise<VersionPage> =>
      (
        await api.GET(VERSIONS, {
          params: {
            path: { project: slug, env, key },
            query: {
              locale,
              // The API's own default, said out loud: the number of requests a
              // history costs is a contract the drain below depends on.
              limit: '50',
              ...(bodies ? { bodies: '1' as const } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        })
      ).data!,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })

/**
 * A document's whole history, however many pages that took.
 *
 * `enabled` is for the history sheet: the list costs a request and nobody has
 * asked for it until the sheet is open. `bodies` is for the version viewer,
 * which is the one screen that needs the text of a past version rather than the
 * date somebody wrote it.
 *
 * Like `useAllDocuments`, a half-drained history is a loading state and not a
 * state of its own — `isPending` stays true while there is another cursor to
 * follow, so nothing renders "no versions yet" over a list still arriving.
 */
export function useVersions(
  slug: string,
  env: string,
  key: string,
  locale: string,
  options: { enabled?: boolean; bodies?: boolean } = {},
) {
  const query = useInfiniteQuery({
    ...versionsQuery(slug, env, key, locale, options.bodies ?? false),
    enabled: options.enabled,
  })
  const { data, hasNextPage, isFetching, isError, fetchNextPage } = query

  // Keyed on the data too, stopped by a failure, and joining rather than
  // cancelling a fetch in flight, for the reasons `useAllDocuments` gives: a
  // page that resolves between two renders leaves the flags unchanged, and a
  // later page that fails leaves `hasNextPage` true over the pages already
  // read. Nothing mounts two of these on one key today; the two drains are
  // one rule so that the day something does, they still agree.
  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) void fetchNextPage({ cancelRefetch: false })
  }, [data, hasNextPage, isFetching, isError, fetchNextPage])

  const items = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data])

  return {
    items,
    isPending: query.isPending || (hasNextPage && !isError),
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  }
}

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
        void queryClient.invalidateQueries({ queryKey: qk.translations(slug, env, key) })
      }
      void queryClient.invalidateQueries({ queryKey: ['documents', slug, env] })
      // Publishing is what takes a row out of the unpublished view.
      void queryClient.invalidateQueries({ queryKey: ['work-queue', slug, env] })
      // A copy's publish moves its state in every lake that holds it, and
      // which lakes those are is not known here.
      void queryClient.invalidateQueries({ queryKey: ['lake-fields', slug, env] })
    },
  })
}

export const usePublish = (slug: string, env: string) => usePublishing(slug, env, true)

export const useUnpublish = (slug: string, env: string) => usePublishing(slug, env, false)

/**
 * What publishing this document would change, asked just before asking the
 * person.
 *
 * `staleTime: 0` and refetch on every open (the dialog passes `enabled` only
 * while it is open): the answer is about *now* — another editor may have
 * published a page pointing here a second ago — and a summary read from cache
 * would be a promise about a moment that has passed.
 */
export const publishImpactQuery = (slug: string, env: string, key: string, locale: string) =>
  queryOptions({
    queryKey: qk.publishImpact(slug, env, key, locale),
    queryFn: async (): Promise<PublishImpactView> =>
      (
        await api.GET(IMPACT, {
          params: { path: { project: slug, env, key }, query: { locale } },
        })
      ).data!,
    staleTime: 0,
    gcTime: 0,
  })

/**
 * `enabled` is for the dialog: nothing has asked what a publish would change
 * until somebody has opened the thing that shows it.
 */
export const usePublishImpact = (
  slug: string,
  env: string,
  key: string,
  locale: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...publishImpactQuery(slug, env, key, locale), ...options })
