import { createContext, use, useEffect, type Dispatch, type SetStateAction } from 'react'
import type { Crumb } from './breadcrumb'

export interface ShellSlots {
  /** Where the panel's contents go; `null` while no panel is drawn. */
  sidebar: HTMLElement | null
  setSidebar: Dispatch<SetStateAction<HTMLElement | null>>
  /** Where the actions for whatever is open go, and nowhere else (spec §9.2). */
  actions: HTMLElement | null
  setActions: Dispatch<SetStateAction<HTMLElement | null>>
  /**
   * Where what is open says about itself goes: after the breadcrumb, on the
   * page bar's left (spec §5.3) — the document's status and its locale.
   */
  meta: HTMLElement | null
  setMeta: Dispatch<SetStateAction<HTMLElement | null>>
  /** The crumbs a route adds after the project's own. */
  trail: Crumb[]
  setTrail: Dispatch<SetStateAction<Crumb[]>>
  /**
   * How many `SidebarSlot`s, and how many page-bar fillers (`TopBarActions`
   * and `PageBarMeta`), are mounted right now.
   *
   * Counted rather than read off the host elements, because the hosts are
   * what these numbers decide: the panel and the page bar are only drawn
   * while something wants to be in them (spec §3.3, §3.4), so until one is
   * drawn its host does not exist, and a host that exists says only that it
   * was drawn. A count rather than a flag because two fillers can overlap for
   * a commit while one route hands over to the next.
   */
  panelFillers: number
  setPanelFillers: Dispatch<SetStateAction<number>>
  actionFillers: number
  setActionFillers: Dispatch<SetStateAction<number>>
  /** The name over the panel, which the route filling it gives. */
  panelTitle: string | undefined
  setPanelTitle: Dispatch<SetStateAction<string | undefined>>
}

export const ShellSlotsContext = createContext<ShellSlots | null>(null)

export function useShellSlots(): ShellSlots {
  const slots = use(ShellSlotsContext)
  if (!slots) throw new Error('The shell slots are only available inside <AppShell>.')
  return slots
}

/** What the shell itself needs: where to mount, what to draw, and whether. */
export function useShellChrome() {
  const { setSidebar, setActions, setMeta, trail, panelFillers, actionFillers, panelTitle } =
    useShellSlots()
  return { setSidebar, setActions, setMeta, trail, panelFillers, actionFillers, panelTitle }
}

/**
 * Sets the page's crumbs, from inside the project, for as long as the caller is
 * mounted. They are the page bar's breadcrumb and, with the project after
 * them, the browser tab's title.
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
    // Cleared with the route that set it, so the page bar never names a page
    // that is no longer open.
    return () => setTrail([])
  }, [serialised, setTrail])
}

/**
 * Names the panel the caller fills, for as long as the caller is mounted:
 * "Content" over the tree, "Media" over the folders.
 *
 * The route that fills the panel is the one that knows what is in it, as it
 * is the one that knows its crumbs; the shell draws the name (spec §3.3), and
 * in a narrow window the button that opens the panel says it too.
 */
export function useShellPanel(title: string): void {
  const { setPanelTitle } = useShellSlots()
  useEffect(() => {
    setPanelTitle(title)
    return () => setPanelTitle(undefined)
  }, [title, setPanelTitle])
}
