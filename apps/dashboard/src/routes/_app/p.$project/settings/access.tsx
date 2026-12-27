import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { AccessPanel } from '@/components/settings/access-panel'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings/access')({
  component: AccessSettings,
})

/**
 * Which delivery keys read a folder or a data lake.
 *
 * Everybody on the project may see it, as everybody sees the environments —
 * somebody deciding where content goes has to know who reads it there — and
 * only an owner may change it. The API holds that line whatever is offered.
 */
function AccessSettings() {
  const { project } = shell.useLoaderData()
  const { canManage } = useMyRole(project.slug)
  return <AccessPanel slug={project.slug} canManage={canManage} />
}
