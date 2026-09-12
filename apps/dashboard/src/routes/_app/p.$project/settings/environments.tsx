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
 * so hiding the list here would be a pretence — but only an owner may add one
 * or take one away.
 */
function EnvironmentsSettings() {
  const { project, environments, env } = shell.useLoaderData()
  const { canManage } = useMyRole(project.slug)
  // The loader has already resolved which environment the dashboard is on;
  // the default is where a delete of that one has to send it. Falling back to
  // the current key covers a project whose list has no default at all — a
  // broken project the shell has its own answer for, and not a crash here.
  const defaultEnv = environments.find((environment) => environment.isDefault)?.key ?? env.key
  return (
    <EnvironmentsPanel
      slug={project.slug}
      canManage={canManage}
      currentEnv={env.key}
      defaultEnv={defaultEnv}
    />
  )
}
