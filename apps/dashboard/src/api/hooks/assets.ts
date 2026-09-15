import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '../client'
import { toApiError } from '../errors'
import { qk } from '../keys'
import { uploadFile } from '../upload'
import { projectQuery } from './projects'
import type { components, paths } from '../schema'

export type AssetView = components['schemas']['AssetView']
export type AssetPage =
  paths['/api/v1/projects/{project}/assets']['get']['responses'][200]['content']['application/json']
export type AssetReferences =
  paths['/api/v1/projects/{project}/assets/{id}/references']['get']['responses'][200]['content']['application/json']
export type AssetUse = AssetReferences['usedBy'][number]
type PatchBody = NonNullable<
  paths['/api/v1/projects/{project}/assets/{id}']['patch']['requestBody']
>['content']['application/json']

const LIST = '/api/v1/projects/{project}/assets'
const ONE = '/api/v1/projects/{project}/assets/{id}'
const REFERENCES = '/api/v1/projects/{project}/assets/{id}/references'

/**
 * How many tiles one page draws; the API's default, and its ceiling is 100.
 * A string because that is how it goes on the wire, as every listing's does.
 */
const PAGE = '50'

export interface AssetFilters {
  q?: string
  mime?: string[]
  visibility?: 'public' | 'private'
  /** A folder id, or the literal `root`. Absent, like the API, returns every file. */
  folder?: string
}

/**
 * One page of a project's files, following `nextCursor`.
 *
 * Paged rather than drained, unlike the documents listing: a media library is
 * open-ended in a way a folder is not, and the page has a "Load more" for
 * exactly this. The filters are part of the key, so a search is its own cache
 * entry and clearing it is a step back to a page already held.
 *
 * `keepPreviousData` because those keys change as somebody types: without it
 * every keystroke empties the grid back to a skeleton and the page flickers
 * once per letter. The caller is told which of the two it is holding, and
 * fades what is on screen rather than throwing it away (spec §9.1).
 */
export const assetsQuery = (slug: string, filters: AssetFilters) =>
  infiniteQueryOptions({
    queryKey: qk.assets(slug, filters),
    queryFn: async ({ pageParam }): Promise<AssetPage> =>
      (
        await api.GET(LIST, {
          params: {
            path: { project: slug },
            query: {
              limit: PAGE,
              ...(filters.q ? { q: filters.q } : {}),
              ...(filters.mime && filters.mime.length > 0 ? { mime: filters.mime } : {}),
              ...(filters.visibility ? { visibility: filters.visibility } : {}),
              ...(filters.folder ? { folder: filters.folder } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        })
      ).data!,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  })

export function useAssets(slug: string, filters: AssetFilters) {
  const query = useInfiniteQuery(assetsQuery(slug, filters))
  return {
    items: query.data?.pages.flatMap((page) => page.items) ?? [],
    // From the newest page: the counter moves with every upload and delete.
    usage: query.data?.pages.at(-1)?.usage ?? null,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    isPending: query.isPending,
    /**
     * The files are the last filter's and the current one is still in flight —
     * true only while there is something older to show, so a first load is
     * still a plain wait.
     */
    isNarrowing: query.isPlaceholderData,
    isSuccess: query.isSuccess,
    isError: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
  }
}

export const assetQuery = (slug: string, id: string) =>
  queryOptions({
    queryKey: qk.asset(slug, id),
    queryFn: async (): Promise<AssetView> =>
      (await api.GET(ONE, { params: { path: { project: slug, id } } })).data!,
  })

/**
 * `placeholderData` is for the sheet, which opens from a tile that already
 * holds the whole view: the preview is drawn from it at once, and the fetch
 * behind it only matters if somebody else changed the alt text since.
 */
export const useAsset = (
  slug: string,
  id: string,
  options: { enabled?: boolean; placeholderData?: AssetView } = {},
) => useQuery({ ...assetQuery(slug, id), ...options })

export const assetReferencesQuery = (slug: string, id: string) =>
  queryOptions({
    queryKey: qk.assetReferences(slug, id),
    queryFn: async (): Promise<AssetReferences> =>
      (await api.GET(REFERENCES, { params: { path: { project: slug, id } } })).data!,
  })

/** `enabled` for the reason `useReferences` has it: asked when a sheet opens, never per tile. */
export const useAssetReferences = (slug: string, id: string, options: { enabled?: boolean } = {}) =>
  useQuery({ ...assetReferencesQuery(slug, id), ...options })

export function useUpdateAsset(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: PatchBody }): Promise<AssetView> =>
      (await api.PATCH(ONE, { params: { path: { project: slug, id } }, body })).data!,
    onSuccess: (asset) => {
      queryClient.setQueryData(qk.asset(slug, asset.id), asset)
      void queryClient.invalidateQueries({ queryKey: ['assets', slug] })
    },
  })
}

export function useDeleteAsset(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      await api.DELETE(ONE, { params: { path: { project: slug, id } } })
    },
    onSuccess: (_void, id) => {
      queryClient.removeQueries({ queryKey: qk.asset(slug, id) })
      void queryClient.invalidateQueries({ queryKey: ['assets', slug] })
      void queryClient.invalidateQueries({ queryKey: ['asset-references', slug] })
    },
  })
}

export interface UploadArgs {
  file: File
  alt?: string
  /** Omitted rather than defaulted, so the API's own default is the only one. */
  visibility?: 'public' | 'private'
  /** The folder to upload into. Omitted, like `visibility`, uploads to the root. */
  folderId?: string | null
  onProgress?: (loaded: number, total: number) => void
  signal?: AbortSignal
}

/** What an upload came back with, and whether it was already here (a 200). */
export interface Uploaded {
  asset: AssetView
  existed: boolean
}

/**
 * One file up, through the XHR transport rather than `openapi-fetch`: the
 * client cannot report progress. The answer is still read by `toApiError`,
 * so a 413, a 409 and a 422 arrive as the same `ApiError` a form would get.
 */
export function useUploadAsset(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      file,
      alt,
      visibility,
      folderId,
      onProgress,
      signal,
    }: UploadArgs): Promise<Uploaded> => {
      const form = new FormData()
      form.append('file', file, file.name)
      if (alt !== undefined) form.append('alt', alt)
      if (visibility !== undefined) form.append('visibility', visibility)
      // `null` means the root, same as leaving it out: the upload route has no
      // spelling for "back to root" the way a patch's `folderId: null` does.
      if (folderId !== undefined && folderId !== null) form.append('folder', folderId)
      const url = `${window.location.origin}/api/v1/projects/${encodeURIComponent(slug)}/assets`
      const response = await uploadFile(url, form, { onProgress, signal })
      if (!response.ok) throw await toApiError(response)
      return { asset: (await response.json()) as AssetView, existed: response.status === 200 }
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['assets', slug] }),
  })
}

/**
 * The largest upload this deployment takes (§5.6), off the project the route
 * already loaded. `undefined` until then — and a pre-flight with no number
 * simply sends the file, which the API refuses with the same sentence.
 */
export function useAssetMaxBytes(slug: string): number | undefined {
  return useQuery({ ...projectQuery(slug), select: (project) => project.limits.assetMaxBytes }).data
}

/**
 * A variant's address (§7.1), asked for only at a width the API offers:
 * `variants.widths` already leaves out anything at or above the image's own
 * width, so the largest width not over the one wanted is always a real file
 * and never an upscale. Nothing is appended for an asset that has no
 * variants — an SVG, an animated GIF, a PDF, an image narrower than the
 * smallest configured width — because `?w=` on those is ignored by the API
 * and would only defeat a cache.
 */
export function variantUrl(
  asset: AssetView,
  width: number,
  format: 'webp' | 'avif' | 'jpeg' | 'png',
): string {
  const variants = asset.variants
  if (!variants || variants.widths.length === 0 || !variants.formats.includes(format)) {
    return asset.url
  }
  const fitting = variants.widths.filter((w) => w <= width)
  const w = fitting.length > 0 ? Math.max(...fitting) : Math.min(...variants.widths)
  // A private asset's `url` already carries `?exp=…&sig=…`; append to that
  // query rather than concatenating a second `?`, or the signature breaks.
  const withVariant = new URL(asset.url)
  withVariant.searchParams.set('w', String(w))
  withVariant.searchParams.set('f', format)
  return withVariant.toString()
}
