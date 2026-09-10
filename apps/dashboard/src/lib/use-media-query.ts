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
