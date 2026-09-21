import { useCallback, useState } from 'react'

/** The two ways of looking at one Markdown document. */
export type MarkdownMode = 'visual' | 'source'

/** Where the remembered mode lives — one key per document, per locale. */
const keyFor = (slug: string, documentKey: string, locale: string) =>
  `quillet.markdown-mode.${slug}.${documentKey}.${locale}`

/**
 * What was remembered, or `null` for a document nobody has chosen a mode for.
 *
 * Guarded, for the reason `use-view-choice.ts` gives: `localStorage` throws in
 * a browser with site data blocked and in a private window out of quota, and a
 * remembered preference must never be the reason an editor fails to open.
 */
function read(storageKey: string): MarkdownMode | null {
  try {
    const stored = window.localStorage.getItem(storageKey)
    return stored === 'visual' || stored === 'source' ? stored : null
  } catch {
    return null
  }
}

function write(storageKey: string, mode: MarkdownMode): void {
  try {
    window.localStorage.setItem(storageKey, mode)
  } catch {
    // Nothing to do and nothing worth saying: the mode is the one on screen
    // either way, and it will simply not be remembered next time.
  }
}

export interface MarkdownModeChoice {
  /** The mode actually on screen. */
  mode: MarkdownMode
  /** Somebody picking a mode; remembered. */
  setMode: (mode: MarkdownMode) => void
  /** What storage holds, whether or not this document can honour it. */
  remembered: MarkdownMode | null
}

/**
 * Which mode a Markdown document opens in, and how that survives closing it.
 *
 * Visual by default, because that is what the editor is for; remembered per
 * document and per locale, because a writer who keeps one page in Source —
 * a table they are aligning by hand, a fence full of templating — should not
 * have to say so on every visit, and because the same key in two locales is
 * two different bodies.
 *
 * **Representability outranks the memory.** A document holding something the
 * visual schema cannot hold opens in Source however firmly `visual` is written
 * down: somebody may have pasted raw HTML into Source and saved since, and the
 * stored preference is a preference while the check is a fact. The preference
 * is left alone rather than rewritten, so the document comes back to Visual on
 * its own the day the raw HTML comes out.
 */
export function useMarkdownMode(
  slug: string,
  documentKey: string,
  locale: string,
  representable: boolean,
): MarkdownModeChoice {
  const storageKey = keyFor(slug, documentKey, locale)
  // Read once. The editor is keyed by the document it is open on, so opening
  // another one is a fresh mount and a fresh read rather than a key this has
  // to watch for changes.
  const [remembered, setRemembered] = useState<MarkdownMode | null>(() => read(storageKey))

  const setMode = useCallback(
    (next: MarkdownMode) => {
      setRemembered(next)
      write(storageKey, next)
    },
    [storageKey],
  )

  return { mode: representable ? (remembered ?? 'visual') : 'source', setMode, remembered }
}
