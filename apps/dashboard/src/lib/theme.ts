import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

/**
 * Light, dark, or whichever the operating system is set to.
 *
 * The palette in `styles.css` has always had a full dark half — every token,
 * every `dark:` variant in the shadcn primitives — and nothing had ever put
 * the class on the document that turns it on. This is that switch.
 */
export type ThemeChoice = 'light' | 'dark' | 'system'

/**
 * Where the choice is kept.
 *
 * Spelled a second time in `index.html`, which reads it before the bundle
 * exists so the page is never painted in the wrong theme first. The two have to
 * agree; the comment there says so too.
 */
export const THEME_STORAGE_KEY = 'quillet.theme'

/** The class `styles.css` hangs its dark palette off, on the `<html>` element. */
const DARK_CLASS = 'dark'

const DARK_QUERY = '(prefers-color-scheme: dark)'

const CHOICES: readonly ThemeChoice[] = ['light', 'dark', 'system']

/** What each choice is called, wherever one has to be named to a person. */
export const themeLabels: Record<ThemeChoice, string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'System',
}

function isChoice(value: unknown): value is ThemeChoice {
  return CHOICES.includes(value as ThemeChoice)
}

/**
 * The stored choice, or `system`.
 *
 * Every read and write of storage is guarded: a browser can refuse it outright
 * — Safari in private browsing, a blocked third-party context — and a theme
 * switch is not worth an exception that takes the page down with it. Falling
 * back to the system preference is what somebody who cannot store a choice
 * would want anyway.
 */
export function readThemeChoice(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isChoice(stored) ? stored : 'system'
  } catch {
    return 'system'
  }
}

function storeThemeChoice(choice: ThemeChoice): void {
  try {
    // `system` is stored as the absence of a choice rather than as a value, so
    // a person who returns to it is back on the default rather than pinned to
    // whatever "system" meant on the day they chose it.
    if (choice === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY)
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice)
  } catch {
    // Nothing to do: the choice still applies for this page's lifetime.
  }
}

/** Puts the class on the document, or takes it off. */
export function applyThemeChoice(choice: ThemeChoice): void {
  const dark = choice === 'dark' || (choice === 'system' && window.matchMedia(DARK_QUERY).matches)
  document.documentElement.classList.toggle(DARK_CLASS, dark)
}

/**
 * The current choice and a way to change it.
 *
 * While the choice is `system` the hook listens to the media query, so somebody
 * whose machine turns dark at sunset gets a dashboard that does too without
 * reloading the page. The listener is only attached for that choice: an
 * explicit light or dark is not a question the operating system gets a vote on.
 */
export function useThemeChoice(): [ThemeChoice, (next: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(readThemeChoice)

  useEffect(() => {
    applyThemeChoice(choice)
    if (choice !== 'system') return
    const query = window.matchMedia(DARK_QUERY)
    const onChange = () => applyThemeChoice('system')
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [choice])

  const choose = useCallback((next: ThemeChoice) => {
    storeThemeChoice(next)
    setChoice(next)
  }, [])

  return [choice, choose]
}

/**
 * Whether the dark palette is in force *right now*.
 *
 * Read off the document rather than off the choice, because the two are not the
 * same question: `system` is an answer to "what did you pick" and not to "which
 * way round are the colours". Anything that has to be told the theme rather
 * than inheriting it — CodeMirror, which paints its own surface — needs the
 * second one.
 *
 * A `MutationObserver` on the one class that decides it, so this follows every
 * way the theme can change: the menu, the operating system turning dark at
 * sunset, and the script in `index.html` that runs before React exists.
 */
export function useIsDark(): boolean {
  return useSyncExternalStore(
    subscribeToTheme,
    () => document.documentElement.classList.contains(DARK_CLASS),
    // On a server there is no document and so no class; light is the half of
    // the palette a wrong guess degrades most gracefully into.
    () => false,
  )
}

function subscribeToTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}
