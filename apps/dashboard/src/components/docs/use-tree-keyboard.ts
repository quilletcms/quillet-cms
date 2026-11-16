import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'

/**
 * What one row has to spread to take part in the tree's keyboard contract.
 *
 * No `tabIndex`: whether a row is the tab stop comes in beside these as
 * `active`, so the object for an index never changes and a memoised row is
 * only re-rendered when its own flag flips.
 */
export interface TreeItemProps {
  ref: (node: HTMLElement | null) => void
  onFocus: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

interface Options {
  /**
   * The level in view — the tree's prefix. The tab stop belongs to a level:
   * the third row of one folder is not the third row of another, so it goes
   * back to the first row when this changes.
   */
  level: string
  /** How many rows there are, folders and documents together. */
  count: number
  /**
   * Whether `count` is the level's answer rather than its absence: false while
   * the listing is loading or failed, when the rows are not on screen at all.
   */
  ready: boolean
  /** Where the document with this key is drawn, or -1 when it is not. */
  indexOf: (key: string) => number
  /** Whether the row at this index is a folder, and so has somewhere to open. */
  isFolder: (index: number) => boolean
  /**
   * Right arrow on a folder: the tree unfolds it in place. `false` when it was
   * already open, and the arrow then steps onto its first row instead — the
   * ARIA tree pattern's two meanings for the one key.
   */
  onOpenFolder: (index: number) => boolean
  /**
   * Left arrow: an open folder closes, and anything else answers with the row
   * of the folder that holds it — `null` when it closed, or at the top level
   * where there is nowhere further out to go.
   */
  onLeave: (index: number) => number | null
}

/**
 * The tree's keyboard, and its single tab stop.
 *
 * A tree is one control, not thirty: tabbing into it should land on one row and
 * tabbing again should leave, with the arrows moving between rows — which is
 * the roving `tabIndex` pattern the ARIA tree pattern asks for. Anything else
 * makes a panel of forty documents forty presses deep on the way to the
 * content.
 *
 * Enter, F2 and Delete all work the same way: they click a control inside the
 * focused row rather than reimplementing what it does. The row is the
 * `treeitem` — it has to be, because a tree may own nothing else and each row
 * carries its actions beside its link — so those controls are not what has
 * focus and the browser will not activate them on its own. Clicking them keeps
 * every destination and every dialog written once, where it is rendered, and
 * keeps Enter's modifiers working: Ctrl-Enter opens the row's link in a new
 * tab exactly as it does on any other link.
 *
 * F2 to rename and Delete to delete are the ARIA tree pattern's own suggestions
 * for per-row actions. They reach the same two dialogs the row's menu offers,
 * through hidden buttons marked `data-row-action`; the menu itself is out of
 * the tab order, so a tree of forty documents is one tab stop rather than
 * forty-one, and opens from the keyboard with Shift+F10 or the context-menu
 * key — the two keys every platform already means "the menu for this" by.
 * `tree.tsx` renders a visually hidden hint saying so, which every document
 * row points `aria-describedby` at, and the menu names the keys beside its
 * items — a shortcut nobody is told about is a shortcut nobody has.
 *
 * Only keys pressed *in* the row count. The menu's content is a portal, and a
 * portal's events bubble through React to the row as if it were inside — an
 * arrow meant for the menu must not also move down the tree. And Enter counts
 * only on the row itself: on a control inside it, Enter is that control's.
 *
 * Opening or leaving a folder replaces every row, and the row that had focus
 * with them — which would drop a keyboard user onto `<body>`, at the top of
 * the page, for every folder they open. `focusFirst` is the tree's way of
 * saying "I am about to navigate": the claim is honoured once the level has
 * actually changed and its first row is on screen. A delete or a rename
 * removes a row the same way, and `claimRow` is the same promise for that:
 * once the key it names is gone from the level, focus goes to the row now
 * standing where it stood — the next one, else the last — or, for a rename,
 * to the row of the new key wherever the listing put it. Either claim is
 * dropped if focus lands on a row by any other means first; `onFocus`
 * bubbles, so a click on a row's link or menu counts as that too.
 */
/** A row claim: the key that is leaving, the key to land on if it exists, and where the first stood. */
interface RowClaim {
  gone: string
  want?: string
  index: number
}

type Claim = { kind: 'level'; from: string } | ({ kind: 'row' } & RowClaim)

export function useTreeKeyboard(options: Options): {
  active: number
  focusFirst: () => void
  claimRow: (claim: Omit<RowClaim, 'index'>) => void
  itemProps: (index: number) => TreeItemProps
} {
  const [active, setActive] = useState(0)
  const [level, setLevel] = useState(options.level)
  const rows = useRef<(HTMLElement | null)[]>([])
  // Read at key-press time rather than closed over, so the props handed to a
  // row never have to change when the tree re-renders. Synced in a layout
  // effect — before any event can fire against the committed rows — rather
  // than during render, which the compiler's rules forbid.
  const latest = useRef(options)
  // What was promised focus and has not had it yet.
  const claim = useRef<Claim | null>(null)

  // During render rather than in an effect: the rows below belong to the new
  // level already, and a tab stop clamped from the old one would be a frame of
  // the wrong row being focusable.
  if (level !== options.level) {
    setLevel(options.level)
    setActive(0)
  }

  // Clamped rather than reset: a folder that lost a row while the person was
  // reading it should not throw the tab stop back to the top, and an index past
  // the end would leave the tree with no tabbable row at all.
  const current = options.count === 0 ? 0 : Math.min(active, options.count - 1)
  const activeRef = useRef(current)
  useLayoutEffect(() => {
    latest.current = options
    activeRef.current = current
  })

  // After every commit, because the moment that matters — the new level's
  // rows arriving, or the listing without the deleted row — is a mount or a
  // refetch, not a change in anything this hook is told.
  useEffect(() => {
    const pending = claim.current
    if (pending === null) return
    let target: HTMLElement | null | undefined
    if (pending.kind === 'level') {
      if (pending.from === options.level) return
      target = rows.current[0]
    } else {
      // Still there means the listing has not caught up yet. An empty level
      // once it has means there is no row to land on: the claim is spent.
      if (!options.ready || options.indexOf(pending.gone) !== -1) return
      if (options.count === 0) {
        claim.current = null
        return
      }
      const wanted = pending.want === undefined ? -1 : options.indexOf(pending.want)
      target = rows.current[wanted >= 0 ? wanted : Math.min(pending.index, options.count - 1)]
    }
    if (!target) return
    claim.current = null
    target.focus()
  })

  const focusFirst = useCallback(() => {
    claim.current = { kind: 'level', from: latest.current.level }
  }, [])

  // Made while the row is still on screen, so its place is known; the tab
  // stop is the fallback when it is somehow already gone.
  const claimRow = useCallback(({ gone, want }: Omit<RowClaim, 'index'>) => {
    const at = latest.current.indexOf(gone)
    claim.current = { kind: 'row', gone, want, index: at >= 0 ? at : activeRef.current }
  }, [])

  const move = useCallback((index: number) => {
    setActive(index)
    rows.current[index]?.focus()
  }, [])

  // One props object per index for the life of the tree. Nothing in it closes
  // over render-time values, so handing the same object back is honest.
  const made = useRef(new Map<number, TreeItemProps>())
  const itemProps = useCallback(
    (index: number): TreeItemProps => {
      const known = made.current.get(index)
      if (known) return known
      const props: TreeItemProps = {
        ref: (node) => {
          rows.current[index] = node
        },
        // Clicking or shift-tabbing back into a row makes that row the tab
        // stop, so the next arrow press continues from where the person
        // actually is — and a pending hop has nothing left to do.
        onFocus: () => {
          claim.current = null
          setActive(index)
        },
        onKeyDown: (event) => {
          if (!event.currentTarget.contains(event.target as Node)) return
          const { count, isFolder, onOpenFolder, onLeave } = latest.current
          const click = (action: 'rename' | 'delete' | 'open-menu') => {
            const control = event.currentTarget.querySelector<HTMLElement>(
              `[data-row-action="${action}"]`,
            )
            if (!control) return
            event.preventDefault()
            control.click()
          }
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
              if (!onOpenFolder(index)) move(Math.min(index + 1, count - 1))
              break
            case 'ArrowLeft': {
              event.preventDefault()
              const parent = onLeave(index)
              if (parent !== null) move(parent)
              break
            }
            case 'Enter': {
              if (event.target !== event.currentTarget) break
              // A document's link, or a folder's own button.
              const main = event.currentTarget.querySelector<HTMLElement>('a, [data-row-main]')
              if (!main) break
              event.preventDefault()
              main.click()
              break
            }
            // Nothing happens on a folder row, which has none of these — and
            // `preventDefault` is deliberately not called then, so the key
            // keeps whatever meaning the browser gives it.
            case 'F2':
              click('rename')
              break
            case 'Delete':
              click('delete')
              break
            case 'ContextMenu':
              click('open-menu')
              break
            case 'F10':
              if (event.shiftKey) click('open-menu')
              break
            default:
              break
          }
        },
      }
      made.current.set(index, props)
      return props
    },
    [move],
  )

  return { active: current, focusFirst, claimRow, itemProps }
}
