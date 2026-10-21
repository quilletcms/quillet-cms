import { ProjectNav } from './project-nav'
import { useShellChrome } from './use-shell-slots'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']
type EnvironmentView = components['schemas']['EnvironmentView']

interface SidebarProps {
  project: ProjectView
  env: EnvironmentView
}

/**
 * The project's sections and, under them, whatever the open section navigates
 * by — the tree of its documents, today.
 *
 * The project, the environment and the session moved to the header (spec
 * §3.1); what is left is the part a person moves through rather than the part
 * that says where they are.
 *
 * The tree is not rendered here — the route that knows which documents to show
 * mounts it into the slot. That keeps the shell ignorant of content, and the
 * slot the only part of the sidebar that scrolls, so the sections stay put
 * however deep the tree gets.
 */
export function Sidebar({ project, env }: SidebarProps) {
  const { setSidebar } = useShellChrome()

  return (
    <aside aria-label="Project" className="flex min-h-0 flex-col overflow-hidden border-r">
      <div className="border-b p-2">
        <ProjectNav slug={project.slug} env={env} />
      </div>

      <div ref={setSidebar} className="min-h-0 flex-1 overflow-y-auto p-2" />
    </aside>
  )
}
