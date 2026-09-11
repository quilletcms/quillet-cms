import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

type ReferencesView = components['schemas']['ReferencesView']

const REFERENCES = '/api/v1/projects/{project}/envs/{env}/references/{key}'

/**
 * Every place in the environment that points at this document.
 *
 * One entry per *place* rather than per document: the same component used in
 * three slots of one page is three things an author may have to go and change,
 * and `path` is what tells them where. Capped at 200 by the API.
 *
 * A key that holds nothing still answers, which is the point: a reference left
 * dangling is exactly what somebody opens this to find. The locale is part of
 * the key here because it is part of the request — the referrers themselves
 * come back in every locale they exist in, since a reference names no locale of
 * its own.
 */
export const referencesQuery = (slug: string, env: string, key: string, locale: string) =>
  queryOptions({
    queryKey: qk.references(slug, env, key, locale),
    queryFn: async (): Promise<ReferencesView> =>
      (
        await api.GET(REFERENCES, {
          params: { path: { project: slug, env, key }, query: { locale } },
        })
      ).data!,
  })

/**
 * `enabled` is for the callers that ask before they need the answer: a delete
 * confirmation wants the referrers only once it is open, and a document that is
 * not json can hold no reference to begin with.
 */
export const useReferences = (
  slug: string,
  env: string,
  key: string,
  locale: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...referencesQuery(slug, env, key, locale), ...options })
