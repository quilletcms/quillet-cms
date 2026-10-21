import { onTestFinished } from 'vitest'
import { act } from '@testing-library/react'

/**
 * A window of a given width, for the length of one test.
 *
 * jsdom has no media queries (`setup.ts` answers "no" to every one), so a
 * component that reads the width through `useMediaQuery` sees a wide window
 * unless a test says otherwise. This answers each query from its own
 * `max-width` — the only form the dashboard asks in — so every breakpoint
 * agrees about how wide the window is, rather than one query matching and the
 * rest saying "wide". The returned function changes the width while the page
 * is open and tells every listener, as a resize would; the real
 * `matchMedia` is put back when the test finishes.
 */
export function windowWidth(initial: number): (next: number) => void {
  const real = window.matchMedia
  let width = initial
  const listeners = new Set<() => void>()
  window.matchMedia = ((query: string) => {
    const max = Number(/max-width:\s*([\d.]+)px/.exec(query)?.[1] ?? Infinity)
    return {
      get matches() {
        return width <= max
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as unknown as MediaQueryList
  }) as typeof window.matchMedia
  onTestFinished(() => {
    window.matchMedia = real
  })
  return (next) =>
    act(() => {
      width = next
      listeners.forEach((listener) => listener())
    })
}
