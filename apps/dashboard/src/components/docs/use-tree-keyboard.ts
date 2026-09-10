import { useCallback, useRef, useState, type KeyboardEvent } from 'react'

/** What one row has to spread to take part in the tree's keyboard contract. */
export interface TreeItemProps {
  tabIndex: number
  ref: (node: HTMLElement | null) => void
  onFocus: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

interface Options {
  /** How many rows there are, folders and documents together. */
  count: number
  /** Whether the row at this index is a folder, and so has somewhere to open. */
  isFolder: (index: number) => boolean
  /** Right arrow on a folder: the tree opens it by navigating into it. */
  onOpenFolder: (index: number) => void
  /** Left arrow: out of this folder and into the one that contains it. */
  onLeave: () => void
}

/**
 * The tree's keyboard, and its single tab stop.
 *
 * A tree is one control, not thirty: tabbing into it should land on one row and
 * tabbing again should leave, with the arrows moving between rows — which is
 * the roving `tabIndex` pattern the ARIA tree pattern asks for. Anything else
 * makes a sidebar of forty documents forty presses deep on the way to the
 * content.
 *
 * Enter clicks the row's own link rather than navigating itself. The row is the
 * `treeitem` — it has to be, because a tree may own nothing else and each row
 * carries a rename and a delete beside its link — so the anchor inside it is no
 * longer what has focus, and the browser will not activate it on its own. Going
 * through the anchor keeps the destination written once, in the `<Link>`, and
 * keeps the modifiers working: Ctrl-Enter opens a new tab exactly as it does on
 * any other link.
 */
export function useTreeKeyboard({ count, isFolder, onOpenFolder, onLeave }: Options): {
  active: number
  itemProps: (index: number) => TreeItemProps
} {
  const [active, setActive] = useState(0)
  const rows = useRef<(HTMLElement | null)[]>([])

  // Clamped rather than reset: a folder that lost a row while the person was
  // reading it should not throw the tab stop back to the top, and an index past
  // the end would leave the tree with no tabbable row at all.
  const current = count === 0 ? 0 : Math.min(active, count - 1)

  const move = useCallback((index: number) => {
    setActive(index)
    rows.current[index]?.focus()
  }, [])

  const itemProps = useCallback(
    (index: number): TreeItemProps => ({
      tabIndex: index === current ? 0 : -1,
      ref: (node) => {
        rows.current[index] = node
      },
      // Clicking or shift-tabbing back into a row makes that row the tab stop,
      // so the next arrow press continues from where the person actually is.
      onFocus: () => setActive(index),
      onKeyDown: (event) => {
        switch (event.key) {
          case 'ArrowDown':
            event.preventDefault()
            move(Math.min(index + 1, count - 1))
            break
          case 'ArrowUp':
            event.preventDefault()
            move(Math.max(index - 1, 0))
            break
          case 'Home':
            event.preventDefault()
            move(0)
            break
          case 'End':
            event.preventDefault()
            move(count - 1)
            break
          case 'ArrowRight':
            if (!isFolder(index)) break
            event.preventDefault()
            onOpenFolder(index)
            break
          case 'ArrowLeft':
            event.preventDefault()
            onLeave()
            break
          case 'Enter': {
            const link = event.currentTarget.querySelector('a')
            if (!link) break
            event.preventDefault()
            link.click()
            break
          }
          default:
            break
        }
      },
    }),
    [count, current, isFolder, move, onOpenFolder, onLeave],
  )

  return { active: current, itemProps }
}
