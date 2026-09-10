import type { ReactNode } from 'react'

/**
 * A whole page that is nothing but one message: a route still loading, or one
 * that could not load at all.
 *
 * The point of it is the `<main>`. When a loader throws or is still running,
 * the layout that would have drawn the sidebar and the top bar never renders —
 * so without this the document has no landmarks whatsoever, and somebody
 * arriving on a project they are not a member of gets a page a screen reader
 * cannot navigate (spec §9.4). Every route-level pending, error and not-found
 * component goes through here for that reason.
 */
export function RouteStatusPage({ children }: { children: ReactNode }) {
  return <main className="mx-auto max-w-lg p-6">{children}</main>
}
