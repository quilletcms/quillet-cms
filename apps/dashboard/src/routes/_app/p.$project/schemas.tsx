import { createFileRoute, redirect } from '@tanstack/react-router'

/**
 * The page this one used to be is now `/components` (§6.1).
 *
 * A redirect rather than a deletion, and it keeps `?env=`: every link to the
 * old address is one somebody has in a bookmark, a README or a ticket, and an
 * environment dropped on the way would land them in `main` looking for
 * staging's components. `replace`, so Back goes where they came from rather
 * than bouncing through here again.
 */
export const Route = createFileRoute('/_app/p/$project/schemas')({
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: '/p/$project/components',
      params: { project: params.project },
      search: { env: search.env },
      replace: true,
    })
  },
})
