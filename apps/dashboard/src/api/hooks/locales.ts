import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

export type LocaleView = components['schemas']['LocaleView']

/**
 * The locales a project may choose from.
 *
 * One entry for the whole session: the API compiles the list in and caches it
 * for an hour, and a picker that refetched it on every mount would be asking
 * a question whose answer changes with a deploy. Unwrapped to the items here,
 * because nothing on screen wants the envelope.
 */
export const localesQuery = () =>
  queryOptions({
    queryKey: qk.locales(),
    queryFn: async (): Promise<LocaleView[]> => (await api.GET('/api/v1/locales')).data!.items,
    staleTime: 60 * 60 * 1000,
  })

export const useLocales = () => useQuery(localesQuery())
