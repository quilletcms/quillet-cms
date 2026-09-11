import type { ReactElement } from 'react'
import { render, renderHook } from '@testing-library/react'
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

/**
 * A hook on its own, with the query client it needs and nothing else.
 *
 * The API hooks have no screen of their own — they are what every screen is
 * built out of — so their contract (the shape they hand back, the key they
 * cache under, what a mutation does on the way through) is asserted here rather
 * than through whichever page happens to call them first.
 *
 * `retry: false` on both halves for the same reason `renderRoute` has it: a
 * test about a 404 should see the 404 once, not three times over a backoff.
 */
export function renderHookWithProviders<T>(hook: () => T) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return {
    queryClient,
    ...renderHook(hook, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    }),
  }
}
