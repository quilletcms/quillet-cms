import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components, operations } from '../schema'

export type AuthorizeRequestView = components['schemas']['AuthorizeRequestView']
export type AuthorizeRedirectView = components['schemas']['AuthorizeRedirectView']

/** A scope as the approval page names it: `read`, `write` or `publish`. */
export type UserScope = AuthorizeRequestView['scopes'][number]

/** A lifetime the approval page offers; there is no "never" among them. */
export type AuthorizeLifetime = AuthorizeRequestView['lifetimes'][number]

type AuthorizeQuery = operations['oauth.authorizeRequest']['parameters']['query']
type ApproveBody = operations['oauth.approve']['requestBody']['content']['application/json']

/** The parameters of an authorization request (design §5.3), in the order a client sends them. */
export const AUTHORIZE_PARAMS = [
  'client_id',
  'redirect_uri',
  'response_type',
  'state',
  'code_challenge',
  'code_challenge_method',
  'scope',
  'resource',
] as const

/**
 * An authorization request's parameters, each exactly as the client wrote it,
 * and only the ones it sent.
 *
 * Plain strings rather than the API's narrower types (`response_type: 'code'`,
 * `code_challenge_method: 'S256'`): the page forwards what it was given and the
 * API is the one that refuses it, field by field, which is what the page then
 * shows.
 */
export type AuthorizeParams = Partial<Record<(typeof AUTHORIZE_PARAMS)[number], string>>

/**
 * Whether the API will approve this request, and what to show if it will: the
 * app's name, the host its codes go back to, the scopes to pre-tick and the
 * lifetimes on offer.
 *
 * Session only. A request that does not check out — an unknown client, a
 * redirect URI it never registered, no PKCE — rejects with the API's 422, whose
 * `fields` say what was wrong; the page shows it and goes nowhere.
 *
 * Asked once per page: a request does not become valid by being asked again,
 * and the answer is only ever read by the page that asked.
 */
export function useAuthorizeRequest(params: AuthorizeParams) {
  return useQuery({
    queryKey: qk.authorizeRequest(params),
    queryFn: async (): Promise<AuthorizeRequestView> =>
      (
        await api.GET('/api/v1/oauth/authorize', {
          // Forwarded as sent, missing parameters and all — see `AuthorizeParams`.
          params: { query: params as AuthorizeQuery },
        })
      ).data!,
    staleTime: Infinity,
  })
}

/**
 * The person's Approve: the request again, with the scopes left ticked and the
 * lifetime chosen. Answers where to send the browser — the client's callback,
 * carrying a one-time code.
 *
 * `gcTime: 0`, as `useCreateToken` has it: the answer holds a code that is a
 * credential for the next two minutes, and nothing needs it once the browser
 * has been sent on.
 */
export function useApprove() {
  return useMutation({
    mutationFn: async ({
      params,
      scopes,
      expiresIn,
    }: {
      params: AuthorizeParams
      scopes: UserScope[]
      expiresIn: AuthorizeLifetime
    }): Promise<AuthorizeRedirectView> => {
      // The request as it came, cast for the reason `useAuthorizeRequest`
      // gives: the API re-validates every parameter of it before it mints.
      const body = { ...params, scopes, expiresIn } as ApproveBody
      return (await api.POST('/api/v1/oauth/authorize', { body })).data!
    },
    gcTime: 0,
  })
}
