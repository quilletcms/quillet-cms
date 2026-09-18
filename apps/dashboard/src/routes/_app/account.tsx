import { createFileRoute, Link } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { usePerson } from '@/api/hooks/auth'
import { TokensPanel } from '@/components/account/tokens-panel'
import { QuilletLogo } from '@/components/brand/logo'
import { SignOutButton } from '@/components/sign-out-button'
import { ThemeToggle } from '@/components/theme-toggle'
import { useDocumentTitle } from '@/lib/use-document-title'

export const Route = createFileRoute('/_app/account')({
  component: AccountPage,
})

/**
 * The person, rather than any project of theirs.
 *
 * Outside the project shell on purpose: nothing here belongs to a project — a
 * token is the person, in all of them at once — so a sidebar naming one would
 * be saying something untrue about what is being changed. It borrows the
 * projects page's own header for the same reason that page has one.
 */
function AccountPage() {
  const me = usePerson()
  useDocumentTitle('Account')

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <QuilletLogo />
        <div className="flex items-center gap-2">
          <span className="truncate text-sm text-muted-foreground">{me?.email}</span>
          <ThemeToggle />
          <SignOutButton />
        </div>
      </header>

      <div className="flex flex-col gap-1">
        <Link
          to="/"
          className="flex w-fit items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ChevronLeft aria-hidden="true" className="size-3.5" />
          All projects
        </Link>
        <h1 className="font-heading text-2xl font-semibold">Account</h1>
      </div>

      <TokensPanel />
    </main>
  )
}
