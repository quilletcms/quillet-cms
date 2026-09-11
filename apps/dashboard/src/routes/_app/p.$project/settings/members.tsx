import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { MembersPanel } from '@/components/settings/members-panel'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings/members')({
  component: MembersSettings,
})

/** Who is on the project. Editors and above may read it; owners may change it. */
function MembersSettings() {
  const { project } = shell.useLoaderData()
  const { role, canManage } = useMyRole(project.slug)
  return <MembersPanel slug={project.slug} role={role} canManage={canManage} />
}
