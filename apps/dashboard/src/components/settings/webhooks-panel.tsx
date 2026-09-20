import { useState } from 'react'
import { Plus } from 'lucide-react'
import { errorMessage } from '@/api/errors'
import { useUpdateWebhook, useWebhooks, type WebhookView } from '@/api/hooks/webhooks'
import type { Role } from '@/api/hooks/members'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { RotateSecretDialog } from './rotate-secret-dialog'
import { WebhookDialog } from './webhook-dialog'
import { WebhookRow } from './webhook-row'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

/** What the panel is in the middle of, chosen from a row's menu or the header. */
export type WebhookAction =
  | { kind: 'create' }
  | {
      kind: 'edit' | 'rotate' | 'test' | 'deliveries' | 'off' | 'delete'
      webhook: WebhookView
    }

/** The sentence under the heading, and the one the empty state repeats the point of. */
const WHAT_A_WEBHOOK_IS =
  'Tell another system when content here changes. Every request is signed with the webhook’s secret.'

interface WebhooksPanelProps {
  slug: string
  /** What a webhook may be filtered to — the project's own environments. */
  environments: EnvironmentView[]
  /**
   * The caller's role, when the project has said. Webhooks are owner-only, so
   * a known non-owner is told which role this needs rather than shown a
   * listing the API is about to refuse.
   */
  role: Role | undefined
}

/**
 * Where a project says what to tell the outside world (spec §10.1).
 *
 * A known non-owner is answered here, before the listing is asked for — the
 * Keys pattern, and for the Keys reason: the API's own 403 stays the backstop
 * for a role the client could not work out, but a refusal that is knowable up
 * front is not a failure to load and must not be dressed as one.
 */
export function WebhooksPanel({ slug, environments, role }: WebhooksPanelProps) {
  if (role !== undefined && role !== 'owner') {
    return (
      <EmptyState
        title="You can't manage webhooks"
        description="You need the owner role to manage webhooks."
      />
    )
  }
  return <WebhooksTable slug={slug} environments={environments} />
}

function WebhooksTable({ slug, environments }: { slug: string; environments: EnvironmentView[] }) {
  const webhooks = useWebhooks(slug)
  const update = useUpdateWebhook(slug)
  const [action, setAction] = useState<WebhookAction | null>(null)
  const [resumeFailure, setResumeFailure] = useState<string | null>(null)
  const [resumed, setResumed] = useState<string | null>(null)

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-lg font-semibold">Webhooks</h2>
        <p className="max-w-xl text-sm text-muted-foreground">{WHAT_A_WEBHOOK_IS}</p>
      </div>
      <Button size="sm" onClick={() => setAction({ kind: 'create' })}>
        <Plus aria-hidden="true" />
        New webhook
      </Button>
    </div>
  )

  if (webhooks.isPending) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <LoadingState label="Loading webhooks" rows={3} />
      </div>
    )
  }
  if (webhooks.isError) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <ErrorState error={webhooks.error} onRetry={() => void webhooks.refetch()} />
      </div>
    )
  }

  async function resume(webhook: WebhookView) {
    setResumeFailure(null)
    setResumed(null)
    try {
      await update.mutateAsync({ id: webhook.id, body: { active: true } })
      // Said after the reason has gone, because the sentence is about what to
      // do next rather than about the row that just changed (§10.7).
      setResumed('Resumed. Redeliver anything it missed from its deliveries.')
    } catch (err) {
      setResumeFailure(errorMessage(err))
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {header}

      {resumeFailure ? <Banner tone="error">{resumeFailure}</Banner> : null}
      {/* Polite, and emptied by the next gesture: it is the answer to something
          the person already did rather than an interruption. */}
      <div role="status" aria-live="polite" className="sr-only">
        {resumed}
      </div>

      {webhooks.data.length === 0 ? (
        <EmptyState
          title="No webhooks yet"
          description="A webhook tells a site or a build server that something was published, so it can refresh what it cached. Add one for each system that needs to know."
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
                  URL
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Events
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Environments
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Last delivery
                </th>
                <th scope="col" className="px-4 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {webhooks.data.map((webhook) => (
                <WebhookRow
                  key={webhook.id}
                  webhook={webhook}
                  testing={false}
                  onResume={() => void resume(webhook)}
                  onAction={setAction}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* The gestures themselves. Task 5 renders 'test' and 'deliveries',
          Task 6 'off' and 'delete'; each adds its own branch here and nothing
          else to this file. */}
      {/* Rendered whether or not it is open — a `Dialog` with `open={false}`
          draws nothing — and keyed by what it is about, so a second Edit gets
          a form filled from that row rather than the first one's state. */}
      <WebhookDialog
        key={action?.kind === 'edit' ? action.webhook.id : 'new'}
        slug={slug}
        environments={environments}
        webhook={action?.kind === 'edit' ? action.webhook : null}
        open={action?.kind === 'create' || action?.kind === 'edit'}
        onOpenChange={(next) => {
          if (!next) setAction(null)
        }}
      />

      {action?.kind === 'rotate' ? (
        <RotateSecretDialog
          slug={slug}
          webhook={action.webhook}
          open
          onOpenChange={(next) => {
            if (!next) setAction(null)
          }}
        />
      ) : null}
    </div>
  )
}
