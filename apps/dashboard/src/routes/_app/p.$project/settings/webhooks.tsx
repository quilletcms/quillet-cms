import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { WebhooksPanel } from '@/components/settings/webhooks-panel'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings/webhooks')({
  component: WebhooksSettings,
})

/**
 * Where this project tells other systems that something changed (spec §10.1).
 *
 * The tab is offered to owners only and this page is still reachable by
 * address, so it hands the panel what the project said about the caller and
 * the panel says which role the screen needs — the arrangement the Keys page
 * uses, for the same reason: the client's idea of who is an owner decides what
 * to offer, and the server's is the fact.
 */
function WebhooksSettings() {
  const { project, environments } = shell.useLoaderData()
  const { role } = useMyRole(project.slug)
  return <WebhooksPanel slug={project.slug} environments={environments} role={role} />
}
