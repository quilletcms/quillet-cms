import { useCallback, useState } from 'react'

/** The two ways of looking at one structured document. */
export type View = 'form' | 'json'

/** The tabs, in the order they are drawn — the form first, because it is the
 * one most documents open in. */
export const VIEWS: { value: View; label: string }[] = [
  { value: 'form', label: 'Form' },
  { value: 'json', label: 'JSON' },
]

/** What to say when the text in the JSON view is not JSON yet. */
export const FIX_THE_JSON = 'Fix the JSON first.'

/** Where one document's choice is remembered, per project and environment. */
export function viewStorageKey(slug: string, env: string, key: string): string {
  return `quillet.view.${slug}.${env}.${key}`
}

/**
 * What was remembered, or `null` for a document nobody has chosen a view for.
 *
 * Every read is guarded, because `localStorage` is not a dictionary: it throws
 * in a browser with site data blocked and in a private window that has run out
 * of quota. A remembered preference is a convenience, and a convenience must
 * never be the reason an editor fails to open.
 */
function readChoice(storageKey: string): View | null {
  try {
    const stored = window.localStorage.getItem(storageKey)
    return stored === 'form' || stored === 'json' ? stored : null
  } catch {
    return null
  }
}

function writeChoice(storageKey: string, view: View): void {
  try {
    window.localStorage.setItem(storageKey, view)
  } catch {
    // Nothing to do and nothing worth saying: the view is the one on screen
    // either way, and it will simply not be remembered next time.
  }
}

/**
 * Which view this document is open in, and how that survives closing it.
 *
 * The choice is held as "chosen or not" rather than as a view, so the default
 * can still arrive late: the schema is fetched, so whether a form is even
 * possible is not known on the first render, and a state initialised to `json`
 * would leave every simple document opening in the JSON view for ever.
 */
export function useViewChoice(storageKey: string, fallback: View) {
  // Read once. The editor is keyed by the document it is open on
  // (`docs.$.tsx`), so opening another one is a fresh mount and a fresh read
  // rather than a key this has to watch for changes.
  const [chosen, setChosen] = useState<View | null>(() => readChoice(storageKey))

  const choose = useCallback(
    (next: View) => {
      setChosen(next)
      writeChoice(storageKey, next)
    },
    [storageKey],
  )

  return { view: chosen ?? fallback, choose }
}
