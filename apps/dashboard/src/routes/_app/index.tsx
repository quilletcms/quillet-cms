import { createFileRoute, Link } from '@tanstack/react-router'
import { useMe } from '@/api/hooks/auth'
import { useProjects } from '@/api/hooks/projects'
import { SignOutButton } from '@/components/sign-out-button'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'

export const Route = createFileRoute('/_app/')({
  component: ProjectsPage,
})

/**
 * The way in to everything else, and the one signed-in page outside the project
 * shell — there is no project yet to draw a sidebar for, so the session lives
 * in this page's own header instead.
 */
function ProjectsPage() {
  const projects = useProjects()
  const me = useMe()
  const hasProjects = projects.data && projects.data.length > 0

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-heading text-2xl font-semibold">Projects</h1>
        <div className="flex items-center gap-3">
          <span className="truncate text-sm text-muted-foreground">{me.data?.email}</span>
          <SignOutButton />
        </div>
      </header>

      {/* Only once there is a list to add to: an empty screen offers the same
          action in the middle of it, and two of them is one too many. */}
      {hasProjects ? (
        <div className="flex justify-end">
          <Button asChild>
            <Link to="/projects/new">New project</Link>
          </Button>
        </div>
      ) : null}

      <ProjectList projects={projects} />
    </main>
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

  return (
    <ul className="flex flex-col gap-2">
      {projects.data.map((project) => (
        <li key={project.id}>
          <Link
            to="/p/$project"
            params={{ project: project.slug }}
            className="flex flex-col gap-0.5 rounded-xl border p-4 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span className="font-medium">{project.name}</span>
            {/* Slug and locales, because they are what tells two projects with
                similar names apart — and the slug is what the CLI asks for. */}
            <span className="text-sm text-muted-foreground">
              {project.slug} · {project.locales.join(', ')}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
