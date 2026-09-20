import { useState } from 'react'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useDeliveries, type DeliveryStatus, type WebhookView } from '@/api/hooks/webhooks'
import { DeliveryRow } from './delivery-row'

/** The filter's options, in the sheet's words (spec §10.6). */
export const STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Waiting' },
  { value: 'delivering', label: 'Sending' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'failed', label: 'Failed' },
] as const

interface DeliveriesSheetProps {
  slug: string
  webhook: WebhookView
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The empty state's offer: the same gesture the row menu makes (§10.5). */
  onSendTest: () => void
}

/**
 * What this webhook has sent, and what happened to it (spec §10.6).
 *
 * Beside the table rather than instead of it, because the question being
 * answered — "did my publish reach the site?" — is asked about one row of a
 * list somebody is already looking at.
 */
export function DeliveriesSheet({
  slug,
  webhook,
  open,
  onOpenChange,
  onSendTest,
}: DeliveriesSheetProps) {
  const [status, setStatus] = useState<DeliveryStatus | undefined>(undefined)
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const deliveries = useDeliveries(slug, webhook.id, status, { enabled: open })

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-4 overflow-y-auto p-4 sm:max-w-xl">
        <SheetHeader className="p-0">
          <SheetTitle>Deliveries · {webhook.name}</SheetTitle>
          <SheetDescription>The last 30 days. Newest first.</SheetDescription>
        </SheetHeader>

        <label className="flex items-center gap-2 text-sm">
          Status
          <NativeSelect
            value={status ?? ''}
            onChange={(event) =>
              setStatus((event.target.value || undefined) as DeliveryStatus | undefined)
            }
          >
            {STATUS_FILTERS.map((filter) => (
              <option key={filter.value} value={filter.value}>
                {filter.label}
              </option>
            ))}
          </NativeSelect>
        </label>

        {/* One region for the whole list: a redelivery prepends a row, and the
            news is about the list rather than about the row it came from. */}
        <div role="status" aria-live="polite" aria-label="Deliveries" className="sr-only">
          {announcement}
        </div>

        {deliveries.isPending ? (
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            aria-label="Loading deliveries"
            className="flex flex-col gap-2"
          >
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : null}

        {deliveries.isError ? (
          <ErrorState error={deliveries.error} onRetry={() => deliveries.refetch()} />
        ) : null}

        {deliveries.isSuccess && deliveries.items.length === 0 ? (
          status === undefined ? (
            <EmptyState
              title="No deliveries yet"
              description="Deliveries appear here as events happen. Send a test event to see one now."
              action={
                <Button size="sm" onClick={onSendTest}>
                  Send test event
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="No deliveries match"
              description="Nothing here has that status."
              action={
                <Button variant="outline" size="sm" onClick={() => setStatus(undefined)}>
                  Show all
                </Button>
              }
            />
          )
        ) : null}

        {deliveries.items.length > 0 ? (
          <div className="flex flex-col gap-2">
            {deliveries.items.map((delivery) => (
              <DeliveryRow
                key={delivery.id}
                slug={slug}
                webhookId={webhook.id}
                delivery={delivery}
                onRedelivered={() => setAnnouncement('Queued a new delivery.')}
              />
            ))}
            {deliveries.hasNextPage ? (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={deliveries.isFetchingNextPage}
                  onClick={() => deliveries.fetchNextPage()}
                >
                  {deliveries.isFetchingNextPage ? 'Loading…' : 'Load more'}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
