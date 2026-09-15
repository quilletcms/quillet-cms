import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import { isApiError } from '@/api/errors'
import { meQuery } from '@/api/hooks/auth'
import { endSession } from '@/api/session'

/**
 * Everything behind the session, and the one place that checks for it.
 *
 * In `beforeLoad` rather than in a component, so a signed-out visitor never
 * renders a page they are not entitled to see — not even for the frame it takes
 * a `useEffect` to notice. It reads the same cache entry the chrome's `useMe`
 * does, so the session is fetched once and shared.
 *
 * `fetchQuery`, not `ensureQueryData`: `ensureQueryData` returns whatever is
 * cached without ever looking at how old it is, which would make this check run
 * exactly once per tab — a session revoked an hour ago would still walk
 * straight through. `fetchQuery` honours `meQuery`'s `staleTime`, so it is a
 * cache read within the minute and a real request after it, while still
 * de-duplicating with any request already in flight.
 *
 * Only a 401 becomes a redirect. A 500 or a dropped connection is not "you are
 * signed out" — bouncing to a sign-in form on a server error would hide the
 * failure and lose the page the person was on — so anything else is rethrown
 * and the root error boundary says what happened.
 */
export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context, location }) => {
    try {
      return { me: await context.queryClient.fetchQuery(meQuery()) }
    } catch (error) {
      if (isApiError(error) && error.status === 401) {
        // The same cleanup the app-wide 401 handler does, because this guard is
        // the *other* way a session is discovered to be over and the cache it
        // leaves behind is just as readable by the next person in the tab.
        void endSession(context.queryClient)
        // `location.href` is the path with its search string, so signing in
        // returns to the exact page — filters and all — not just its route.
        throw redirect({ to: '/login', search: { redirect: location.href } })
      }
      throw error
    }
  },
  // No chrome of its own: the pages below draw their own, because a project
  // page and the list of projects are not the same shape.
  component: () => <Outlet />,
})
