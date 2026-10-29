import { createFileRoute, Outlet } from '@tanstack/react-router'
import { usePerson } from '@/api/hooks/auth'
import { AccountPanel, AccountPanelToggle } from '@/components/account/account-sections'
import { PageHeader } from '@/components/page-header'
import { AppFrame } from '@/components/shell/app-frame'
import { copy } from '@/lib/copy'
import { useDocumentTitle } from '@/lib/use-document-title'

export const Route = createFileRoute('/_app/account')({
  component: AccountLayout,
})

/**
 * The person, rather than any project of theirs.
 *
 * Outside the project shell on purpose: nothing here belongs to a project — a
 * token is the person, in all of them at once — so tabs naming one would be
 * saying something untrue about what is being changed. It sits under the
 * projects list's header for the same reason that page does (spec §5.8), and
 * the page header says who is signed in, since that is whose settings these
 * are.
 *
 * The sections are the panel's list beside the page, the way a project's
 * settings sections are (§5.7): Tokens, then Password, each at its own
 * address under this one. The header is the layout's, so it stays put when
 * somebody moves between them, and each section draws its own settings rows
 * under it. In a narrow window the panel folds behind "Show Account" above
 * the header.
 */
function AccountLayout() {
  const me = usePerson()
  useDocumentTitle(copy.account)

  return (
    <AppFrame panel={<AccountPanel />} className="mx-auto max-w-4xl px-4 py-6 sm:p-8">
      <AccountPanelToggle />
      <div className="border-b pb-6">
        <PageHeader
          title={copy.account}
          description={me?.email ? `Signed in as ${me.email}.` : undefined}
        />
      </div>
      <Outlet />
    </AppFrame>
  )
}
