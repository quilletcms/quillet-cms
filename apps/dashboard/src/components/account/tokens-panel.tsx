import { useState } from 'react'
import { cn } from 'cn'
import { errorMessage } from '@/api/errors'
import { useRevokeToken, useTokens } from '@/api/hooks/tokens'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SettingsRow } from '@/components/form/settings-row'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TableHead, WIDE_CELL } from '@/components/table-card'
import { relativeTime } from '@/lib/relative-time'
import { NewTokenButton, NewTokenDialog } from './new-token-dialog'
import type { components } from '@/api/schema'

type PersonalTokenView = components['schemas']['PersonalTokenView']

/**
 * The credentials that are *you*, away from the browser (design §6), as a
 * settings row: what a token is on the left, the tokens in a card on the right
 * (dashboard redesign §5.8).
 *
 * What is said beside the list is the part that matters: a token is not a
 * narrowed-down key, it is the whole of what its owner may do, everywhere they
 * may do it. Somebody minting their first one should read that before they
 * choose an expiry, not afterwards.
 */
export function TokensPanel() {
  const tokens = useTokens()

  return (
    <SettingsRow
      title="Personal access tokens"
      description="A token authenticates the command line as you, with every right you hold in every project, for as long as it lives. Give it an expiry, keep it somewhere only you can read, and revoke it here the moment it is loose."
    >
      <NewTokenDialog>
        <TokenList tokens={tokens} />
      </NewTokenDialog>
    </SettingsRow>
  )
}

/**
 * The four states of the list, given the one query the panel already made.
 *
 * New token is the page's one violet button, in one place at a time: in the
 * middle of the empty card, where it is the only thing to do, and above the
 * table once there is one. Not while the list loads or has failed, when what
 * it would add to is not on the screen.
 */
function TokenList({ tokens }: { tokens: ReturnType<typeof useTokens> }) {
  if (tokens.isPending) return <LoadingState label="Loading tokens" />
  if (tokens.isError) {
    return <ErrorState error={tokens.error} onRetry={() => void tokens.refetch()} />
  }

  // A token minted for an app is listed under Connected apps instead: the
  // same credential, but the question somebody brings here — "which terminal
  // still has one?" — is not the one they bring there.
  const terminal = tokens.data.filter((token) => token.app === null)
  if (terminal.length === 0) {
    return (
      // The card is the frame already, so the empty state draws none of its own.
      <EmptyState
        className="border-0 px-0 py-6"
        title="No tokens yet"
        description="Create one when you want to work from a terminal — the CLI takes it exactly where it takes an API key."
        action={<NewTokenButton />}
      />
    )
  }

  return (
    <>
      <div className="flex justify-end">
        <NewTokenButton />
      </div>
      {/* To the card's edges, so the rows read as the card's own rather than
          a box inside a box; `relative` makes the scroller the containing
          block for the `sr-only` header inside it, as on the Keys page. */}
      <div className="relative -mx-5 -mb-5 overflow-x-auto border-t">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Personal access tokens</caption>
          {/* Tinted, so its words are on a muted surface: `text-on-muted`. */}
          <TableHead className="text-on-muted">
            <tr>
              <th scope="col" className="px-5 py-2.5 font-medium">
                Name
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Created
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
            {terminal.map((token) => (
              <TokenRow key={token.id} token={token} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

/**
 * A cell only a wide window draws. Below 640 px the row is stacked instead —
 * the name and token id, then the last use and the expiry on one muted line
 * (spec §3.6), which the name cell carries itself. Created stays a wide
 * window's: on a phone the two dates that answer "is this token still alive?"
 * are the ones worth the room.
 */
const WIDE = cn(WIDE_CELL, 'whitespace-nowrap')

/**
 * One token.
 *
 * The revoke button carries the token's name in its accessible name — "Revoke
 * laptop" — because a column of identical Revoke buttons is a column nobody
 * reading with a screen reader can tell apart, and this is the one irreversible
 * action on the screen.
 *
 * A revoked token stays in the table with a badge rather than disappearing:
 * "this token existed, and stopped working then" is the whole question somebody
 * is asking when they come here after a leak.
 */
function TokenRow({ token }: { token: PersonalTokenView }) {
  const revoke = useRevokeToken()
  const [failure, setFailure] = useState<string | null>(null)
  const revoked = token.revokedAt !== null

  return (
    <tr className={revoked ? 'text-muted-foreground' : undefined}>
      <td className="px-5 py-3">
        <span className={revoked ? 'font-medium line-through' : 'font-medium'}>{token.name}</span>
        <span className="block font-mono text-xs text-muted-foreground">{token.tokenId}</span>
        {/* On a phone, the columns that are not drawn, as one muted line —
            one string, so the row does not say a date twice to anybody
            reading the cells by text. */}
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
        {/* `relativeTime` declines in both directions, so an expiry ahead of
            us reads "in 3 months" and one behind us "3 months ago" — which is
            the difference between a live credential and a dead one, in the one
            column somebody reads to tell them apart. */}
        {token.expiresAt ? (
          <time dateTime={token.expiresAt} title={token.expiresAt}>
            {relativeTime(token.expiresAt)}
          </time>
        ) : (
          'Never'
        )}
      </td>
      <td className="w-12 px-5 py-3 text-right">
        {revoked ? (
          <Badge variant="outline" className="border-destructive/40 text-destructive">
            Revoked
          </Badge>
        ) : (
          <ConfirmDialog
            trigger={
              // Ghost in the destructive text colour, as Revoke is on the Keys
              // page: it says what it does without competing with New token,
              // and the confirmation's own button is the filled one.
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                aria-label={`Revoke ${token.name}`}
              >
                Revoke
              </Button>
            }
            title="Revoke this token?"
            target={`${token.name} · ${token.tokenId}`}
            description="Anything still authenticating with it starts getting 401s immediately, and this cannot be undone — create a new token instead. It does not reach what the token already did: keys it minted and members it added go on working, so check the project's keys and members too."
            confirmLabel="Revoke token"
            error={failure}
            onConfirm={async () => {
              setFailure(null)
              try {
                await revoke.mutateAsync(token.id)
              } catch (err) {
                // Rethrown so the dialog stays open: the message belongs where
                // the button that failed is, not on a page hidden behind it.
                setFailure(errorMessage(err))
                throw err
              }
            }}
            destructive
          />
        )}
      </td>
    </tr>
  )
}
