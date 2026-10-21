import { useState } from 'react'
import { createFileRoute, getRouteApi, Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useSchemas } from '@/api/hooks/schemas'
import { ComponentsTable } from '@/components/components/components-table'
import { DownloadTypesButton } from '@/components/components/download-types-button'
import { PageHeader } from '@/components/page-header'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
 * which are published, what each is made of, how much content already uses
 * each — and none of those can be answered one document at a time.
 *
 * The four states of §9.2 in order. Empty is the interesting one: a project
 * with no components is the ordinary state of a new one, so it says what a
 * component is *for* rather than drawing an empty table with a heading row and
 * nothing under it.
 *
 * No panel (spec §5.5): there is nothing to navigate by but the table, so the
 * page takes the width and caps it, as every narrow-content page does.
 */
function ComponentsPage() {
  const { project, env } = shell.useLoaderData()
  const { env: urlEnv } = shell.useSearch()
  const schemas = useSchemas(project.slug, env.key)
  // A failed download is about the page rather than about any field (§9.2).
  const [failure, setFailure] = useState<string | null>(null)
  useBreadcrumb([{ label: 'Components' }])

  const items = schemas.data?.items ?? []

  /**
   * The one door to a new component (§3.1), and a menu of links rather than a
   * dialog.
   *
   * The builder route *is* what the spec names, and it is strictly the better
   * door: somebody builds the whole shape and then decides, which a modal
   * asking only for a name cannot offer. Component and Page open the same
   * route — Page carries `?kind=page`, which is the seed that starts the
   * builder with the SEO group already there rather than a plain empty draft.
   */
  const newComponent = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* The page's one primary (spec §5.5): Download types beside it is
            outline, and New is last, where the eye ends the row. */}
        <Button>
          <Plus aria-hidden="true" />
          New
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link
            to="/p/$project/components/new"
            params={{ project: project.slug }}
            search={{ env: urlEnv }}
          >
            Component
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link
            to="/p/$project/components/new"
            params={{ project: project.slug }}
            search={{ env: urlEnv, kind: 'page' }}
          >
            Page
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageHeader
        title="Components"
        description="Reusable shapes of content. An instance is a document made from one; a page component makes pages."
        // Only over a table: an empty library offers New from its empty state,
        // and a failed one has nothing to download the types of.
        actions={
          schemas.isSuccess && items.length > 0 ? (
            <>
              <DownloadTypesButton slug={project.slug} env={env.key} onFailure={setFailure} />
              {newComponent}
            </>
          ) : undefined
        }
      />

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
          onFailure={setFailure}
        />
      )}
    </div>
  )
}
