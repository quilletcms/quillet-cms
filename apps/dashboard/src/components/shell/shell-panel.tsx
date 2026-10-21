import { useRef, useState } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { PanelLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useMediaQuery } from '@/lib/use-media-query'
import { CONTENT_ID } from './skip-link'
import { useShellChrome } from './use-shell-slots'

/**
 * Below this the panel stops sitting beside the page and opens over it.
 *
 * Its own number rather than the editor's `NARROW` (which includes 1024): a
 * window exactly 1024 px wide still has room for 256 px of tree beside a page,
 * and that is the width the browser suite's narrow project checks at.
 */
export const PANEL_NARROW = '(max-width: 1023px)'

/** The name over the panel, and what the narrow window's button says. */
const TITLE_ROW = 'flex h-12 shrink-0 items-center px-4 text-sm font-semibold'

/** The part of the panel that scrolls, and the host the slot portals into. */
const HOST = 'min-h-0 flex-1 overflow-y-auto px-3 pb-3'

/**
 * The left panel: whatever the open section navigates by — the tree of its
 * documents on Content, its folders on Media (spec §3.3).
 *
 * Absent rather than empty when no route has put anything in it, so a section
 * with nothing to navigate by (Components, Promote) gets the whole width
 * instead of 256 px of nothing. The contents are not rendered here: the route
 * that knows them mounts them through `SidebarSlot`, which keeps the shell
 * ignorant of content and this the only part of the panel that scrolls.
 *
 * Still the complementary landmark named "Project", wherever it is drawn: the
 * skip link jumps past it, and the browser suite and the tree's tests find it
 * by that name.
 */
export function ShellPanel() {
  const { setSidebar, panelFillers, panelTitle } = useShellChrome()
  const narrow = useMediaQuery(PANEL_NARROW)
  if (panelFillers === 0 || narrow) return null

  return (
    <aside
      aria-label="Project"
      className="flex min-h-0 w-64 shrink-0 flex-col border-r bg-sidebar/60"
    >
      {panelTitle ? <p className={TITLE_ROW}>{panelTitle}</p> : null}
      <div ref={setSidebar} className={HOST} />
    </aside>
  )
}

/**
 * The same panel in a window too narrow to keep it beside the page: a button
 * at the start of the section tabs, "Show Content", opening it as a sheet over
 * the page (spec §3.6).
 *
 * Open only on the page it was opened on. Picking a document in the tree is
 * what the sheet was opened for, and leaving it over the document that just
 * opened would make the person close it by hand every time; a folder (`?prefix=`)
 * is the same page, so the tree stays open to go on browsing. Closed by the
 * page changing, focus goes to the page as it would after any other change of
 * page (`useRouteFocus`) rather than back to this button.
 */
export function ShellPanelToggle() {
  const { setSidebar, panelFillers, panelTitle } = useShellChrome()
  const narrow = useMediaQuery(PANEL_NARROW)
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const [openOn, setOpenOn] = useState<string | null>(null)
  // Whether the person closed it, as against the page changing under it.
  const closedByHand = useRef(false)
  // Forgotten as soon as the page moves away, rather than merely not matching:
  // Radix reports a close only when the person makes it, so a sheet the page
  // closed would otherwise remember where it was opened and pop back over that
  // page — and pull focus into itself — on the way back to it.
  if (openOn !== null && openOn !== pathname) setOpenOn(null)
  if (panelFillers === 0 || !narrow) return null

  // A route that fills the panel names it; until it has, "panel" is still true.
  const label = panelTitle ? `Show ${panelTitle}` : 'Show panel'

  return (
    <Sheet
      open={openOn === pathname}
      onOpenChange={(open) => {
        closedByHand.current = !open
        setOpenOn(open ? pathname : null)
      }}
    >
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className="mb-1.5 self-end">
          <PanelLeft aria-hidden="true" />
          {label}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="left"
        className="gap-0 bg-sidebar"
        // Nothing to describe: the title is the section, and the tree under it
        // says the rest.
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          if (closedByHand.current) return
          event.preventDefault()
          document.getElementById(CONTENT_ID)?.focus({ preventScroll: true })
        }}
      >
        <SheetTitle className={TITLE_ROW}>{panelTitle ?? 'Panel'}</SheetTitle>
        <aside aria-label="Project" className="flex min-h-0 flex-1 flex-col">
          <div ref={setSidebar} className={HOST} />
        </aside>
      </SheetContent>
    </Sheet>
  )
}
