import { useRef, useState, type KeyboardEvent } from 'react'
import { cn } from 'cn'
import { ChevronRight, Folder, FolderOpen } from 'lucide-react'
import type { FolderView } from '@/api/hooks/folders'
import { useFolderTree, type TreeRow } from './use-folder-tree'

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
 * `tabIndex` the ARIA tree pattern asks for. A dialog whose tree cost one tab
 * press per folder would be a dialog nobody tabs past.
 *
 * `docs/tree.tsx` is deliberately not reused. That tree shows one level at a
 * time keyed on a URL prefix, where the right arrow *navigates* and replaces
 * every row; this one unfolds in place, where the right arrow *expands*. Same
 * key, different meaning, different focus consequences.
 */
export function FolderTree({ folders, value, onChange, label, refuse }: FolderTreeProps) {
  const { rows, toggle } = useFolderTree({ folders, value, refuse })
  const [active, setActive] = useState(0)
  const items = useRef<(HTMLDivElement | null)[]>([])

  // A row can vanish under the tab stop when a folder is collapsed.
  const at = rows.length === 0 ? 0 : Math.min(active, rows.length - 1)

  const move = (index: number) => {
    const next = Math.max(0, Math.min(index, rows.length - 1))
    setActive(next)
    items.current[next]?.focus()
  }

  const choose = (row: TreeRow) => {
    if (row.disabledReason !== null) return
    onChange(row.id)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number, row: TreeRow) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        move(index + 1)
        break
      case 'ArrowUp':
        event.preventDefault()
        move(index - 1)
        break
      case 'Home':
        event.preventDefault()
        move(0)
        break
      case 'End':
        event.preventDefault()
        move(rows.length - 1)
        break
      case 'ArrowRight':
        event.preventDefault()
        // Closed: open it. Already open: step into it, which is always the
        // very next visible row, because that is what "open" put there.
        if (row.hasChildren && !row.expanded) toggle(row.id)
        else if (row.expanded) move(index + 1)
        break
      case 'ArrowLeft':
        event.preventDefault()
        // Open: close it. Otherwise out to the row that contains it — the
        // nearest row above at a shallower depth.
        if (row.expanded) {
          toggle(row.id)
          break
        }
        for (let up = index - 1; up >= 0; up -= 1) {
          if (rows[up].depth < row.depth) {
            move(up)
            break
          }
        }
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        choose(row)
        break
      default:
        break
    }
  }

  return (
    <div role="tree" aria-label={label} className="max-h-64 overflow-y-auto rounded-lg border p-1">
      {rows.map((row, index) => {
        const selected = row.id === value
        const disabled = row.disabledReason !== null
        const Glyph = row.expanded ? FolderOpen : Folder
        return (
          <div
            key={row.id ?? 'root'}
            ref={(node) => {
              items.current[index] = node
            }}
            role="treeitem"
            aria-label={row.name}
            aria-level={row.depth + 1}
            aria-posinset={row.posInSet}
            aria-setsize={row.setSize}
            aria-selected={selected}
            {...(row.hasChildren ? { 'aria-expanded': row.expanded } : {})}
            {...(disabled ? { 'aria-disabled': true } : {})}
            {...(disabled ? { 'aria-describedby': `${rowId(row)}-why` } : {})}
            tabIndex={index === at ? 0 : -1}
            onFocus={() => setActive(index)}
            onKeyDown={(event) => onKeyDown(event, index, row)}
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
