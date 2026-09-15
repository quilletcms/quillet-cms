import { ChevronRight } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'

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
 * Walks the parent chain the same way the API's own `ancestorsOf` does
 * (`apps/api/src/assets/folders/tree.ts`): bounded by what it has already
 * seen, not by a link budget. A budget of `MAX_FOLDER_DEPTH` links is exact on
 * a legal tree and blind either way on a broken one — it permitted a sixth
 * crumb for a cap of five, and on a cycle (which the API refuses to create, so
 * this is defence in depth) it walked round and round until it ran out,
 * drawing the same folder several times under the same React key. A visited
 * set stops the first time the walk comes back to something already in the
 * chain, on a cycle of any length, and never fires early on a legal tree,
 * where nothing repeats. A `parentId` that names no folder at all still stops
 * it too.
 */
export function FolderBreadcrumb({ folders, at, onNavigate }: FolderBreadcrumbProps) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const chain: FolderView[] = []
  const seen = new Set<string>()
  let cursor = at
  while (cursor !== null && !seen.has(cursor)) {
    const folder = byId.get(cursor)
    if (!folder) break
    seen.add(cursor)
    chain.unshift(folder)
    cursor = folder.parentId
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
                <button type="button" className={crumbClass} onClick={() => onNavigate(folder.id)}>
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
