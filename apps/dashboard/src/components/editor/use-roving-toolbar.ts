import { useRef, useState, type KeyboardEvent } from 'react'

/** What one control in the strip has to spread onto itself to take part. */
export interface RovingItem {
  ref: (element: HTMLElement | null) => void
  tabIndex: number
  onFocus: () => void
}

export interface RovingToolbar {
  /** Goes on the element carrying `role="toolbar"`. */
  onKeyDown: (event: KeyboardEvent) => void
  item: (index: number) => RovingItem
}

/**
 * WAI-ARIA's toolbar pattern: one tab stop, arrow keys between the controls.
 *
 * One tab stop rather than one per button — a toolbar is a single control made
 * of many, which is what `role="toolbar"` means and why a screen reader
 * announces it as one. Without it, a strip of sixteen buttons is sixteen tabs
 * in front of the box somebody is trying to type in.
 *
 * A hook of its own because there are now two toolbars — the rich text field's
 * and the Markdown document's — and two implementations of one keyboard
 * contract is how one of them drifts: an `End` key that works in one editor
 * and not in the other is a bug nobody reports and everybody feels.
 */
export function useRovingToolbar(count: number): RovingToolbar {
  const [at, setAt] = useState(0)
  const items = useRef<(HTMLElement | null)[]>([])

  function moveFocus(to: number) {
    const next = (to + count) % count
    setAt(next)
    items.current[next]?.focus()
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      moveFocus(at + 1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      moveFocus(at - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      moveFocus(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      moveFocus(count - 1)
    }
  }

  return {
    onKeyDown,
    item: (index) => ({
      ref: (element) => {
        items.current[index] = element
      },
      // The one stop follows whatever was last focused, so tabbing back into
      // the strip lands where it was left rather than at the beginning.
      tabIndex: index === at ? 0 : -1,
      onFocus: () => setAt(index),
    }),
  }
}
