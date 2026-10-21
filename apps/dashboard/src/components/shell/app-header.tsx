import type { ReactNode } from 'react'
import { usePerson } from '@/api/hooks/auth'
import { AccountLink } from '@/components/account-link'
import { QuilletLogo } from '@/components/brand/logo'
import { SignOutButton } from '@/components/sign-out-button'
import { ThemeToggle } from '@/components/theme-toggle'

/**
 * The header of the signed-in pages outside the project shell — the projects
 * list and the page that creates one — where there is no sidebar to hold the
 * session, so it lives here instead.
 *
 * One component for both so they cannot drift (spec §5.1). `crumbs` follow the
 * logo, for a page that is somewhere under the list; the list itself has none.
 */
export function AppHeader({ crumbs }: { crumbs?: ReactNode }) {
  const me = usePerson()
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <QuilletLogo />
        {crumbs}
      </div>
      {/* `min-w-0` on both sides so neither can hold the page wider than the
          window: they wrap onto two lines first, and then the email gives way.
          On a phone it is not shown at all — the actions need the width more
          than a reminder of who is signed in. */}
      <div className="flex min-w-0 items-center gap-2">
        <span className="hidden min-w-0 truncate text-sm text-muted-foreground sm:block">
          {me?.email}
        </span>
        <AccountLink />
        <ThemeToggle />
        <SignOutButton />
      </div>
    </header>
  )
}
