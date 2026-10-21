import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { errorMessage } from '@/api/errors'
import {
  deliveryQuery,
  useTestWebhook,
  useUpdateWebhook,
  useWebhooks,
  type WebhookView,
} from '@/api/hooks/webhooks'
import type { Role } from '@/api/hooks/members'
import { PageHeader } from '@/components/page-header'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { DeleteWebhook } from './delete-webhook'
import { DeliveriesSheet } from './deliveries-sheet'
import { RotateSecretDialog } from './rotate-secret-dialog'
import { TurnOffWebhook } from './turn-off-webhook'
import { WebhookDialog } from './webhook-dialog'
import { WebhookRow } from './webhook-row'
import { testResultText, WebhookTestBanner, type TestResult } from './webhook-test-banner'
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
      <div className="flex flex-col gap-6">
        <PageHeader title="Webhooks" description={WHAT_A_WEBHOOK_IS} />
        <EmptyState
          title="You can't manage webhooks"
          description="You need the owner role to manage webhooks."
        />
      </div>
    )
  }
  return <WebhooksTable slug={slug} environments={environments} />
}

function WebhooksTable({ slug, environments }: { slug: string; environments: EnvironmentView[] }) {
  const queryClient = useQueryClient()
  const webhooks = useWebhooks(slug)
  const update = useUpdateWebhook(slug)
  const test = useTestWebhook(slug)
  const [action, setAction] = useState<WebhookAction | null>(null)
  const [resumeFailure, setResumeFailure] = useState<string | null>(null)
  const [resumed, setResumed] = useState<string | null>(null)
  const [testing, setTesting] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<TestResult | null>(null)
  const [sheetFor, setSheetFor] = useState<WebhookView | null>(null)

  // The page header (dashboard redesign §5.7), drawn above the skeletons as
  // well as the table: New webhook needs nothing from the listing.
  const header = (
    <PageHeader
      title="Webhooks"
      description={WHAT_A_WEBHOOK_IS}
      actions={
        <Button onClick={() => setAction({ kind: 'create' })}>
          <Plus aria-hidden="true" />
          New webhook
        </Button>
      }
    />
  )

  if (webhooks.isPending) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <LoadingState label="Loading webhooks" rows={3} />
      </div>
    )
  }
  if (webhooks.isError) {
    return (
      <div className="flex flex-col gap-6">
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
      //
      // Two sentences for one request, because they answer two different
      // questions. A *paused* subscription has a log full of deliveries the
      // worker gave up on, and redelivering them is the next thing to do. One
      // an owner merely switched off has none: the outbox skips an inactive
      // subscription, so nothing was written while it was off and there is
      // nothing in its log to send again.
      setResumed(
        webhook.paused
          ? 'Resumed. Redeliver anything it missed from its deliveries.'
          : 'Turned on. New events will be delivered.',
      )
    } catch (err) {
      setResumeFailure(errorMessage(err))
    }
  }

  async function sendTest(webhook: WebhookView) {
    setTesting(webhook.id)
    setTestResult({
      kind: 'sending',
      webhook,
      text: `Sending a test event to ${webhook.name}…`,
    })
    try {
      const delivery = await test.mutateAsync(webhook.id)
      // The attempt's own duration, which only the detail view carries (§9.1).
      // One extra GET, and only for a `ping` somebody is standing in front of;
      // a failure to read it costs the clause and nothing else.
      let durationMs: number | undefined
      try {
        const detail = await queryClient.fetchQuery(deliveryQuery(slug, webhook.id, delivery.id))
        durationMs = detail.log[0]?.durationMs
      } catch {
        durationMs = undefined
      }
      setTestResult({
        kind: delivery.status === 'delivered' ? 'delivered' : 'failed',
        webhook,
        text: testResultText(webhook, delivery, durationMs),
      })
    } catch (err) {
      // A 422 about the body as a whole, a 429, or anything else: the API's
      // sentence, shown where the result of the attempt belongs (§10.5).
      setTestResult({ kind: 'failed', webhook, text: errorMessage(err) })
    } finally {
      setTesting(null)
    }
  }

  /**
   * The three gestures that are not dialogs, handled where they happen: a test
   * event is a request and a banner, and the deliveries sheet is its own
   * piece of state — neither is a `WebhookAction` the seam below can render.
   */
  function onAction(next: WebhookAction) {
    if (next.kind === 'test') void sendTest(next.webhook)
    else if (next.kind === 'deliveries') setSheetFor(next.webhook)
    // Turning it *on* asks nothing: nothing is lost by it, and the menu item
    // already said which way it goes for this row.
    else if (next.kind === 'off' && !next.webhook.active) void resume(next.webhook)
    else setAction(next)
  }

  return (
    <div className="flex flex-col gap-6">
      {header}

      {/* Directly after the header, which §10.5 draws under the table: a
          screen reader meets the answer to the thing it just asked for
          without walking the whole table to reach it, and the design's own
          placement is a matter of `order` rather than of DOM position. */}
      {testResult ? (
        <WebhookTestBanner
          result={testResult}
          onViewDeliveries={() => setSheetFor(testResult.webhook)}
        />
      ) : null}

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
        /* `relative`, so the scroller is the containing block for the
           `sr-only` text inside it. Those are positioned absolutely, and
           without a positioned ancestor they are laid out against the page —
           which put the Actions header's own label 80 px past the right edge
           of a 1024 px window and gave the whole settings page a horizontal
           scrollbar, while the table it belongs to scrolled quietly inside
           this box as intended. */
        <div className="relative overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Webhooks</caption>
            {/* An index table in a card (dashboard redesign §3.5), its header
                tinted; below 640 px only the name and the row menu keep a
                column, and `WebhookRow` puts the rest on one muted line. */}
            <thead className="hidden border-b bg-muted/40 text-xs text-on-muted sm:table-header-group">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Name
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  URL
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Events
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Environments
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Status
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Last delivery
                </th>
                <th scope="col" className="px-4 py-2.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            {/* No `divide-y`: a paused subscription is two `<tr>`s — the row
                and the reason it stopped — and a rule between every sibling
                would cut the two apart. `WebhookRow` draws its own. */}
            <tbody>
              {webhooks.data.map((webhook) => (
                <WebhookRow
                  key={webhook.id}
                  webhook={webhook}
                  testing={testing === webhook.id}
                  onResume={() => void resume(webhook)}
                  onAction={onAction}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* The gestures themselves, one branch each. */}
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

      {action?.kind === 'off' ? (
        <TurnOffWebhook
          slug={slug}
          webhook={action.webhook}
          open
          onOpenChange={(next) => {
            if (!next) setAction(null)
          }}
        />
      ) : null}

      {action?.kind === 'delete' ? (
        <DeleteWebhook
          slug={slug}
          webhook={action.webhook}
          open
          onOpenChange={(next) => {
            if (!next) setAction(null)
          }}
        />
      ) : null}

      {/* Keyed by the subscription it is about, so opening the sheet on a
          second webhook starts at "All" rather than under the filter the last
          one was left under. */}
      {sheetFor ? (
        <DeliveriesSheet
          key={sheetFor.id}
          slug={slug}
          webhook={sheetFor}
          open
          onOpenChange={(next) => {
            if (!next) setSheetFor(null)
          }}
          onSendTest={() => void sendTest(sheetFor)}
        />
      ) : null}
    </div>
  )
}
