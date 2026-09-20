import { createFileRoute, getRouteApi, Link, Outlet } from '@tanstack/react-router'
import { useMyRole } from '@/api/hooks/members'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'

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
 * two lit-up pills to go with them.
 */
const HERE = { exact: true } as const

/** What one section looks like, whichever one is being looked at. */
const TAB =
  'inline-flex items-center rounded-md px-2.5 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-sm dark:text-muted-foreground dark:hover:text-foreground'

/**
 * Everything about a project that is not its content (spec §9.1).
 *
 * Four sections rather than four pages of one form: they are read at different
 * times by different people — a name is changed once, keys are minted whenever
 * something new deploys — and each has failures of its own to report.
 *
 * A `<nav>` of links that *look* like tabs, and deliberately not a tablist. A
 * tab controls a panel on the same page, and these change the address: the
 * `aria-controls` a tablist has to carry would have to name a panel that is not
 * there, because what is underneath is the router's `<Outlet/>`. Being a
 * navigation is also the truth a keyboard user needs — Tab moves between the
 * sections and Enter follows one, rather than the arrow keys walking a list
 * that navigates out from under somebody who was only looking.
 *
 * Keys and Webhooks are owner-only and simply absent for anybody else. A
 * disabled link is a promise that pressing it would do something, and there is
 * nothing on the other side of this one for an editor — the API refuses the
 * listing outright. It goes only when the role is *known* not to be an owner:
 * if working the role out failed, the link stays and the API answers for
 * itself.
 */
function SettingsLayout() {
  const { project } = shell.useLoaderData()
  const { env } = Route.useSearch()
  const { canManage } = useMyRole(project.slug)

  useBreadcrumb([{ label: 'Settings' }])

  const params = { project: project.slug }
  const search = { env }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <h1 className="font-heading text-2xl font-semibold">Settings</h1>

      <nav aria-label="Settings sections">
        {/* The strip itself is `bg-muted`, so whatever inherits its colour is
            text on a muted surface (styles.css). */}
        <ul className="inline-flex w-fit flex-wrap items-center gap-1 rounded-lg bg-muted p-[3px] text-on-muted">
          <li>
            <Link
              to="/p/$project/settings"
              params={params}
              search={search}
              activeOptions={HERE}
              className={TAB}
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
              className={TAB}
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
                className={TAB}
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
                className={TAB}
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
              className={TAB}
            >
              Members
            </Link>
          </li>
        </ul>
      </nav>

      <Outlet />
    </div>
  )
}
