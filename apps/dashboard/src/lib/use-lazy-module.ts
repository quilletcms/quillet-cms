import { useEffect, useState } from 'react'

/**
 * A module fetched on demand, or `null` until it arrives.
 *
 * For the two libraries too heavy to ship with every route that might need
 * them: the JSON Schema validator behind the documents route, and the
 * meta-schema behind the New schema dialog. `load` has to be a stable function
 * — a module-level `() => import('…')` — because it keys the effect; `enabled`
 * says whether this render has any use for the module at all, so a Markdown
 * document never asks for a validator. Once here it stays here: `null` only
 * ever means "not yet".
 *
 * A chunk that fails to load is reported rather than thrown — the screen is
 * already drawn without the module, and what it does without it (offers no
 * advice; leaves the server the final word) is the contract either way.
 */
export function useLazyModule<T>(load: () => Promise<T>, enabled = true): T | null {
  const [loaded, setLoaded] = useState<T | null>(null)
  useEffect(() => {
    if (!enabled || loaded !== null) return
    let cancelled = false
    load()
      .then((module) => {
        // As a value, not an updater: a module namespace is an object, but a
        // `T` that happened to be callable would otherwise be called.
        if (!cancelled) setLoaded(() => module)
      })
      // Reported even after an unmount, on purpose: the `cancelled` flag keeps
      // a state update off a gone component, and a chunk that failed to load
      // is worth hearing about whether or not anything is still waiting.
      .catch(reportError)
    return () => {
      cancelled = true
    }
  }, [load, enabled, loaded])
  return loaded
}
