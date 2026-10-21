import { createFileRoute, getRouteApi, Link, Outlet } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { SidebarSlot } from '@/components/shell/slots'
import { useBreadcrumb, useShellPanel } from '@/components/shell/use-shell-slots'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings')({
  component: SettingsLayout,
})

/**
 * Which section is the one being looked at, and never a section that merely
 * contains it.
 *
 * `exact` matters here and nowhere else in the dashboard: `/settings` is a
 * prefix of `/settings/keys`, so without it the router marks Project active on
 * every one of these screens — two `aria-current="page"` in one navigation, and
 * two lifted rows to go with them.
 */
const HERE = { exact: true } as const

/**
 * What one section looks like in the panel: a quiet row, and the one being
 * looked at lifted off the panel as a card — the mark Media's folder list uses
 * for where you are (spec §3.3).
 */
const SECTION =
  'block rounded-md px-2.5 py-2 text-sm text-foreground/80 outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-background aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:shadow-sm aria-[current=page]:ring-1 aria-[current=page]:ring-foreground/10'

/**
 * Everything about a project that is not its content (spec §9.1).
 *
 * Five sections rather than five parts of one form: they are read at different
 * times by different people — a name is changed once, keys are minted whenever
 * something new deploys — and each has failures of its own to report.
 *
 * The sections are the left panel's list (dashboard redesign §3.3, §5.7), the
 * way Content's panel is its tree: a vertical `<nav>` of links, because each
 * one changes the address. Tab moves between them and Enter follows one, and
 * in a narrow window the panel is the sheet behind "Show Settings", which
 * closes when a link takes the page somewhere else. Each page under it names
 * itself with its own page header.
 *
 * Keys and Webhooks are owner-only and simply absent for anybody else. A
 * disabled link is a promise that pressing it would do something, and there is
 * nothing on the other side of this one for an editor — the API refuses the
 * listing outright. It goes only when the role is *known* not to be an owner:
 * if working the role out failed, the link stays and the API answers for
 * itself. The pages stay reachable by address, and say whose they are.
 */
function SettingsLayout() {
  const { project } = shell.useLoaderData()
  const { env } = Route.useSearch()
  const { canManage } = useMyRole(project.slug)

  useBreadcrumb([{ label: 'Settings' }])
  useShellPanel('Settings')

  const params = { project: project.slug }
  const search = { env }

  return (
    <div className="mx-auto w-full max-w-5xl">
      <SidebarSlot>
        <nav aria-label="Settings sections">
          <ul className="flex flex-col gap-0.5">
            <li>
              <Link
                to="/p/$project/settings"
                params={params}
                search={search}
                activeOptions={HERE}
                className={SECTION}
              >
                Project
              </Link>
            </li>
            <li>
              <Link
                to="/p/$project/settings/environments"
                params={params}
                search={search}
                activeOptions={HERE}
                className={SECTION}
              >
                Environments
              </Link>
            </li>
            {canManage ? (
              <li>
                <Link
                  to="/p/$project/settings/keys"
                  params={params}
                  search={search}
                  activeOptions={HERE}
                  className={SECTION}
                >
                  Keys
                </Link>
              </li>
            ) : null}
            {canManage ? (
              <li>
                <Link
                  to="/p/$project/settings/webhooks"
                  params={params}
                  search={search}
                  activeOptions={HERE}
                  className={SECTION}
                >
                  Webhooks
                </Link>
              </li>
            ) : null}
            <li>
              <Link
                to="/p/$project/settings/members"
                params={params}
                search={search}
                activeOptions={HERE}
                className={SECTION}
              >
                Members
              </Link>
            </li>
          </ul>
        </nav>
      </SidebarSlot>

      <Outlet />
    </div>
  )
}
