import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from './render'
import { ThemeToggle } from '@/components/theme-toggle'
import { readThemeChoice, THEME_STORAGE_KEY } from '@/lib/theme'

/**
 * A machine with a colour preference, and a way to change its mind.
 *
 * jsdom has no media queries at all — `test/setup.ts` stands in a permanent
 * "no" — so a test about following the system has to supply one. The listeners
 * are kept rather than ignored so the change can actually be delivered, which
 * is the half of this feature nothing else can reach.
 */
function systemPrefersDark(initial: boolean) {
  let dark = initial
  const listeners = new Set<() => void>()
  window.matchMedia = ((query: string) =>
    ({
      matches: query.includes('prefers-color-scheme: dark') ? dark : false,
      media: query,
      onchange: null,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList) as typeof window.matchMedia

  return {
    turnsDark(next: boolean) {
      dark = next
      act(() => listeners.forEach((listener) => listener()))
    },
  }
}

const isDark = () => document.documentElement.classList.contains('dark')
const openMenu = () => userEvent.click(screen.getByRole('button', { name: /^Theme:/ }))
const choose = (name: string) => userEvent.click(screen.getByRole('menuitemradio', { name }))

let restoreMatchMedia: typeof window.matchMedia

beforeEach(() => {
  restoreMatchMedia = window.matchMedia
})

afterEach(() => {
  window.matchMedia = restoreMatchMedia
  // The class is on the document, which no `cleanup` unmounts.
  document.documentElement.classList.remove('dark')
})

describe('choosing a theme', () => {
  it('follows the machine until somebody says otherwise', () => {
    systemPrefersDark(true)
    renderWithProviders(<ThemeToggle />)

    expect(isDark()).toBe(true)
    expect(screen.getByRole('button', { name: 'Theme: System' })).toBeInTheDocument()
  })

  it('keeps a dark theme for the next visit', async () => {
    systemPrefersDark(false)
    renderWithProviders(<ThemeToggle />)

    await openMenu()
    await choose('Dark')

    expect(isDark()).toBe(true)
    // Read back through the module rather than off the key, because what the
    // next page load does with it is the thing being promised.
    expect(readThemeChoice()).toBe('dark')
  })

  it('stores nothing for a person who goes back to the machine setting', async () => {
    systemPrefersDark(true)
    renderWithProviders(<ThemeToggle />)

    await openMenu()
    await choose('Light')
    expect(isDark()).toBe(false)

    await openMenu()
    await choose('System')

    // Absent rather than `'system'`: a stored value would pin somebody to what
    // the machine happened to be set to on the day they chose it.
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(isDark()).toBe(true)
  })

  it('follows a machine that turns dark while the page is open', () => {
    const machine = systemPrefersDark(false)
    renderWithProviders(<ThemeToggle />)
    expect(isDark()).toBe(false)

    machine.turnsDark(true)

    expect(isDark()).toBe(true)
  })

  it('leaves an explicit choice alone when the machine changes under it', async () => {
    const machine = systemPrefersDark(false)
    renderWithProviders(<ThemeToggle />)

    await openMenu()
    await choose('Light')
    machine.turnsDark(true)

    // "Light" is an answer, not a starting point: the operating system does not
    // get to overrule somebody who already said what they wanted.
    expect(isDark()).toBe(false)
  })

  it('still works where the browser refuses storage', async () => {
    systemPrefersDark(false)
    const refuse = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    }
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage')!
    Object.defineProperty(window, 'localStorage', {
      value: { getItem: refuse, setItem: refuse, removeItem: refuse, clear: refuse },
      configurable: true,
    })

    try {
      renderWithProviders(<ThemeToggle />)
      await openMenu()
      await choose('Dark')

      // The choice cannot outlive the page, and the page still works.
      expect(isDark()).toBe(true)
    } finally {
      Object.defineProperty(window, 'localStorage', real)
    }
  })
})
