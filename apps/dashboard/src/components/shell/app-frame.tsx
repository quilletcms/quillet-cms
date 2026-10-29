import { useRef, type ReactNode } from 'react'
import { cn } from 'cn'
import { AppHeader } from './app-header'
import { CONTENT_ID, SkipLink } from './skip-link'
import { useRouteFocus } from './use-route-focus'

interface AppFrameProps {
  /** The trail after the word, for a page under the list (`AppHeader`). */
  crumbs?: ReactNode
  /** A panel beside the page, for a page with sections to navigate by (`Panel`). */
  panel?: ReactNode
  /** The page's own width and padding, on the `<main>`. */
  className?: string
  children: ReactNode
}

/**
 * The frame every signed-in page outside a project is drawn in: the skip
 * link, the shared header, and the page as the one `<main>` (spec §5.1, §5.8).
 *
 * What `AppShell` gives a project page, minus the project: the header is a
 * landmark of its own above the content rather than a row inside it, and the
 * skip link and `main#content` work as they do there, so a keyboard user
 * finds the same way past the header on every signed-in page. The `<main>`
 * takes focus from the skip link and on arriving from another page
 * (`useRouteFocus`'s `onArrival`); never by Tab, hence `tabIndex={-1}`.
 *
 * A `panel` sits beside the page as the shell's does beside a project's,
 * before `main` so the skip link jumps past it too. The page scrolls the
 * ordinary way, panel and all: nothing here is a workspace that has to keep
 * its edges on screen.
 */
export function AppFrame({ crumbs, panel, className, children }: AppFrameProps) {
  const content = useRef<HTMLElement>(null)
  useRouteFocus(content, { onArrival: true })

  return (
    <div className="flex min-h-screen min-w-0 flex-col">
      <SkipLink />
      <AppHeader crumbs={crumbs} />
      <div className="flex min-w-0 flex-1">
        {panel}
        <main
          ref={content}
          id={CONTENT_ID}
          tabIndex={-1}
          className={cn(
            'w-full min-w-0 flex-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset',
            className,
          )}
        >
          {children}
        </main>
      </div>
    </div>
  )
}
