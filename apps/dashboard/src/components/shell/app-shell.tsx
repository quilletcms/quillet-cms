import { useRef, type ReactNode } from 'react'
import { useDocumentTitle } from '@/lib/use-document-title'
import { Sidebar } from './sidebar'
import { CONTENT_ID, SkipLink } from './skip-link'
import { ShellSlotsProvider } from './slots'
import { TopBar } from './top-bar'
import { useRouteFocus } from './use-route-focus'
import { useShellSlots } from './use-shell-slots'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']
type EnvironmentView = components['schemas']['EnvironmentView']

interface AppShellProps {
  project: ProjectView
  environments: EnvironmentView[]
  /** The environment `?env=` resolved to; the shell never resolves it itself. */
  env: EnvironmentView
  children: ReactNode
}

/**
 * The frame every project page is drawn in (spec §9.2): a fixed sidebar, a top
 * bar, and the page itself in the space that is left.
 *
 * Only the content area scrolls. The tree, the environment and the document's
 * actions are always where they were a moment ago, which is what makes them
 * findable — a person switching environments mid-edit should not have to go
 * looking for the switcher first.
 *
 * The `<main>` can take focus — `tabIndex={-1}`, so it is never a tab stop —
 * because two things put it there: the skip link, and a change of route. It
 * is the one content landmark on the page; the pages drawn without the shell
 * carry a `<main>` of their own, and `RouteStatusPage` is the one for a route
 * that never got this far (spec §9.4).
 */
export function AppShell({ project, environments, env, children }: AppShellProps) {
  const content = useRef<HTMLElement>(null)
  useRouteFocus(content)

  return (
    <ShellSlotsProvider>
      <ShellDocumentTitle project={project} />
      {/* The one row is `minmax(0, 1fr)` rather than the implicit `auto`: an
          auto row grows to its content, and a Details column taller than the
          window then stretched the whole shell past it — the page scrolled,
          sidebar and all, which is exactly what `main`'s own scrolling is
          there to prevent. Capped at the window, the column is what shrinks
          and `main` is what scrolls.

          `relative` for the same reason, one level down: without it the
          nearest positioned ancestor of anything absolute inside `main` is the
          window, so it escapes `main`'s scrolling. A Radix Select's hidden
          native `<select>` far down the Details column did exactly that and
          stretched the page past the window at 1024 px. */}
      <div className="grid h-screen grid-cols-[280px_1fr] grid-rows-[minmax(0,1fr)]">
        <SkipLink />
        <Sidebar project={project} environments={environments} env={env} />
        <div className="grid min-h-0 min-w-0 grid-rows-[56px_1fr]">
          <TopBar project={project} />
          <main
            ref={content}
            id={CONTENT_ID}
            tabIndex={-1}
            className="relative overflow-auto p-6 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
          >
            {children}
          </main>
        </div>
      </div>
    </ShellSlotsProvider>
  )
}

/**
 * Names the tab after the page, from the breadcrumb the page already set.
 *
 * A component rather than a call in `AppShell` because the trail lives in the
 * context `AppShell` itself provides, and a provider cannot read its own
 * value. It renders nothing; it exists to be inside.
 *
 * The last crumb and the project, in that order: "landing/hero · Handbook".
 * A whole trail would put the part that differs between two open documents
 * last, which is the part a tab has no room for.
 */
function ShellDocumentTitle({ project }: { project: ProjectView }) {
  const { trail } = useShellSlots()
  const page = trail.at(-1)?.label
  useDocumentTitle(page ? `${page} · ${project.name}` : project.name)
  return null
}
