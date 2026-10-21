import { Link, useNavigate } from '@tanstack/react-router'
import { ChevronsUpDown, LayoutGrid, Plus } from 'lucide-react'
import { useProjects } from '@/api/hooks/projects'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ProjectTile } from './project-tile'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/**
 * Which project this is, and the way to any other (spec §3.1).
 *
 * The trigger is the project's name with its initials tile, so it reads as the
 * header's "where am I" first and as a control second — its accessible name is
 * the project's name, and Radix adds that it opens a menu.
 *
 * The open project is a checked radio rather than a highlighted link: there is
 * nowhere to go by choosing it, and "checked" is what a screen reader already
 * knows how to say, and choosing it again does nothing. Another project opens
 * at its content with no `?env=`: its
 * environments are its own, a key from this one could name nothing there, and
 * a bare address lands on that project's default.
 *
 * Until the list arrives — or if it never does — the menu holds the open
 * project alone, which the shell's loader already has. A switcher that showed
 * a spinner or an error over the project's own name would be louder about a
 * secondary list than about the page it sits on; "All projects" is still there,
 * and that page says what went wrong in full.
 */
export function ProjectSwitcher({ project }: { project: ProjectView }) {
  const navigate = useNavigate()
  const projects = useProjects()
  const list = projects.data ?? [project]

  return (
    // Not modal, the trade every menu in this dashboard makes: a modal one
    // puts `aria-hidden` over the whole page behind it, focusable controls
    // and all, which axe reports as `aria-hidden-focus`.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        {/* `shrink` over the Button's own `shrink-0`, or `min-w-0` means
            nothing: the trigger would hold a long name at full width and push
            the header past a phone's edge instead of truncating it (§3.6). */}
        <Button variant="ghost" className="min-w-0 max-w-72 shrink gap-2 px-2">
          <ProjectTile name={project.name} className="size-5 rounded text-[10px]" />
          <span className="truncate">{project.name}</span>
          <ChevronsUpDown aria-hidden="true" className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuRadioGroup
          aria-label="Projects"
          value={project.slug}
          onValueChange={(slug) => {
            // Radix reports choosing the checked item as a change too; going
            // "to" the open project would drop `?env=` and the page under it.
            if (slug !== project.slug) {
              void navigate({ to: '/p/$project/content', params: { project: slug } })
            }
          }}
        >
          {list.map((candidate) => (
            <DropdownMenuRadioItem key={candidate.id} value={candidate.slug}>
              <span className="truncate">{candidate.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/">
            <LayoutGrid aria-hidden="true" />
            All projects
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/projects/new">
            <Plus aria-hidden="true" />
            New project
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
