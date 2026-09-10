import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { KeysPanel } from '@/components/settings/keys-panel'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings/keys')({
  component: KeysSettings,
})

/**
 * The credentials that read and write this project without a person behind them.
 *
 * The tab is offered to owners only, and this page does not check again: the
 * API refuses the listing to anybody else, and its own sentence about that is a
 * better answer than a guess made here — the client's idea of who is an owner
 * is derived, while the server's is the fact.
 */
function KeysSettings() {
  const { project, environments } = shell.useLoaderData()
  return <KeysPanel slug={project.slug} environments={environments} />
}
