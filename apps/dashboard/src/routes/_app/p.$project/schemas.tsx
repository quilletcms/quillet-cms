import { useState } from 'react'
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useSchemas } from '@/api/hooks/schemas'
import { DownloadTypesButton } from '@/components/schemas/download-types-button'
import { NewSchemaDialog } from '@/components/schemas/new-schema-dialog'
import { SchemasTable } from '@/components/schemas/schemas-table'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'

const shell = getRouteApi('/_app/p/$project')

export const Route = createFileRoute('/_app/p/$project/schemas')({
  component: SchemasPage,
})

/**
 * The shapes this environment's content is allowed to take (spec §6).
 *
 * Its own screen rather than a folder in the tree, even though that is exactly
 * what it is underneath: the questions asked here are about the set of them —
 * which are live, what depends on them, are they all still satisfied — and none
 * of those can be answered one document at a time.
 *
 * The four states of §9.2 in order. Empty is the interesting one: an
 * environment with no schemas is the ordinary state of a new project, so it
 * says what a schema is for and offers the one action that ends it, rather than
 * drawing an empty table with a heading row and nothing under it.
 */
function SchemasPage() {
  const { project, env } = shell.useLoaderData()
  const { env: urlEnv } = Route.useSearch()
  const schemas = useSchemas(project.slug, env.key)
  // A failed download: the request is about the page rather than about any
  // field, so it belongs in a banner at the top of it (spec §9.2).
  const [failure, setFailure] = useState<string | null>(null)

  useBreadcrumb([{ label: 'Schemas' }])

  const items = schemas.data?.items ?? []

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold">Schemas</h1>
          <p className="text-sm text-muted-foreground">
            What a document&rsquo;s content may contain, in {env.name}. Each one is the document{' '}
            <code>_schemas/&lt;name&gt;</code>.
          </p>
        </div>
        {schemas.isSuccess && items.length > 0 ? (
          <div className="flex items-center gap-2">
            <DownloadTypesButton slug={project.slug} env={env.key} onFailure={setFailure} />
            <NewSchemaDialog
              project={project}
              env={env.key}
              urlEnv={urlEnv}
              names={items.map((item) => item.name)}
            />
          </div>
        ) : null}
      </div>

      {failure ? <Banner tone="error">{failure}</Banner> : null}

      {schemas.isPending ? (
        <LoadingState label="Loading schemas" />
      ) : schemas.isError ? (
        <ErrorState error={schemas.error} onRetry={() => void schemas.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No schemas yet"
          description="A schema says what a document's content may contain, so the dashboard can check it as somebody types and your site can be typed against it."
          action={<NewSchemaDialog project={project} env={env.key} urlEnv={urlEnv} names={[]} />}
        />
      ) : (
        <SchemasTable slug={project.slug} env={env.key} urlEnv={urlEnv} items={items} />
      )}
    </div>
  )
}
