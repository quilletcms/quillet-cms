import { cn } from 'cn'
import { ChevronRight, Folder, FolderOpen } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'
import { useFolderTree, type TreeRow } from './use-folder-tree'
import { useTreeRoving } from './use-tree-roving'

export interface FolderTreeProps {
  /** The project's folders, flat — the same list `useFolders` hands back. */
  folders: FolderView[]
  /** The folder chosen, or `null` for no folder at all. */
  value: string | null
  onChange: (next: string | null) => void
  /** The tree's accessible name: "Destination folder", "Move into". */
  label: string
  /** Why a folder cannot be chosen, or `null`. The root is never refused. */
  refuse?: (folder: FolderView) => string | null
}

/**
 * The project's folders as a tree (spec §5), for the two dialogs whose whole
 * job is choosing one.
 *
 * A flat list of `treeitem`s carrying `aria-level`, `aria-posinset` and
 * `aria-setsize` rather than nested `group`s: both spellings are valid ARIA,
 * and this one keeps the keyboard's idea of "the next row" and the DOM's idea
 * of it the same thing, which is most of what goes wrong in a hand-written
 * tree.
 *
 * One tab stop for the whole widget, moved by the arrows — the roving
 * `tabIndex` the ARIA tree pattern asks for, in `use-tree-roving.ts` because
 * the left panel's navigation tree asks the same keys the same question. What is
 * not shared is this widget: a picker marks a chosen row `aria-selected` and
 * can refuse rows, and the panel's tree does neither.
 *
 * `docs/tree.tsx` is deliberately not reused. That tree shows one level at a
 * time keyed on a URL prefix, where the right arrow *navigates* and replaces
 * every row; this one unfolds in place, where the right arrow *expands*. Same
 * key, different meaning, different focus consequences.
 */
export function FolderTree({ folders, value, onChange, label, refuse }: FolderTreeProps) {
  const { rows, toggle } = useFolderTree({ folders, value, refuse })

  const choose = (row: TreeRow) => {
    if (row.disabledReason !== null) return
    onChange(row.id)
  }

  const rowProps = useTreeRoving({ rows, toggle, onActivate: choose })

  return (
    <div role="tree" aria-label={label} className="max-h-64 overflow-y-auto rounded-lg border p-1">
      {rows.map((row, index) => {
        const selected = row.id === value
        const disabled = row.disabledReason !== null
        const Glyph = row.expanded ? FolderOpen : Folder
        const { tabbable, ...spread } = { ...rowProps(index) }
        return (
          <div
            key={row.id ?? 'root'}
            role="treeitem"
            aria-label={row.name}
            aria-level={row.depth + 1}
            aria-posinset={row.posInSet}
            aria-setsize={row.setSize}
            aria-selected={selected}
            {...(row.hasChildren ? { 'aria-expanded': row.expanded } : {})}
            {...(disabled ? { 'aria-disabled': true } : {})}
            {...(disabled ? { 'aria-describedby': `${rowId(row)}-why` } : {})}
            {...spread}
            tabIndex={tabbable ? 0 : -1}
            onClick={() => choose(row)}
            style={{ paddingLeft: `${row.depth * 16 + 4}px` }}
            className={cn(
              'flex items-center gap-1 rounded-md py-1 pr-2 text-sm outline-none',
              'focus-visible:ring-3 focus-visible:ring-ring/50',
              selected && 'bg-accent text-accent-foreground',
              disabled ? 'opacity-60' : 'cursor-default hover:bg-muted/60',
            )}
          >
            {row.hasChildren ? (
              <ChevronRight
                aria-hidden="true"
                onClick={(event) => {
                  // The chevron opens; the row chooses. Without this a click
                  // meant to unfold a folder would also file the batch in it.
                  event.stopPropagation()
                  toggle(row.id)
                }}
                className={cn('size-4 shrink-0 transition-transform', row.expanded && 'rotate-90')}
              />
            ) : (
              <span aria-hidden="true" className="size-4 shrink-0" />
            )}
            <Glyph aria-hidden="true" className="size-4 shrink-0 text-foreground/60" />
            <span className="truncate">{row.name}</span>
            {disabled ? (
              <span id={`${rowId(row)}-why`} className="ml-auto pl-2 text-xs text-muted-foreground">
                {row.disabledReason}
              </span>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/** A stable id per row, for the `aria-describedby` a refused row needs. */
const rowId = (row: TreeRow) => `folder-tree-${row.id ?? 'root'}`
