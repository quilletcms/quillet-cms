import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useKeys, useRevokeKey } from '@/api/hooks/keys'
import type { Role } from '@/api/hooks/members'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import { relativeTime } from '@/lib/relative-time'
import { NewKeyDialog } from './new-key-dialog'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']
type KeyView = components['schemas']['KeyView']

interface KeysPanelProps {
  slug: string
  environments: EnvironmentView[]
  /**
   * The caller's role, when the project has said. Keys are owner-only, so a
   * known non-owner is told which role this needs rather than shown a listing
   * the API is about to refuse.
   */
  role: Role | undefined
}

/**
 * The credentials that reach this project without a person behind them
 * (spec §9.1).
 *
 * A known non-owner is answered here, before the listing is asked for: the
 * API's own 403 stays as the backstop for a role the client could not work
 * out, but a refusal that is knowable up front is not a failure to load and
 * must not be dressed as one — no alert, and no Try again, which is precisely
 * what would not help.
 */
export function KeysPanel({ slug, environments, role }: KeysPanelProps) {
  if (role !== undefined && role !== 'owner') {
    return (
      <EmptyState
        title="You can't manage API keys"
        description="You need the owner role to manage API keys."
      />
    )
  }
  return <KeysTable slug={slug} environments={environments} />
}

/**
 * The listing itself, for an owner or for a role nobody could work out.
 *
 * Revoked keys stay in the table with a badge rather than disappearing: "this
 * key existed, and stopped working then" is the whole question somebody is
 * asking when they come here after a leak.
 */
function KeysTable({ slug, environments }: Omit<KeysPanelProps, 'role'>) {
  const keys = useKeys(slug)

  if (keys.isPending) return <LoadingState label="Loading API keys" />
  if (keys.isError) return <ErrorState error={keys.error} onRetry={() => void keys.refetch()} />

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        {/* A key can never be an owner, so the CLI refuses to create an
            environment or mint a key with one. Somebody who has just met that
            refusal comes here, which makes this the place to say what would
            have worked. */}
        <p className="max-w-xl text-sm text-muted-foreground">{copy.tokensAreForPeople}</p>
        <NewKeyDialog slug={slug} environments={environments} />
      </div>

      {keys.data.length === 0 ? (
        <EmptyState
          title="No API keys yet"
          description="A key is how the CLI pushes content and how a site reads it. Mint one when something other than a person needs to reach this project."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Kind
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Scopes
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Environment
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Last used
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Created
                </th>
                <th scope="col" className="px-4 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {keys.data.map((key) => (
                <KeyRow key={key.id} slug={slug} apiKey={key} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/**
 * One key.
 *
 * The revoke button carries the key's name in its accessible name — "Revoke CI"
 * — because a column of identical "Revoke" buttons is a column nobody reading
 * with a screen reader can tell apart, and this is the one irreversible action
 * on the screen.
 */
/**
 * What this key can reach, in the person's terms.
 *
 * `env: null` is two different keys and the column must not fold them into
 * one: a key bound to no environment reaches every one of them, and a key
 * whose environment was deleted reached exactly that one and now reaches
 * nothing. `envDeleted` is what the API sends to tell them apart, and this is
 * the screen somebody reads to answer "what could this credential reach?" —
 * the one place a guess is worse than no answer.
 */
function scopeOf(apiKey: KeyView): string {
  if (apiKey.envDeleted) return 'Environment deleted'
  return apiKey.env ?? 'Every environment'
}

function KeyRow({ slug, apiKey }: { slug: string; apiKey: KeyView }) {
  const revoke = useRevokeKey(slug)
  const [failure, setFailure] = useState<string | null>(null)
  const revoked = apiKey.revokedAt !== null

  return (
    <tr className={revoked ? 'text-muted-foreground' : undefined}>
      <td className="px-4 py-2">
        <span className="font-medium">{apiKey.name}</span>
        <span className="block font-mono text-xs text-muted-foreground">{apiKey.keyId}</span>
      </td>
      <td className="px-4 py-2">{apiKey.kind}</td>
      <td className="px-4 py-2 font-mono text-xs">{apiKey.scopes.join(', ')}</td>
      <td className="px-4 py-2">{scopeOf(apiKey)}</td>
      <td className="px-4 py-2">
        {apiKey.lastUsedAt ? (
          <time dateTime={apiKey.lastUsedAt} title={apiKey.lastUsedAt}>
            {relativeTime(apiKey.lastUsedAt)}
          </time>
        ) : (
          'Never'
        )}
      </td>
      <td className="px-4 py-2">
        <time dateTime={apiKey.createdAt} title={apiKey.createdAt}>
          {relativeTime(apiKey.createdAt)}
        </time>
      </td>
      <td className="px-4 py-2 text-right">
        {revoked ? (
          // The destructive *variant* is a tinted background — `--destructive`
          // on `--destructive/10` measures **3.97:1** in Chrome, settled,
          // under the 4.5:1 twelve-pixel text owes anybody. The same red on
          // this panel's own ground is 4.77:1, which is the pairing the
          // instances sheet already switched to for exactly this reason.
          <Badge variant="outline" className="border-destructive/40 text-destructive">
            Revoked
          </Badge>
        ) : (
          <ConfirmDialog
            trigger={
              <Button variant="ghost" size="sm" aria-label={`Revoke ${apiKey.name}`}>
                Revoke
              </Button>
            }
            title="Revoke this API key?"
            target={`${apiKey.name} · ${apiKey.keyId}`}
            description="Anything still authenticating with it starts getting 401s immediately. This cannot be undone — mint a new key instead."
            confirmLabel="Revoke key"
            error={failure}
            onConfirm={async () => {
              setFailure(null)
              try {
                await revoke.mutateAsync(apiKey.keyId)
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
