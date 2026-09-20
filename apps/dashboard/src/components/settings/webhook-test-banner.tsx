import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import type { DeliveryView, WebhookView } from '@/api/hooks/webhooks'

/** What the last "Send test event" is doing, or did (spec §10.5). */
export type TestResult = {
  kind: 'sending' | 'delivered' | 'failed'
  webhook: WebhookView
  text: string
}

/**
 * The sentence for a finished test event.
 *
 * `delivered` names the endpoint and how long it took, because the question
 * behind the button is "does this work?" and "204 in 143 ms" is the whole
 * answer; `failed` is the API's own sentence, unchanged, because it already
 * says which of the eight things went wrong (§6.4).
 *
 * `durationMs` is the API's own measurement of the attempt, read off the
 * delivery's `log` — `DeliveryView`, which the test route answers with, has no
 * duration on it (§9.1), and the round trip this browser measured would be the
 * attempt plus a hop of our own. `undefined` when that read did not happen or
 * did not land, and the sentence loses the clause rather than guessing.
 */
export function testResultText(
  webhook: WebhookView,
  delivery: DeliveryView,
  durationMs: number | undefined,
): string {
  if (delivery.status === 'delivered') {
    return durationMs === undefined
      ? `Delivered — ${webhook.name} answered ${delivery.lastCode}.`
      : `Delivered — ${webhook.name} answered ${delivery.lastCode} in ${durationMs} ms.`
  }
  return `Failed — ${delivery.lastError ?? 'The delivery did not complete.'}`
}

interface WebhookTestBannerProps {
  result: TestResult
  onViewDeliveries: () => void
}

/**
 * Where a test event's answer goes: one banner under the table, for the row it
 * was sent from (spec §10.5).
 *
 * One at a time, and a new send replaces the last — two banners about two
 * endpoints would be two answers to one question. `status` rather than an
 * alert even for a failure: the person pressed the button a second ago and is
 * looking at the place the answer appears; interrupting them with it would be
 * shouting the thing they asked for. `live` rather than a `role` of our own:
 * a failed banner carries "View deliveries", and with an action the `Banner`'s
 * region is the text inside it — a `role` here would have left an outer
 * `status` wrapped around an inner `alert`, two regions for one sentence.
 */
export function WebhookTestBanner({ result, onViewDeliveries }: WebhookTestBannerProps) {
  const tone = result.kind === 'delivered' ? 'success' : result.kind === 'failed' ? 'error' : 'info'
  return (
    <Banner
      tone={tone}
      live="status"
      aria-label="Test event"
      action={
        result.kind === 'failed' ? (
          <Button variant="outline" size="sm" onClick={onViewDeliveries}>
            View deliveries
          </Button>
        ) : undefined
      }
    >
      {result.text}
    </Banner>
  )
}
