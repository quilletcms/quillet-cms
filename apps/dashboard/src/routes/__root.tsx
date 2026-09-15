import { useEffect } from 'react'
import {
  createRootRouteWithContext,
  Link,
  Outlet,
  useRouter,
  type ErrorComponentProps,
} from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools'
import { setUnauthorizedHandler } from '@/api/client'
import { endSession } from '@/api/session'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { RouteStatusPage } from '@/components/states/route-status-page'
import { Button } from '@/components/ui/button'

export interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  errorComponent: RootErrorBoundary,
  notFoundComponent: RootNotFound,
})

function RootLayout() {
  const { queryClient } = Route.useRouteContext()
  const router = useRouter()

  /**
   * What a 401 means anywhere else in the app.
   *
   * The route guard only sees the session request it makes itself; every other
   * query — a document list, a save — can be the one that discovers the session
   * ended, and on its own it would render "something went wrong" at somebody
   * whose actual problem is that they need to sign in. Registering here rather
   * than in `router.tsx` means the test router gets the same behaviour as the
   * real one, and the handler is torn down with the tree that owns it.
   *
   * `state.location` rather than `resolvedLocation`: mid-navigation it is
   * already the page being opened, which is the one worth coming back to.
   */
  useEffect(() => {
    setUnauthorizedHandler(() => {
      const { location } = router.state
      // Already there, or already on the way: the redirect has been decided,
      // and a second one would overwrite the location it exists to preserve.
      if (location.pathname === '/login') return
      // Everything this session fetched, not just the identity: the cache is
      // keyed by what was asked for rather than by who asked, so anything left
      // behind is a hit for whoever signs in next. See `endSession`.
      void endSession(queryClient)
      void router.navigate({ to: '/login', search: { redirect: location.href } })
    })
    return () => setUnauthorizedHandler(null)
  }, [queryClient, router])

  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
      {/* `VITE_DEVTOOLS=off` is for the browser suite: the devtools are a
          floating panel of somebody else's markup over the top of ours, which
          would sit in every screenshot spec §9.5 asks for and be audited by
          axe as if the dashboard had written it. */}
      {import.meta.env.DEV && import.meta.env.VITE_DEVTOOLS !== 'off' ? (
        <TanStackRouterDevtools position="bottom-right" />
      ) : null}
    </QueryClientProvider>
  )
}

/**
 * The last stop for anything a route threw and did not handle — a 500 from the
 * session guard, above all, which deliberately rethrows everything that is not
 * a 401.
 *
 * Retrying resets the boundary *and* invalidates the router: without the
 * invalidation the failed `beforeLoad` is never re-run, and "Try again" would
 * re-render the same error for ever.
 *
 * Through `RouteStatusPage`, like every other route-level state: it is the
 * one place a status page's `<main>` comes from, so no route state can end up
 * with two of them or with none.
 */
function RootErrorBoundary({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <RouteStatusPage>
      <ErrorState
        error={error}
        onRetry={() => {
          reset()
          void router.invalidate()
        }}
      />
    </RouteStatusPage>
  )
}

function RootNotFound() {
  return (
    <RouteStatusPage title="Page not found">
      <EmptyState
        title="Page not found"
        description="That address does not lead anywhere in this dashboard."
        action={
          <Button asChild variant="outline">
            <Link to="/">Go to the dashboard</Link>
          </Button>
        }
      />
    </RouteStatusPage>
  )
}
