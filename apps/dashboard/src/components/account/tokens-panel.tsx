import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useRevokeToken, useTokens } from '@/api/hooks/tokens'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { relativeTime } from '@/lib/relative-time'
import { NewTokenDialog } from './new-token-dialog'
import type { components } from '@/api/schema'

type PersonalTokenView = components['schemas']['PersonalTokenView']

/**
 * The credentials that are *you*, away from the browser (design §6).
 *
 * What is said above the list is the part that matters: a token is not a
 * narrowed-down key, it is the whole of what its owner may do, everywhere they
 * may do it. Somebody minting their first one should read that before they
 * choose an expiry, not afterwards.
 */
export function TokensPanel() {
  const tokens = useTokens()

  return (
    <section aria-labelledby="tokens-heading" className="flex flex-col gap-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-xl">
          <h2 id="tokens-heading" className="font-heading text-lg font-semibold">
            Personal access tokens
          </h2>
          <p className="text-sm text-muted-foreground">
            A token authenticates the command line as you, with every right you hold in every
            project, for as long as it lives. Give it an expiry, keep it somewhere only you can
            read, and revoke it here the moment it is loose.
          </p>
        </div>
        <NewTokenDialog />
      </div>

      <TokenList tokens={tokens} />
    </section>
  )
}

/** The four states of the list, given the one query the panel already made. */
function TokenList({ tokens }: { tokens: ReturnType<typeof useTokens> }) {
  if (tokens.isPending) return <LoadingState label="Loading tokens" />
  if (tokens.isError) {
    return <ErrorState error={tokens.error} onRetry={() => void tokens.refetch()} />
  }

  if (tokens.data.length === 0) {
    return (
      <EmptyState
        title="No tokens yet"
        description="Create one when you want to work from a terminal — the CLI takes it exactly where it takes an API key."
      />
    )
  }

  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-left text-sm">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Name
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Created
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Last used
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Expires
            </th>
            <th scope="col" className="px-4 py-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {tokens.data.map((token) => (
            <TokenRow key={token.id} token={token} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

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
      <td className="px-4 py-2">
        <span className={revoked ? 'font-medium line-through' : 'font-medium'}>{token.name}</span>
        <span className="block font-mono text-xs text-muted-foreground">{token.tokenId}</span>
      </td>
      <td className="px-4 py-2">
        <time dateTime={token.createdAt} title={token.createdAt}>
          {relativeTime(token.createdAt)}
        </time>
      </td>
      <td className="px-4 py-2">
        {token.lastUsedAt ? (
          <time dateTime={token.lastUsedAt} title={token.lastUsedAt}>
            {relativeTime(token.lastUsedAt)}
          </time>
        ) : (
          'Never'
        )}
      </td>
      <td className="px-4 py-2">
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
      <td className="px-4 py-2 text-right">
        {revoked ? (
          <Badge variant="outline" className="border-destructive/40 text-destructive">
            Revoked
          </Badge>
        ) : (
          <ConfirmDialog
            trigger={
              <Button variant="ghost" size="sm" aria-label={`Revoke ${token.name}`}>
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
