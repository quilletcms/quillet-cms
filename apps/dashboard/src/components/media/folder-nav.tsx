import { cn } from 'cn'
import { ChevronRight, Folder, FolderOpen } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'
import { FolderActions } from './folder-actions'
import { NewFolder } from './new-folder'
import { DROP_OVER, useDragSource, useDropTarget, type DragPayload } from './use-drag-move'
import { useFolderTree, type TreeRow } from './use-folder-tree'
import { useTreeRoving } from './use-tree-roving'

export interface FolderNavProps {
  slug: string
  /** The project's folders, flat — the same list `useFolders` hands back. */
  folders: FolderView[]
  /** The folder being viewed, or `null` for All files. */
  at: string | null
  onNavigate: (id: string | null) => void
  /** Something from the page was dropped on a folder. `null` is All files. */
  onMoveInto: (payload: DragPayload, into: string | null) => void
  /** Whether that folder would take that drag. */
  canMoveInto: (payload: DragPayload, into: string | null) => boolean
}

/**
 * The project's folders, in the shell's left panel, as the structure they are.
 *
 * The Media page used to draw folders as tiles above the file grid, one level
 * at a time. That answered "what is in here" and never "where am I" — the
 * shape of the library was something you reconstructed by walking it. Here the
 * whole structure is on screen at once, the folder being viewed is marked, and
 * the content area is only ever content.
 *
 * Mounted through `SidebarSlot`, the same portal the Content route puts its
 * document tree through, so Media and Content are the same shape of screen.
 *
 * Every row is a drop target, which is what replaced the tiles: a file can be
 * filed into *any* folder without navigating to its parent first, which the
 * tiles could never offer. A row is also a drag source, so a folder is
 * re-parented by dragging it onto another. The refusals stay invisible — a
 * folder that cannot take this drag simply does not light up (spec §7.1).
 *
 * `aria-current="page"` rather than `aria-selected`: this says where you are,
 * and the dialogs' `folder-tree.tsx` says what you picked. Two trees over the
 * same rows, making two different claims.
 */
export function FolderNav({
  slug,
  folders,
  at,
  onNavigate,
  onMoveInto,
  canMoveInto,
}: FolderNavProps) {
  const { rows, toggle } = useFolderTree({ folders, value: at, rootLabel: 'All files' })
  const rowProps = useTreeRoving({ rows, toggle, onActivate: (row) => onNavigate(row.id) })

  // No heading of its own: the panel's title row already says Media (spec
  // §3.3), and the tree is named Folders for whoever moves through it. New
  // folder comes after the folders it adds to, as the mockup has it.
  return (
    <div className="flex flex-col gap-2">
      <div role="tree" aria-label="Folders" className="flex flex-col gap-0.5">
        {rows.map((row, index) => {
          const { tabbable, ...spread } = rowProps(index)
          return (
            <NavRow
              key={row.id ?? 'root'}
              row={row}
              slug={slug}
              folders={folders}
              current={row.id === at}
              tabbable={tabbable}
              spread={spread}
              onToggle={() => toggle(row.id)}
              onNavigate={() => onNavigate(row.id)}
              onMoveInto={(payload) => onMoveInto(payload, row.id)}
              canMoveInto={(payload) => canMoveInto(payload, row.id)}
            />
          )
        })}
      </div>
      <NewFolder slug={slug} parentId={at} />
    </div>
  )
}

/**
 * One folder in the left panel.
 *
 * Its own component because it owns a drop target, and a hook cannot be called
 * from inside a loop body.
 *
 * The root row carries no drag source and no actions menu: "All files" is not
 * a folder, so there is nothing to rename, move or delete, and nothing to pick
 * up. It is a drop target like any other, because dropping something there is
 * how it comes out of a folder.
 */
function NavRow({
  row,
  slug,
  folders,
  current,
  tabbable,
  spread,
  onToggle,
  onNavigate,
  onMoveInto,
  canMoveInto,
}: {
  row: TreeRow
  slug: string
  folders: FolderView[]
  current: boolean
  tabbable: boolean
  spread: Omit<ReturnType<ReturnType<typeof useTreeRoving>>, 'tabbable'>
  onToggle: () => void
  onNavigate: () => void
  onMoveInto: (payload: DragPayload) => void
  canMoveInto: (payload: DragPayload) => boolean
}) {
  const folder = folders.find((each) => each.id === row.id)
  // Called for every row because hooks cannot be conditional, but its props
  // are spread only on a real folder — the root is not one and cannot be
  // picked up, so the id it would carry is never read.
  const source = useDragSource({ kind: 'folder', id: row.id ?? '' })
  const target = useDropTarget({
    accepts: canMoveInto,
    onMove: onMoveInto,
  })
  const Glyph = row.expanded ? FolderOpen : Folder

  return (
    <div
      {...spread}
      {...target.props}
      {...(row.id === null ? {} : source.props)}
      role="treeitem"
      aria-label={row.name}
      aria-level={row.depth + 1}
      aria-posinset={row.posInSet}
      aria-setsize={row.setSize}
      {...(row.hasChildren ? { 'aria-expanded': row.expanded } : {})}
      {...(current ? { 'aria-current': 'page' as const } : {})}
      tabIndex={tabbable ? 0 : -1}
      onClick={onNavigate}
      style={{ paddingLeft: `${row.depth * 12 + 4}px` }}
      className={cn(
        'group/nav-row flex items-center gap-1.5 rounded-md py-1.5 pr-1 text-sm outline-none',
        'cursor-default focus-visible:ring-3 focus-visible:ring-ring/50',
        // The open folder lifted off the panel as a card, the mockup's mark
        // for where you are; the rest a step quieter than the page's text.
        current
          ? 'bg-background font-medium shadow-sm ring-1 ring-foreground/10'
          : 'text-foreground/80 hover:bg-muted/60',
        target.over && DROP_OVER,
        row.id !== null && source.active && 'opacity-50',
      )}
    >
      {row.hasChildren ? (
        <ChevronRight
          aria-hidden="true"
          onClick={(event) => {
            // The chevron unfolds; the row navigates. Without this, reaching
            // for the triangle would also walk you into the folder.
            event.stopPropagation()
            onToggle()
          }}
          className={cn('size-4 shrink-0 transition-transform', row.expanded && 'rotate-90')}
        />
      ) : (
        <span aria-hidden="true" className="size-4 shrink-0" />
      )}
      <Glyph aria-hidden="true" className="size-4 shrink-0 text-foreground/60" />
      <span className="min-w-0 flex-1 truncate">{row.name}</span>
      {folder === undefined ? null : (
        <FolderActions folder={folder} slug={slug} folders={folders} />
      )}
    </div>
  )
}
