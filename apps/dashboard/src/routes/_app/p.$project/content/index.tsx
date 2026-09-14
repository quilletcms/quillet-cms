import { useMemo } from 'react'
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useAllDocuments, useFolderMeta } from '@/api/hooks/documents'
import { NewDocumentDialog } from '@/components/docs/new-document-dialog'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { isReservedFolder, prefixSegments } from '@/lib/tree'
import { folderOf } from '@/lib/key'

const shell = getRouteApi('/_app/p/$project')
const docs = getRouteApi('/_app/p/$project/content')

export const Route = createFileRoute('/_app/p/$project/content/')({
  component: FolderSummary,
})

/**
 * What the content area says when no document is open: which folder is in view,
 * what it is for, and how much is in it.
 *
 * The "New" button lives here and nowhere else. It used to move into the tree's
 * empty state when a folder had nothing in it, so that exactly one of it was
 * ever drawn; the sidebar is three sections now and would have drawn three, so
 * the tree gave it up and this is the one place.
 */
function FolderSummary() {
  const { project, env } = shell.useLoaderData()
  const { prefix = '', env: urlEnv } = docs.useSearch()
  const documents = useAllDocuments(project.slug, env.key, prefix)
  const folder = useFolderMeta(project.slug, env.key, prefix, project.defaultLocale)

  // Distinct keys, not rows: a document in three locales is one document, which
  // is what the tree shows and therefore what a count of it has to mean.
  //
  // And content only, for the same reason (spec §5.1): the tree no longer files
  // `_schemas/` and `_singletons/` beside somebody's pages, so a count that
  // still added them up would be counting things nobody can see here.
  const count = useMemo(
    () =>
      new Set(
        documents.items
          .filter((item) => !isReservedFolder(folderOf(item.key)))
          .map((item) => item.key),
      ).size,
    [documents.items],
  )

  const here = prefixSegments(prefix).at(-1)?.name
  const title = folder.data?.title ?? here ?? 'Content'

  return (
    <div className="flex max-w-prose flex-col gap-4">
      <div>
        <h1 className="font-heading text-lg font-medium">{title}</h1>
        {folder.data?.description ? (
          <p className="mt-1 text-sm text-muted-foreground">{folder.data.description}</p>
        ) : null}
      </div>

      {documents.isPending ? (
        <LoadingState label="Loading this folder" rows={2} />
      ) : documents.isError ? (
        // The count is the whole point of this panel, and a listing that
        // failed has no count — silence would read as a folder of nothing.
        <ErrorState error={documents.error} onRetry={() => void documents.refetch()} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            <strong className="font-medium text-foreground">{count}</strong>{' '}
            {count === 1 ? 'document' : 'documents'} in{' '}
            {/* Full contrast on the chip: the muted foreground this sentence is
                written in is 4.34:1 on the muted background at this size, which
                is under the bar — the same trade `ref-picker.tsx` makes for its
                active row. */}
            <code className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">
              {prefix || '/'}
            </code>
          </p>
          {/* Always, not only for a folder with something in it. The button
              used to move into the tree's empty state so exactly one of it was
              ever on screen; the tree is three sections now and could draw
              three, so it gave the button up and this is the one place. An
              empty folder is also exactly when somebody wants it. */}
          <div>
            <NewDocumentDialog
              project={project}
              env={env.key}
              urlEnv={urlEnv}
              prefix={prefix}
              defaultType={folder.data?.defaultType ?? null}
            />
          </div>
        </>
      )}
    </div>
  )
}
