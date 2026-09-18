import type { ReactElement, ReactNode } from 'react'
import { render, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { fx } from './msw/fixtures'
import { routeTree } from '@/routeTree.gen'
import { viewStorageKey } from '@/components/editor/use-view-choice'

/**
 * Opens a document in the JSON view, whatever its schema would allow.
 *
 * A document bound to a *simple* schema opens as a form, which is the whole
 * point of it — so every test about the text, the parse, the markers or the
 * draft has to say that it means the other view. Through the same remembered
 * choice a person's click leaves behind, rather than through a prop: that is
 * the only way in, and a test that had a second one would stop proving the
 * toggle works.
 */
export function preferJsonView(
  key: string,
  slug = fx.project.slug,
  env = fx.environments[0].key,
): void {
  window.localStorage.setItem(viewStorageKey(slug, env, key), 'json')
}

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
 * A component that holds a `<Link>`, with the smallest router that can serve it.
 *
 * One catch-all route rendering `ui` at `path`, so a link can resolve its
 * `href` and a `search` function can read the search the address carries —
 * `?env=staging` above all, which is how every link in this dashboard stays in
 * the environment the person is looking at. For a test of a whole screen use
 * `renderRoute`, which mounts the real tree and its rules with it.
 */
export async function renderWithRouter(ui: ReactNode, path = '/p/acme/content') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const catchAll = createRoute({
    getParentRoute: () => rootRoute,
    path: '$',
    component: () => <>{ui}</>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([catchAll]),
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient },
  })
  // Before `render`, for the reason `renderRoute` does it: the match has to be
  // decided before React mounts, or the first paint is an empty document.
  await router.load()
  return {
    router,
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  }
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
