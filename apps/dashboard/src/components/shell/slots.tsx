import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { createPortal } from 'react-dom'
import { ShellSlotsContext, useShellSlots } from './use-shell-slots'
import type { Crumb } from './breadcrumb'

/**
 * The parts of the shell that a route further down fills in.
 *
 * Two of them are portals rather than a node held in state, because what is
 * being mounted is arbitrary UI a route owns: a Save button rendered through a
 * portal stays part of the route's own React tree — its state, its context, its
 * error boundary — while landing in the page bar's DOM. It also settles the
 * lifetime question for free: React removes a portal's children when the
 * component that rendered them unmounts, so a route leaving takes its actions
 * with it and no cleanup can be forgotten.
 *
 * The breadcrumb is the exception, and is data. The shell decides how a trail
 * is drawn and always draws the project as its first crumb; a route only says
 * what comes after. So is the panel's title.
 *
 * Each portal also counts itself in while it is mounted, because the panel and
 * the page bar are drawn only while something is in them (spec §3.3, §3.4) —
 * and their hosts, being what gets drawn, cannot be what says so.
 */
export function ShellSlotsProvider({ children }: { children: ReactNode }) {
  const [sidebar, setSidebar] = useState<HTMLElement | null>(null)
  const [actions, setActions] = useState<HTMLElement | null>(null)
  const [trail, setTrail] = useState<Crumb[]>([])
  const [panelFillers, setPanelFillers] = useState(0)
  const [actionFillers, setActionFillers] = useState(0)
  const [panelTitle, setPanelTitle] = useState<string | undefined>(undefined)
  const value = useMemo(
    () => ({
      sidebar,
      setSidebar,
      actions,
      setActions,
      trail,
      setTrail,
      panelFillers,
      setPanelFillers,
      actionFillers,
      setActionFillers,
      panelTitle,
      setPanelTitle,
    }),
    [sidebar, actions, trail, panelFillers, actionFillers, panelTitle],
  )
  return <ShellSlotsContext value={value}>{children}</ShellSlotsContext>
}

/**
 * Renders its children in the left panel, and is what makes the panel appear:
 * a section that mounts none has no panel at all (spec §3.3).
 */
export function SidebarSlot({ children }: { children: ReactNode }) {
  const { sidebar, setPanelFillers } = useShellSlots()
  useCountedIn(setPanelFillers)
  return sidebar ? createPortal(children, sidebar) : null
}

/**
 * Renders its children at the right-hand end of the page bar, and is what
 * makes the page bar appear (spec §3.4's ruling).
 *
 * The name is older than the page bar; it stays because the slot's contract
 * did not change, only where the shell draws it.
 */
export function TopBarActions({ children }: { children: ReactNode }) {
  const { actions, setActionFillers } = useShellSlots()
  useCountedIn(setActionFillers)
  return actions ? createPortal(children, actions) : null
}

/** One more while the caller is mounted, one fewer once it is not. */
function useCountedIn(setCount: Dispatch<SetStateAction<number>>): void {
  useEffect(() => {
    setCount((count) => count + 1)
    return () => setCount((count) => count - 1)
  }, [setCount])
}
