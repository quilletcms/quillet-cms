import { createFileRoute, getRouteApi, Link, Outlet, useLocation } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings')({
  component: SettingsLayout,
})

/** Which tab the current address is, as the last segment names it. */
function tabFor(pathname: string): string {
  const tail = pathname.split('/').at(-1)
  return tail === 'environments' || tail === 'keys' || tail === 'members' ? tail : 'project'
}

/**
 * Everything about a project that is not its content (spec §9.1).
 *
 * Four tabs rather than four pages of one form: they are read at different
 * times by different people — a name is changed once, keys are minted whenever
 * something new deploys — and each has failures of its own to report.
 *
 * The tabs are links, not state, so every tab is an address somebody can send
 * and come back to. `activationMode="manual"` is what keeps that honest under
 * the keyboard: arrow keys move focus along the row and Enter follows the link,
 * rather than the tab list navigating out from under a person who was only
 * looking.
 *
 * Keys is owner-only and simply absent for anybody else. A disabled tab is a
 * promise that pressing it would do something, and there is nothing on the
 * other side of this one for an editor — the API refuses the listing outright.
 * It goes only when the role is *known* not to be an owner: if working the role
 * out failed, the tab stays and the API answers for itself.
 */
function SettingsLayout() {
  const { project } = shell.useLoaderData()
  const { env } = Route.useSearch()
  const { canManage } = useMyRole(project.slug)
  const active = useLocation({ select: (location) => tabFor(location.pathname) })

  useBreadcrumb([{ label: 'Settings' }])

  const params = { project: project.slug }
  const search = { env }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <h1 className="font-heading text-2xl font-semibold">Settings</h1>

      <Tabs value={active} activationMode="manual">
        <TabsList aria-label="Settings sections">
          <TabsTrigger value="project" asChild>
            <Link to="/p/$project/settings" params={params} search={search}>
              Project
            </Link>
          </TabsTrigger>
          <TabsTrigger value="environments" asChild>
            <Link to="/p/$project/settings/environments" params={params} search={search}>
              Environments
            </Link>
          </TabsTrigger>
          {canManage ? (
            <TabsTrigger value="keys" asChild>
              <Link to="/p/$project/settings/keys" params={params} search={search}>
                Keys
              </Link>
            </TabsTrigger>
          ) : null}
          <TabsTrigger value="members" asChild>
            <Link to="/p/$project/settings/members" params={params} search={search}>
              Members
            </Link>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <Outlet />
    </div>
  )
}
