import { createFileRoute, Outlet } from '@tanstack/react-router'

/**
 * Everything about the set of data lakes, as opposed to any one of them.
 *
 * A layout with nothing in it but the `<Outlet/>`, as Components has: the
 * list and one lake's page share an address space and nothing else — no panel
 * of their own, no tabs — so this exists to make `/lakes/<name>` a child of
 * `/lakes`, which is what keeps the section's tab current on a lake's page.
 */
export const Route = createFileRoute('/_app/p/$project/lakes')({
  component: () => <Outlet />,
})
