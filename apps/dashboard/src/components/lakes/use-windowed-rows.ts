import { useCallback, useState, type RefObject } from 'react'
import {
  defaultRangeExtractor,
  measureElement,
  observeElementRect,
  useVirtualizer,
  type Range,
  type VirtualItem,
} from '@tanstack/react-virtual'

/** How far past the visible rows to draw, each way: what Tab reaches before the window catches up. */
const OVERSCAN = 10

/** The viewport assumed before one is measured, so the first render already draws rows. */
const ASSUMED_HEIGHT = 600

/** One drawn row, and the space above it that stands for the rows not drawn. */
export interface WindowedRow {
  item: VirtualItem
  /** Pixels between the row before it that is drawn (or the top) and this one. */
  gapBefore: number
}

export interface WindowedRows {
  /** For each drawn row, with its `data-index`, so its real height is learnt. */
  measure: (element: Element | null) => void
  rows: WindowedRow[]
  /** Pixels below the last drawn row that stand for the rows not drawn. */
  gapAfter: number
  /**
   * Scrolls a row into view, drawing it first. The virtualizer's own scroll
   * rather than the browser's: a row far from the window sits at an estimated
   * offset, and the rows measured on the way there move it — the virtualizer
   * follows the row until it stays put, where `focus()` would scroll once to
   * where the row was.
   */
  scrollToIndex(index: number): void
}

/**
 * Each item's key, as the same array for as long as the keys are the same.
 *
 * The virtualizer works out every row's offset again whenever the function
 * giving its keys changes, which for a lake of 10 000 is a list of 10 000 —
 * and a keystroke hands the table a new array of rows every time, while only
 * an add, a removal or a move changes a key.
 */
export function useStableKeys<T>(items: readonly T[], keyOf: (item: T) => string): string[] {
  const [keys, setKeys] = useState(() => items.map(keyOf))
  const same = keys.length === items.length && items.every((item, i) => keyOf(item) === keys[i])
  const current = same ? keys : items.map(keyOf)
  // Set while rendering, the rule's own pattern for a value kept from the
  // last render: no frame is drawn with the old keys.
  if (current !== keys) setKeys(current)
  return current
}

/**
 * A long list drawn a window at a time (nested lake paths: a lake holds
 * 10 000 fields): only the rows in and near the scrolled box's view are in the
 * DOM, and the rows that are not are stood for by empty space — `gapBefore`
 * and `gapAfter` — so the scrollbar is the whole list's.
 *
 * Space rather than absolutely placed rows, so a table stays a table: its
 * rows are laid out by the table, in order, and every cell keeps its column.
 *
 * `keep` is a row to draw wherever the window is — the one focus is in, so
 * scrolling it out of view and back neither takes focus to `<body>` nor
 * closes the menu it opened. It is drawn in its place, with space either side.
 *
 * Without a layout (jsdom, or a box not drawn yet) everything measures 0,
 * which would draw nothing — or every row, each 0 tall. A zero is read as
 * "not known" instead: the assumed viewport, and the estimated row.
 */
export function useWindowedRows<E extends HTMLElement>({
  scrollRef,
  keys,
  estimateSize,
  keep,
  stickyHeader = 0,
}: {
  /** The box that scrolls: the window is the part of it on screen. */
  scrollRef: RefObject<E | null>
  /** Each row's key, in order, from `useStableKeys`. */
  keys: readonly string[]
  estimateSize: number
  /** An index to draw regardless of the window, or -1. */
  keep: number
  /**
   * The height of a sticky header above the rows, inside the box: the rows
   * start below it, and a row scrolled to is put below it rather than under.
   */
  stickyHeader?: number
}): WindowedRows {
  const getItemKey = useCallback((index: number) => keys[index], [keys])
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range)
      if (keep < 0 || keep >= range.count || indexes.includes(keep)) return indexes
      return keep < indexes[0] ? [keep, ...indexes] : [...indexes, keep]
    },
    [keep],
  )
  // The rule warns that the compiler cannot memoise what the virtualizer
  // returns. Nothing here is memoised: the rows are read off it afresh on
  // every render, which is what the virtualizer's own re-render asks for.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer<E, Element>({
    count: keys.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateSize,
    getItemKey,
    overscan: OVERSCAN,
    rangeExtractor,
    scrollMargin: stickyHeader,
    scrollPaddingStart: stickyHeader,
    // A row's new height acted on in the next frame rather than inside the
    // observer's callback: drawing more rows from in there is a resize the
    // same callback has to report, which the browser calls a loop and throws
    // about ("ResizeObserver loop completed with undelivered notifications").
    useAnimationFrameWithResizeObserver: true,
    initialRect: { width: 0, height: ASSUMED_HEIGHT },
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) =>
        cb(rect.height === 0 ? { ...rect, height: ASSUMED_HEIGHT } : rect),
      ),
    measureElement: (element, entry, instance) =>
      measureElement(element, entry, instance) || estimateSize,
  })
  const items = virtualizer.getVirtualItems()
  const last = items.at(-1)
  return {
    measure: virtualizer.measureElement,
    // The offsets count from the top of the box, the header's height
    // included; the spaces stand in for rows only.
    rows: items.map((item, i) => ({
      item,
      gapBefore: item.start - (i === 0 ? stickyHeader : items[i - 1].end),
    })),
    gapAfter: last === undefined ? 0 : virtualizer.getTotalSize() - (last.end - stickyHeader),
    scrollToIndex: (index) => virtualizer.scrollToIndex(index, { align: 'auto' }),
  }
}
