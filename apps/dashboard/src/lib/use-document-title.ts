import { useEffect } from 'react'

/** What the product is called, in the one place a tab can show it. */
export const APP_NAME = 'Quillet'

/**
 * Names the browser tab after the page being looked at.
 *
 * Every screen in the dashboard used to be called "Quillet", which is no help
 * at all to somebody with a document open in one tab and its translation in
 * the next — and it is the title that history, bookmarks and the window
 * switcher all read. The page's own name comes first for the same reason: a
 * tab is narrow, and what is left after it is truncated should be the part
 * that differs.
 *
 * Called with nothing on the screens that are not a page — a route still
 * loading, one that failed — so the title of the page somebody has just left
 * does not sit over the news that the next one did not arrive.
 */
export function useDocumentTitle(title?: string): void {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : APP_NAME
  }, [title])
}
