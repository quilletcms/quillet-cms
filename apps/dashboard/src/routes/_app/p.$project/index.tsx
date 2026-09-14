import { createFileRoute, redirect } from '@tanstack/react-router'

/**
 * A project on its own is not a page — it is a place, and the documents are
 * what somebody came for.
 *
 * The search is carried across, so `/p/acme?env=staging` arrives at the tree in
 * staging rather than snapping back to the default. `replace`, because this
 * address only ever passes through: leaving it in the history would make Back
 * from the tree land here and bounce straight forward again.
 */
export const Route = createFileRoute('/_app/p/$project/')({
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: '/p/$project/content', params, search, replace: true })
  },
})
