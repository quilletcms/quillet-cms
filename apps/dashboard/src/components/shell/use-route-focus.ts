import { useEffect, useRef, type RefObject } from 'react'
import { useRouter, useRouterState } from '@tanstack/react-router'

/** The routers that have drawn a content landmark at least once. */
const drawn = new WeakSet<object>()

/**
 * Moves focus to the content when the address changes.
 *
 * Following a section tab or a link in the panel draws a new page in the
 * content area and leaves focus on the link, or on `<body>` if the link went
 * with the old page — so a screen reader says nothing about what just arrived
 * and a keyboard user is at the top of a page they did not open (spec §9.4). Focus goes to
 * `target`, the `<main>`, from where the next Tab is the first thing on the
 * new page and a screen reader reads the page from its start.
 *
 * On the pathname alone: `?prefix=` opening a folder, `?env=` and `?locale=`
 * are the same page looked at differently, and the control that changed them
 * is where the person still is. Not on the first render, which is the browser
 * having opened the page and would be focus taken from nobody in particular.
 *
 * And not from the document tree. A tree is a widget that keeps focus on its
 * rows while it drives the page: opening a document from a row marks the row
 * current and leaves the person on it, and leaving a folder from an open
 * document is a hop the tree has already promised to land on a row — a promise
 * it keeps in the same commit as the address changes when the level is cached,
 * which is exactly when this would take the row's focus a moment later. Nor
 * from the frame the tree parks focus in while a level it has not read yet
 * loads: the promise is the same, only kept a moment later.
 *
 * `onArrival` is for the pages outside a project — the list, the Account page,
 * creating a project — which each draw their own frame, so every move to one
 * mounts a new `<main>` rather than changing the address under one. Such a
 * `<main>` takes focus when it mounts if any page was drawn before it, so
 * arriving from another page counts and a first load does not. Whether one
 * was is read at the first render, before this page's own effect counts
 * itself: React runs a mount's effects twice in development, and the second
 * run must not take the first for an earlier page. Kept per router rather than
 * in a plain variable, so each router (a test's, above all) starts from
 * nothing. Not by address: the old page sees the new address a render before
 * it goes, and would record it as its own.
 */
export function useRouteFocus(
  target: RefObject<HTMLElement | null>,
  { onArrival = false }: { onArrival?: boolean } = {},
): void {
  const router = useRouter()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const seen = useRef(pathname)
  const arriving = useRef(onArrival && drawn.has(router))

  useEffect(() => {
    drawn.add(router)
    if (!arriving.current) return
    arriving.current = false
    target.current?.focus({ preventScroll: true })
  }, [router, target])

  useEffect(() => {
    if (seen.current === pathname) return
    seen.current = pathname
    // The tree's rows, or the frame around them that holds focus for the
    // moment between one level and the next (`DocumentTree`).
    if (document.activeElement?.closest('[role="tree"], [data-slot="document-tree"]')) return
    target.current?.focus({ preventScroll: true })
  }, [pathname, target])
}
