import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useMembers, useMyRole } from '@/api/hooks/members'
import { ProjectForm } from '@/components/settings/project-form'
import { EmptyState } from '@/components/states/empty-state'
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
 */
function ProjectSettings() {
  const { project } = shell.useLoaderData()
  // The role is derived from the members list, so there is a moment before it
  // is known. Waiting it out rather than assuming the worst: drawing "only an
  // owner can change this" and replacing it with the form a tick later would
  // tell an owner they are not one.
  const members = useMembers(project.slug)
  const role = useMyRole(project.slug)

  if (members.isPending) return <LoadingState label="Loading the project settings" />

  if (role !== 'owner') {
    return (
      <EmptyState
        title="Only an owner can change this"
        description="The project's name and locales are set by its owners. Ask one of them if something here needs to change."
      />
    )
  }
  return <ProjectForm project={project} />
}
