import { useRef, useState, type KeyboardEvent } from 'react'

/** What one control in the strip has to spread onto itself to take part. */
export interface RovingItem {
  ref: (element: HTMLElement | null) => void
  tabIndex: number
  onFocus: () => void
}

/**
 * What a control in the strip looks like, wherever it is drawn.
 *
 * Beside `RovingItem` because it is the other half of "this button belongs to
 * that toolbar": one says how it takes its turn at the keyboard, and this says
 * that it looks like its neighbours. Three modules draw one — the strip
 * itself, the image picker's button and the image description's — and a fourth
 * copy of the string is how one of them comes to look slightly different from
 * the two beside it.
 *
 * Both forms of unavailable are dimmed. A control that refuses with
 * `aria-disabled` — the form this toolbar uses wherever the refusal has a
 * reason worth reaching — would otherwise look exactly like one that works,
 * and nobody looking at the strip would know which press was going to do
 * nothing.
 */
export const TOOLBAR_BUTTON =
  'rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50'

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

  /**
   * The next control in this direction that focus can actually land on.
   *
   * A `disabled` button cannot take focus, so moving the one tab stop onto one
   * would leave focus where it was while `tabIndex` moved on — a toolbar with
   * no reachable tab stop, which is a toolbar the keyboard tabs straight past.
   * Every control the strip disables is disabled for the whole document (the
   * editor has not built yet), so this is never a hunt: it skips the run and
   * stops, or finds nothing and leaves focus alone.
   *
   * A control that is merely `aria-disabled` is *not* skipped, deliberately:
   * that is the form a refusal takes here precisely so somebody can reach it
   * and be told why it will not do anything.
   */
  function moveFocus(from: number, step: number) {
    for (let tried = 0; tried < count; tried += 1) {
      const next = (((from + step * tried) % count) + count) % count
      const element = items.current[next]
      if (element == null || element.hasAttribute('disabled')) continue
      setAt(next)
      element.focus()
      return
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      moveFocus(at + 1, 1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      moveFocus(at - 1, -1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      moveFocus(0, 1)
    } else if (event.key === 'End') {
      event.preventDefault()
      moveFocus(count - 1, -1)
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
