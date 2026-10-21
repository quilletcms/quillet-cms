import { useRef, type ReactNode } from 'react'
import { useDocumentTitle } from '@/lib/use-document-title'
import { ProjectHeader } from './project-header'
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
 * The frame every project page is drawn in: one header across the top for
 * the project, the environment and the person (spec §3.1), and under it a
 * sidebar, a top bar and the page itself in the space that is left.
 *
 * Only the content area scrolls. The header, the tree and the document's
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
      {/* Both rows that can grow are `minmax(0, 1fr)` rather than the implicit
          `auto`: an auto row grows to its content, and a Details column taller
          than the window then stretched the whole shell past it — the page
          scrolled, sidebar and all, which is exactly what `main`'s own
          scrolling is there to prevent. Capped at the window, the column is
          what shrinks and `main` is what scrolls. The one column is capped
          the same way, so the header is the window's width whatever the body
          under it needs, and its project name is what gives way on a phone. */}
      <div className="grid h-screen grid-cols-[minmax(0,1fr)] grid-rows-[56px_minmax(0,1fr)]">
        <SkipLink />
        <ProjectHeader project={project} environments={environments} env={env} />
        <div className="grid min-h-0 grid-cols-[280px_1fr] grid-rows-[minmax(0,1fr)]">
          <Sidebar project={project} env={env} />
          <div className="grid min-h-0 min-w-0 grid-rows-[56px_1fr]">
            <TopBar project={project} />
            <main
              ref={content}
              id={CONTENT_ID}
              tabIndex={-1}
              className="overflow-auto p-6 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
            >
              {children}
            </main>
          </div>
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
