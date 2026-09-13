import { createFileRoute, getRouteApi, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { useDocument } from '@/api/hooks/documents'
import { ComponentBuilder } from '@/components/builder/component-builder'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { VersionMode } from '@/components/versions/version-mode'
import { SCHEMAS_SEGMENT } from '@/lib/key'

const shell = getRouteApi('/_app/p/$project')

/**
 * `versions` opens the history sheet (§6.7), and `version` puts a past one on
 * screen — the same pair the document editor carries, because this screen is
 * the same document under a different pair of views.
 *
 * Search parameters rather than component state, because the library's Versions
 * action is a *link*: a menu item that had to mount this screen and then reach
 * into it would be a click that navigates and a second that opens.
 */
const search = z.object({
  versions: z.boolean().optional(),
  version: z.number().int().optional(),
})

export const Route = createFileRoute('/_app/p/$project/components/$name')({
  validateSearch: search,
  component: BuilderPage,
})

/**
 * One component, open in the builder (§3.1).
 *
 * Fetched through the same `documentQuery` every other reader uses, so the
 * builder and the ordinary editor opened on the same key are one cache entry.
 */
function BuilderPage() {
  const { project, env } = shell.useLoaderData()
  const { env: urlEnv } = shell.useSearch()
  const { name } = Route.useParams()
  const { versions, version } = Route.useSearch()
  const navigate = useNavigate()
  const key = `${SCHEMAS_SEGMENT}/${name}`
  const doc = useDocument(project.slug, env.key, key, project.defaultLocale)

  useBreadcrumb([
    {
      label: 'Components',
      link: {
        to: '/p/$project/components',
        params: { project: project.slug },
        search: { env: urlEnv },
      },
    },
    { label: name },
  ])

  if (doc.isPending) return <LoadingState label="Loading the component" />
  if (doc.isError) {
    return <ErrorState error={doc.error} onRetry={() => void doc.refetch()} />
  }

  // The past, instead of the present: there is no draft while a version is on
  // screen, so the builder — and with it the save and the unsaved-changes
  // guard — is not mounted at all rather than mounted and suppressed.
  if (version !== undefined) {
    return (
      <VersionMode
        slug={project.slug}
        env={env.key}
        doc={doc.data}
        version={version}
        refetch={doc.refetch}
      />
    )
  }

  return (
    <ComponentBuilder
      // Keyed by what is being edited: another component is a different draft,
      // not this one with a new body in it.
      key={key}
      project={project}
      env={env}
      urlEnv={urlEnv}
      name={name}
      doc={doc.data}
      versionsOpen={versions === true}
      onVersionsChange={(open) =>
        void navigate({
          to: '.',
          search: (previous) => ({ ...previous, versions: open ? true : undefined }),
          replace: true,
        })
      }
    />
  )
}
