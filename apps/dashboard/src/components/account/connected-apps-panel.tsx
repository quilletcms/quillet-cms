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
import { scopeLabel } from '@/lib/connected-apps'
import { copy } from '@/lib/copy'
import { relativeTime } from '@/lib/relative-time'
import { ConnectAppButton, ConnectAppDialog } from './connect-app-dialog'
import type { components } from '@/api/schema'

type PersonalTokenView = components['schemas']['PersonalTokenView']

/** A token minted for an app, which is what the `app` field says. */
type ConnectedApp = PersonalTokenView & { app: NonNullable<PersonalTokenView['app']> }

/**
 * The AI assistants connected to Quillet — Claude, ChatGPT, LM Studio — and
 * how to connect another (design: the Account page's sections, dashboard
 * redesign §5.8; the MCP server's design §7.2).
 *
 * Each connection is a personal access token minted for that app — by the
 * approval page when the app connected by URL and signed in, or here by hand
 * for a client that takes a header — and scoped to what it may do: the same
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
        description="An AI assistant reaches Quillet through its MCP server, signed in as you with a token of its own, so one can be cut off without touching the others; revoke it and the app is signed out at its next request."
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
        description="Connect Claude, ChatGPT or another MCP client, and it can work in your projects as you, within the scopes you give it — until you revoke it here."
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
                Scopes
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
        <span className="block font-mono text-xs text-muted-foreground">{token.tokenId}</span>
        {/* Through the approval page: the token carries the OAuth client it
            was issued to. The design also names the client's redirect host
            here, which the token's view does not carry. */}
        {token.clientId !== null ? (
          <span className="block text-xs text-muted-foreground">connected by sign-in</span>
        ) : null}
        <p data-testid="stacked" className="mt-0.5 text-xs text-muted-foreground sm:hidden">
          {[
            token.lastUsedAt ? `used ${relativeTime(token.lastUsedAt)}` : 'never used',
            token.expiresAt ? `expires ${relativeTime(token.expiresAt)}` : 'never expires',
          ].join(' · ')}
        </p>
      </td>
      <td className={WIDE}>
        <Scopes scopes={token.scopes} />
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
 * What a connection may do, as the approval page names it: a badge per scope.
 * A connection minted before scopes existed — 1.2.0's, from the fixed app
 * list — may do everything its owner may, and says so as All rather than as
 * three badges that would suggest somebody chose them.
 */
function Scopes({ scopes }: { scopes: PersonalTokenView['scopes'] }) {
  if (scopes === null) return <Badge variant="outline">All</Badge>
  return (
    <span className="inline-flex flex-wrap gap-1">
      {scopes.map((scope) => (
        <Badge key={scope} variant="outline">
          {scopeLabel(scope)}
        </Badge>
      ))}
    </span>
  )
}

/**
 * How an app connects, said once beside the list rather than only inside
 * the dialog that does it — because the question is asked before pressing
 * the button, and asked again later by somebody who did not press it.
 */
function HowToConnect() {
  return (
    <SettingsRow
      title="Connecting an app"
      description="Every app reaches the same MCP server, at this Quillet’s address followed by /mcp."
    >
      <p className="text-sm">
        Most apps connect by URL: paste the address from <strong>Connect an app</strong> into the
        app, and it opens Quillet for you to sign in and approve what it may do.
      </p>
      <p className="text-sm">
        A client configured with a header instead — Claude Code, LM Studio — uses a token minted in
        the same dialog, with the scopes you tick; its secret is shown once.
      </p>
      <p className="text-sm text-muted-foreground">
        <strong>Revoke</strong> signs an app out at its next request, and keeps it listed as a
        record until you <strong>Remove</strong> it.
      </p>
    </SettingsRow>
  )
}
