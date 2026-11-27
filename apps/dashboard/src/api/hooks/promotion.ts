import { useState } from 'react'
import { queryOptions, useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import { isIndexKey, isSchemaKey } from '@/lib/key'
import type { components, operations } from '../schema'

export type CompareItem = components['schemas']['CompareItem']
export type CompareResponse = components['schemas']['CompareResponse']
export type CompareSummary = NonNullable<CompareResponse['summary']>
export type PromotionPage = components['schemas']['PromotionPage']
export type PromotionView = components['schemas']['PromotionView']
type PromoteBody = operations['promotion.promote']['requestBody']['content']['application/json']
type PromoteResponse = components['schemas']['PromoteResponse']
/** What one entry of a promotion did in the target (§5.3). */
export type PromoteResult = components['schemas']['PromoteResult']
/** One record's summary, as the audit listing answers it (§7). */
export type PromotionSummaryView = components['schemas']['PromotionSummaryView']

const COMPARE = '/api/v1/projects/{project}/envs/{env}/compare'
const PROMOTE = '/api/v1/projects/{project}/envs/{env}/promote'
const PROMOTIONS = '/api/v1/projects/{project}/envs/{env}/promotions'
const PROMOTION = '/api/v1/projects/{project}/envs/{env}/promotions/{id}'

/**
 * The largest page the compare route will serve, which is the page this screen
 * asks for (§4.1, §10).
 *
 * `MAX_COMPARE_LIMIT` on the API's side; mirrored rather than imported because
 * there is no shared package between the two halves, and the API is still the
 * authority — a larger number here is a 422 rather than a larger page.
 *
 * It is not a detail. §10 sizes the rate-limit budget from it: the 20 000
 * documents §4.5 allows are forty pages at five hundred rows, and a drain that
 * quietly took the API's default of two hundred would spend a hundred requests
 * of a budget that was arithmetic about forty.
 */
export const MAX_COMPARE_LIMIT = 500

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
  /**
   * What refused, if a page did — whether or not any pages arrived first.
   *
   * `error` and a `ready` state are not a contradiction: a drain that fails on
   * page three has two pages of a real report behind it, and `state` says what
   * there is to draw while this says what stopped it (§9.3).
   */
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

  // A report of the 20 000 documents §4.5 allows is forty pages of
  // `MAX_COMPARE_LIMIT`. The cap is five times that: a guard against a cursor
  // that somehow cycles, not a limit anybody is expected to reach.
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
      ...compareQuery(slug, env, {
        from: '',
        scope: [],
        ...(input ?? {}),
        cursor,
        limit: MAX_COMPARE_LIMIT,
      }),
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
    // A refusal is only a state of its own while there is nothing else to be
    // in: a 429 on page three of a forty-page drain must not take pages one and
    // two off the screen, any more than a refused re-compare takes the report
    // it was run over (R30). The error is reported beside the rows instead.
    state:
      input === null
        ? 'idle'
        : first === undefined || first.isPending
          ? 'pending'
          : failed && items.length === 0
            ? 'error'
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
 *
 * `qk.promotions` is **not** dropped here, and that is the one exception worth
 * stating: a run of forty chunks is forty calls to this mutation, and the audit
 * panel is mounted on this screen the whole time — so invalidating the trail
 * per chunk would refetch it forty times and spend a second unit of §10's
 * budget for every chunk the run is sized to afford. `usePromotionRun` refetches
 * it once, when the run is over (R31).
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
      // A promotion writes copies and lakes into this environment, and every
      // lake holding one of them draws a different table for it.
      void client.invalidateQueries({ queryKey: ['lake-fields', slug, env] })
    },
  })
}

/**
 * The cap §10 puts on one promotion, which is the size of a chunk.
 *
 * `MAX_BATCH_ENTRIES` on the API's side. Here rather than in `copy.ts`, where
 * the scope's cap lives, because no sentence on this screen names the number —
 * it is the size the run divides by, and nothing tells anybody about it.
 */
export const MAX_BATCH_ENTRIES = 500

/** One entry as the promote route takes it, with the head it was compared against. */
export interface PromoteEntry {
  key: string
  locale: string
  /**
   * The target head the compare handed out — `null` where the target held
   * none.
   *
   * Always sent, `null` included: `null` means "expect nothing here", so a key
   * somebody created in the target between the compare and the press is
   * refused rather than silently overwritten (§8.7).
   */
  baseHash: string | null
}

export interface PromotionRunInput {
  from: string
  entries: PromoteEntry[]
  publish: boolean
  /** The version message, or nothing for the API's own `Promoted from <from>`. */
  message?: string
  /**
   * The project's default locale (`project.defaultLocale`), so a key's chunk
   * boundary can put it first — see `byKey`. Optional only because a caller
   * with no project to hand (a test, say) still gets a legal, stable order:
   * lexicographic within the key, as if no locale were ever the default.
   */
  defaultLocale?: string
}

export interface PromotionRun {
  /** Nothing run yet, chunks in flight, every chunk applied, or a refusal. */
  state: 'idle' | 'running' | 'done' | 'refused'
  /** Every result that landed, chunk by chunk, in request order. */
  results: PromoteResult[]
  /** The chunk in flight, or the one that refused; 1-based, 0 before the run. */
  chunk: number
  chunks: number
  /** How many entries have been applied, and how many were asked for. */
  done: number
  total: number
  /** Whether this run asked for a publish, which the result list reads. */
  publish: boolean
  /** What refused, if anything did. */
  error: unknown
  /**
   * The entries of the chunk that refused, in the order they were sent.
   *
   * A 422 keys its sentences `entries.N.<field>` where `N` is a position in
   * *that request*, so mapping one back to a row needs the chunk it was in and
   * not the whole selection.
   */
  refusedEntries: PromoteEntry[]
  run: (input: PromotionRunInput) => Promise<void>
  reset: () => void
}

/**
 * Which group of §5.2's write order an entry belongs to: every `_index` first,
 * then every `_schemas/` document, then everything else.
 *
 * The API sorts the entries of *one* call this way, which is enough while a
 * selection fits in one transaction. Across chunks it is not: a chunk is a
 * transaction of its own, so a component must land in an earlier chunk than
 * the documents bound to it or their promotion is refused for a schema the
 * target does not have yet (§8.3). Key order alone does not do that — `_` is
 * 0x5F, so every capitalised folder sorts before `_schemas/` — so the two
 * groups are hoisted here, before the selection is divided.
 */
function writeGroup(entry: PromoteEntry): number {
  if (isIndexKey(entry.key)) return 0
  if (isSchemaKey(entry.key)) return 1
  return 2
}

/**
 * A `PromoteEntry` with what `byKey` needs to sort it, computed once rather
 * than in the comparator: `isIndexKey`/`isSchemaKey` walk the key, and a
 * comparator runs on the order of `n log n`, not `n`.
 */
interface DecoratedEntry extends PromoteEntry {
  group: number
  isDefault: boolean
}

function decorate(entry: PromoteEntry, defaultLocale: string | undefined): DecoratedEntry {
  return { ...entry, group: writeGroup(entry), isDefault: entry.locale === defaultLocale }
}

/**
 * §5.2's write order: `_index`, then `_schemas/`, then the rest — and, within
 * one key, the project's default locale first, then the rest ascending by
 * code unit.
 *
 * The default locale matters here and not only inside one call: the API's own
 * `promotionOrder` (§5.2 step 5) already puts a key's default-locale entry
 * before its translations, but only among the entries of the *transaction it
 * is given* — a chunk boundary is a transaction boundary, and a 500-entry
 * chunk cut mid-key by lexicographic locale order (`de-DE` before `en-US`)
 * sends the translation in an earlier chunk than the default it falls back
 * to, which `promotionOrder` never sees both sides of to repair. Sorting the
 * whole selection default-first within each key, before it is divided, is
 * what keeps a key's default-locale entry in the same chunk as its
 * translations or an earlier one — never later.
 *
 * `isDefault` is undecided (`false`) for every entry when nobody handed this
 * a `defaultLocale` — see `PromotionRunInput` — which falls back to plain
 * lexicographic order within the key, same as before this rule existed.
 */
function byKey(a: DecoratedEntry, b: DecoratedEntry): number {
  const group = a.group - b.group
  if (group !== 0) return group
  if (a.key !== b.key) return a.key < b.key ? -1 : 1
  if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
  if (a.locale === b.locale) return 0
  return a.locale < b.locale ? -1 : 1
}

const IDLE = {
  state: 'idle',
  results: [],
  chunk: 0,
  chunks: 0,
  done: 0,
  total: 0,
  publish: false,
  error: null,
  refusedEntries: [],
} satisfies Omit<PromotionRun, 'run' | 'reset'>

/**
 * A whole selection promoted, however many transactions it takes (§9.5).
 *
 * `usePromote`'s caller: one request is one transaction and the API takes 500
 * entries at a time, so a larger selection is chunked — in key order, each
 * chunk its own transaction, and **the first refusal stops the run**.
 *
 * Stopping is the point. The chunks before a refused one have committed and
 * cannot be taken back, so the alternative — carrying on through the rest —
 * would leave a person with a screen that says "refused" over an environment
 * that is half promoted, and no way to tell which half. Instead the results so
 * far are kept, the chunk that stopped is named, and §9.5's sentence says how
 * many documents did and did not land.
 *
 * The progress is state rather than the mutation's own flags because a run is
 * a sequence of mutations and `isPending` describes one of them: what the
 * progressbar is about is the *run*.
 */
export function usePromotionRun(slug: string, env: string): PromotionRun {
  const promote = usePromote(slug, env)
  const client = useQueryClient()
  const [run, setRun] = useState<Omit<PromotionRun, 'run' | 'reset'>>(IDLE)

  /**
   * The audit trail, asked for once the run is over — however it ended.
   *
   * Once rather than per chunk (R31): the panel is mounted beside the table,
   * every chunk is a record it would redraw, and forty refetches of a
   * ten-row listing is forty requests out of the budget §10 sized for the
   * promotion itself. A stopped run refetches too, because the chunks before
   * the refusal committed and are on the trail.
   */
  const refreshTrail = () => {
    void client.invalidateQueries({ queryKey: qk.promotions(slug, env) })
  }

  return {
    ...run,
    reset: () => setRun(IDLE),
    run: async (input: PromotionRunInput) => {
      const entries = input.entries.map((entry) => decorate(entry, input.defaultLocale)).sort(byKey)
      const chunks: PromoteEntry[][] = []
      for (let at = 0; at < entries.length; at += MAX_BATCH_ENTRIES) {
        chunks.push(entries.slice(at, at + MAX_BATCH_ENTRIES))
      }

      const total = entries.length
      const results: PromoteResult[] = []
      setRun({
        state: 'running',
        results,
        chunk: chunks.length === 0 ? 0 : 1,
        chunks: chunks.length,
        done: 0,
        total,
        publish: input.publish,
        error: null,
        refusedEntries: [],
      })

      for (const [index, chunk] of chunks.entries()) {
        // The chunk is announced before it is sent, so the progressbar names
        // the batch somebody is waiting on rather than the last one that
        // landed.
        setRun((was) => ({ ...was, chunk: index + 1 }))
        try {
          const answer = await promote.mutateAsync({
            from: input.from,
            entries: chunk.map((entry) => ({
              key: entry.key,
              locale: entry.locale,
              baseHash: entry.baseHash,
            })),
            publish: input.publish,
            ...(input.message ? { message: input.message } : {}),
          })
          results.push(...answer.results)
          setRun((was) => ({ ...was, results: [...results], done: results.length }))
        } catch (error) {
          // Everything before this chunk committed in transactions of its own,
          // so the results stand and the run stops here.
          setRun((was) => ({
            ...was,
            state: 'refused',
            chunk: index + 1,
            error,
            refusedEntries: chunk,
          }))
          refreshTrail()
          return
        }
      }

      setRun((was) => ({ ...was, state: 'done' }))
      refreshTrail()
    },
  }
}
