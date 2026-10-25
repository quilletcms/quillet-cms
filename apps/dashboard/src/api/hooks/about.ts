import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

export type AboutView = components['schemas']['AboutView']

/**
 * Which build of Quillet is answering: the version a release tags the image
 * with, and the commit it was built from when the build recorded one.
 *
 * Never stale within a page's life — it changes with a deploy, and a deploy
 * serves a new dashboard with it — and never *required*: a menu that cannot
 * say the version draws itself without the line rather than with an error.
 */
export const aboutQuery = () =>
  queryOptions({
    queryKey: qk.about(),
    queryFn: async (): Promise<AboutView> => (await api.GET('/api/v1/about')).data!,
    staleTime: Infinity,
  })

export const useAbout = () => useQuery(aboutQuery())

/**
 * The line the account menu draws: "Quillet 1.1.0 · 0b5b73f".
 *
 * Seven characters of the commit, the way `git` abbreviates one, because the
 * whole hash says nothing more to a person reading a menu; the full one is
 * the span's title.
 */
export function buildLabel({ version, revision }: AboutView): string {
  return revision ? `Quillet ${version} · ${revision.slice(0, 7)}` : `Quillet ${version}`
}
