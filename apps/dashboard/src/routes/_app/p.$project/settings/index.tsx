import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { ApiError } from '@/api/errors'
import { useMyRole } from '@/api/hooks/members'
import { PageHeader } from '@/components/page-header'
import { DeleteProject } from '@/components/settings/delete-project'
import { PreviousSlugs } from '@/components/settings/previous-slugs'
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
 * The project itself: what it is called, its slug and which locales it has.
 *
 * Owner-only to change, and there is nothing here that is not a change — a
 * read-only copy of three values already on screen in the header would be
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
 *
 * The page header is drawn in every one of those states, so the page is named
 * whatever it goes on to say. Under it, an owner gets the project's settings
 * rows (dashboard redesign §5.7): General and Locales in one form with one
 * save bar, then Old slugs (only after a rename) and Search as rows of their
 * own, because each acts the moment it is confirmed and must not read as
 * something Save changes would send. Delete project is the last row, alone at
 * the bottom where nobody reaches it on the way to anything else.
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
    if (isError) return <ProjectPage state={<ErrorState error={error} onRetry={refetch} />} />
    if (isPending) {
      return <ProjectPage state={<LoadingState label="Loading the project settings" />} />
    }
    return (
      <ProjectPage
        state={
          <ErrorState
            error={
              new ApiError(500, 'no_role', 'Could not work out your role on this project.', {})
            }
            onRetry={refetch}
          />
        }
      />
    )
  }

  if (role !== 'owner') {
    return (
      <ProjectPage
        state={
          <EmptyState
            title="Only an owner can change this"
            description="The project's name and locales are set by its owners. Ask one of them if something here needs to change."
          />
        }
      />
    )
  }
  return (
    <ProjectPage>
      <ProjectForm project={project} />
      <PreviousSlugs project={project} />
      <SearchPanel project={project} />
      <DeleteProject project={project} />
    </ProjectPage>
  )
}

/**
 * The page around whichever of those it is: the header, ruled off from the
 * rows the way the mockup has it, then either the rows themselves or a state
 * standing in for them. The rows bring their own spacing; a state does not.
 *
 * No width of its own: every settings page shares the layout's, so the header
 * stays put when somebody moves between the sections (§5.7's ruling).
 */
function ProjectPage({ state, children }: { state?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col">
      <div className="border-b pb-6">
        <PageHeader
          title="Project"
          description="The name, the languages and how sites find this project's content."
        />
      </div>
      {state ? <div className="pt-6">{state}</div> : children}
    </div>
  )
}
