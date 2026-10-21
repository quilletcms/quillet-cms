import { useId } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useProjects } from '@/api/hooks/projects'
import { PageHeader } from '@/components/page-header'
import { AppFrame } from '@/components/shell/app-frame'
import { ProjectTile } from '@/components/shell/project-tile'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import { relativeTime } from '@/lib/relative-time'
import { useDocumentTitle } from '@/lib/use-document-title'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

export const Route = createFileRoute('/_app/')({
  component: ProjectsPage,
})

/**
 * The way in to everything else, and the first signed-in page outside a
 * project — there is no project yet to draw tabs for, so it sits under the
 * shared header instead (spec §5.1).
 *
 * The header row is about the application, the page header about the list
 * under it, so "Projects" never competes with the product's own name for the
 * same corner. New project is the page's one violet button.
 */
function ProjectsPage() {
  const projects = useProjects()
  const hasProjects = projects.data && projects.data.length > 0
  useDocumentTitle('Projects')

  return (
    <AppFrame className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:p-8">
      <PageHeader
        title="Projects"
        description="Each project is one site: its own documents, environments and keys."
        actions={
          // Only once there is a list to add to: an empty screen offers the
          // same action in the middle of it, and two of them is one too many.
          hasProjects ? (
            <Button asChild>
              <Link to="/projects/new">
                <Plus aria-hidden="true" />
                New project
              </Link>
            </Button>
          ) : null
        }
      />

      <ProjectList projects={projects} />
    </AppFrame>
  )
}

/** The four states of the list, given the one query the page already made. */
function ProjectList({ projects }: { projects: ReturnType<typeof useProjects> }) {
  if (projects.isPending) return <LoadingState label="Loading projects" />

  if (projects.isError) {
    return <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
  }

  if (projects.data.length === 0) {
    return (
      <EmptyState
        title="No projects yet"
        description={copy.whatAProjectIs}
        action={
          <Button asChild>
            <Link to="/projects/new">Create a project</Link>
          </Button>
        }
      />
    )
  }

  // Three across from 1024 px, two from 640 px, one on a phone (§5.1).
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {projects.data.map((project) => (
        <li key={project.id} className="min-w-0">
          <ProjectCard project={project} />
        </li>
      ))}
    </ul>
  )
}

/**
 * One project, as a card that is a link from edge to edge.
 *
 * The link is named by the project's name alone, through `aria-labelledby`:
 * a list of links is read by their names, and "Acme, acme, en-US, de-DE,
 * Created 2 hours ago" buries the one word somebody is listening for. The rest
 * is the link's description, so it is still said once the name has been.
 *
 * Slug and locales because they are what tells two projects with similar
 * names apart, and the slug is what the CLI asks for. Created, because it is
 * the one date a project has: the mockup's document count, environments and
 * "Updated" are not in what the API sends about a project (§5.1's ruling).
 */
function ProjectCard({ project }: { project: ProjectView }) {
  const id = useId()
  const name = `${id}-name`
  const slug = `${id}-slug`
  const details = `${id}-details`

  return (
    <Link
      to="/p/$project"
      params={{ project: project.slug }}
      aria-labelledby={name}
      aria-describedby={`${slug} ${details}`}
      className="flex h-full flex-col gap-4 rounded-xl border bg-card p-5 outline-none transition-colors hover:border-foreground/20 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex min-w-0 items-center gap-3">
        <ProjectTile name={project.name} className="size-10 rounded-lg text-sm" />
        <div className="min-w-0">
          <p id={name} className="truncate font-semibold">
            {project.name}
          </p>
          <p id={slug} className="truncate font-mono text-xs text-muted-foreground">
            {project.slug}
          </p>
        </div>
      </div>
      <div id={details} className="flex flex-col gap-3 border-t pt-4 text-xs">
        <p className="text-foreground">{project.locales.join(', ')}</p>
        <p className="text-muted-foreground">
          Created{' '}
          <time dateTime={project.createdAt} title={project.createdAt}>
            {relativeTime(project.createdAt)}
          </time>
        </p>
      </div>
    </Link>
  )
}
