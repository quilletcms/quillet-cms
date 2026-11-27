import { createFileRoute, getRouteApi, Link } from '@tanstack/react-router'
import { z } from 'zod'
import { isApiError } from '@/api/errors'
import { useDocument } from '@/api/hooks/documents'
import { LakePage } from '@/components/lakes/lake-page'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { VersionMode } from '@/components/versions/version-mode'
import { copy } from '@/lib/copy'
import { lakeKeyOf } from '@/lib/key'

const shell = getRouteApi('/_app/p/$project')

/**
 * `locale` is the Value column's, and `version` puts a past version on screen
 * — the pair the component builder carries, less its sheet.
 *
 * `locale` takes anything and keeps only a non-empty string, for the reason
 * `content.tsx` gives for `prefix`: the router's search parser decodes
 * `?locale=123` to a number before this runs, and refusing it would be the
 * error page. Whether the project *has* the locale is the page's question —
 * one it does not have is read as the default.
 */
const search = z.object({
  locale: z
    .custom<string | undefined>()
    .optional()
    .transform((value) => (typeof value === 'string' && value !== '' ? value : undefined)),
  version: z.number().int().optional(),
})

export const Route = createFileRoute('/_app/p/$project/lakes/$name')({
  validateSearch: search,
  component: LakeRoute,
})

/**
 * One data lake, read as the document `_lakes/<name>` in the default locale —
 * the only one a lake lives in — through the same `documentQuery` every other
 * reader uses.
 */
function LakeRoute() {
  const { project, env } = shell.useLoaderData()
  const { env: urlEnv } = shell.useSearch()
  const { name } = Route.useParams()
  const { locale, version } = Route.useSearch()
  const doc = useDocument(project.slug, env.key, lakeKeyOf(name), project.defaultLocale)

  useBreadcrumb([
    {
      label: copy.lakes.title,
      link: { to: '/p/$project/lakes', params: { project: project.slug }, search: { env: urlEnv } },
    },
    { label: name },
  ])

  if (doc.isPending) return <LoadingState label={copy.lakes.loadingLake} />
  // Only a read that never answered is a page to replace. A refetch that
  // fails after a Save or a Publish leaves the lake it last read on screen —
  // and the draft over it, which an error state in its place would throw
  // away — since with `retry: false` that failure is otherwise this branch.
  const data = doc.data
  if (data === undefined) {
    if (isApiError(doc.error) && doc.error.status === 404) {
      return (
        <EmptyState
          title={copy.lakes.noSuchLake(name)}
          // What a lake is, as the list says it: the way back is to the list.
          description={copy.lakes.listDescription}
          action={
            <Button asChild variant="outline">
              <Link
                to="/p/$project/lakes"
                params={{ project: project.slug }}
                search={{ env: urlEnv }}
              >
                {copy.lakes.backToList}
              </Link>
            </Button>
          }
        />
      )
    }
    return <ErrorState error={doc.error} onRetry={() => void doc.refetch()} />
  }

  // The past, instead of the present: no draft is mounted while a version is
  // on screen, so neither is the save nor the unsaved-changes guard.
  if (version !== undefined) {
    return (
      <VersionMode
        slug={project.slug}
        env={env.key}
        doc={data}
        version={version}
        refetch={doc.refetch}
      />
    )
  }

  return (
    <LakePage
      // Keyed by what is being edited: another environment or another lake is
      // a different draft, never this one with a new body under it.
      key={`${env.key}/${name}`}
      project={project}
      env={env}
      urlEnv={urlEnv}
      name={name}
      locale={locale}
      doc={data}
      refetch={doc.refetch}
    />
  )
}
