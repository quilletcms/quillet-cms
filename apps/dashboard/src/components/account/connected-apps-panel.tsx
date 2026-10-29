import { useState } from 'react'
import { cn } from 'cn'
import { errorMessage } from '@/api/errors'
import { useRemoveToken, useRevokeToken, useTokens } from '@/api/hooks/tokens'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SettingsRow } from '@/components/form/settings-row'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TableHead, WIDE_CELL } from '@/components/table-card'
import { API_URL_VAR, CREDENTIAL_VAR, appLabel } from '@/lib/connected-apps'
import { copy } from '@/lib/copy'
import { relativeTime } from '@/lib/relative-time'
import { ConnectAppButton, ConnectAppDialog } from './connect-app-dialog'
import type { components } from '@/api/schema'

type PersonalTokenView = components['schemas']['PersonalTokenView']

/** A token minted for an app, which is what the `app` field says. */
type ConnectedApp = PersonalTokenView & { app: NonNullable<PersonalTokenView['app']> }

/**
 * The AI assistants connected to Quillet — Claude, ChatGPT — and how to
 * connect another (design: the Account page's sections, dashboard redesign
 * §5.8).
 *
 * Each connection is a personal access token minted for that app: the same
 * credential a terminal holds, listed apart because the question is a
 * different one — not "which machine still has a token?" but "which
 * assistant can still act as me?" — and the answer to a connection gone wrong
 * is the same as for any token: revoke it, and the app is signed out at its
 * very next request.
 */
export function ConnectedAppsPanel() {
  const tokens = useTokens()

  return (
    <>
      <SettingsRow
        title={copy.connectedApps}
        description="An AI assistant reaches Quillet through its MCP server, signed in as you with a token minted here. Each app holds a token of its own, so one can be cut off without touching the others; revoke it and the app is signed out at its next request."
      >
        <ConnectAppDialog>
          <ConnectedAppList tokens={tokens} />
        </ConnectAppDialog>
      </SettingsRow>
      <HowToConnect />
    </>
  )
}

/**
 * The four states of the list, given the one query the Tokens page also
 * makes: it is the same list, kept to the tokens minted for an app.
 *
 * Connect an app is the page's one violet button, in one place at a time: in
 * the middle of the empty card, where it is the only thing to do, and above
 * the table once there is one.
 */
function ConnectedAppList({ tokens }: { tokens: ReturnType<typeof useTokens> }) {
  if (tokens.isPending) return <LoadingState label="Loading connected apps" />
  if (tokens.isError) {
    return <ErrorState error={tokens.error} onRetry={() => void tokens.refetch()} />
  }

  const apps = tokens.data.filter((token): token is ConnectedApp => token.app !== null)
  if (apps.length === 0) {
    return (
      <EmptyState
        className="border-0 px-0 py-6"
        title="No connected apps yet"
        description="Connect Claude, ChatGPT or another MCP client, and it can read and write your projects as you — until you revoke it here."
        action={<ConnectAppButton />}
      />
    )
  }

  return (
    <>
      <div className="flex justify-end">
        <ConnectAppButton />
      </div>
      <div className="relative -mx-5 -mb-5 overflow-x-auto border-t">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{copy.connectedApps}</caption>
          <TableHead className="text-on-muted">
            <tr>
              <th scope="col" className="px-5 py-2.5 font-medium">
                App
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Connected
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Last used
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Expires
              </th>
              <th scope="col" className="px-5 py-2.5">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </TableHead>
          <tbody className="divide-y">
            {apps.map((token) => (
              <ConnectedAppRow key={token.id} token={token} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

/** A cell only a wide window draws; below 640 px the row is stacked instead. */
const WIDE = cn(WIDE_CELL, 'whitespace-nowrap')

/**
 * One connected app.
 *
 * The buttons carry the connection's name — "Revoke Claude at work" — because
 * a column of identical buttons is one nobody reading with a screen reader
 * can tell apart. A revoked connection stays in the table with a badge, as a
 * revoked token does: "this app had access, and lost it then" is the whole
 * question somebody is asking after a leak. Remove is the second step, drawn
 * only once the first has been taken.
 */
function ConnectedAppRow({ token }: { token: ConnectedApp }) {
  const revoke = useRevokeToken()
  const remove = useRemoveToken()
  const [failure, setFailure] = useState<string | null>(null)
  const revoked = token.revokedAt !== null

  /** Runs one of the two mutations, keeping its message where the button is. */
  const attempt = async (run: () => Promise<unknown>) => {
    setFailure(null)
    try {
      await run()
    } catch (err) {
      // Rethrown so the dialog stays open: the message belongs where the
      // button that failed is, not on a page hidden behind it.
      setFailure(errorMessage(err))
      throw err
    }
  }

  return (
    <tr className={revoked ? 'text-muted-foreground' : undefined}>
      <td className="px-5 py-3">
        <span className={revoked ? 'font-medium line-through' : 'font-medium'}>{token.name}</span>
        <span className="block text-xs text-muted-foreground">
          {appLabel(token.app)}
          <span aria-hidden="true"> · </span>
          <span className="font-mono">{token.tokenId}</span>
        </span>
        <p data-testid="stacked" className="mt-0.5 text-xs text-muted-foreground sm:hidden">
          {[
            token.lastUsedAt ? `used ${relativeTime(token.lastUsedAt)}` : 'never used',
            token.expiresAt ? `expires ${relativeTime(token.expiresAt)}` : 'never expires',
          ].join(' · ')}
        </p>
      </td>
      <td className={WIDE}>
        <time dateTime={token.createdAt} title={token.createdAt}>
          {relativeTime(token.createdAt)}
        </time>
      </td>
      <td className={WIDE}>
        {token.lastUsedAt ? (
          <time dateTime={token.lastUsedAt} title={token.lastUsedAt}>
            {relativeTime(token.lastUsedAt)}
          </time>
        ) : (
          'Never'
        )}
      </td>
      <td className={WIDE}>
        {token.expiresAt ? (
          <time dateTime={token.expiresAt} title={token.expiresAt}>
            {relativeTime(token.expiresAt)}
          </time>
        ) : (
          'Never'
        )}
      </td>
      <td className="whitespace-nowrap px-5 py-3 text-right">
        {revoked ? (
          <span className="inline-flex items-center gap-2">
            <Badge variant="outline" className="border-destructive/40 text-destructive">
              Revoked
            </Badge>
            <ConfirmDialog
              trigger={
                <Button variant="ghost" size="sm" aria-label={`Remove ${token.name}`}>
                  Remove
                </Button>
              }
              title="Remove this connection?"
              target={`${token.name} · ${token.tokenId}`}
              description={`Its token was revoked ${relativeTime(token.revokedAt!)} and the app has been signed out since; it is only kept here as a record of what could act as you. Removing it takes it off this list for good.`}
              confirmLabel="Remove token"
              error={failure}
              onConfirm={() => attempt(() => remove.mutateAsync(token.id))}
              destructive
            />
          </span>
        ) : (
          <ConfirmDialog
            trigger={
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                aria-label={`Revoke ${token.name}`}
              >
                Revoke
              </Button>
            }
            title="Revoke this connection?"
            target={`${token.name} · ${token.tokenId}`}
            description="The app is signed out at its very next request and cannot sign back in with this token; connect it again for a new one. It does not undo what the app already did: keys it minted and members it added go on working, so check the project's keys and members too."
            confirmLabel="Revoke token"
            error={failure}
            onConfirm={() => attempt(() => revoke.mutateAsync(token.id))}
            destructive
          />
        )}
      </td>
    </tr>
  )
}

/**
 * How an app connects, said once beside the list rather than only inside
 * the dialog that mints the token — because the question is asked before
 * pressing the button, and asked again later by somebody who did not press
 * it.
 */
function HowToConnect() {
  return (
    <SettingsRow
      title="Connecting an app"
      description="The same two settings for every app: where Quillet is, and the token that signs in as you. The app's MCP server reads them exactly as the Quillet CLI does."
    >
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>
          Press <strong>Connect an app</strong>, choose the app and give the connection a name you
          will recognise here later.
        </li>
        <li>
          Copy the set-up it shows: <code className="font-mono text-xs">{API_URL_VAR}</code>, the
          address of this Quillet, and <code className="font-mono text-xs">{CREDENTIAL_VAR}</code>,
          the token id and secret joined by a colon. The secret is shown once.
        </li>
        <li>
          Put them where the app keeps its MCP servers: <strong>Claude Desktop</strong> in
          claude_desktop_config.json, from Settings › Developer › Edit Config;{' '}
          <strong>Claude Code</strong> with{' '}
          <code className="font-mono text-xs">claude mcp add</code>; <strong>ChatGPT</strong> from
          Settings › Connectors, pointed at a hosted copy of the server.
        </li>
      </ol>
      <p className="text-sm text-muted-foreground">
        To sign an app out, <strong>Revoke</strong> its token: the next request it makes is refused,
        with nothing to wait out. A revoked connection stays listed as a record until you{' '}
        <strong>Remove</strong> it.
      </p>
      <p className="text-sm text-muted-foreground">
        Quillet’s MCP server is not published yet. The token minted here is what it will sign in
        with, and the Quillet CLI takes the same two settings today.
      </p>
    </SettingsRow>
  )
}
