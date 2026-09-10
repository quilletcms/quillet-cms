import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { EnvironmentsPanel } from '@/components/settings/environments-panel'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings/environments')({
  component: EnvironmentsSettings,
})

/**
 * The environments a project publishes into.
 *
 * Everybody may see them — the environment switcher names them on every screen,
 * so hiding the list here would be a pretence — but only an owner may add one.
 */
function EnvironmentsSettings() {
  const { project } = shell.useLoaderData()
  const { canManage } = useMyRole(project.slug)
  return <EnvironmentsPanel slug={project.slug} canManage={canManage} />
}
