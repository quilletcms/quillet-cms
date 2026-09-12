import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory, createRouter } from '@tanstack/react-router'
import { routeTree } from '@/routeTree.gen'

/**
 * Where the API keeps the list of paths it answers with the dashboard's
 * `index.html`. Relative to this file rather than to the working directory,
 * because vitest may be started from the repository root or from the app.
 */
const DASHBOARD_MODULE = path.resolve(
  import.meta.dirname,
  '../../../api/src/dashboard/dashboard.module.ts',
)

/**
 * The API's `APP_ROUTES`, read out of the source rather than imported: the
 * module it lives in pulls in Nest and `serve-static`, which have no business
 * in a jsdom test — and the constant is not exported, on purpose, because
 * nothing in the API needs it beyond the pattern it builds.
 */
function apiAppRoutes(): string[] {
  const source = readFileSync(DASHBOARD_MODULE, 'utf8')
  const declaration = /const APP_ROUTES = \[([^\]]*)\] as const/.exec(source)
  if (!declaration) {
    throw new Error(`Could not find \`const APP_ROUTES = […] as const\` in ${DASHBOARD_MODULE}`)
  }
  return [...declaration[1].matchAll(/'([^']+)'/g)].map((match) => match[1]).sort()
}

/**
 * The first segment of every address the router answers, the root aside: the
 * public surface the API has to hand `index.html` for on a reload or a deep
 * link. Read off a built router rather than the tree, because a route only
 * learns its full path when a router assembles it. A layout route (`/_app`)
 * has no path segment of its own and a `$param` is a value, not a segment, so
 * neither appears.
 */
function routerTopLevelSegments(): string[] {
  // The root route declares a context, so a router cannot be built without
  // one — a client nothing here will ever query is what the type needs.
  const router = createRouter({
    routeTree,
    history: createMemoryHistory(),
    context: { queryClient: new QueryClient() },
  })
  const segments = new Set<string>()
  for (const fullPath of Object.keys(router.routesByPath)) {
    const first = fullPath.split('/').find((segment) => segment !== '')
    if (first !== undefined) segments.add(first)
  }
  return [...segments].sort()
}

describe('the API’s SPA fallback and the router', () => {
  // A route added to the tree without a matching entry in `APP_ROUTES` still
  // works on a click and 404s on a reload whenever its last segment carries a
  // dot — a document key may — which nothing else in either suite would see.
  it('agree on the top-level segments the dashboard answers for', () => {
    const fromApi = apiAppRoutes()
    const fromRouter = routerTopLevelSegments()
    expect(fromRouter.length).toBeGreaterThan(0)
    expect(fromApi).toEqual(fromRouter)
  })
})
