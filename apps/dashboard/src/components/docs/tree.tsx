import { useCallback, useId, useMemo } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { CornerLeftUp } from 'lucide-react'
import { useAllDocuments, useFolderMeta, useFolderMetas } from '@/api/hooks/documents'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { buildTree, parentPrefix, type TreeDocument, type TreeFolder } from '@/lib/tree'
import { DeleteDocument } from './delete-document'
import { NewDocumentDialog } from './new-document-dialog'
import { RenameDialog } from './rename-dialog'
import { DocumentRow, FolderRow } from './tree-node'
import { useTreeKeyboard } from './use-tree-keyboard'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

interface DocumentTreeProps {
  project: ProjectView
  /** The environment the tree reads, already resolved by the shell route. */
  env: string
  /** The `?env=` the URL carries — passed on unchanged, never resolved. */
  urlEnv: string | undefined
  /** The folder in view: `''` for the top level, otherwise slash-terminated. */
  prefix: string
}

/** A folder row and a document row, in the order they are drawn and moved through. */
type Row =
  | { kind: 'folder'; folder: TreeFolder; label: string }
  | { kind: 'document'; document: TreeDocument }

/**
 * The project's documents, one level at a time (spec §9.2).
 *
 * One level rather than a tree that unfolds in place, because the level in view
 * is `?prefix=` — so the sidebar, the breadcrumb, the folder summary and the
 * address bar all say the same thing, and a folder somebody opened is a link
 * they can send. It costs a listing per folder; the listing is keyed by prefix
 * on the API's side, so that is the cheap direction.
 */
export function DocumentTree({ project, env, urlEnv, prefix }: DocumentTreeProps) {
  const navigate = useNavigate()
  // One hint for the whole tree, pointed at by every document row: the two
  // per-row buttons are out of the tab order, so the keys that reach them have
  // to be said out loud somewhere.
  const hintId = useId()
  const documents = useAllDocuments(project.slug, env, prefix)
  const { folders, documents: leaves } = useMemo(
    () => buildTree(documents.items, prefix),
    [documents.items, prefix],
  )

  // One pass for every folder on screen rather than a request started by each
  // row as it renders, which would be a fan of waterfalls one render apart.
  const paths = useMemo(() => folders.map((folder) => folder.path), [folders])
  const metas = useFolderMetas(project.slug, env, paths, project.defaultLocale)
  const here = useFolderMeta(project.slug, env, prefix, project.defaultLocale)

  // Plain rather than memoised: it is a sort of what is already on screen, and
  // the folder titles it depends on live inside `useQueries`' result array,
  // which is a fresh array on every render anyway.
  const named = folders.map((folder, index) => ({
    folder,
    meta: metas[index]?.data ?? null,
    label: metas[index]?.data?.title ?? folder.name,
  }))
  // Order ascending with the unordered last, then the folder's own name — the
  // rule delivery lists by (`byOrderThen`, spec §5.2), because the tree and the
  // public site must not disagree about what comes first.
  named.sort((a, b) => {
    const left = a.meta?.order ?? null
    const right = b.meta?.order ?? null
    if (left !== right) {
      if (left === null) return 1
      if (right === null) return -1
      return left - right
    }
    return a.folder.name.localeCompare(b.folder.name)
  })
  const rows: Row[] = [
    ...named.map(({ folder, label }): Row => ({ kind: 'folder', folder, label })),
    ...leaves.map((document): Row => ({ kind: 'document', document })),
  ]

  // `env` is carried, never resolved: whatever the URL said stays said. The
  // root prefix is dropped rather than sent empty, because `?prefix=` is the
  // default and an address should not spell out what it does not change.
  const searchFor = useCallback(
    (next: string) => ({ env: urlEnv, prefix: next || undefined }),
    [urlEnv],
  )

  const goTo = useCallback(
    (next: string) =>
      void navigate({
        to: '/p/$project/docs',
        params: { project: project.slug },
        search: searchFor(next),
      }),
    [navigate, project.slug, searchFor],
  )

  const { itemProps } = useTreeKeyboard({
    count: rows.length,
    isFolder: (index) => rows[index]?.kind === 'folder',
    onOpenFolder: (index) => {
      const row = rows[index]
      if (row?.kind === 'folder') goTo(row.folder.path)
    },
    onLeave: () => goTo(parentPrefix(prefix)),
  })

  if (documents.isPending) return <LoadingState label="Loading documents" />

  if (documents.isError) {
    return <ErrorState error={documents.error} onRetry={() => void documents.refetch()} />
  }

  return (
    <div className="flex flex-col gap-2">
      {prefix ? (
        <Link
          to="/p/$project/docs"
          params={{ project: project.slug }}
          search={searchFor(parentPrefix(prefix))}
          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <CornerLeftUp aria-hidden="true" className="size-3.5" />
          Up one level
        </Link>
      ) : null}

      {rows.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-4">
          <p className="text-sm text-muted-foreground">No documents yet</p>
          <NewDocumentDialog
            project={project}
            env={env}
            urlEnv={urlEnv}
            prefix={prefix}
            defaultType={here.data?.defaultType ?? null}
          />
        </div>
      ) : (
        <>
          {/* Outside `role="tree"`, because a tree may own nothing but
              treeitems and groups — a stray span in there is the very
              violation the rows were restructured to fix. Rendered only
              beside rows, because with none there is nothing to press F2
              on and a screen reader would announce keys that do nothing. */}
          <span id={hintId} className="sr-only">
            Press F2 to rename the document, or Delete to delete it.
          </span>

          <div role="tree" aria-label="Documents" className="flex flex-col">
            {rows.map((row, index) =>
              row.kind === 'folder' ? (
                <FolderRow
                  key={row.folder.path}
                  folder={row.folder}
                  label={row.label}
                  slug={project.slug}
                  env={urlEnv}
                  item={itemProps(index)}
                />
              ) : (
                <DocumentRow
                  key={row.document.key}
                  document={row.document}
                  slug={project.slug}
                  env={urlEnv}
                  item={itemProps(index)}
                  hintId={hintId}
                  actions={
                    <>
                      <RenameDialog
                        project={project}
                        env={env}
                        urlEnv={urlEnv}
                        document={row.document}
                      />
                      <DeleteDocument
                        slug={project.slug}
                        env={env}
                        locale={project.defaultLocale}
                        document={row.document}
                      />
                    </>
                  }
                />
              ),
            )}
          </div>
        </>
      )}
    </div>
  )
}
