import { createFileRoute } from '@tanstack/react-router'
import { TokensPanel } from '@/components/account/tokens-panel'

export const Route = createFileRoute('/_app/account/tokens')({
  component: TokensSection,
})

/**
 * The person's personal access tokens, as the settings row the Account page
 * has always drawn them in. In a parent of its own, because a row draws the
 * hairline under itself but the last.
 */
function TokensSection() {
  return (
    <div>
      <TokensPanel />
    </div>
  )
}
