import { queryOptions, useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

export type CompareItem = components['schemas']['CompareItem']
export type CompareResponse = components['schemas']['CompareResponse']
export type CompareSummary = NonNullable<CompareResponse['summary']>
export type PromotionPage = components['schemas']['PromotionPage']
export type PromotionView = components['schemas']['PromotionView']
type PromoteBody = operations['promotion.promote']['requestBody']['content']['application/json']
type PromoteResponse = components['schemas']['PromoteResponse']

const COMPARE = '/api/v1/projects/{project}/envs/{env}/compare'
const PROMOTE = '/api/v1/projects/{project}/envs/{env}/promote'
const PROMOTIONS = '/api/v1/projects/{project}/envs/{env}/promotions'
const PROMOTION = '/api/v1/projects/{project}/envs/{env}/promotions/{id}'

/** One entry of a scope: a folder, and the locales of it that are in scope. */
export interface ScopeEntry {
  prefix: string
  locales?: string[]
}

/** What one page of a comparison is asked for. */
export interface CompareInput {
  /** The source environment's key; the target is the route's own `env`. */
  from: string
  scope: ScopeEntry[]
  /** A previous page's `nextCursor`, or `null` for the first page. */
  cursor?: string | null
  limit?: number
}

/**
 * One page of a comparison between two environments (§4).
 *
 * A `POST` behind a *query* key, which looks like a contradiction and is not: a
 * compare reads and changes nothing, and it is a `POST` only because its scope
 * is a body rather than a query string. Everything that makes a query the right
 * shape for it holds — it is cached, it is shared between the table and the
 * row, it is refetched rather than replayed, and nothing on this screen is
 * allowed to send it twice for one answer.
 *
 * The cursor is in the key, beside the source and the scope, because a page is
 * part of the *answer* and not a filter on it: page two of one scope is not a
 * subset of page one of another, and the summary — which is on the first page
 * only — belongs to the report rather than to any page of it.
 */
export const compareQuery = (slug: string, env: string, input: CompareInput) =>
  queryOptions({
    queryKey: qk.compare(slug, env, {
      from: input.from,
      scope: input.scope,
      cursor: input.cursor ?? null,
    }),
    queryFn: async (): Promise<CompareResponse> =>
      (
        await api.POST(COMPARE, {
          params: { path: { project: slug, env } },
          body: {
            from: input.from,
            scope: input.scope,
            ...(input.limit === undefined ? {} : { limit: input.limit }),
            ...(input.cursor ? { cursor: input.cursor } : {}),
          },
        })
      ).data!,
  })

/** Everything the Promote screen needs to know about one whole report. */
export interface DrainedCompare {
  items: CompareItem[]
  /** The counts over the whole scope, which only the first page carries. */
  summary: CompareSummary | null
  /** Nothing asked for yet, the first page in flight, a refusal, or a report. */
  state: 'idle' | 'pending' | 'error' | 'ready'
  error: unknown
  /** Whether there is another page still to come. */
  draining: boolean
  /** How many rows have arrived, and how many the summary says there are. */
  loaded: number
  total: number
  /** When the first page landed, or `null` before it has. */
  comparedAt: number | null
  refetch: () => void
}

/**
 * The whole report, however many pages it took (§9.3).
 *
 * Drained rather than paged, the way `useAllDocuments` drains a tree and for
 * the same reason: the filters and the selection are over the *report*, and a
 * selection made across pages of a table nobody can see all of is a promotion
 * somebody has to trust rather than read. A half-drained report is therefore a
 * loading state with a count in it, not a state of its own.
 *
 * The chain of cursors is *derived* rather than held: each page names the next
 * one, so the cursors this hook is currently asking for are whatever the cache
 * already answers for, walked forward from `null`. Nothing is stored, so
 * nothing has to be cleared when the setup changes — a new source or a new
 * scope is a different key, the walk finds one page under it, and the old
 * chain simply stops being asked about. It also stops on its own where a page
 * failed, which is what keeps a server that is down from being asked forty
 * more times.
 */
export function useCompare(slug: string, env: string, input: CompareInput | null): DrainedCompare {
  const client = useQueryClient()

  // A report of the 20 000 documents §4.5 allows, at the smallest page the API
  // will serve, is 200 pages. The cap is a guard against a cursor that somehow
  // cycles, not a limit anybody is expected to reach.
  const cursors: (string | null)[] = [null]
  if (input !== null) {
    for (let page = 0; page < 200; page++) {
      const key = qk.compare(slug, env, {
        from: input.from,
        scope: input.scope,
        cursor: cursors[cursors.length - 1],
      })
      const next = client.getQueryData<CompareResponse>(key)?.nextCursor
      if (!next || cursors.includes(next)) break
      cursors.push(next)
    }
  }

  const queries = useQueries({
    queries: cursors.map((cursor) => ({
      ...compareQuery(slug, env, { from: '', scope: [], ...(input ?? {}), cursor }),
      enabled: input !== null,
    })),
  })

  const first = queries[0]
  const last = queries[queries.length - 1]
  const failed = queries.find((query) => query.isError)
  // Flattened on every render rather than memoised: `useQueries` hands back a
  // new array of results each time, so a memo over it would never hit — and a
  // report is at most forty pages of five hundred small rows, which is a
  // concatenation rather than a computation.
  const items = queries.flatMap((query) => query.data?.items ?? [])

  const summary = first?.data?.summary ?? null
  const total = summary
    ? summary.added + summary.changed + summary.removed + summary.unchanged
    : items.length

  return {
    items,
    summary,
    state:
      input === null
        ? 'idle'
        : failed
          ? 'error'
          : first === undefined || first.isPending
            ? 'pending'
            : 'ready',
    error: failed?.error,
    // A failed drain is settled, not draining: the screen has to fall through
    // to its error branch rather than count towards a page that is not coming.
    draining:
      input !== null &&
      failed === undefined &&
      (last?.data?.nextCursor != null || queries.some((query) => query.isFetching)),
    loaded: items.length,
    total,
    comparedAt: first?.dataUpdatedAt || null,
    // Every page at once: a report is a statement about two environments at a
    // moment, and re-running it one page at a time would leave the table
    // holding half of each of two answers.
    refetch: () => {
      void client.invalidateQueries({ queryKey: ['compare', slug, env] })
    },
  }
}

/**
 * The promotions into one environment, newest first (§7).
 *
 * One page and no cursor: §9.7 lists the last ten, and a screen that offered to
 * page through an audit log would be offering a second way to read a record the
 * sheet already opens whole.
 */
export const promotionsQuery = (slug: string, env: string) =>
  queryOptions({
    queryKey: qk.promotions(slug, env),
    queryFn: async (): Promise<PromotionPage> =>
      (await api.GET(PROMOTIONS, { params: { path: { project: slug, env } } })).data!,
  })

/** One record, with what each of its entries did — what the sheet draws. */
export const promotionQuery = (slug: string, env: string, id: string) =>
  queryOptions({
    queryKey: qk.promotion(slug, env, id),
    queryFn: async (): Promise<PromotionView> =>
      (await api.GET(PROMOTION, { params: { path: { project: slug, env, id } } })).data!,
  })

/**
 * Promoting a selection into `env` (§5).
 *
 * Every read of the target is now wrong — the documents, the listings and the
 * comparison that was drawn against the old heads — so all three are dropped by
 * prefix rather than by key: a promotion of five hundred entries touches five
 * hundred documents, and invalidating them one at a time from here would be
 * this screen keeping its own copy of what the promotion did.
 *
 * `qk.compare(…)` is dropped whole, cursor and scope and all, because a report
 * is a statement about two environments at a moment and that moment has passed.
 */
export function usePromote(slug: string, env: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (body: PromoteBody): Promise<PromoteResponse> =>
      (await api.POST(PROMOTE, { params: { path: { project: slug, env } }, body })).data!,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['compare', slug, env] })
      void client.invalidateQueries({ queryKey: ['document', slug, env] })
      void client.invalidateQueries({ queryKey: ['documents', slug, env] })
      void client.invalidateQueries({ queryKey: qk.promotions(slug, env) })
    },
  })
}
