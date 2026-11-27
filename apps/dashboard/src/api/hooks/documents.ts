import { useEffect, useMemo } from 'react'
import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '../client'
import { isApiError } from '../errors'
import { qk } from '../keys'
import { folderOf, INDEX_SEGMENT, isIndexKey } from '@/lib/key'
import type { components, operations } from '../schema'

type DocumentView = components['schemas']['DocumentView']
type DocumentPage = components['schemas']['DocumentPage']
export type DocumentType = DocumentView['type']
type PutBody = operations['documents.put']['requestBody']['content']['application/json']

const LIST = '/api/v1/projects/{project}/envs/{env}/documents'
const ONE = '/api/v1/projects/{project}/envs/{env}/documents/{key}'

/**
 * One page of a listing, following `nextCursor`.
 *
 * The tree needs the whole subtree under a prefix and the API pages at 100, so
 * this is an infinite query that is always drained rather than one a person
 * pages through: a folder is not a folder until every key under it is known,
 * because that is what its counts and its sub-folders are made of.
 *
 * `prefix` is sent rather than filtered here — the API's own index is keyed by
 * it, so asking for a subtree costs one scan instead of a whole environment.
 */
export const documentsQuery = (
  slug: string,
  env: string,
  params: { prefix?: string; locale?: string },
) =>
  infiniteQueryOptions({
    queryKey: qk.documents(slug, env, params),
    queryFn: async ({ pageParam }): Promise<DocumentPage> =>
      (
        await api.GET(LIST, {
          params: {
            path: { project: slug, env },
            query: {
              ...(params.prefix ? { prefix: params.prefix } : {}),
              ...(params.locale ? { locale: params.locale } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        })
      ).data!,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })

/**
 * Every document under `prefix`, however many pages that took.
 *
 * The draining is an effect rather than a button: nothing in the dashboard can
 * use half a tree, so a partial answer is a loading state and not a state of
 * its own — which is why `isPending` stays true while there is another cursor
 * to follow.
 */
export function useAllDocuments(
  slug: string,
  env: string,
  prefix: string,
  options: { staleTime?: number } = {},
) {
  const query = useInfiniteQuery({ ...documentsQuery(slug, env, { prefix }), ...options })
  const { data, hasNextPage, isFetching, isError, fetchNextPage } = query

  // Keyed on the data as well as the flags, and that is the whole of the
  // drain: a page that resolves before React renders in between leaves
  // `isFetching` reading false on both sides of it, so an effect watching
  // only the flags sees nothing change after the second page and never asks
  // for the third. Every page is a new `data`, so every page is a fresh look
  // at whether there is another.
  //
  // `isFetching` rather than `isFetchingNextPage`: a refetch of the listing —
  // after a save invalidated it — delivers every page it already had, and
  // asking for the next one on top of that is a request the refetch is about
  // to make anyway.
  //
  // And it stops on a failure. The pages already read are kept, so
  // `hasNextPage` stays true after a later page 500s — and an effect that kept
  // asking would be a request storm against a server that is down. The
  // consumer's error state has the Try again, and its `refetch` is what starts
  // the drain again.
  //
  // `cancelRefetch: false`, because this listing has more than one watcher:
  // the tree and the new-document dialog's taken-keys check both mount the
  // root listing, and when a page lands both their effects run in the same
  // commit off the same snapshot, so a flag cannot tell the second one that
  // the first has already asked. The default would cancel the request in
  // flight and issue the same cursor again; this joins it instead.
  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) void fetchNextPage({ cancelRefetch: false })
  }, [data, hasNextPage, isFetching, isError, fetchNextPage])

  const items = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data])

  return {
    items,
    // A failed drain is settled, not pending: the screen has to fall through
    // to its error branch rather than spin over a page that is not coming.
    isPending: query.isPending || (hasNextPage && !isError),
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  }
}

/** One document in one locale, body included — what the editor reads. */
export const documentQuery = (slug: string, env: string, key: string, locale: string) =>
  queryOptions({
    queryKey: qk.document(slug, env, key, locale),
    queryFn: async (): Promise<DocumentView> =>
      (await api.GET(ONE, { params: { path: { project: slug, env, key }, query: { locale } } }))
        .data!,
  })

/**
 * The same read, past the cache and past every observer of it.
 *
 * For the conflict panel, which needs the version somebody else just saved
 * *without* handing it to the screen: writing it into `qk.document` would move
 * the editor's `doc` prop, and the metadata form resets its fields whenever
 * that prop changes — so reading the other side of a conflict would quietly
 * overwrite the title the person is in the middle of reconciling. A plain
 * request has no such reach.
 */
export async function readDocument(
  slug: string,
  env: string,
  key: string,
  locale: string,
): Promise<DocumentView> {
  return (await api.GET(ONE, { params: { path: { project: slug, env, key }, query: { locale } } }))
    .data!
}

/**
 * `enabled` is for the callers that sometimes have nothing to ask: the editor
 * reads the project's default locale alongside the locale being edited — to
 * mark what a translation is inheriting, and to have something to start it
 * from — and when they are the same locale that is one request, not two; the
 * document page asks nothing for a locale the project does not have.
 */
export const useDocument = (
  slug: string,
  env: string,
  key: string,
  locale: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...documentQuery(slug, env, key, locale), ...options })

/** A folder's own settings, as the dashboard uses them. */
export interface FolderMeta {
  title: string | null
  description: string | null
  /**
   * `null` rather than 0 where the folder says nothing: a folder that has not
   * been arranged is not claiming to come first. Delivery sorts these last
   * (`byOrderThen` in `apps/api/src/delivery/views.ts`) and so does the tree,
   * because the two have to agree about what a reader will see.
   */
  order: number | null
  /** The type a new document here starts as, when the folder has an opinion. */
  defaultType: DocumentType | null
  /**
   * The schema every JSON document under this folder answers to unless it
   * names one of its own — this folder's word only, not an ancestor's: the
   * inheritance is the caller's walk, nearest folder first.
   */
  defaultSchema: string | null
}

const TYPES: DocumentType[] = ['json', 'md', 'text']

/**
 * A folder's settings live in the *content* of its `_index`, which is the shape
 * the CLI writes, the API inherits down the tree and delivery reads
 * (`parseFolderSettings`). `title` also falls back to the document's own column
 * — a settings document is still a document, and a title typed there is a title
 * — but `order` does not: the column defaults to 0, and reading that as "first"
 * is exactly the mistake `null` exists to prevent.
 */
function readFolderMeta(document: DocumentView): FolderMeta {
  const settings = (
    typeof document.content === 'object' && document.content !== null ? document.content : {}
  ) as Record<string, unknown>
  const defaultType = settings.defaultType
  return {
    title: typeof settings.title === 'string' ? settings.title : document.title,
    description: typeof settings.description === 'string' ? settings.description : null,
    order: typeof settings.order === 'number' ? settings.order : null,
    defaultType: TYPES.includes(defaultType as DocumentType) ? (defaultType as DocumentType) : null,
    defaultSchema: typeof settings.defaultSchema === 'string' ? settings.defaultSchema : null,
  }
}

/**
 * `<path>_index`, or `null` where a folder has no settings at all.
 *
 * A 404 is the ordinary answer here — most folders are just keys that share a
 * first segment — so it resolves rather than throws: a folder without settings
 * is not a failure to load a folder, and a tree full of error rows would be a
 * worse lie than a tree of plain names.
 */
export const folderMetaQuery = (slug: string, env: string, path: string, locale: string) =>
  queryOptions({
    queryKey: qk.folder(slug, env, path, locale),
    queryFn: async (): Promise<FolderMeta | null> => {
      try {
        const document = (
          await api.GET(ONE, {
            params: {
              path: { project: slug, env, key: `${path}${INDEX_SEGMENT}` },
              query: { locale },
            },
          })
        ).data!
        return readFolderMeta(document)
      } catch (error) {
        if (isApiError(error) && error.status === 404) return null
        throw error
      }
    },
  })

export const useFolderMeta = (slug: string, env: string, path: string, locale: string) =>
  useQuery(folderMetaQuery(slug, env, path, locale))

/**
 * The settings of every folder on screen, in one pass.
 *
 * `useQueries` rather than a `useFolderMeta` per row: the alternative is a
 * component that renders rows which each start a request, and a tree of twelve
 * folders that opens twelve waterfalls one render apart. Results come back in
 * the order the paths went in, so a caller zips them by index.
 */
export const useFolderMetas = (slug: string, env: string, paths: string[], locale: string) =>
  useQueries({ queries: paths.map((path) => folderMetaQuery(slug, env, path, locale)) })

/** What a write needs beyond the body: which key, in which locale. */
export interface DocumentTarget {
  key: string
  locale: string
}

/**
 * Invalidates everything a write to `key` could have changed: every listing in
 * this environment — a new document belongs to the tree under every prefix that
 * contains it — the document itself, and its history, which a write appends a
 * version to and a delete removes entirely.
 *
 * And its translations, which are about the key rather than about this locale:
 * a save in one locale is what moves another locale from partial to translated,
 * so the answer for every locale is stale the moment any one of them is written.
 *
 * And every references query in this environment, because a body is where a
 * reference lives: a save can add one, remove one or move it, and the document
 * that was pointed at is not the document being written — so there is no
 * narrower key than the environment that is honest.
 *
 * And the schemas listing, whose `documents` column counts exactly this: a
 * document that names a `schema`, one that stops naming one and falls back to
 * its folder, an `_index` that changes the folder's `defaultSchema`, and a
 * deletion, all move a number on the Schemas page.
 *
 * And every data lake's fields: a save moves a preview or a state in the table
 * of every lake that holds the copy, and the copy does not know which those
 * are. A save of a lake itself moves its own table the same way.
 */
function invalidateDocument(
  queryClient: ReturnType<typeof useQueryClient>,
  slug: string,
  env: string,
  { key, locale }: DocumentTarget,
) {
  void queryClient.invalidateQueries({ queryKey: ['documents', slug, env] })
  void queryClient.invalidateQueries({ queryKey: qk.document(slug, env, key, locale) })
  void queryClient.invalidateQueries({ queryKey: qk.versions(slug, env, key, locale) })
  void queryClient.invalidateQueries({ queryKey: qk.translations(slug, env, key) })
  // Every view of the queue, whatever its filters: a save can move a row into
  // one view and out of another, and which page it sat on is not known here.
  void queryClient.invalidateQueries({ queryKey: ['work-queue', slug, env] })
  void queryClient.invalidateQueries({ queryKey: ['references', slug, env] })
  void queryClient.invalidateQueries({ queryKey: qk.schemas(slug, env) })
  void queryClient.invalidateQueries({ queryKey: ['lake-fields', slug, env] })
  invalidateFolderOf(queryClient, slug, env, { key, locale })
}

/**
 * The folder settings a write to an `_index` changed — the title the tree
 * shows, the order it sorts by, the type a new document starts as. Only for
 * an `_index`: any other key leaves its folder's settings as they were.
 */
function invalidateFolderOf(
  queryClient: ReturnType<typeof useQueryClient>,
  slug: string,
  env: string,
  { key, locale }: DocumentTarget,
) {
  if (!isIndexKey(key)) return
  void queryClient.invalidateQueries({ queryKey: qk.folder(slug, env, folderOf(key), locale) })
}

/** What a save sends: the document, its body, and optionally the head it expects. */
export interface PutArgs extends DocumentTarget {
  body: PutBody
  /**
   * The `contentHash` of the version the caller was holding, raw. Sent as
   * `If-Match: W/"<hash>"`, so the API refuses the save with 409 `conflict`
   * when somebody else got there first, instead of writing over them. Left
   * out — `undefined`, `null` or `''` — the save overwrites whatever is there,
   * which is what a restore wants: it is writing old bytes on purpose.
   */
  ifMatch?: string | null
}

export function usePutDocument(slug: string, env: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ key, locale, body, ifMatch }: PutArgs) =>
      (
        await api.PUT(ONE, {
          params: {
            path: { project: slug, env, key },
            query: { locale },
            ...(ifMatch ? { header: { 'If-Match': `W/"${ifMatch}"` } } : {}),
          },
          body,
        })
      ).data!,
    onSuccess: (_document, target) => invalidateDocument(queryClient, slug, env, target),
  })
}

export function useDeleteDocument(slug: string, env: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ key, locale }: DocumentTarget) => {
      await api.DELETE(ONE, { params: { path: { project: slug, env, key }, query: { locale } } })
    },
    onSuccess: (_void, target) => invalidateDocument(queryClient, slug, env, target),
  })
}

export interface RenameArgs {
  from: string
  to: string
  /** Every locale the document exists in; each is moved on its own. */
  locales: string[]
  /** Called after a locale has landed under the new key and left the old one. */
  onMoved?: (locale: string) => void
}

/**
 * Rename, which the API does not have: a document is its key, so moving one is
 * copying it and deleting what it was.
 *
 * Sequential, and per locale, on purpose. Each locale is its own document with
 * its own history, and doing them in parallel would mean a failure leaves an
 * arbitrary subset moved with no way to say which. One at a time, reporting
 * each as it lands, means a failure halfway is a sentence a person can act on:
 * these locales are under the new key, the rest are still under the old one.
 *
 * Nothing is rolled back. A rollback is itself a write that can fail, and
 * having tried to undo a half-finished move is a worse place to be stuck than
 * knowing exactly how far it got.
 */
export function useRenameDocument(slug: string, env: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ from, to, locales, onMoved }: RenameArgs) => {
      for (const locale of locales) {
        const document = (
          await api.GET(ONE, {
            params: { path: { project: slug, env, key: from }, query: { locale } },
          })
        ).data!

        await api.PUT(ONE, {
          params: { path: { project: slug, env, key: to }, query: { locale } },
          body: {
            type: document.type,
            content: document.content,
            title: document.title,
            order: document.order,
            tags: document.tags,
            // Only when the document itself said so. `searchable` on a view is
            // the resolved answer, and copying that over would pin a value the
            // old key was merely inheriting from its folder.
            searchable: document.searchableSource === 'document' ? document.searchable : null,
            message: `Renamed from ${from}`,
          },
        })

        await api.DELETE(ONE, {
          params: { path: { project: slug, env, key: from }, query: { locale } },
        })
        onMoved?.(locale)
      }
    },
    // On settle rather than on success: a rename that failed halfway still
    // moved something, and the tree has to show what is actually there.
    onSettled: (_result, _error, { from, to, locales }) => {
      void queryClient.invalidateQueries({ queryKey: ['documents', slug, env] })
      // Outside the loop, and for both keys: the translations of a document are
      // one entry covering every locale, so a rename moves the whole answer
      // from the old key to the new one however many locales it took.
      void queryClient.invalidateQueries({ queryKey: qk.translations(slug, env, from) })
      void queryClient.invalidateQueries({ queryKey: qk.translations(slug, env, to) })
      // A rename writes one key and deletes another, so a lake pointing at
      // either may see its copy appear or go — whichever step was reached.
      void queryClient.invalidateQueries({ queryKey: ['lake-fields', slug, env] })
      for (const locale of locales) {
        void queryClient.invalidateQueries({ queryKey: qk.document(slug, env, from, locale) })
        void queryClient.invalidateQueries({ queryKey: qk.document(slug, env, to, locale) })
        invalidateFolderOf(queryClient, slug, env, { key: from, locale })
        invalidateFolderOf(queryClient, slug, env, { key: to, locale })
      }
    },
  })
}
