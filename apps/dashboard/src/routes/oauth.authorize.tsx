import { createFileRoute, redirect, useRouter, useRouterState } from '@tanstack/react-router'
import { isApiError } from '@/api/errors'
import { meQuery } from '@/api/hooks/auth'
import { AUTHORIZE_PARAMS, type AuthorizeParams } from '@/api/hooks/oauth'
import { endSession } from '@/api/session'
import { ApproveAppPage } from '@/components/oauth/approve-app-page'

/** The search as the router holds it: whatever it made of each parameter. */
type AuthorizeSearch = { [Name in (typeof AUTHORIZE_PARAMS)[number]]?: unknown }

/**
 * The search, accepted as the router parsed it and changed in no way — the
 * same object back, extra parameters and key order included.
 *
 * Not the `z.object` of strings the other routes declare, and on purpose. The
 * router reads every value that looks like JSON as JSON — a `state` of `12345`
 * arrives as a number, `true` as a boolean — so a schema of strings would turn
 * a perfectly good request into an error page. One that coerced them back, or
 * merely rebuilt the object in its own key order, would be worse: on mount the
 * router rewrites the address to whatever this returns whenever it differs,
 * so `1e3` would become `"1000"` in the address bar and the client's opaque
 * `state` would be gone before the page could read it. Handing the parsed
 * search back untouched is what leaves the address alone, and the address is
 * where `paramsOf` reads the request from.
 *
 * Which parameters a request needs, and what each may say, is the API's to
 * decide and to report field by field — the page forwards them and shows the
 * answer.
 */
function validateSearch(search: Record<string, unknown>): AuthorizeSearch {
  return search
}

/**
 * The parameters exactly as the client wrote them, read off the address
 * rather than off the router's parsed search.
 *
 * `state` is opaque and goes back to the client byte for byte, which the
 * parsed search cannot promise: `1e3` has been read as a thousand by the time
 * `validateSearch` sees it, and a twenty-digit nonce as a number that has
 * lost its last digits. The history's own search string still has them.
 */
function paramsOf(query: string): AuthorizeParams {
  const raw = new URLSearchParams(query)
  const params: AuthorizeParams = {}
  for (const name of AUTHORIZE_PARAMS) {
    const value = raw.get(name)
    if (value !== null) params[name] = value
  }
  return params
}

/**
 * The approval page an MCP client opens (design §5.3): outside the signed-in
 * shell, because it is the sign-in page's kind of screen — one card, no
 * project around it — but behind the session all the same.
 *
 * `beforeLoad` is `_app`'s rule, repeated because this route is not under
 * `_app`: a 401 sends the person to sign in with the whole address, query and
 * all, so signing in comes back to the same request. Any other failure is
 * rethrown for the root boundary, as there.
 */
export const Route = createFileRoute('/oauth/authorize')({
  validateSearch,
  beforeLoad: async ({ context, location }) => {
    try {
      return { me: await context.queryClient.fetchQuery(meQuery()) }
    } catch (error) {
      if (isApiError(error) && error.status === 401) {
        void endSession(context.queryClient)
        throw redirect({ to: '/login', search: { redirect: location.href } })
      }
      throw error
    }
  },
  component: AuthorizePage,
})

function AuthorizePage() {
  const router = useRouter()
  // Subscribed so the page re-renders when the address changes; what it
  // reads is the history's own search string — see `paramsOf`.
  useRouterState({ select: (state) => state.location.href })
  const query = router.history.location.search
  // Keyed by the request, so a second one opened in the same tab starts from
  // its own scopes rather than from the boxes the first one left ticked.
  return <ApproveAppPage key={query} params={paramsOf(query)} />
}
