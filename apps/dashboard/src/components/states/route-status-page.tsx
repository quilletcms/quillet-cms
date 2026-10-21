import type { ReactNode } from 'react'
import { QuilletLogo } from '@/components/brand/logo'
import { useDocumentTitle } from '@/lib/use-document-title'

/**
 * A whole page that is nothing but one message: a route still loading, or one
 * that could not load at all.
 *
 * The point of it is the `<main>`. When a loader throws or is still running,
 * the shell that would have drawn the header, the section tabs and the left
 * panel never renders — so without this the document has no landmarks
 * whatsoever, and somebody arriving on a project they are not a member of gets
 * a page a screen reader cannot navigate (spec §9.4). Every route-level pending, error and not-found
 * component goes through here for that reason.
 *
 * The logo is here for the sighted half of the same problem: these are the only
 * screens in the dashboard with no chrome at all, and a bare sentence on a
 * white page could have come from anywhere. It is the one thing on the page
 * that says which application failed to open, and it is not a link — the states
 * that have somewhere to send a person already offer it as a button, and the
 * ones that do not should not imply they do.
 *
 * The tab is named too, or renamed to nothing: a page that is still loading
 * has no name yet, and leaving the last page's name in the tab would have
 * somebody switch back to a window that is no longer showing what it says.
 */
export function RouteStatusPage({ title, children }: { title?: string; children: ReactNode }) {
  useDocumentTitle(title)
  return (
    <main className="mx-auto flex max-w-lg flex-col gap-6 p-6">
      <QuilletLogo />
      {children}
    </main>
  )
}
