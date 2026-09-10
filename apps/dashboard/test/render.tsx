import type { ReactElement } from 'react'
import { render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { routeTree } from '@/routeTree.gen'

export function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return {
    queryClient,
    ...render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>),
  }
}

/**
 * A screen rendered the way the app renders it: through the real route tree.
 *
 * The routes are where the session guard, the search-param contract and every
 * redirect live, so a test that mounted a page component directly would be
 * testing the half that has no rules in it. A memory history stands in for the
 * address bar, which also makes `router.state.location` the honest assertion
 * for "where did the person end up".
 *
 * `router.load()` runs before `render` on purpose: it resolves `beforeLoad`,
 * follows any redirect it throws, and settles the loaders — so React mounts an
 * already-decided tree and no state lands outside `act`.
 */
export async function renderRoute(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({
    routeTree,
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { router, queryClient, ...utils }
}
