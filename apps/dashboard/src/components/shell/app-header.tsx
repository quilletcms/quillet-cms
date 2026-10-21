import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { QuilletMark } from '@/components/brand/logo'
import { ThemeToggle } from '@/components/theme-toggle'
import { AccountMenu } from './account-menu'

/**
 * The header of the signed-in pages outside a project — the projects list,
 * the page that creates one and the Account page (spec §5.1, §5.8).
 *
 * The project header's row with the project taken out: the same height, border
 * and spacing, the mark as the way home, and on the right the theme and the
 * account menu with the way out (§3.1). Moving between a project and the list
 * then changes what the row says, not where anything in it is. With no project
 * there is no environment or quick open for the account menu to carry on a
 * phone, so it holds the person alone.
 *
 * The mark is a link named "All projects", as it is inside a project, and the
 * word beside it is plain text: a link whose visible word is "Quillet" and
 * whose name is something else reads one thing and says another. `crumbs`
 * follow the word, for a page somewhere under the list; the list itself has
 * none.
 *
 * Nothing here is violet: the header is context, and the one violet button on
 * a page is the page's own (§4).
 */
export function AppHeader({ crumbs }: { crumbs?: ReactNode }) {
  return (
    <header className="flex h-14 min-w-0 shrink-0 items-center gap-2 border-b bg-background px-4 sm:gap-3">
      <Link
        to="/"
        className="flex shrink-0 items-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <QuilletMark id="app-header-mark" className="size-6.5" />
        <span className="sr-only">All projects</span>
      </Link>
      <span className="shrink-0 font-heading text-sm font-semibold tracking-tight">Quillet</span>
      {/* `min-w-0` so a long trail gives way before the person's controls do. */}
      {crumbs ? <div className="flex min-w-0 items-center gap-2 sm:gap-3">{crumbs}</div> : null}

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <ThemeToggle />
        <AccountMenu />
      </div>
    </header>
  )
}
