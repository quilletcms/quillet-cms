import type { ReactNode } from 'react'
import { Sidebar } from './sidebar'
import { ShellSlotsProvider } from './slots'
import { TopBar } from './top-bar'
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
 */
export function AppShell({ project, environments, env, children }: AppShellProps) {
  return (
    <ShellSlotsProvider>
      <div className="grid h-screen grid-cols-[280px_1fr]">
        <Sidebar project={project} environments={environments} env={env} />
        <div className="grid min-w-0 grid-rows-[56px_1fr]">
          <TopBar project={project} />
          <main className="overflow-auto p-6">{children}</main>
        </div>
      </div>
    </ShellSlotsProvider>
  )
}
