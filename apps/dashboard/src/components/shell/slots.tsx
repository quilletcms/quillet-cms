import { useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ShellSlotsContext, useShellSlots } from './use-shell-slots'
import type { Crumb } from './breadcrumb'

/**
 * The parts of the shell that a route further down fills in.
 *
 * Two of them are portals rather than a node held in state, because what is
 * being mounted is arbitrary UI a route owns: a Save button rendered through a
 * portal stays part of the route's own React tree — its state, its context, its
 * error boundary — while landing in the top bar's DOM. It also settles the
 * lifetime question for free: React removes a portal's children when the
 * component that rendered them unmounts, so a route leaving takes its actions
 * with it and no cleanup can be forgotten.
 *
 * The breadcrumb is the exception, and is data. The shell decides how a trail
 * is drawn and always draws the project as its first crumb; a route only says
 * what comes after.
 */
export function ShellSlotsProvider({ children }: { children: ReactNode }) {
  const [sidebar, setSidebar] = useState<HTMLElement | null>(null)
  const [actions, setActions] = useState<HTMLElement | null>(null)
  const [trail, setTrail] = useState<Crumb[]>([])
  const value = useMemo(
    () => ({ sidebar, setSidebar, actions, setActions, trail, setTrail }),
    [sidebar, actions, trail],
  )
  return <ShellSlotsContext value={value}>{children}</ShellSlotsContext>
}

/** Renders its children in the sidebar, under the environment switcher. */
export function SidebarSlot({ children }: { children: ReactNode }) {
  const { sidebar } = useShellSlots()
  return sidebar ? createPortal(children, sidebar) : null
}

/** Renders its children in the top bar, at the right-hand end. */
export function TopBarActions({ children }: { children: ReactNode }) {
  const { actions } = useShellSlots()
  return actions ? createPortal(children, actions) : null
}
