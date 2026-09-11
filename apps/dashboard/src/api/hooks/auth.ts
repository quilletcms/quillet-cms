import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../client'
import { qk } from '../keys'
import type { components } from '../schema'

type UserView = components['schemas']['UserView']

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
    queryFn: async (): Promise<UserView> => (await api.GET('/api/v1/auth/me')).data!,
    // What the guard's `fetchQuery` measures against: within the minute it
    // reuses the cached answer, and past it the next navigation asks the server
    // again — so a session revoked elsewhere costs at most one stale minute
    // rather than lasting as long as the tab does.
    staleTime: 60_000,
  })

export const useMe = () => useQuery(meQuery())

/**
 * Signing in seeds the cache with the body the API just sent, rather than
 * invalidating and asking again: the `POST` answered with the very user the
 * `GET` would return, and a refetch here would race the navigation that follows.
 */
export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: { email: string; password: string }) =>
      (await api.POST('/api/v1/auth/login', { body })).data!,
    onSuccess: (user) => queryClient.setQueryData(qk.me(), user),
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
    onSettled: () => queryClient.clear(),
  })
}
