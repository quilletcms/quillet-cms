import { createFileRoute } from '@tanstack/react-router'
import { usePerson } from '@/api/hooks/auth'
import { PasswordPanel } from '@/components/account/password-panel'
import { TokensPanel } from '@/components/account/tokens-panel'
import { PageHeader } from '@/components/page-header'
import { AppFrame } from '@/components/shell/app-frame'
import { copy } from '@/lib/copy'
import { useDocumentTitle } from '@/lib/use-document-title'

export const Route = createFileRoute('/_app/account')({
  component: AccountPage,
})

/**
 * The person, rather than any project of theirs.
 *
 * Outside the project shell on purpose: nothing here belongs to a project — a
 * token is the person, in all of them at once — so tabs naming one would be
 * saying something untrue about what is being changed. It sits under the
 * projects list's header for the same reason that page does (spec §5.8), and
 * the page header says who is signed in, since that is whose tokens these are.
 *
 * The rows are settings rows, as on a project's settings pages: the tokens,
 * and under them the password. In a parent of their own, because each row
 * draws the hairline under itself but the last.
 */
function AccountPage() {
  const me = usePerson()
  useDocumentTitle('Account')

  return (
    <AppFrame className="mx-auto max-w-4xl px-4 py-6 sm:p-8">
      <div className="border-b pb-6">
        <PageHeader
          title={copy.account}
          description={me?.email ? `Signed in as ${me.email}.` : undefined}
        />
      </div>
      <div>
        <TokensPanel />
        <PasswordPanel />
      </div>
    </AppFrame>
  )
}
