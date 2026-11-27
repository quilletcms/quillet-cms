import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useLakes, useTakenLakeNames } from '@/api/hooks/lakes'
import { LakesTable } from '@/components/lakes/lakes-table'
import { NewLakeButton } from '@/components/lakes/new-lake-dialog'
import { PageHeader } from '@/components/page-header'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { copy } from '@/lib/copy'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/lakes/')({
  component: LakesPage,
})

/**
 * Every data lake this environment holds (data lakes spec §8.1).
 *
 * Its own screen rather than a folder in the tree, for the reason Components
 * is: a lake is a document underneath, but what is asked here is about the set
 * of them — what each is called and where it stands — and the tree leaves
 * `_lakes/` out.
 *
 * The four states in the order Components has them. Empty says what a lake is
 * *for*, because a project with none is the ordinary state of one that has not
 * needed one yet.
 *
 * No panel: there is nothing to navigate by but the table, so the page takes
 * the width and caps it, as every narrow-content page does.
 */
function LakesPage() {
  const { project, env } = shell.useLoaderData()
  const { env: urlEnv } = shell.useSearch()
  const lakes = useLakes(project.slug, env.key)
  const { taken, ready } = useTakenLakeNames(project.slug, env.key)
  useBreadcrumb([{ label: copy.lakes.title }])

  const newLake = (
    <NewLakeButton
      project={project}
      env={env.key}
      urlEnv={urlEnv}
      taken={taken}
      ready={ready}
      refresh={lakes.refetch}
    />
  )

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageHeader
        title={copy.lakes.title}
        description={copy.lakes.listDescription}
        // Only over a table: an empty list offers New from its empty state,
        // and a failed one is the Try again's to answer.
        actions={ready && lakes.items.length > 0 ? newLake : undefined}
      />

      {lakes.isPending ? (
        <LoadingState label={copy.lakes.loadingList} />
      ) : lakes.isError ? (
        <ErrorState error={lakes.error} onRetry={lakes.refetch} />
      ) : lakes.items.length === 0 ? (
        <EmptyState
          title={copy.lakes.emptyTitle}
          description={copy.lakes.emptyDescription}
          action={newLake}
        />
      ) : (
        <LakesTable slug={project.slug} urlEnv={urlEnv} items={lakes.items} />
      )}
    </div>
  )
}
