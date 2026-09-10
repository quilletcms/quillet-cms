import { createContext, use, useEffect, type Dispatch, type SetStateAction } from 'react'
import type { Crumb } from './breadcrumb'

export interface ShellSlots {
  /** Where the document tree goes; `null` until the sidebar has mounted. */
  sidebar: HTMLElement | null
  setSidebar: Dispatch<SetStateAction<HTMLElement | null>>
  /** Where the actions for whatever is open go, and nowhere else (spec §9.2). */
  actions: HTMLElement | null
  setActions: Dispatch<SetStateAction<HTMLElement | null>>
  /** The crumbs a route adds after the project's own. */
  trail: Crumb[]
  setTrail: Dispatch<SetStateAction<Crumb[]>>
}

export const ShellSlotsContext = createContext<ShellSlots | null>(null)

export function useShellSlots(): ShellSlots {
  const slots = use(ShellSlotsContext)
  if (!slots) throw new Error('The shell slots are only available inside <AppShell>.')
  return slots
}

/** What the shell itself needs: where to mount, and what to draw. */
export function useShellChrome() {
  const { setSidebar, setActions, trail } = useShellSlots()
  return { setSidebar, setActions, trail }
}

/**
 * Adds crumbs after the project's own, for as long as the caller is mounted.
 *
 * The effect depends on the crumbs' *content* rather than the array's identity:
 * a caller writing `useBreadcrumb([{ label: key }])` builds a new array every
 * render, and an effect keyed on identity would set state, re-render, and do it
 * again for ever. Crumbs are plain data for the same reason.
 */
export function useBreadcrumb(crumbs: Crumb[]): void {
  const { setTrail } = useShellSlots()
  const serialised = JSON.stringify(crumbs)
  useEffect(() => {
    setTrail(JSON.parse(serialised) as Crumb[])
    // Cleared with the route that set it, so the top bar never names a page
    // that is no longer open.
    return () => setTrail([])
  }, [serialised, setTrail])
}
