import {
  createFileRoute,
  Link,
  notFound,
  Outlet,
  useRouter,
  type ErrorComponentProps,
  type NotFoundRouteProps,
} from '@tanstack/react-router'
import { z } from 'zod'
import { ApiError, isApiError } from '@/api/errors'
import { environmentsQuery } from '@/api/hooks/environments'
import { projectQuery } from '@/api/hooks/projects'
import { AppShell } from '@/components/shell/app-shell'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { RouteStatusPage } from '@/components/states/route-status-page'
import { Button } from '@/components/ui/button'

/**
 * `env` is optional and a plain string, not one of the project's keys: which
 * keys exist is only known once the environments have loaded, and a URL naming
 * one that has since been deleted should land on the default rather than on a
 * validation error page.
 */
const search = z.object({ env: z.string().optional() })

/**
 * The API answers 404 for a project that does not exist *and* for one the
 * caller is not a member of — slugs are global and guessable, so a 403 would
 * confirm which ones are real. The dashboard says the same thing back, in the
 * one sentence that is true either way.
 */
const NOT_FOUND = new ApiError(
  404,
  'not_found',
  'This project does not exist, or you are not a member of it.',
  {},
)

/**
 * A project with no environments at all. Every project is created with a `main`
 * one and the API offers no way to remove it, so this is a broken project
 * rather than an ordinary empty state — but it still has to read as an answer
 * rather than as a crash.
 */
const NO_ENVIRONMENTS = 'no-environments'

const NOTHING_TO_OPEN = new ApiError(
  404,
  'not_found',
  'This project has no environments, so there is nothing to open.',
  {},
)

/**
 * The way out. A missing project is usually a link somebody was sent, and Back
 * is not a way out of a page you arrived at first.
 */
const ALL_PROJECTS = (
  <Button asChild variant="ghost">
    <Link to="/">All projects</Link>
  </Button>
)

export const Route = createFileRoute('/_app/p/$project')({
  validateSearch: search,
  // The loader depends on `?env=`, so a switch of environment re-runs it and
  // everything below re-reads the environment it resolved to.
  loaderDeps: ({ search }) => ({ env: search.env }),
  loader: async ({ context, params, deps }) => {
    // `ensureQueryData` rather than `fetchQuery`: unlike the session, a project
    // and its environments do not go stale in a way that matters between two
    // navigations, and paying for a round trip on each one would make every
    // click through the tree slower for nothing.
    const [project, environments] = await Promise.all([
      context.queryClient.ensureQueryData(projectQuery(params.project)),
      context.queryClient.ensureQueryData(environmentsQuery(params.project)),
    ])
    const env =
      environments.find((environment) => environment.key === deps.env) ??
      environments.find((environment) => environment.isDefault) ??
      environments[0]
    if (!env) throw notFound({ data: NO_ENVIRONMENTS })
    return { project, environments, env }
  },
  errorComponent: ProjectError,
  notFoundComponent: ProjectMissing,
  // The shell loads before it can draw anything at all, so a slow project is a
  // blank page without this — the one state a screen is not allowed to have.
  pendingComponent: () => (
    <RouteStatusPage>
      <LoadingState label="Loading the project" />
    </RouteStatusPage>
  ),
  component: ProjectLayout,
})

function ProjectLayout() {
  const { project, environments, env } = Route.useLoaderData()
  return (
    <AppShell project={project} environments={environments} env={env}>
      <Outlet />
    </AppShell>
  )
}

/**
 * A missing project is an answer, not a malfunction: it gets the sentence
 * above, while anything else gets whatever the API said went wrong.
 *
 * Retrying resets the boundary *and* invalidates the router, because the loader
 * is not re-run otherwise and "Try again" would redraw the same failure.
 */
function ProjectError({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <RouteStatusPage>
      <ErrorState
        error={isApiError(error) && error.status === 404 ? NOT_FOUND : error}
        action={ALL_PROJECTS}
        onRetry={() => {
          reset()
          void router.invalidate()
        }}
      />
    </RouteStatusPage>
  )
}

function ProjectMissing({ data }: NotFoundRouteProps) {
  const router = useRouter()
  return (
    <RouteStatusPage>
      <ErrorState
        error={data === NO_ENVIRONMENTS ? NOTHING_TO_OPEN : NOT_FOUND}
        action={ALL_PROJECTS}
        onRetry={() => void router.invalidate()}
      />
    </RouteStatusPage>
  )
}
