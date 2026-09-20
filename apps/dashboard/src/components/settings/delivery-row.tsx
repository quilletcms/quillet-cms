import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useDelivery, useRedeliver, type DeliveryView } from '@/api/hooks/webhooks'
import { eventLabel } from '@/lib/webhook-events'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { JUST_NOW, relativeTime } from '@/lib/relative-time'

/**
 * When the next attempt is due, in words (spec §10.6).
 *
 * `relativeTime` is written for the past and says "just now" for anything
 * inside a minute in either direction — which reads as a lie about an attempt
 * that has not happened yet, and "just now" is exactly where a waiting row
 * spends its first minute: the first retry is scheduled a minute out and a
 * redelivery is scheduled for the instant it is asked for. "Shortly" is the
 * same fact, forwards.
 */
function nextAttemptLine(iso: string): string {
  const when = relativeTime(iso)
  return when === JUST_NOW ? 'Next attempt shortly' : `Next attempt ${when}`
}

/** The four statuses of §3.2, in the words the sheet's filter uses (spec §10.6). */
export function deliveryStatusLabel(status: DeliveryView['status']): string {
  switch (status) {
    case 'pending':
      return 'Waiting'
    case 'delivering':
      return 'Sending'
    case 'delivered':
      return 'Delivered'
    default:
      return 'Failed'
  }
}

interface DeliveryRowProps {
  slug: string
  webhookId: string
  delivery: DeliveryView
  /** Announced by the sheet, which owns the live region for the whole list. */
  onRedelivered: () => void
}

/**
 * One delivery, and — when it is opened — everything the API kept about it
 * (spec §10.6).
 *
 * A `<details>` rather than a row that navigates: the log is read by scanning,
 * and the one row somebody wants to look inside is the one they stop at. The
 * detail is fetched when it opens and not before, because forty rows are forty
 * requests nobody asked for.
 */
export function DeliveryRow({ slug, webhookId, delivery, onRedelivered }: DeliveryRowProps) {
  const [open, setOpen] = useState(false)
  const detail = useDelivery(slug, webhookId, delivery.id, { enabled: open })
  const redeliver = useRedeliver(slug, webhookId)
  const [failure, setFailure] = useState<string | null>(null)

  const outcome = deliveryStatusLabel(delivery.status)
  const when = delivery.lastAttemptAt ?? delivery.createdAt

  return (
    <details
      role="group"
      className="rounded-lg border px-3 py-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      {/* `flex` rather than the default `list-item`, which is what keeps the
          disclosure triangle off a row that is already a line of badges. */}
      <summary className="flex cursor-pointer flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="secondary">{eventLabel(delivery.event)}</Badge>
          <Badge variant="outline">
            {delivery.lastCode === null ? outcome : `${outcome} · ${delivery.lastCode}`}
          </Badge>
          <span className="text-muted-foreground">
            Attempt {delivery.attempts} of {delivery.maxAttempts}
          </span>
          <time className="text-muted-foreground" dateTime={when} title={when}>
            {relativeTime(when)}
          </time>
          {delivery.status === 'pending' && delivery.nextAttemptAt ? (
            <span className="text-muted-foreground">{nextAttemptLine(delivery.nextAttemptAt)}</span>
          ) : null}
        </div>

        {/* In full, under the row and *inside* the summary: a truncated failure
            is a failure nobody can act on, and everything after a `<summary>`
            is hidden while the row is closed — which is every row somebody is
            scanning (§10.6). These sentences are one line each by design
            (§6.4). */}
        {delivery.lastError ? (
          <p className="text-xs text-muted-foreground">{delivery.lastError}</p>
        ) : null}
      </summary>

      <div className="mt-3 flex flex-col gap-3">
        {/* `open` as well as `isPending`: a query that was never enabled is
            pending too, and forty closed rows each claiming to be loading is
            forty sentences that are not true. */}
        {open && detail.isPending ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : null}
        {detail.isError ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm">{errorMessage(detail.error)}</p>
            <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>
              Retry
            </Button>
          </div>
        ) : null}
        {detail.data ? (
          <>
            <section className="flex flex-col gap-1">
              <h4 className="text-xs font-medium">Payload</h4>
              {/* A tab stop, for the reason the snippet's is: a region that
                  scrolls under a pointer and not under a keyboard is
                  `scrollable-region-focusable`. */}
              <pre tabIndex={0} className="max-h-56 overflow-auto rounded-md bg-muted p-2 text-xs">
                <code>{JSON.stringify(detail.data.payload, null, 2)}</code>
              </pre>
            </section>

            <section className="flex flex-col gap-1">
              <h4 className="text-xs font-medium">Attempts</h4>
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 font-medium">
                      When
                    </th>
                    <th scope="col" className="py-1 font-medium">
                      Code
                    </th>
                    <th scope="col" className="py-1 font-medium">
                      Problem
                    </th>
                    <th scope="col" className="py-1 font-medium">
                      Took
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.log.map((attempt, index) => (
                    <tr key={`${attempt.at}-${index}`}>
                      <td className="py-1">
                        <time dateTime={attempt.at} title={attempt.at}>
                          {relativeTime(attempt.at)}
                        </time>
                      </td>
                      <td className="py-1">{attempt.code ?? '—'}</td>
                      <td className="py-1">{attempt.error ?? '—'}</td>
                      <td className="py-1">{attempt.durationMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="flex flex-col gap-1">
              <h4 className="text-xs font-medium">Response</h4>
              {/* Text in a `<pre>`, never rendered: this is four kilobytes of
                  whatever somebody else's server said (§7.2). */}
              {detail.data.response ? (
                <pre
                  tabIndex={0}
                  className="max-h-40 overflow-auto rounded-md bg-muted p-2 text-xs"
                >
                  <code>{detail.data.response}</code>
                </pre>
              ) : (
                <p className="text-xs text-muted-foreground">No response body.</p>
              )}
            </section>

            {failure ? <p className="text-xs text-destructive">{failure}</p> : null}
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={redeliver.isPending}
                onClick={async () => {
                  setFailure(null)
                  try {
                    await redeliver.mutateAsync(delivery.id)
                    onRedelivered()
                  } catch (err) {
                    setFailure(errorMessage(err))
                  }
                }}
              >
                Redeliver
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </details>
  )
}
