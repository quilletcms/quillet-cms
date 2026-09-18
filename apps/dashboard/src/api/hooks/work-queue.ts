import { infiniteQueryOptions, useInfiniteQuery } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { WorkQueueView } from '@/lib/work-queue-view'
import type { components } from '../schema'

type WorkQueuePage = components['schemas']['WorkQueuePage']

export type WorkQueueItem = components['schemas']['WorkQueueItem']

const QUEUE = '/api/v1/projects/{project}/envs/{env}/work-queue'

/** Which view, and how it is narrowed. All of it comes from the URL. */
export type WorkQueueParams = {
  view: WorkQueueView
  prefix?: string
  locale?: string
  schema?: string
}

/**
 * One page of unfinished work, paged rather than drained.
 *
 * The unfiltered listing the index has always used is drained because the
 * sidebar needs every key anyway; this is the opposite case. The server decides
 * what matches, the answer can be long, and a view is *read* from the top — so
 * a page arrives and the next one is asked for when somebody asks for it.
 *
 * The cursor is where the API's scan stopped rather than where the matches did,
 * so a page with no items and a cursor is a normal answer: `getNextPageParam`
 * keeps offering the next one until the API says null.
 */
export const workQueueQuery = (slug: string, env: string, params: WorkQueueParams) =>
  infiniteQueryOptions({
    queryKey: qk.workQueue(slug, env, params),
    queryFn: async ({ pageParam }): Promise<WorkQueuePage> =>
      (
        await api.GET(QUEUE, {
          params: {
            path: { project: slug, env },
            query: {
              view: params.view,
              ...(params.prefix ? { prefix: params.prefix } : {}),
              ...(params.locale ? { locale: params.locale } : {}),
              ...(params.schema ? { schema: params.schema } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        })
      ).data!,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })

export const useWorkQueue = (slug: string, env: string, params: WorkQueueParams) =>
  useInfiniteQuery(workQueueQuery(slug, env, params))
