import {
  createRootRouteWithContext,
  Link,
  Outlet,
  useRouter,
  type ErrorComponentProps,
} from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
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
  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
      {import.meta.env.DEV ? <TanStackRouterDevtools position="bottom-right" /> : null}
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
 */
function RootErrorBoundary({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <main className="mx-auto max-w-2xl p-6">
      <ErrorState
        error={error}
        onRetry={() => {
          reset()
          void router.invalidate()
        }}
      />
    </main>
  )
}

function RootNotFound() {
  return (
    <main className="mx-auto max-w-2xl p-6">
      <EmptyState
        title="Page not found"
        description="That address does not lead anywhere in this dashboard."
        action={
          <Button asChild variant="outline">
            <Link to="/">Go to the dashboard</Link>
          </Button>
        }
      />
    </main>
  )
}
