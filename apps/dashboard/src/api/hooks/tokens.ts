import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

type PersonalTokenView = components['schemas']['PersonalTokenView']
type MintedPersonalTokenView = components['schemas']['MintedPersonalTokenView']
type CreateBody = operations['auth.createToken']['requestBody']['content']['application/json']

/** How long a new token may live, as the API offers it. */
export type TokenLifetime = NonNullable<CreateBody['expiresIn']>

/** The apps a token can be minted for — a connected AI assistant — as the API names them. */
export type TokenApp = NonNullable<PersonalTokenView['app']>

const TOKENS = '/api/v1/auth/tokens'
const TOKEN = '/api/v1/auth/tokens/{id}'
const REMOVE_TOKEN = '/api/v1/auth/tokens/{id}/remove'

/**
 * The signed-in person's own tokens, without their secrets — the API has none
 * to give.
 *
 * Unscoped by project, because a token is not a project's: it is the person, in
 * every project they are a member of.
 */
export const tokensQuery = () =>
  queryOptions({
    queryKey: qk.tokens(),
    queryFn: async (): Promise<PersonalTokenView[]> => (await api.GET(TOKENS)).data!,
  })

export const useTokens = () => useQuery(tokensQuery())

/**
 * Mints a token and answers with it, secret and all.
 *
 * The response is returned rather than written into the cache, and `gcTime: 0`
 * drops the settled mutation the moment the form unmounts — both for the reason
 * `useCreateKey` gives: the one string the API promises to show once must not
 * outlive the dialog that showed it.
 */
export function useCreateToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: CreateBody): Promise<MintedPersonalTokenView> =>
      (await api.POST(TOKENS, { body })).data!,
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tokens() }),
  })
}

/**
 * Revokes a token by its database `id` — never its `tokenId`, which is the half
 * somebody may have pasted into a terminal's history.
 *
 * Nothing is removed from the cache by hand: a revoked token stays in the
 * listing with a `revokedAt`, because "this token existed and no longer works"
 * is what somebody auditing a leak needs to see.
 */
export function useRevokeToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      await api.DELETE(TOKEN, { params: { path: { id } } })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tokens() }),
  })
}

/**
 * Removes a token that has already been revoked, so it leaves the listing for
 * good.
 *
 * The second step of two, and the API holds the order: a live token is refused
 * with `not_revoked`, which the dashboard never provokes because the button is
 * only drawn on a revoked row. The listing is refetched rather than edited by
 * hand, so what the table shows is what the API still has.
 */
export function useRemoveToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      await api.POST(REMOVE_TOKEN, { params: { path: { id } } })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tokens() }),
  })
}
