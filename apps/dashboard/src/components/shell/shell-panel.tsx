import { useRef, useState, type ReactNode, type Ref } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { cn } from 'cn'
import { PanelLeft, PanelLeftClose } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useMediaQuery } from '@/lib/use-media-query'
import { useStoredOpen } from '@/lib/use-stored-choice'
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

/**
 * Where "the panel is closed" is remembered. One key for the whole dashboard
 * rather than one per project or section: it is a choice about how much of the
 * window the person wants for the page, and that does not change with what is
 * in the panel.
 */
const PANEL_KEY = 'quillet.panel.left'

/**
 * Set by whichever of the two buttons was just pressed, and spent by the other
 * as it mounts. Hiding the panel unmounts the button that hid it, and showing
 * it unmounts the one that showed it, so without this every press would drop
 * the keyboard on `<body>` — the next Tab would start from the top of the page.
 */
let handFocusOn = false

function takeFocus(button: HTMLButtonElement | null): void {
  if (button === null || !handFocusOn) return
  handFocusOn = false
  button.focus()
}

/** The part of the panel that scrolls, and the host the slot portals into. */
const HOST = 'min-h-0 flex-1 overflow-y-auto px-3 pb-3'

interface PanelProps {
  /** The landmark's name: whose panel this is. */
  label: string
  /** The name over it, which is the section's. */
  title?: string
  /** The scrolling host, for a panel whose contents arrive through a portal. */
  hostRef?: Ref<HTMLDivElement>
  /** Closes the panel; with it the title row carries the button that does. */
  onHide?: () => void
  children?: ReactNode
}

/**
 * A panel beside the page: a title row, and under it the part that scrolls
 * (spec §3.3). The project shell draws one for whatever the open section
 * navigates by, and the Account page one for its sections; this is the shape
 * they share, so the two read as the same thing.
 */
export function Panel({ label, title, hostRef, onHide, children }: PanelProps) {
  return (
    <aside
      aria-label={label}
      className="flex min-h-0 w-64 shrink-0 flex-col border-r bg-sidebar/60"
    >
      {onHide ? (
        <div className={cn(TITLE_ROW, 'justify-between gap-2 pr-2')}>
          {/* Still a paragraph of its own: the button beside it is named for
              what it does, so the title reads as the title alone. */}
          <p>{title}</p>
          <Button
            ref={takeFocus}
            variant="ghost"
            size="icon-sm"
            aria-label={title ? `Hide ${title}` : 'Hide panel'}
            onClick={() => {
              handFocusOn = true
              onHide()
            }}
          >
            <PanelLeftClose aria-hidden="true" />
          </Button>
        </div>
      ) : title ? (
        <p className={TITLE_ROW}>{title}</p>
      ) : null}
      <div ref={hostRef} className={HOST}>
        {children}
      </div>
    </aside>
  )
}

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
  const [open, setOpen] = useStoredOpen(PANEL_KEY)
  if (panelFillers === 0 || narrow || !open) return null

  return (
    <Panel label="Project" title={panelTitle} hostRef={setSidebar} onHide={() => setOpen(false)} />
  )
}

interface PanelSheetProps extends PanelProps {
  /** The name over the sheet; never empty, since a dialog has to be called something. */
  title: string
  /** What the button that opens it says. */
  trigger: string
  /** Where the button sits in the row it is drawn in. */
  triggerClassName?: string
  /**
   * The button as its icon alone on a phone, still named by `trigger`: in the
   * section tabs' row its words are a third of the window.
   */
  compactTrigger?: boolean
}

/**
 * The same panel in a window too narrow to keep it beside the page: a button
 * opening it as a sheet over the page (spec §3.6).
 *
 * Open only on the page it was opened on. Picking a document in the tree, or
 * a section in a list, is what the sheet was opened for, and leaving it over
 * the page that just opened would make the person close it by hand every
 * time; a folder (`?prefix=`) is the same page, so the tree stays open to go
 * on browsing. Closed by the page changing, focus goes to the page as it would
 * after any other change of page (`useRouteFocus`) rather than back to this
 * button.
 */
export function PanelSheet({
  label,
  title,
  trigger,
  triggerClassName,
  compactTrigger = false,
  hostRef,
  children,
}: PanelSheetProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const [openOn, setOpenOn] = useState<string | null>(null)
  // Whether the person closed it, as against the page changing under it.
  const closedByHand = useRef(false)
  // Forgotten as soon as the page moves away, rather than merely not matching:
  // Radix reports a close only when the person makes it, so a sheet the page
  // closed would otherwise remember where it was opened and pop back over that
  // page — and pull focus into itself — on the way back to it.
  if (openOn !== null && openOn !== pathname) setOpenOn(null)

  return (
    <Sheet
      open={openOn === pathname}
      onOpenChange={(open) => {
        closedByHand.current = !open
        setOpenOn(open ? pathname : null)
      }}
    >
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className={cn('mb-1.5', triggerClassName)}>
          <PanelLeft aria-hidden="true" />
          <span className={compactTrigger ? 'max-sm:sr-only' : undefined}>{trigger}</span>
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
        <SheetTitle className={TITLE_ROW}>{title}</SheetTitle>
        <aside aria-label={label} className="flex min-h-0 flex-1 flex-col">
          <div ref={hostRef} className={HOST}>
            {children}
          </div>
        </aside>
      </SheetContent>
    </Sheet>
  )
}

/**
 * The project shell's panel in a narrow window: "Show Content" at the start of
 * the section tabs, opening the same landmark as a sheet (spec §3.6).
 */
export function ShellPanelToggle() {
  const { setSidebar, panelFillers, panelTitle } = useShellChrome()
  const narrow = useMediaQuery(PANEL_NARROW)
  const [docked, setDocked] = useStoredOpen(PANEL_KEY)
  if (panelFillers === 0) return null

  // A route that fills the panel names it; until it has, "panel" is still true.
  const trigger = panelTitle ? `Show ${panelTitle}` : 'Show panel'

  // A window wide enough to keep the panel beside the page: the same button in
  // the same place, but it puts the panel back where it was rather than
  // opening it over the page — and it is only there while the panel is not.
  if (!narrow) {
    if (docked) return null
    return (
      <Button
        ref={takeFocus}
        variant="ghost"
        size="sm"
        className="mb-1.5 self-end"
        onClick={() => {
          handFocusOn = true
          setDocked(true)
        }}
      >
        <PanelLeft aria-hidden="true" />
        {trigger}
      </Button>
    )
  }

  return (
    <PanelSheet
      label="Project"
      title={panelTitle ?? 'Panel'}
      trigger={trigger}
      triggerClassName="self-end"
      compactTrigger
      hostRef={setSidebar}
    />
  )
}
