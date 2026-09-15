import { cn } from 'cn'
import { ChevronRight } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'
import { useDropTarget, type DragPayload } from './use-drag-move'

interface FolderBreadcrumbProps {
  /** The project's folders, flat — the same list `useFolders` hands back. */
  folders: FolderView[]
  /** The folder being viewed, or `null` for the root. */
  at: string | null
  onNavigate: (id: string | null) => void
  /** Something from this page was dropped on a crumb. `null` is All files. */
  onMoveInto?: (payload: DragPayload, into: string | null) => void
  /** Whether that crumb would take that drag. Absent: it takes any of them. */
  canMoveInto?: (payload: DragPayload, into: string | null) => boolean
  /** Files from outside were dropped on a crumb. */
  onFilesDropped?: (files: File[], into: string | null) => void
}

const crumbClass =
  'rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50'

/**
 * One crumb able to take a drag, whether or not it is the current position.
 *
 * Its own component rather than a branch inside the loop below: a crumb owns
 * a `useDropTarget` hook, and a hook cannot be called from inside a loop body.
 *
 * `accepts` folds `onMoveInto` in as well as `canMoveInto`: a crumb offered no
 * `onMoveInto` at all — the picker's, which passes only `onFilesDropped` —
 * takes no internal move regardless of what `canMoveInto` would have said,
 * the same way `FolderTile` reads `manageable`.
 *
 * `current` is for All files alone (see the call sites below): a named
 * folder's own crumb, while you are standing in it, is never handed to this
 * component at all, because everything on screen there is already inside it
 * and a drop would have nothing to do. All files is not that — its listing is
 * the one place a file can be shown while living somewhere else — so it keeps
 * working as a drop target, and as the click that is already a no-op, even
 * while it is `aria-current="page"`.
 */
function Crumb({
  label,
  into,
  current = false,
  onNavigate,
  onMoveInto,
  canMoveInto,
  onFilesDropped,
}: {
  label: string
  into: string | null
  current?: boolean
  onNavigate: (id: string | null) => void
  onMoveInto?: (payload: DragPayload, into: string | null) => void
  canMoveInto?: (payload: DragPayload, into: string | null) => boolean
  onFilesDropped?: (files: File[], into: string | null) => void
}) {
  const target = useDropTarget({
    accepts: (payload) =>
      onMoveInto !== undefined && (canMoveInto === undefined || canMoveInto(payload, into)),
    onMove: (payload) => onMoveInto?.(payload, into),
    ...(onFilesDropped ? { onFiles: (files: File[]) => onFilesDropped(files, into) } : {}),
  })
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      className={cn(
        current ? 'text-sm font-medium text-foreground' : crumbClass,
        target.over && 'bg-primary/10 text-foreground',
      )}
      onClick={() => onNavigate(into)}
      {...target.props}
    >
      {label}
    </button>
  )
}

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
 * All files is the one exception, and stays a `<button>` — carrying
 * `aria-current="page"` rather than trading places for a `<span>` — even
 * while it is where you are: its own listing shows every file of the
 * project, foldered or not, so something on screen there can still be moved
 * by a drop, which is never true of a named folder's own crumb (see `Crumb`).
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
export function FolderBreadcrumb({
  folders,
  at,
  onNavigate,
  onMoveInto,
  canMoveInto,
  onFilesDropped,
}: FolderBreadcrumbProps) {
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
          <Crumb
            label="All files"
            into={null}
            current={chain.length === 0}
            onNavigate={onNavigate}
            onMoveInto={onMoveInto}
            canMoveInto={canMoveInto}
            onFilesDropped={onFilesDropped}
          />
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
                <Crumb
                  label={folder.name}
                  into={folder.id}
                  onNavigate={onNavigate}
                  onMoveInto={onMoveInto}
                  canMoveInto={canMoveInto}
                  onFilesDropped={onFilesDropped}
                />
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
