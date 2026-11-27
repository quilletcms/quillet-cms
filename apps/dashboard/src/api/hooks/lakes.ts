import { useMemo } from 'react'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import { LAKES_SEGMENT, lakeNameOf } from '@/lib/key'
import { useAllDocuments } from './documents'
import { projectQuery } from './projects'
import type { paths } from '../schema'

const FIELDS = '/api/v1/projects/{project}/envs/{env}/lakes/{name}/fields'

/** The fields route's answer: the lake's current version and each field's copy, per locale. */
export type LakeFieldsView =
  paths[typeof FIELDS]['get']['responses'][200]['content']['application/json']

/** One field of a lake and the state of its copy in every project locale. */
export type LakeField = LakeFieldsView['fields'][number]

/** One row of the Data lakes list, read off the document listing (§8.1). */
export interface LakeSummary {
  name: string
  title: string | null
  version: number | null
  publishedVersion: number | null
  updatedAt: string
}

/**
 * Every lake in an environment, one per name, sorted by name.
 *
 * The document listing under `_lakes/`, because a lake *is* a document and no
 * lake-specific listing exists (§7). A lake lives in the default locale only,
 * so there is normally one row per key; the default-locale row is preferred
 * where there is more than one, but whichever row exists is taken, since the
 * listing has no locale filter worth sending and a row in another locale is
 * still a lake somebody can open. The project is read for its default locale
 * only — the shell has already loaded it — and the list does not wait on it.
 */
export function useLakes(slug: string, env: string) {
  const listing = useAllDocuments(slug, env, `${LAKES_SEGMENT}/`)
  const defaultLocale = useQuery(projectQuery(slug)).data?.defaultLocale
  const { items: rows, refetch } = listing

  const items = useMemo(() => {
    const byName = new Map<string, (typeof rows)[number]>()
    for (const row of rows) {
      // `null` for anything but a lake key: the listing is a prefix scan, and a
      // key deeper than one segment is not a lake whatever it starts with.
      const name = lakeNameOf(row.key)
      if (name === null) continue
      const held = byName.get(name)
      if (!held || (held.locale !== defaultLocale && row.locale === defaultLocale)) {
        byName.set(name, row)
      }
    }
    return [...byName.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, row]): LakeSummary => ({
        name,
        title: row.title,
        version: row.version,
        publishedVersion: row.publishedVersion,
        updatedAt: row.updatedAt,
      }))
  }, [rows, defaultLocale])

  return {
    items,
    isPending: listing.isPending,
    isError: listing.isError,
    error: listing.error,
    refetch: () => void refetch(),
  }
}

/**
 * The names New data lake must refuse, and whether they have been read.
 *
 * `ready` because an unread listing and an empty one are the same empty set,
 * and a check that passes when it checked nothing is not a check. Memoised on
 * the listing, so the dialog's own memo over `taken` holds across renders.
 */
export function useTakenLakeNames(
  slug: string,
  env: string,
): { taken: ReadonlySet<string>; ready: boolean } {
  const lakes = useLakes(slug, env)
  const taken = useMemo(() => new Set(lakes.items.map((lake) => lake.name)), [lakes.items])
  return { taken, ready: !lakes.isPending && !lakes.isError }
}

/** One lake's fields, as its current version holds them (§7). */
export const lakeFieldsQuery = (slug: string, env: string, name: string) =>
  queryOptions({
    queryKey: qk.lakeFields(slug, env, name),
    queryFn: async (): Promise<LakeFieldsView> =>
      (await api.GET(FIELDS, { params: { path: { project: slug, env, name } } })).data!,
  })

/** `enabled` is for a caller that has no lake to ask about yet. */
export const useLakeFields = (
  slug: string,
  env: string,
  name: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...lakeFieldsQuery(slug, env, name), ...options })
