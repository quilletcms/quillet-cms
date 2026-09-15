import { useRef, useState, type KeyboardEvent } from 'react'
import type { TreeRow } from './use-folder-tree'

interface Options {
  /** The visible rows, in the order they are drawn. */
  rows: TreeRow[]
  /** Open or close the folder on this row. */
  toggle: (id: string | null) => void
  /** Enter or Space on a row that is not refused. */
  onActivate: (row: TreeRow) => void
}

export interface RovingRow {
  /** Whether this row is the widget's one tab stop. */
  tabbable: boolean
  ref: (node: HTMLElement | null) => void
  onFocus: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

/**
 * The keyboard of a folder tree, and its single tab stop.
 *
 * A tree is one control, not thirty: tabbing into it lands on one row and
 * tabbing again leaves, with the arrows moving between rows — the roving
 * `tabIndex` the ARIA tree pattern asks for. A sidebar of forty folders that
 * cost forty tab presses on the way past would be a sidebar people tab past
 * by pressing Escape.
 *
 * Shared by the two trees this app draws over the same rows — the dialogs'
 * picker and the Media page's navigation — because the keys are the same
 * question in both and only the answer to Enter differs. That is what
 * `onActivate` is: the picker chooses a destination with it, the sidebar
 * navigates into a folder.
 *
 * What is deliberately *not* shared is the widget. `folder-tree.tsx` marks a
 * chosen row `aria-selected` and can refuse rows; `folder-nav.tsx` marks where
 * you are with `aria-current` and refuses none. Those are different claims
 * about different jobs, and one component pretending to make both would be
 * harder to read than two that each make one.
 */
export function useTreeRoving({ rows, toggle, onActivate }: Options): (index: number) => RovingRow {
  const [active, setActive] = useState(0)
  const items = useRef<(HTMLElement | null)[]>([])

  // A row can vanish from under the tab stop when a folder is collapsed.
  const at = rows.length === 0 ? 0 : Math.min(active, rows.length - 1)

  const move = (index: number) => {
    const next = Math.max(0, Math.min(index, rows.length - 1))
    setActive(next)
    items.current[next]?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number, row: TreeRow) => {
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
        onActivate(row)
        break
      default:
        break
    }
  }

  return (index: number) => ({
    tabbable: index === at,
    ref: (node: HTMLElement | null) => {
      items.current[index] = node
    },
    onFocus: () => setActive(index),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => onKeyDown(event, index, rows[index]),
  })
}
