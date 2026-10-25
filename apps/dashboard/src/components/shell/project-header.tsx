import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { QuilletMark } from '@/components/brand/logo'
import { ThemeToggle } from '@/components/theme-toggle'
import { AccountMenu } from './account-menu'
import { EnvSwitcher } from './env-switcher'
import { ProjectSwitcher } from './project-switcher'
import { QuickOpen } from './quick-open'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']
type EnvironmentView = components['schemas']['EnvironmentView']

interface ProjectHeaderProps {
  project: ProjectView
  environments: EnvironmentView[]
  /** The environment `?env=` resolved to, as the shell was given it. */
  env: EnvironmentView
}

/** The slash between two parts of the path the header reads as. */
function Divider({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={className ?? 'text-muted-foreground/60'}>
      /
    </span>
  )
}

/**
 * Context on the left, you on the right: the one row every project page
 * starts with (spec §3.1).
 *
 * The left reads as a path — Quillet / the project / the environment — because
 * that is the order the three narrow each other down, and a person who knows
 * where they are reads it at a glance. The right is about the person rather
 * than the page: the theme, and the account menu with the way out.
 *
 * Nothing here is violet. The header is context, not work, and the one
 * violet button on a page belongs to the action that moves the page's own work
 * forward (spec §4).
 *
 * The mark is the way home. Visually just the mark, named "All projects" for
 * whoever cannot see it, because that is where it goes.
 *
 * Below 640 px quick open leaves the header for the top of the account menu,
 * and the project's name is what gives way, the environment's past a cap of
 * its own (spec §3.6).
 * The environment switcher stays: it used to move into the menu too, and
 * nobody on a phone found it there — which environment is being looked at is
 * the one thing about the page a person must not have to go looking for, and
 * a switch that reads as part of the path is found where the path is. Quick
 * open's dialog is one, opened from either place, so whether it is open lives
 * here, above both. The theme toggle stays (the same section's ruling):
 * nothing else offers the theme, so hiding it would take the choice away from
 * a phone rather than move it.
 */
export function ProjectHeader({ project, environments, env }: ProjectHeaderProps) {
  const [searching, setSearching] = useState(false)

  return (
    <header className="flex h-14 min-w-0 shrink-0 items-center gap-2 border-b bg-background px-4 sm:gap-3">
      <Link
        to="/"
        className="flex shrink-0 items-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <QuilletMark id="header-mark" className="size-6.5" />
        <span className="sr-only">All projects</span>
      </Link>
      <Divider />
      <ProjectSwitcher project={project} />
      <Divider />
      {/* `shrink-0`: the environment keeps its name up to the switcher's own
          cap, and the project switcher — `shrink`, `min-w-0` — is what gives
          way on a phone, its tile still saying which project (§3.6). */}
      <div className="shrink-0">
        <EnvSwitcher environments={environments} env={env} />
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <QuickOpen project={project} env={env} open={searching} onOpenChange={setSearching} />
        <ThemeToggle />
        <AccountMenu onSearch={() => setSearching(true)} />
      </div>
    </header>
  )
}
