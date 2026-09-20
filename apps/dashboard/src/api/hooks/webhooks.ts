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
import type { components, operations } from '../schema'

export type WebhookView = components['schemas']['WebhookView']
export type CreatedWebhookView = components['schemas']['CreatedWebhookView']
export type DeliveryView = components['schemas']['DeliveryView']
export type DeliveryDetailView = components['schemas']['DeliveryDetailView']
export type DeliveryPage = components['schemas']['DeliveryPage']
export type DeliveryStatus = DeliveryView['status']
/** One body for `POST` and `PATCH`; on a `PATCH` every field is optional (§9.2). */
export type WebhookBody =
  operations['webhooks.create']['requestBody']['content']['application/json']

const LIST = '/api/v1/projects/{project}/webhooks'
const ONE = '/api/v1/projects/{project}/webhooks/{id}'
const ROTATE = '/api/v1/projects/{project}/webhooks/{id}/rotate-secret'
const TEST = '/api/v1/projects/{project}/webhooks/{id}/test'
const DELIVERIES = '/api/v1/projects/{project}/webhooks/{id}/deliveries'
const DELIVERY = '/api/v1/projects/{project}/webhooks/{id}/deliveries/{deliveryId}'
const REDELIVER = '/api/v1/projects/{project}/webhooks/{id}/deliveries/{deliveryId}/redeliver'

/**
 * What one page of the sheet asks for; the API's own default, and its ceiling
 * is 100. A string because the contract types it as one: the query is parsed
 * and bounds-checked from its text, so a number here would not compile.
 */
const PAGE = '50'

/**
 * A project's webhooks, oldest first (§9.3).
 *
 * Owner-only, so a 403 here is an answer rather than a bug: the tab is not
 * offered to anybody else, and somebody who typed the address gets the API's
 * own sentence for it.
 */
export const webhooksQuery = (slug: string) =>
  queryOptions({
    queryKey: qk.webhooks(slug),
    queryFn: async (): Promise<WebhookView[]> =>
      (await api.GET(LIST, { params: { path: { project: slug } } })).data!,
  })

export const useWebhooks = (slug: string) => useQuery(webhooksQuery(slug))

export const webhookQuery = (slug: string, id: string) =>
  queryOptions({
    queryKey: qk.webhook(slug, id),
    queryFn: async (): Promise<WebhookView> =>
      (await api.GET(ONE, { params: { path: { project: slug, id } } })).data!,
  })

/** `enabled` because the row already holds the whole view; asked only when something needs it fresh. */
export const useWebhook = (slug: string, id: string, options: { enabled?: boolean } = {}) =>
  useQuery({ ...webhookQuery(slug, id), ...options })

/**
 * Creates one and answers with it, secret and all.
 *
 * The response is returned rather than written into the cache, exactly as
 * `useCreateKey` does it: the listing holds `WebhookView`s, which have no
 * `secret`, and putting a `CreatedWebhookView` there would leave the one
 * string the API promises to show once sitting in memory for as long as the
 * tab is open. `gcTime: 0` finishes the job — a settled mutation is kept five
 * minutes by default, holding its response.
 */
export function useCreateWebhook(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: WebhookBody): Promise<CreatedWebhookView> =>
      (await api.POST(LIST, { params: { path: { project: slug } }, body })).data!,
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) }),
  })
}

export function useUpdateWebhook(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      body,
    }: {
      id: string
      body: Partial<WebhookBody>
    }): Promise<WebhookView> =>
      (await api.PATCH(ONE, { params: { path: { project: slug, id } }, body })).data!,
    onSuccess: (webhook) => {
      queryClient.setQueryData(qk.webhook(slug, webhook.id), webhook)
      void queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) })
      // Turning it off cancels what was waiting, so the log moved too (§6.5).
      void queryClient.invalidateQueries({ queryKey: qk.deliveriesOf(slug, webhook.id) })
    },
  })
}

export function useDeleteWebhook(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      await api.DELETE(ONE, { params: { path: { project: slug, id } } })
    },
    onSuccess: (_result, id) => {
      // The row and its log are gone on the server; holding either would let a
      // sheet reopen on a subscription that no longer exists.
      queryClient.removeQueries({ queryKey: qk.webhook(slug, id) })
      queryClient.removeQueries({ queryKey: qk.deliveriesOf(slug, id) })
      queryClient.removeQueries({ queryKey: qk.deliveryOf(slug, id) })
      void queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) })
    },
  })
}

/** The secret again, once. `gcTime: 0` for the reason `useCreateWebhook` has it. */
export function useRotateSecret(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<CreatedWebhookView> =>
      (await api.POST(ROTATE, { params: { path: { project: slug, id } } })).data!,
    gcTime: 0,
    onSuccess: (_rotated, id) => {
      void queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) })
      // And the one row on its own, which the deliveries sheet is the first
      // screen to read: a rotate moves `updatedAt`, and a cached view that
      // kept the old one would be a view of a subscription as it was.
      void queryClient.invalidateQueries({ queryKey: qk.webhook(slug, id) })
    },
  })
}

/**
 * One `ping`, delivered while the request is open (§9.5).
 *
 * So this mutation takes as long as the attempt does — up to the deployment's
 * timeout — which is why the menu item says "Sending…" for that long rather
 * than answering "queued".
 */
export function useTestWebhook(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<DeliveryView> =>
      (await api.POST(TEST, { params: { path: { project: slug, id } } })).data!,
    onSuccess: (_delivery, id) => {
      // A ping moves `lastDelivery` on the subscription and adds a row to its
      // log: both listings are stale the moment this resolves.
      void queryClient.invalidateQueries({ queryKey: qk.webhooks(slug) })
      void queryClient.invalidateQueries({ queryKey: qk.deliveriesOf(slug, id) })
    },
  })
}

export const deliveriesQuery = (slug: string, id: string, status: DeliveryStatus | undefined) =>
  infiniteQueryOptions({
    queryKey: qk.deliveries(slug, id, status),
    queryFn: async ({ pageParam }): Promise<DeliveryPage> =>
      (
        await api.GET(DELIVERIES, {
          params: {
            path: { project: slug, id },
            query: {
              limit: PAGE,
              ...(status ? { status } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        })
      ).data!,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })

/**
 * The log, paged by cursor rather than drained: it keeps thirty days, and the
 * sheet has a "Load more" for exactly this.
 */
export function useDeliveries(
  slug: string,
  id: string,
  status: DeliveryStatus | undefined,
  options: { enabled?: boolean } = {},
) {
  const query = useInfiniteQuery({ ...deliveriesQuery(slug, id, status), ...options })
  return {
    items: query.data?.pages.flatMap((page) => page.items) ?? [],
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    isPending: query.isPending,
    isSuccess: query.isSuccess,
    isError: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
  }
}

export const deliveryQuery = (slug: string, id: string, deliveryId: string) =>
  queryOptions({
    queryKey: qk.delivery(slug, id, deliveryId),
    queryFn: async (): Promise<DeliveryDetailView> =>
      (await api.GET(DELIVERY, { params: { path: { project: slug, id, deliveryId } } })).data!,
  })

/** `enabled` because a row's detail is read when the row is opened, never per row. */
export const useDelivery = (
  slug: string,
  id: string,
  deliveryId: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...deliveryQuery(slug, id, deliveryId), ...options })

export function useRedeliver(slug: string, id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (deliveryId: string): Promise<DeliveryView> =>
      (await api.POST(REDELIVER, { params: { path: { project: slug, id, deliveryId } } })).data!,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.deliveriesOf(slug, id) }),
  })
}
