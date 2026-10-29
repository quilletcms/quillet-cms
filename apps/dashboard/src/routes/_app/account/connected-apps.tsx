import { createFileRoute } from '@tanstack/react-router'
import { ConnectedAppsPanel } from '@/components/account/connected-apps-panel'

export const Route = createFileRoute('/_app/account/connected-apps')({
  component: ConnectedAppsSection,
})

/**
 * The AI assistants connected to Quillet through MCP, each holding a token
 * minted for it, and how to connect another. Two settings rows in a parent
 * of their own, because a row draws the hairline under itself but the last.
 */
function ConnectedAppsSection() {
  return (
    <div>
      <ConnectedAppsPanel />
    </div>
  )
}
