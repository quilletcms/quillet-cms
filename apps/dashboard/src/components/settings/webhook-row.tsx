import { useId } from 'react'
import { cn } from 'cn'
import { CircleCheck, CirclePause, CircleSlash, type LucideIcon } from 'lucide-react'
import { eventLabel, MAX_CHIPS } from '@/lib/webhook-events'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { WIDE_CELL } from '@/components/table-card'
import { relativeTime } from '@/lib/relative-time'
import { WebhookRowMenu } from './webhook-row-menu'
import type { WebhookView } from '@/api/hooks/webhooks'
import type { WebhookAction } from './webhooks-panel'

/**
 * Which of the three states a webhook is in (spec §10.1).
 *
 * `paused` and `active: false` are two different facts and the column must not
 * fold them into one: the worker stopped this one after twenty failures and
 * has a reason to give, or somebody turned it off on purpose and there is
 * nothing to explain. The API sends `paused` exactly when it is the former.
 */
export function statusOf(webhook: WebhookView): {
  label: 'On' | 'Off' | 'Paused'
  icon: LucideIcon
} {
  if (webhook.paused) return { label: 'Paused', icon: CirclePause }
  return webhook.active ? { label: 'On', icon: CircleCheck } : { label: 'Off', icon: CircleSlash }
}

/**
 * The most recent attempt on anything this webhook sent, in one line.
 *
 * "Delivered · 204" rather than a bare code: a person reading this column is
 * answering "is it working?", and the word answers it before the number
 * qualifies it.
 */
export function lastDeliveryLine(webhook: WebhookView): string {
  const last = webhook.lastDelivery
  if (!last) return 'Never'
  const outcome = last.status === 'delivered' ? 'Delivered' : 'Failed'
  return last.code === null
    ? `${outcome} · ${relativeTime(last.at)}`
    : `${outcome} · ${last.code} · ${relativeTime(last.at)}`
}

/**
 * How wide a paused row's continuation has to be to span the table: Name, URL,
 * Events, Environments, Status, Last delivery and the actions column, which is
 * the header `WebhooksPanel` writes out above this.
 */
const COLUMNS = 7

/**
 * A cell only a wide window draws. Below 640 px the row is stacked instead —
 * the name, then the status and the last delivery on one muted line (spec
 * §3.6) — and the name cell carries that line itself.
 */
const WIDE = cn(WIDE_CELL, 'align-top')

interface WebhookRowProps {
  webhook: WebhookView
  /** True while this row's test event is in flight (§10.5). */
  testing: boolean
  /** Resuming is a `PATCH { active: true }` and needs no confirmation (§10.7). */
  onResume: () => void
  onAction: (action: WebhookAction) => void
}

/**
 * One subscription.
 *
 * The name is a button rather than text: the deliveries log is the most-read
 * thing on this screen — "did my publish reach the site?" — and one click is
 * the whole answer, with the same sheet behind the menu for anybody who looks
 * there first.
 */
export function WebhookRow({ webhook, testing, onResume, onAction }: WebhookRowProps) {
  const status = statusOf(webhook)
  const Icon = status.icon
  const shown = webhook.events.slice(0, MAX_CHIPS)
  const hidden = webhook.events.slice(MAX_CHIPS)
  const hiddenNames = hidden.map(eventLabel).join(', ')
  const hiddenId = useId()

  return (
    <>
      {/* The events a chip could not fit are in the row's accessible
          description as well as in the chip's tooltip (§10.1): a `title` is a
          pointer's affordance, and "+2 more" on its own tells somebody reading
          with a screen reader only that something was left out.

          The rule between rows is drawn here rather than by `divide-y` on the
          `<tbody>`, because a paused row is two `<tr>`s and that rule would
          otherwise cut between a subscription and its own reason. */}
      <tr
        className="border-t first:border-t-0"
        aria-describedby={hidden.length > 0 ? hiddenId : undefined}
      >
        <td className="px-4 py-3 align-top">
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 font-medium"
            onClick={() => onAction({ kind: 'deliveries', webhook })}
          >
            {webhook.name}
          </Button>
          {/* On a phone, what somebody comes to this row for — is it on, and
              did the last one land — as one muted line. One string rather than
              a span per value, so the row does not say its status twice to
              anybody reading the cells by text. */}
          <p data-testid="stacked" className="mt-0.5 text-xs text-muted-foreground sm:hidden">
            {`${status.label} · ${lastDeliveryLine(webhook)}`}
          </p>
        </td>
        <td className={WIDE}>
          {/* The full URL in `title` as well as on screen: it may be long, it
              wraps anywhere, and a path is sometimes the only thing telling two
              of these apart. */}
          <span
            className="block max-w-40 font-mono text-xs break-words [overflow-wrap:anywhere]"
            title={webhook.url}
          >
            {webhook.url}
          </span>
        </td>
        <td className={WIDE}>
          <div className="flex flex-wrap items-center gap-1">
            {shown.map((event) => (
              <Badge key={event} variant="secondary">
                {eventLabel(event)}
              </Badge>
            ))}
            {hidden.length > 0 ? (
              <>
                <Badge variant="outline" title={hiddenNames}>
                  +{hidden.length} more
                </Badge>
                <span id={hiddenId} className="sr-only">
                  Also sends {hiddenNames}.
                </span>
              </>
            ) : null}
          </div>
        </td>
        <td className={WIDE}>
          {webhook.envs === null ? (
            <span>All</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {webhook.envs.map((env) => (
                <Badge key={env} variant="outline">
                  {env}
                </Badge>
              ))}
            </div>
          )}
        </td>
        <td className={WIDE}>
          <Badge variant="outline" className="gap-1">
            <Icon aria-hidden="true" className="size-3.5" />
            {status.label}
          </Badge>
        </td>
        <td className={WIDE}>
          {webhook.lastDelivery ? (
            <time dateTime={webhook.lastDelivery.at} title={webhook.lastDelivery.at}>
              {lastDeliveryLine(webhook)}
            </time>
          ) : (
            'Never'
          )}
        </td>
        <td className="w-12 px-4 py-3 text-right align-top">
          <WebhookRowMenu webhook={webhook} testing={testing} onAction={onAction} />
        </td>
      </tr>
      {webhook.paused ? (
        /* The reason and its Resume are a row of their own, spanning the
           table, rather than a block under the Status badge: in the Status
           cell the sentence set that column's width, and the two columns to
           its right — "Last delivery" and the row menu, which is the only way
           to edit or delete — were pushed off a 1280 px window. Across the
           whole width it is also read the way it is written: one sentence,
           then the button that answers it. */
        <tr>
          <td colSpan={COLUMNS} className="px-4 pt-0 pb-3 align-top">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-muted-foreground">{webhook.paused.reason}</p>
              <Button
                variant="outline"
                size="sm"
                aria-label={`Resume ${webhook.name}`}
                onClick={onResume}
              >
                Resume
              </Button>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}
