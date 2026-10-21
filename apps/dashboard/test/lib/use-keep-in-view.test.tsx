import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { useKeepInView } from '@/lib/use-keep-in-view'

/** A popup that is drawn while open, with `count` options in it. */
function Popup({ open, count, note = '' }: { open: boolean; count: number; note?: string }) {
  const popup = useKeepInView<HTMLDivElement>(open, count)
  return open ? (
    <div ref={popup} data-note={note}>
      {Array.from({ length: count }, (_, index) => (
        <span key={index}>option {index}</span>
      ))}
    </div>
  ) : null
}

/** Each `scrollIntoView` the hook asks for, counted off the prototype. */
function spyOnScrolls() {
  const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
  return {
    get count() {
      return scrolled.mock.calls.length
    },
    restore: () => scrolled.mockRestore(),
  }
}

describe('useKeepInView', () => {
  it('scrolls the popup into view, only as far as it has to, when it opens', () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    try {
      const { container } = render(<Popup open count={3} />)
      expect(scrolled).toHaveBeenCalledTimes(1)
      expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest' })
      expect(scrolled.mock.contexts[0]).toBe(container.firstElementChild)
    } finally {
      scrolled.mockRestore()
    }
  })

  // The box grows as the list arrives and shrinks as the search narrows it,
  // so a change in the options is a reason to look again.
  it('scrolls again when the number of options changes', () => {
    const scrolls = spyOnScrolls()
    try {
      const { rerender } = render(<Popup open count={0} />)
      rerender(<Popup open count={5} />)
      expect(scrolls.count).toBe(2)
      rerender(<Popup open count={2} />)
      expect(scrolls.count).toBe(3)
    } finally {
      scrolls.restore()
    }
  })

  // A render that changes nothing about the box — the active option moving
  // under the arrow keys, a keystroke that leaves the same matches — must not
  // scroll: after every render, it pulled the page back each time somebody
  // had scrolled it to look above the field.
  it('leaves the page alone on a render that changes neither', () => {
    const scrolls = spyOnScrolls()
    try {
      const { rerender } = render(<Popup open count={3} />)
      rerender(<Popup open count={3} note="the active option moved" />)
      rerender(<Popup open count={3} note="and again" />)
      expect(scrolls.count).toBe(1)
    } finally {
      scrolls.restore()
    }
  })

  it('does nothing while closed', () => {
    const scrolls = spyOnScrolls()
    try {
      const { rerender } = render(<Popup open={false} count={3} />)
      rerender(<Popup open={false} count={4} />)
      expect(scrolls.count).toBe(0)
      rerender(<Popup open count={4} />)
      expect(scrolls.count).toBe(1)
    } finally {
      scrolls.restore()
    }
  })
})
