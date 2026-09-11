import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { KeysPanel } from '@/components/settings/keys-panel'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings/keys')({
  component: KeysSettings,
})

/**
 * The credentials that read and write this project without a person behind them.
 *
 * The tab is offered to owners only, and this page is still reachable by
 * address — so it hands the panel what the project said about the caller, and
 * the panel says which role the screen needs. The API refuses the listing to
 * anybody else regardless: the client's idea of who is an owner decides what
 * to offer, while the server's is the fact.
 */
function KeysSettings() {
  const { project, environments } = shell.useLoaderData()
  const { role } = useMyRole(project.slug)
  return <KeysPanel slug={project.slug} environments={environments} role={role} />
}
