import { useState } from 'react'
import { createFileRoute, getRouteApi, Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useSchemas } from '@/api/hooks/schemas'
import { ComponentsTable } from '@/components/components/components-table'
import { DownloadTypesButton } from '@/components/components/download-types-button'
import { InstancesSheet } from '@/components/components/instances-sheet'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { Button } from '@/components/ui/button'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/components/')({
  component: ComponentsPage,
})

/**
 * Every reusable shape this environment's content can take (§6.1).
 *
 * Its own screen rather than a folder in the tree, even though a component *is*
 * a document underneath: the questions asked here are about the set of them —
 * which are published, what embeds what, how much content is already in each —
 * and none of those can be answered one document at a time.
 *
 * The four states of §9.2 in order. Empty is the interesting one: a project
 * with no components is the ordinary state of a new one, so it says what a
 * component is *for* rather than drawing an empty table with a heading row and
 * nothing under it.
 */
function ComponentsPage() {
  const { project, env } = shell.useLoaderData()
  const { env: urlEnv } = shell.useSearch()
  const schemas = useSchemas(project.slug, env.key)
  // A failed download is about the page rather than about any field (§9.2).
  const [failure, setFailure] = useState<string | null>(null)
  // Which component's instances are open; one sheet for the whole table, so
  // the request is made once per opening rather than once per row on render.
  const [instances, setInstances] = useState<{ name: string; label: string } | null>(null)

  useBreadcrumb([{ label: 'Components' }])

  const items = schemas.data?.items ?? []

  /**
   * The one door to a new component (§3.1), and a link rather than a dialog.
   *
   * The builder route *is* what the spec names, and it is strictly the better
   * door: somebody builds the whole shape and then decides, which a modal
   * asking only for a name cannot offer. It used to have no handle — nothing in
   * the dashboard navigated to it — so the dialog stood in for it; the dialog
   * is gone and this is the handle.
   */
  const newComponent = (
    <Button asChild size="sm">
      <Link
        to="/p/$project/components/new"
        params={{ project: project.slug }}
        search={{ env: urlEnv }}
      >
        <Plus aria-hidden="true" />
        New component
      </Link>
    </Button>
  )

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold">Components</h1>
          <p className="max-w-prose text-sm text-muted-foreground">
            Reusable shapes of content in {env.name}. An instance is a document made from one; a
            page embeds them, or holds one by reference.
          </p>
        </div>
        {schemas.isSuccess && items.length > 0 ? (
          <div className="flex items-center gap-2">
            <DownloadTypesButton slug={project.slug} env={env.key} onFailure={setFailure} />
            {newComponent}
          </div>
        ) : null}
      </div>

      {failure ? <Banner tone="error">{failure}</Banner> : null}

      {schemas.isPending ? (
        <LoadingState label="Loading components" />
      ) : schemas.isError ? (
        <ErrorState error={schemas.error} onRetry={() => void schemas.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No components yet"
          description="A component is a reusable shape of content — a hero, a call to action, a page made of sections. Build one with a form and use it anywhere."
          action={newComponent}
        />
      ) : (
        <ComponentsTable
          project={project}
          env={env.key}
          urlEnv={urlEnv}
          items={items}
          onOpenInstances={setInstances}
          onFailure={setFailure}
        />
      )}

      {instances === null ? null : (
        <InstancesSheet
          slug={project.slug}
          env={env.key}
          urlEnv={urlEnv}
          name={instances.name}
          label={instances.label}
          open
          onOpenChange={(open) => {
            if (!open) setInstances(null)
          }}
        />
      )}
    </div>
  )
}
