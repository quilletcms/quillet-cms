import { useCallback, useState } from 'react'

export type Layout = 'grid' | 'list'

/** Where one project's choice is remembered. */
export function layoutStorageKey(slug: string): string {
  return `quillet.media.layout.${slug}`
}

/**
 * Grid or list, remembered per project. Every read and write is guarded for
 * the reason `use-view-choice.ts` gives: `localStorage` throws in a browser
 * with site data blocked, and a remembered layout must never be the reason
 * a page fails to open.
 *
 * Per project rather than per person, because the answer depends on what is in
 * the library: a project of photographs is read as thumbnails and a project of
 * PDFs is read as a list of names.
 */
export function useLayoutChoice(slug: string): [Layout, (next: Layout) => void] {
  // Read once, at mount. The page is keyed by the project it is open on, so
  // opening another one is a fresh mount and a fresh read.
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      return window.localStorage.getItem(layoutStorageKey(slug)) === 'list' ? 'list' : 'grid'
    } catch {
      return 'grid'
    }
  })

  const choose = useCallback(
    (next: Layout) => {
      setLayout(next)
      try {
        window.localStorage.setItem(layoutStorageKey(slug), next)
      } catch {
        // Not remembered, and still the layout on screen.
      }
    },
    [slug],
  )

  return [layout, choose]
}
