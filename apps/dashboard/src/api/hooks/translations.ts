import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

type TranslationsView = components['schemas']['TranslationsView']

const TRANSLATIONS = '/api/v1/projects/{project}/envs/{env}/translations/{key}'
const REVIEW = '/api/v1/projects/{project}/envs/{env}/translations/{key}/review'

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
 * `enabled` is for the callers that ask before they need the answer: the card
 * that shows this is one of several in the editor's details column, and
 * nothing has asked how the other locales are doing until it is open.
 */
export const useTranslations = (
  slug: string,
  env: string,
  key: string,
  options: { enabled?: boolean } = {},
) => useQuery({ ...translationsQuery(slug, env, key), ...options })

/** What an editor says they looked at: this translation, beside that source. */
export type MarkReviewed = {
  key: string
  locale: string
  sourceVersion: number
  version: number
}

/**
 * Records that this translation was read beside its source.
 *
 * Both version numbers travel with it because the API verifies them inside the
 * write: a save landing between the read on screen and this click is refused
 * with a 409 rather than recording a review of something nobody looked at, and
 * the panel then offers a refresh.
 *
 * The answer is the whole translations view, so it replaces the cache entry
 * outright instead of being invalidated and read again. The work queue is
 * invalidated rather than written: a review can take a row out of the
 * needs-review view, and which page it sat on is not something this knows.
 */
export function useMarkReviewed(slug: string, env: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ key, locale, sourceVersion, version }: MarkReviewed) =>
      (
        await api.POST(REVIEW, {
          params: { path: { project: slug, env, key }, query: { locale } },
          body: { sourceVersion, version },
        })
      ).data!,
    onSuccess: (view, { key }) => {
      queryClient.setQueryData(qk.translations(slug, env, key), view)
      void queryClient.invalidateQueries({ queryKey: ['work-queue', slug, env] })
    },
  })
}
