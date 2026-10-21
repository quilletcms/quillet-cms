import { useRef, type ReactNode } from 'react'
import { cn } from 'cn'
import { useDocumentTitle } from '@/lib/use-document-title'
import { PageBar } from './page-bar'
import { ProjectHeader } from './project-header'
import { SectionTabs } from './section-tabs'
import { ShellPanel, ShellPanelToggle } from './shell-panel'
import { CONTENT_ID, SkipLink } from './skip-link'
import { ShellSlotsProvider } from './slots'
import { useRouteFocus } from './use-route-focus'
import { useShellChrome, useShellSlots } from './use-shell-slots'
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
 * the project, the environment and the person (spec §3.1), the project's
 * sections as tabs under it (§3.2), and under those the page, with a panel
 * beside it only where the section has something to navigate by (§3.3).
 *
 * Only the content area scrolls. The header, the tabs, the tree and the
 * document's actions are always where they were a moment ago, which is what
 * makes them findable — a person switching environments mid-edit should not
 * have to go looking for the switcher first.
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
      {/* The row that can grow is `minmax(0, 1fr)` rather than the implicit
          `auto`: an auto row grows to its content, and a Details column taller
          than the window then stretched the whole shell past it — the page
          scrolled, panel and all, which is exactly what `main`'s own
          scrolling is there to prevent. Capped at the window, the row is what
          shrinks and `main` is what scrolls. The one column is capped the
          same way, so the header and the tabs are the window's width whatever
          the page under them needs.

          `main` is `relative` for the same reason, one level down: without it
          the nearest positioned ancestor of anything absolute inside `main` is
          the window, so it escapes `main`'s scrolling. A Radix Select's hidden
          native `<select>` far down the Details column did exactly that and
          stretched the page past the window at 1024 px. */}
      <div className="grid h-screen grid-cols-[minmax(0,1fr)] grid-rows-[56px_44px_minmax(0,1fr)]">
        <SkipLink />
        <ProjectHeader project={project} environments={environments} env={env} />
        <SectionTabs slug={project.slug} env={env} start={<ShellPanelToggle />} />
        <div className="flex min-h-0 min-w-0">
          <ShellPanel />
          <main
            ref={content}
            id={CONTENT_ID}
            tabIndex={-1}
            className="relative flex min-w-0 flex-1 flex-col overflow-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
          >
            <PageBar project={project} />
            <PageArea>{children}</PageArea>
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

/**
 * The page under the page bar, padded as every page is.
 *
 * Two kinds of page, told apart by the bar. The pages that draw one — the
 * editor, the builder, version mode — are workspaces that fit the window and
 * scroll inside themselves (`h-full`), so their area is capped at what the bar
 * leaves (`min-h-0`); without the cap, a long document would stretch it and
 * the editor's own panes would never scroll. Every other page is a document
 * that grows and lets `main` scroll it, and keeps its bottom padding at the
 * end of a long one, which a capped area would leave behind under the
 * overflow.
 */
function PageArea({ children }: { children: ReactNode }) {
  const { actionFillers } = useShellChrome()
  return <div className={cn('flex-1 p-6', actionFillers > 0 && 'min-h-0')}>{children}</div>
}
