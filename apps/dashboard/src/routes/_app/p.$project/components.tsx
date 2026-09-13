import { createFileRoute, Outlet } from '@tanstack/react-router'

/**
 * Everything about the set of components, as opposed to any one of them.
 *
 * A layout with nothing in it but the `<Outlet/>`: the library, the empty
 * builder and the builder over one component share an address space and
 * nothing else — no sidebar of their own, no tabs — so this exists to make
 * `/components/new` a sibling of `/components` rather than a component called
 * `new`.
 */
export const Route = createFileRoute('/_app/p/$project/components')({
  component: () => <Outlet />,
})
