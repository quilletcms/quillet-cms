import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

type TranslationsView = components['schemas']['TranslationsView']

const TRANSLATIONS = '/api/v1/projects/{project}/envs/{env}/translations/{key}'

/**
 * How complete each locale of this document is, from the API's own merge.
 *
 * Read rather than derived here: the editor already derives the one locale on
 * screen from two drafts it holds, but the other locales' drafts are not on
 * screen, and fetching every one of them to run the merge locally would cost a
 * request per locale for a panel that needs one number each.
 */
export const translationsQuery = (slug: string, env: string, key: string) =>
  queryOptions({
    queryKey: qk.translations(slug, env, key),
    queryFn: async (): Promise<TranslationsView> =>
      (await api.GET(TRANSLATIONS, { params: { path: { project: slug, env, key } } })).data!,
  })

/**
 * `enabled` is for the callers that ask before they need the answer: the panel
 * that shows this is one section of a sidebar, and nothing has asked how the
 * other locales are doing until it is open.
 */
export const useTranslations = (
  slug: string,
  env: string,
  key: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...translationsQuery(slug, env, key), ...options })
