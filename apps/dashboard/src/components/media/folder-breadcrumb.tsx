import { ChevronRight } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'

/** `MAX_FOLDER_DEPTH` in `assets/folders/folder-name.ts`; a root folder is depth 1. */
const MAX_FOLDER_DEPTH = 5

interface FolderBreadcrumbProps {
  /** The project's folders, flat — the same list `useFolders` hands back. */
  folders: FolderView[]
  /** The folder being viewed, or `null` for the root. */
  at: string | null
  onNavigate: (id: string | null) => void
}

const crumbClass =
  'rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50'

/**
 * Where you are, in the media library (spec §9.1): "All files" first, because
 * the root has no row of its own and so no name to take from data, then every
 * ancestor down to the folder being viewed.
 *
 * Every crumb but the last is a button; the last is the current position and
 * not a link back to itself, marked `aria-current="page"` so a screen reader
 * hears which one that is the same way a sighted reader sees it — a plain
 * `<span>` alone would say "Brand" and nothing about it being where you are.
 *
 * Walks the parent chain the same way the API does, bounded by
 * `MAX_FOLDER_DEPTH`: a folder whose `parentId` cannot be found (a bad id, or
 * a cycle that should never exist) stops the walk rather than looping it.
 */
export function FolderBreadcrumb({ folders, at, onNavigate }: FolderBreadcrumbProps) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const chain: FolderView[] = []
  let cursor = at
  let steps = 0
  while (cursor !== null && steps <= MAX_FOLDER_DEPTH) {
    const folder = byId.get(cursor)
    if (!folder) break
    chain.unshift(folder)
    cursor = folder.parentId
    steps += 1
  }

  return (
    // Its own name, distinct from the shell's page breadcrumb
    // (`components/shell/breadcrumb.tsx`, also "Breadcrumb"): the two are
    // unrelated navigations that happen to share a shape, and a screen reader
    // asked for "the Breadcrumb landmark" on this page must not have to guess
    // which one answers.
    <nav aria-label="Folder path">
      <ol className="flex flex-wrap items-center gap-1">
        <li>
          {chain.length === 0 ? (
            <span aria-current="page" className="text-sm font-medium text-foreground">
              All files
            </span>
          ) : (
            <button type="button" className={crumbClass} onClick={() => onNavigate(null)}>
              All files
            </button>
          )}
        </li>
        {chain.map((folder, index) => {
          const isCurrent = index === chain.length - 1
          return (
            <li key={folder.id} className="flex items-center gap-1">
              <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
              {isCurrent ? (
                <span aria-current="page" className="text-sm font-medium text-foreground">
                  {folder.name}
                </span>
              ) : (
                <button
                  type="button"
                  className={crumbClass}
                  onClick={() => onNavigate(folder.id)}
                >
                  {folder.name}
                </button>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
