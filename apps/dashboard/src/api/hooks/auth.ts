import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import { beginSession, endSession } from '../session'
import type { components, operations } from '../schema'

export type MeView = components['schemas']['MeView']

/** The half of `MeView` the dashboard is ever given: a signed-in person. */
export type PersonMeView = Extract<MeView, { kind: 'user' }>

/**
 * Who is signed in — and, when nobody is, the 401 that says so.
 *
 * A `queryOptions` factory rather than a hook because the session is asked for
 * from two places that cannot share one: the `_app` guard calls
 * `ensureQueryData` in `beforeLoad`, outside React entirely, and the chrome
 * reads the same entry with `useMe`. One key, one fetch, one answer.
 *
 * The client throws on a non-2xx, so a signed-out visitor makes this reject
 * with `ApiError(401)` — which is exactly what the guard catches. Nothing here
 * turns that into `null`: a session that is absent and a session request that
 * failed are the same fact to every caller, and both belong on the sign-in page.
 */
export const meQuery = () =>
  queryOptions({
    queryKey: qk.me(),
    queryFn: async (): Promise<MeView> => (await api.GET('/api/v1/auth/me')).data!,
    // What the guard's `fetchQuery` measures against: within the minute it
    // reuses the cached answer, and past it the next navigation asks the server
    // again — so a session revoked elsewhere costs at most one stale minute
    // rather than lasting as long as the tab does.
    staleTime: 60_000,
  })

export const useMe = () => useQuery(meQuery())

/**
 * The signed-in person, or `undefined` while the answer is still in flight.
 *
 * `auth/me` answers for whichever credential was sent, so its shape is a union:
 * a person, or the `cli` API key that asked. A browser can only ever be the
 * first — there is nowhere in this application to type a key — so every screen
 * that wants a name or an email wants this rather than the union.
 *
 * It narrows rather than asserting: if a `kind: 'key'` answer ever did arrive,
 * the chrome renders without a name instead of reading `email` off a shape that
 * has none.
 */
export const usePerson = (): PersonMeView | undefined => {
  const { data } = useMe()
  return data?.kind === 'user' ? data : undefined
}

export type AuthOptionsView = components['schemas']['AuthOptionsView']

/**
 * What the sign-in page may offer. Decided by the environment at boot, so it
 * never goes stale within a page's life — and never *required*: a page that
 * cannot fetch it draws the password form alone.
 *
 * Retried like any other query (spec §6). Not being required is a reason to
 * carry on without it, not a reason to give up on the first flake: a retry
 * that lands is the difference between a person seeing the button they came
 * for and being sent to hunt for their password.
 */
export const authOptionsQuery = () =>
  queryOptions({
    queryKey: qk.authOptions(),
    queryFn: async (): Promise<AuthOptionsView> => (await api.GET('/api/v1/auth/options')).data!,
    staleTime: Infinity,
  })

/**
 * Signing in starts a session for whoever just authenticated and keeps nothing
 * from whoever was in this tab before — see `beginSession`, which is also what
 * makes the seeded `me` entry the only thing in the cache belonging to anybody.
 */
export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: { email: string; password: string }) =>
      (await api.POST('/api/v1/auth/login', { body })).data!,
    onSuccess: (user) => beginSession(queryClient, user),
  })
}

/**
 * Registering does not sign anybody in — the API is explicit about it — so
 * there is no session to cache. The caller sends the person to `/login`.
 */
export function useRegister() {
  return useMutation({
    mutationFn: async (body: { email: string; password: string; name: string }) =>
      (await api.POST('/api/v1/auth/register', { body })).data!,
  })
}

type ChangePasswordBody =
  operations['auth.changePassword']['requestBody']['content']['application/json']

/**
 * Replaces the signed-in person's password, given the current one — or sets
 * a first one, with no current password, for an account a GitHub or Google
 * sign-in created.
 *
 * The session that made the change stays signed in. `me` is asked again
 * afterwards because it says whether the account has a password, and setting
 * a first one changes that answer: the Account page reads it to offer
 * changing rather than setting from then on. Not awaited, so the form hears
 * of the success as soon as the API has answered rather than after the
 * refetch. A 422 names the field it is about, which the form places.
 */
export function useChangePassword() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: ChangePasswordBody) => {
      await api.POST('/api/v1/auth/password', { body })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.me() })
    },
  })
}

/**
 * Signing out clears the whole cache, not just the session entry.
 *
 * Everything else in it — projects, documents, members — was fetched under the
 * session that just ended, and leaving any of it behind means the next person
 * at this browser sees a flash of somebody else's content before the guard
 * catches up.
 *
 * On settle rather than on success. A logout the server refused may still have
 * destroyed the session — a 500 from the session store is exactly that case —
 * so keeping another person's projects in the cache is a risk taken for no
 * benefit. The button still refuses to navigate; that is what `onSuccess` is
 * for.
 */
export function useLogout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await api.POST('/api/v1/auth/logout')
    },
    onSettled: () => endSession(queryClient),
  })
}
