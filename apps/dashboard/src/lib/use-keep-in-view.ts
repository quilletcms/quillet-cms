import { useLayoutEffect, useRef } from 'react'

/**
 * Keeps a popup drawn in the page's flow inside the scrolling area it hangs
 * in, for as long as it is open.
 *
 * The pickers (`locale-picker.tsx`, `ref-picker.tsx`) draw their list as an
 * absolutely positioned box under the field rather than in a portal, so
 * nothing moves it when the field is low in the window: since the dashboard
 * redesign put a header, section tabs and a page header above every form, a
 * field near the bottom of a 768 px window opened its list past the edge,
 * where somebody typing could not see what they were choosing from.
 *
 * After every render while open rather than once on opening: the box grows as
 * the list arrives and as the search narrows it, and a box that fitted while
 * it said "Loading…" may not once it holds options. `nearest` scrolls only as
 * far as it has to, and not at all when the box is already in view, so a
 * keystroke in a popup that fits moves nothing.
 */
export function useKeepInView<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'nearest' })
  })
  return ref
}
