import { createFileRoute, getRouteApi, Link, Outlet } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { EXACT_SECTION, SECTION_LINK } from '@/components/shell/section-link'
import { SidebarSlot } from '@/components/shell/slots'
import { useBreadcrumb, useShellPanel } from '@/components/shell/use-shell-slots'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/settings')({
  component: SettingsLayout,
})

/**
 * Everything about a project that is not its content (spec §9.1).
 *
 * Six sections rather than six parts of one form: they are read at different
 * times by different people — a name is changed once, keys are minted whenever
 * something new deploys — and each has failures of its own to report.
 *
 * The sections are the left panel's list (dashboard redesign §3.3, §5.7), the
 * way Content's panel is its tree: a vertical `<nav>` of links, because each
 * one changes the address, drawn as every panel's list of sections is
 * (`section-link.ts`). Tab moves between them and Enter follows one, and
 * in a narrow window the panel is the sheet behind "Show Settings", which
 * closes when a link takes the page somewhere else. Each page under it names
 * itself with its own page header.
 *
 * Access is everybody's to read and an owner's to change, so its link is
 * there for every role; the page says which role the controls need.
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
                activeOptions={EXACT_SECTION}
                className={SECTION_LINK}
              >
                Project
              </Link>
            </li>
            <li>
              <Link
                to="/p/$project/settings/environments"
                params={params}
                search={search}
                activeOptions={EXACT_SECTION}
                className={SECTION_LINK}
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
                  activeOptions={EXACT_SECTION}
                  className={SECTION_LINK}
                >
                  Keys
                </Link>
              </li>
            ) : null}
            <li>
              <Link
                to="/p/$project/settings/access"
                params={params}
                search={search}
                activeOptions={EXACT_SECTION}
                className={SECTION_LINK}
              >
                Access
              </Link>
            </li>
            {canManage ? (
              <li>
                <Link
                  to="/p/$project/settings/webhooks"
                  params={params}
                  search={search}
                  activeOptions={EXACT_SECTION}
                  className={SECTION_LINK}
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
                activeOptions={EXACT_SECTION}
                className={SECTION_LINK}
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
