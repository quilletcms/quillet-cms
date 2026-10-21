import { useCallback, useSyncExternalStore } from 'react'

/**
 * Whether the window currently matches a CSS media query.
 *
 * `useSyncExternalStore` rather than an effect that sets state: the browser
 * already holds the answer, so subscribing to changes and reading it on demand
 * is the whole hook — no first render that says the wrong thing and corrects
 * itself a frame later, and no state to keep in step.
 *
 * For layout that CSS can express — a column that becomes a row — CSS is still
 * the right tool. This is for the cases where the *markup* differs, such as two
 * panes that below a certain width stop being two panes and become tabs.
 */
/**
 * Below this the two panes stop being readable side by side — each would be
 * around 40 characters wide, which is neither a place to write nor a preview
 * worth looking at.
 *
 * Shared rather than owned by either: `document-editor.tsx` and
 * `markdown-editor.tsx` each switch their own two panes — the form and the
 * live preview, or Write and Preview — at the identical width, and a second
 * copy of the same number is one that can silently stop matching this one.
 */
export const NARROW = '(max-width: 1024px)'

/**
 * Below Tailwind's `xl`, where the page bar draws History, Preview and
 * Versions as icons alone (`max-xl:sr-only` on their words), and each gets a
 * tooltip saying what the words said. The same width as that class, so the
 * tooltip appears exactly when the words go.
 *
 * `xl` rather than `md`: at 1024 px with the left panel open, the bar holds
 * the breadcrumb, the status, the locale and five actions in what is left of
 * the window, and the words were what pushed the breadcrumb to an ellipsis.
 */
export const BELOW_XL = '(max-width: 1279.98px)'

/**
 * Below Tailwind's `sm`, where the header gives quick open and the
 * environment switcher to the account menu (spec §3.6). The menu draws its
 * copies only then, so a wider window's menu has no hidden items for typeahead
 * to land on.
 */
export const BELOW_SM = '(max-width: 639.98px)'

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    // On a server there is no window and therefore no width; the wide layout is
    // the one that degrades gracefully when it turns out to be wrong.
    () => false,
  )
}
