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
 * On opening and whenever the number of options changes, rather than once: the
 * box grows as the list arrives and as the search narrows it, and a box that
 * fitted while it said "Loading…" may not once it holds options. Not after
 * every render, though: the active option moving under the arrow keys, or a
 * keystroke that leaves the same matches, changes nothing about the box, and
 * scrolling then pulled the page back under somebody who had scrolled it to
 * read above the field. `nearest` scrolls only as far as it has to, and not
 * at all when the box is already in view.
 *
 * The callers cap their list (`max-h-60` and its own scrolling), so the box is
 * never taller than the window can show under the field, and `nearest` never
 * has to push the field itself out of sight to show the box's bottom.
 */
export function useKeepInView<T extends HTMLElement>(open: boolean, options: number) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [open, options])
  return ref
}
