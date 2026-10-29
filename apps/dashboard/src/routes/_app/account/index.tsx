import { createFileRoute, redirect } from '@tanstack/react-router'

/**
 * `/account` on its own is not a page — it is where the account menu and
 * every older link point, and Tokens is the first of its sections.
 *
 * `replace`, because this address only ever passes through: leaving it in the
 * history would make Back from Tokens land here and bounce straight forward
 * again.
 */
export const Route = createFileRoute('/_app/account/')({
  beforeLoad: () => {
    throw redirect({ to: '/account/tokens', replace: true })
  },
})
