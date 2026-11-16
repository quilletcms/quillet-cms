import { useCallback, useSyncExternalStore } from 'react'

const listeners = new Set<() => void>()

/**
 * What storage could not be made to hold: a choice still has to take effect in
 * a browser with site data blocked, it just will not be there next time.
 */
const unsaved = new Map<string, string>()

/**
 * Guarded, as every read of `localStorage` in this dashboard is
 * (`use-view-choice.ts`): it throws in a browser with site data blocked and in
 * a private window out of quota, and a remembered preference must never be why
 * a screen fails to open.
 */
function read(key: string): string | null {
  const held = unsaved.get(key)
  if (held !== undefined) return held
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
    unsaved.delete(key)
  } catch {
    unsaved.set(key, value)
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}

/**
 * One of a few named choices about how the dashboard is laid out, remembered
 * by this browser: whether a side column is open, which panes an editor shows.
 *
 * A store rather than a `useState` per caller because one choice can have two
 * readers that are not each other's parent — the left panel and the button
 * that brings it back are drawn in different rows of the shell — and both have
 * to move on the same click. Anything storage holds that is not one of
 * `options` reads as `fallback`, so a value written by an older build cannot
 * put a screen in a state it has no name for.
 */
export function useStoredChoice<T extends string>(
  key: string,
  options: readonly T[],
  fallback: T,
): [T, (next: T) => void] {
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  )
  const set = useCallback(
    (next: T) => {
      write(key, next)
      for (const listener of listeners) listener()
    },
    [key],
  )
  return [options.includes(stored as T) ? (stored as T) : fallback, set]
}

const OPEN_CLOSED = ['open', 'closed'] as const

/** `useStoredChoice` for the commonest choice there is: a column, open or not. */
export function useStoredOpen(key: string, fallback = true): [boolean, (open: boolean) => void] {
  const [choice, setChoice] = useStoredChoice(key, OPEN_CLOSED, fallback ? 'open' : 'closed')
  const set = useCallback((open: boolean) => setChoice(open ? 'open' : 'closed'), [setChoice])
  return [choice === 'open', set]
}
