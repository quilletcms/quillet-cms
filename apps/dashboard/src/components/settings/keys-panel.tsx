import { useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { errorMessage } from '@/api/errors'
import { useKeys, useRemoveKey, useRevokeKey } from '@/api/hooks/keys'
import type { Role } from '@/api/hooks/members'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TableCard, TableHead, WIDE_CELL } from '@/components/table-card'
import { copy } from '@/lib/copy'
import { relativeTime } from '@/lib/relative-time'
import { KeyGroupDialog } from './key-group-dialog'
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
 * The page's header, in every state it has (dashboard redesign §5.7): the
 * page named and explained whatever comes under it, and New key as its one
 * primary once there is a listing to add to.
 *
 * The second sentence is for somebody who arrived from a refusal: a key can
 * never be an owner, so the CLI refuses to create an environment or mint a key
 * with one, and this is the place to say what would have worked.
 */
function KeysHeader({ actions }: { actions?: ReactNode }) {
  return (
    <PageHeader
      title="Keys"
      description={`Keys let a site or a pipeline read and write this project. ${copy.tokensAreForPeople}`}
      actions={actions}
    />
  )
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
      <div className="flex flex-col gap-6">
        <KeysHeader />
        <EmptyState
          title="You can't manage API keys"
          description="You need the owner role to manage API keys."
        />
      </div>
    )
  }
  return <KeysTable slug={slug} environments={environments} />
}

/**
 * A cell only a wide window draws. Below 640 px the row is stacked instead —
 * the name and key id, then the kind, the scopes, the environment and the
 * last use on one muted line (spec §3.6), which the name cell carries itself.
 * Created stays a wide window's: on a phone the last use is the date that
 * answers "is this key still in use?".
 */
const WIDE = WIDE_CELL

/**
 * The listing itself, for an owner or for a role nobody could work out.
 *
 * Revoked keys stay in the table with a badge rather than disappearing: "this
 * key existed, and stopped working then" is the whole question somebody is
 * asking when they come here after a leak.
 *
 * An index table in a card (dashboard redesign §3.5), with a muted header row.
 */
function KeysTable({ slug, environments }: Omit<KeysPanelProps, 'role'>) {
  const keys = useKeys(slug)

  if (keys.isPending) {
    return (
      <div className="flex flex-col gap-6">
        <KeysHeader />
        <LoadingState label="Loading API keys" />
      </div>
    )
  }
  if (keys.isError) {
    return (
      <div className="flex flex-col gap-6">
        <KeysHeader />
        <ErrorState error={keys.error} onRetry={() => void keys.refetch()} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <KeysHeader actions={<NewKeyDialog slug={slug} environments={environments} />} />

      {keys.data.length === 0 ? (
        <EmptyState
          title="No API keys yet"
          description="A key is how the CLI pushes content and how a site reads it. Mint one when something other than a person needs to reach this project."
        />
      ) : (
        <TableCard>
          <table className="w-full text-left text-sm">
            <caption className="sr-only">API keys</caption>
            {/* Tinted, so its words are on a muted surface: `text-on-muted`
                (styles.css carries the measurement). */}
            <TableHead className="text-on-muted">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Name
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Kind
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Scopes
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Environment
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  {copy.access.keyGroupLabel}
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Last used
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Created
                </th>
                <th scope="col" className="px-4 py-2.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </TableHead>
            <tbody className="divide-y">
              {keys.data.map((key) => (
                <KeyRow key={key.id} slug={slug} apiKey={key} environments={environments} />
              ))}
            </tbody>
          </table>
        </TableCard>
      )}
    </div>
  )
}

/**
 * What this key can reach, in the person's terms.
 *
 * `env: null` is two different keys and the column must not fold them into
 * one: a key bound to no environment reaches every one of them, and a key
 * whose environment was deleted reached exactly that one and now reaches
 * nothing. `envDeleted` is what the API sends to tell them apart, and this is
 * the screen somebody reads to answer "what could this credential reach?" —
 * the one place a guess is worse than no answer.
 *
 * A bound key is named by its environment's display name, as the switcher and
 * Promote name it, and by its key only if the project's list has no such
 * environment.
 */
function scopeOf(apiKey: KeyView, environments: EnvironmentView[]): string {
  if (apiKey.envDeleted) return 'Environment deleted'
  if (apiKey.env === null) return 'Every environment'
  return environments.find((environment) => environment.key === apiKey.env)?.name ?? apiKey.env
}

/**
 * What this key reads beyond public content: its access group, for a delivery
 * key. A CLI key reads through the management API, which groups do not limit.
 */
function groupOf(apiKey: KeyView): string {
  if (apiKey.kind !== 'delivery') return copy.access.notForCli
  return apiKey.group ?? copy.access.publicOnly
}

/**
 * One key.
 *
 * The revoke button carries the key's name in its accessible name — "Revoke CI"
 * — because a column of identical "Revoke" buttons is a column nobody reading
 * with a screen reader can tell apart, and this is the one irreversible action
 * on the screen.
 */
function KeyRow({
  slug,
  apiKey,
  environments,
}: {
  slug: string
  apiKey: KeyView
  environments: EnvironmentView[]
}) {
  const revoke = useRevokeKey(slug)
  const remove = useRemoveKey(slug)
  const [failure, setFailure] = useState<string | null>(null)
  const revoked = apiKey.revokedAt !== null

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

  const lastUsed = apiKey.lastUsedAt ? (
    <time dateTime={apiKey.lastUsedAt} title={apiKey.lastUsedAt}>
      {relativeTime(apiKey.lastUsedAt)}
    </time>
  ) : (
    'Never'
  )

  return (
    <tr className={revoked ? 'text-muted-foreground' : undefined}>
      <td className="px-4 py-3">
        <span className="font-medium">{apiKey.name}</span>
        <span className="block font-mono text-xs text-muted-foreground">{apiKey.keyId}</span>
        {/* On a phone, the columns that are not drawn, as one muted line.
            One string rather than a span per value, so the row does not say
            its environment twice to anybody reading the cells by text. */}
        <p data-testid="stacked" className="mt-0.5 text-xs text-muted-foreground sm:hidden">
          {[
            apiKey.kind,
            apiKey.scopes.join(', '),
            scopeOf(apiKey, environments),
            ...(apiKey.kind === 'delivery' ? [groupOf(apiKey)] : []),
            apiKey.lastUsedAt ? `used ${relativeTime(apiKey.lastUsedAt)}` : 'never used',
          ].join(' · ')}
        </p>
      </td>
      <td className={WIDE}>
        <Badge variant="secondary">{apiKey.kind}</Badge>
      </td>
      <td className={cn(WIDE, 'font-mono text-xs')}>{apiKey.scopes.join(', ')}</td>
      <td className={WIDE}>{scopeOf(apiKey, environments)}</td>
      <td
        className={cn(
          WIDE,
          apiKey.kind === 'delivery' && apiKey.group !== null
            ? 'font-mono text-xs'
            : 'text-muted-foreground',
        )}
      >
        {groupOf(apiKey)}
      </td>
      <td className={cn(WIDE, 'whitespace-nowrap')}>{lastUsed}</td>
      <td className={cn(WIDE, 'whitespace-nowrap')}>
        <time dateTime={apiKey.createdAt} title={apiKey.createdAt}>
          {relativeTime(apiKey.createdAt)}
        </time>
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right">
        {revoked ? (
          <span className="inline-flex items-center gap-2">
            {/* The destructive *variant* is a tinted background — `--destructive`
                on `--destructive/10` measures **3.97:1** in Chrome, settled,
                under the 4.5:1 twelve-pixel text owes anybody. The same red on
                this panel's own ground is 4.77:1, which is the pairing the
                instances sheet already switched to for exactly this reason. */}
            <Badge variant="outline" className="border-destructive/40 text-destructive">
              Revoked
            </Badge>
            {/* The second step, offered only once the first has been taken: a
                revoked key is kept as evidence, and this is how an owner says
                the evidence has served its purpose. Muted rather than red,
                because nothing stops working — the key already answers 401. */}
            <ConfirmDialog
              trigger={
                <Button variant="ghost" size="sm" aria-label={`Remove ${apiKey.name}`}>
                  Remove
                </Button>
              }
              title="Remove this API key?"
              target={`${apiKey.name} · ${apiKey.keyId}`}
              description={`It was revoked ${relativeTime(apiKey.revokedAt!)} and has not worked since; it is only kept here as a record of what could reach this project. Removing it takes it off this list for good.`}
              confirmLabel="Remove key"
              error={failure}
              onConfirm={() => attempt(() => remove.mutateAsync(apiKey.keyId))}
              destructive
            />
          </span>
        ) : (
          <span className="inline-flex items-center gap-1">
            {/* A live delivery key moves between groups without being minted
              again; a revoked one authenticates nothing, and the API refuses
              to move it. */}
            {apiKey.kind === 'delivery' ? <KeyGroupDialog slug={slug} apiKey={apiKey} /> : null}
            <ConfirmDialog
              trigger={
                // Ghost in the destructive text colour (dashboard redesign
                // §5.7): it says what it does without competing with New key,
                // and the confirmation's own button is the filled one.
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  aria-label={`Revoke ${apiKey.name}`}
                >
                  Revoke
                </Button>
              }
              title="Revoke this API key?"
              target={`${apiKey.name} · ${apiKey.keyId}`}
              description="Anything still authenticating with it starts getting 401s immediately. This cannot be undone — mint a new key instead."
              confirmLabel="Revoke key"
              error={failure}
              onConfirm={() => attempt(() => revoke.mutateAsync(apiKey.keyId))}
              destructive
            />
          </span>
        )}
      </td>
    </tr>
  )
}
