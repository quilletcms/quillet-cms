import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

type KeyView = components['schemas']['KeyView']
type MintedKeyView = components['schemas']['MintedKeyView']
type CreateBody = operations['keys.create']['requestBody']['content']['application/json']

/** Every scope the API knows. Mirrors `SCOPES` in the API's `keys/scopes.ts`. */
export const SCOPES = [
  'content:read',
  'content:write',
  'content:publish',
  'assets:private',
] as const

/**
 * The scopes a CLI key's checkbox list offers.
 *
 * `assets:private` is deliberately absent: it decides whether *delivery* hands
 * back signed URLs for private assets, and grants a CLI key nothing at all. A
 * checkbox that does nothing is worse than no checkbox.
 */
export const CLI_SCOPES = ['content:read', 'content:write', 'content:publish'] as const

export type Scope = KeyView['scopes'][number]

const KEYS = '/api/v1/projects/{project}/keys'
const KEY = '/api/v1/projects/{project}/keys/{keyId}'
const REMOVE_KEY = '/api/v1/projects/{project}/keys/{keyId}/remove'

/**
 * A project's API keys, without their secrets — the API has none to give.
 *
 * Owner-only, so a query that fails with a 403 is an answer rather than a bug:
 * the tab is not offered to anybody else, and somebody who typed the address
 * gets the API's own sentence about it.
 */
export const keysQuery = (slug: string) =>
  queryOptions({
    queryKey: qk.keys(slug),
    queryFn: async (): Promise<KeyView[]> =>
      (await api.GET(KEYS, { params: { path: { project: slug } } })).data!,
  })

export const useKeys = (slug: string) => useQuery(keysQuery(slug))

/**
 * Mints a key and answers with it, secret and all.
 *
 * The response is returned rather than written into the cache: the listing
 * holds `KeyView`s, which have no `secret`, and putting a `MintedKeyView` there
 * would leave the one string the API promises to show once sitting in memory
 * for as long as the tab is open. The caller shows it, and the listing is
 * refetched without it.
 *
 * `gcTime: 0` finishes the job. A settled mutation is kept for five minutes by
 * default, holding its response — the secret included — long after the dialog
 * that showed it has gone. At zero it is dropped from the mutation cache the
 * moment the form unmounts, which is the same moment the secret is handed over.
 */
export function useCreateKey(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: CreateBody): Promise<MintedKeyView> =>
      (await api.POST(KEYS, { params: { path: { project: slug } }, body })).data!,
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.keys(slug) }),
  })
}

/**
 * Revokes a key by its public `keyId` — never the database `id`, which is what
 * the API's own path takes and what the confirmation names.
 *
 * Nothing is removed from the cache by hand: a revoked key stays in the listing
 * with a `revokedAt`, because "this key existed and no longer works" is what
 * somebody auditing a leak needs to see.
 */
export function useRevokeKey(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (keyId: string) => {
      await api.DELETE(KEY, { params: { path: { project: slug, keyId } } })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.keys(slug) }),
  })
}

/**
 * Moves a live delivery key to another access group, or out of every group
 * with `null`. The credential itself does not change, so nothing has to be
 * redeployed: the site holding the key reads what its new group reads.
 */
export function useSetKeyGroup(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ keyId, group }: { keyId: string; group: string | null }) =>
      (await api.PATCH(KEY, { params: { path: { project: slug, keyId } }, body: { group } })).data!,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.keys(slug) }),
  })
}

/**
 * Removes a key that has already been revoked, so it leaves the listing for
 * good.
 *
 * The second step of two, and the API holds the order: a live key is refused
 * with `not_revoked`, which the dashboard never provokes because the button is
 * only drawn on a revoked row. The listing is refetched rather than edited by
 * hand, so what the table shows is what the API still has.
 */
export function useRemoveKey(slug: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (keyId: string) => {
      await api.POST(REMOVE_KEY, { params: { path: { project: slug, keyId } } })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.keys(slug) }),
  })
}
