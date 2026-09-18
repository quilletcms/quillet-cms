import { Link } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { useMe } from '@/api/hooks/auth'
import { AccountLink } from '@/components/account-link'
import { QuilletLogo } from '@/components/brand/logo'
import { SignOutButton } from '@/components/sign-out-button'
import { ThemeToggle } from '@/components/theme-toggle'
import { EnvSwitcher } from './env-switcher'
import { ProjectNav } from './project-nav'
import { useShellChrome } from './use-shell-slots'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']
type EnvironmentView = components['schemas']['EnvironmentView']

interface SidebarProps {
  project: ProjectView
  environments: EnvironmentView[]
  env: EnvironmentView
}

/**
 * What is being edited, and by whom: the project, the environment it is being
 * read in, the tree of its documents, and the session at the foot of it.
 *
 * The tree is not rendered here — the route that knows which documents to show
 * mounts it into the slot in the middle. That keeps the shell ignorant of
 * content, and the middle band the only part of the sidebar that scrolls, so
 * the project and the way out stay put however deep the tree gets.
 *
 * The logo is at the top because that is the first place anybody looks to know
 * which application they are in, and it is a link because that is what a logo
 * in the corner of an application has meant for twenty years. It leads to the
 * same page "All projects" does, which is why the two are not the same link:
 * the logo says what this is, the line below says where it goes, and a person
 * who reads neither still gets home by clicking the one they tried.
 */
export function Sidebar({ project, environments, env }: SidebarProps) {
  const { setSidebar } = useShellChrome()
  const me = useMe()

  return (
    <aside aria-label="Project" className="flex min-h-0 flex-col overflow-hidden border-r">
      <div className="flex flex-col gap-3 border-b p-4">
        <Link
          to="/"
          className="w-fit rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <QuilletLogo />
        </Link>
        <Link
          to="/"
          className="flex w-fit items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ChevronLeft aria-hidden="true" className="size-3.5" />
          All projects
        </Link>
        <div className="min-w-0">
          <p className="truncate font-medium">{project.name}</p>
          <p className="truncate text-xs text-muted-foreground">{project.slug}</p>
        </div>
        <EnvSwitcher environments={environments} env={env} />
      </div>

      <div className="border-b p-2">
        <ProjectNav slug={project.slug} env={env} />
      </div>

      <div ref={setSidebar} className="min-h-0 flex-1 overflow-y-auto p-2" />

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t p-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">{me.data?.name}</p>
          <p className="truncate text-xs text-muted-foreground">{me.data?.email}</p>
        </div>
        <AccountLink />
        <ThemeToggle />
        <SignOutButton />
      </div>
    </aside>
  )
}
