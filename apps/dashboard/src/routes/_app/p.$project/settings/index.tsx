import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { ApiError } from '@/api/errors'
import { useMyRole } from '@/api/hooks/members'
import { ProjectForm } from '@/components/settings/project-form'
import { SearchPanel } from '@/components/settings/search-panel'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings/')({
  component: ProjectSettings,
})

/**
 * The project itself: what it is called and which locales it has.
 *
 * Owner-only to change, and there is nothing here that is not a change — a
 * read-only copy of three values already on screen in the sidebar would be
 * furniture. So anybody else is told whose call it is instead.
 *
 * All four states, in the order they resolve (spec §9.2). The middle two are
 * the point: "only an owner can change this" is a statement of fact about the
 * person reading it, so it may only be drawn once the role is actually known.
 * A failure to work it out is a failure, and says so — with a way to try again.
 *
 * The role rides on the project the shell has already loaded, so in practice
 * the pending and error branches are the route's own — a project that cannot
 * be read never renders this screen at all. They stay because the hook's
 * contract has them, and because a role that *is* known outranks a refetch
 * that failed afterwards: the answer on screen must be the last one the API
 * actually gave.
 */
function ProjectSettings() {
  const { project } = shell.useLoaderData()
  const { role, isPending, isError, error, refetch } = useMyRole(project.slug)

  // An unknown role is never a verdict. A settled query with no role — the
  // `null` the API gives a key actor — is a contract violation for a session,
  // and the honest answer to it is still "not known", not "not an owner". But
  // a violated contract has to be visible: a skeleton that never resolves is
  // a slow request to anybody looking at it, with no way out.
  if (role === undefined) {
    if (isError) return <ErrorState error={error} onRetry={refetch} />
    if (isPending) return <LoadingState label="Loading the project settings" />
    return (
      <ErrorState
        error={new ApiError(500, 'no_role', 'Could not work out your role on this project.', {})}
        onRetry={refetch}
      />
    )
  }

  if (role !== 'owner') {
    return (
      <EmptyState
        title="Only an owner can change this"
        description="The project's name and locales are set by its owners. Ask one of them if something here needs to change."
      />
    )
  }
  return (
    <div className="flex flex-col gap-8">
      <ProjectForm project={project} />
      <SearchPanel project={project} />
    </div>
  )
}
