import { queryOptions, useMutation, useQuery } from '@tanstack/react-query'
import { api } from '../client'
import { toApiError } from '../errors'
import { qk } from '../keys'
import type { components, operations } from '../schema'

type SchemasView = components['schemas']['SchemasView']
type ValidateResponse = components['schemas']['ValidateResponse']

/** Which version of a schema, and of each document, a check reads. */
export type SchemaMode = NonNullable<
  NonNullable<operations['schemas.validate']['parameters']['query']>['mode']
>

const SCHEMAS = '/api/v1/projects/{project}/envs/{env}/schemas'
const VALIDATE = '/api/v1/projects/{project}/envs/{env}/schemas/{name}/validate'

/**
 * Every schema this environment holds, with its two version numbers and how
 * many documents it is in force for.
 *
 * The view is handed back whole rather than unwrapped to its `items`: the API
 * answers an object so that it can grow a second field — a truncation flag, a
 * count — without every call site changing shape, and a hook that flattened it
 * would be the one place that has to.
 *
 * Unpaginated because the API serves it that way: an environment's schemas are
 * a list somebody wrote by hand, and the counts inside it are already bounded.
 */
export const schemasQuery = (slug: string, env: string) =>
  queryOptions({
    queryKey: qk.schemas(slug, env),
    queryFn: async (): Promise<SchemasView> =>
      (await api.GET(SCHEMAS, { params: { path: { project: slug, env } } })).data!,
  })

export const useSchemas = (slug: string, env: string) => useQuery(schemasQuery(slug, env))

/**
 * One component's summary out of the environment's list, or `undefined`.
 *
 * Off the list rather than from a route of its own, because there is no such
 * route: the summary — the title, the field count, what it embeds, whether it
 * is a singleton — is what `GET …/schemas` answers, and a library page and a
 * builder open on the same cache entry. `undefined` is "this environment has
 * no component called that", which every state of the query below has to be
 * told apart from: the loading and error flags come through unchanged so a
 * caller can say "not found" only once there is an answer to say it about.
 */
export function useComponent(slug: string, env: string, name: string) {
  const schemas = useSchemas(slug, env)
  return {
    ...schemas,
    summary: schemas.data?.items.find((item) => item.name === name),
  }
}

/** Which schema to check, and against which version of it and of the bodies. */
export interface ValidateArgs {
  name: string
  /** `current` — the drafts an editor is working on — unless asked otherwise. */
  mode?: SchemaMode
}

/**
 * Checks every document a schema is in force for, and reports.
 *
 * A mutation rather than a query, and nothing is written: it is a job with a
 * cost rather than a resource with a URL — the API answers a `POST` for the
 * same reason — and a query would re-run it on every remount of whatever screen
 * showed the results. Nothing is invalidated either: a report changes no
 * document, and the caller holds the answer for as long as it is on screen.
 */
export function useValidateSchema(slug: string, env: string) {
  return useMutation({
    mutationFn: async ({ name, mode }: ValidateArgs): Promise<ValidateResponse> =>
      (
        await api.POST(VALIDATE, {
          params: { path: { project: slug, env, name }, query: mode ? { mode } : {} },
        })
      ).data!,
  })
}

/**
 * Where the generated `.d.ts` lives.
 *
 * Absolute, and deliberately: the same-origin address the `api` client builds
 * for every other call. A relative URL is a perfectly good `href` in a browser
 * and is refused by `Request` outside one, which is exactly where the tests run.
 *
 * Published by default — what a build against delivery should be typed by —
 * and the drafts with `draft=1`, which is the only shape the API accepts for it.
 */
export function typesUrl(slug: string, env: string, draft = false): string {
  const path = `/api/v1/projects/${encodeURIComponent(slug)}/envs/${encodeURIComponent(env)}/types`
  return `${window.location.origin}${path}${draft ? '?draft=1' : ''}`
}

/** Which environment's types to fetch, and whether to include the drafts. */
export interface DownloadTypesArgs {
  slug: string
  env: string
  draft?: boolean
}

/**
 * Fetches the types and hands the file to the browser.
 *
 * A fetch and a blob rather than a link straight to the route, because the
 * route is behind the session cookie and answers `text/plain`: a browser
 * navigated to it would render the file in a tab, and a failed one would render
 * the JSON error envelope in a tab. Fetching first means a 401 is an `ApiError`
 * a screen can show — the reason `response.ok` is checked here rather than a
 * download being started regardless — and the blob is saved only once the bytes
 * really are the file.
 *
 * The anchor is created, clicked and removed rather than kept: it exists for
 * the one gesture, and a stray `<a download>` left in the page is a thing
 * keyboard navigation would have to walk past.
 *
 * The object URL has to be revoked — it holds the blob in memory until it is —
 * but never in the same tick as the click: Firefox and Safari start the
 * download from the URL *after* the event handler returns, and a URL already
 * revoked by then cancels it. A timeout of zero is the whole fix: the next turn
 * of the event loop is long after the browser has taken the bytes.
 */
export function useDownloadTypes() {
  return useMutation({
    mutationFn: async ({ slug, env, draft = false }: DownloadTypesArgs): Promise<void> => {
      const response = await fetch(typesUrl(slug, env, draft), {
        credentials: 'same-origin',
        headers: { accept: 'text/plain' },
      })
      if (!response.ok) throw await toApiError(response)

      const url = URL.createObjectURL(await response.blob())
      try {
        const anchor = document.createElement('a')
        anchor.href = url
        // Named after what it describes: two environments of one project are
        // two different files, and the drafts are a third.
        anchor.download = `quillet-${slug}-${env}${draft ? '.draft' : ''}.d.ts`
        document.body.append(anchor)
        anchor.click()
        anchor.remove()
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 0)
      }
    },
  })
}
