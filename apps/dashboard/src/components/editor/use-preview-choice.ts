import { useCallback, useState } from 'react'

/** Where one document's preview-pane choice is remembered, per project and environment. */
export function previewStorageKey(slug: string, env: string, key: string): string {
  return `quillet.preview.${slug}.${env}.${key}`
}

/**
 * What was remembered, or `null` for a document nobody has chosen for.
 *
 * Guarded the same way every `localStorage` read in this dashboard is
 * (`use-view-choice.ts`): it throws in a browser with site data blocked and in
 * a private window out of quota, and a remembered preference must never be why
 * an editor fails to open.
 */
function readChoice(storageKey: string): boolean | null {
  try {
    const stored = window.localStorage.getItem(storageKey)
    return stored === 'open' || stored === 'closed' ? stored === 'open' : null
  } catch {
    return null
  }
}

function writeChoice(storageKey: string, open: boolean): void {
  try {
    window.localStorage.setItem(storageKey, open ? 'open' : 'closed')
  } catch {
    // The pane on screen is the same either way; it will simply not be
    // remembered next time.
  }
}

/**
 * Whether the live pane is open on this document, and how that survives
 * closing it.
 *
 * `useViewChoice`'s shape (`use-view-choice.ts`) with a different key and a
 * boolean instead of a union: a page opens with the pane on, an ordinary
 * instance with it off (RULING 25), and a person's own choice — remembered per
 * document — outranks either default the next time they open it.
 *
 * `chosen` rather than baking `defaultOpen` into the initial state: whether
 * this document is a page can arrive late — `kindOf` reads it off the schema
 * listing, a second query — and a `useState(() => ... ?? defaultOpen)` would
 * freeze the wrong default for the document's whole time on screen if that
 * listing was not back on the first render. Recomputing `chosen ?? defaultOpen`
 * every render lets the true default catch up the moment it is known, for as
 * long as nobody has actually toggled the pane.
 */
export function usePreviewChoice(slug: string, env: string, key: string, defaultOpen: boolean) {
  const storageKey = previewStorageKey(slug, env, key)
  const [chosen, setChosen] = useState<boolean | null>(() => readChoice(storageKey))

  const toggle = useCallback(() => {
    setChosen((was) => {
      const next = !(was ?? defaultOpen)
      writeChoice(storageKey, next)
      return next
    })
  }, [storageKey, defaultOpen])

  return { open: chosen ?? defaultOpen, toggle }
}
