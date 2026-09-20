import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useUpdateWebhook, type WebhookView } from '@/api/hooks/webhooks'
import { ConfirmDialog } from '@/components/confirm-dialog'

interface TurnOffWebhookProps {
  slug: string
  webhook: WebhookView
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Stopping a webhook (spec §10.7).
 *
 * Confirmed, and turning it back on is not, because the two are not
 * symmetrical: turning it off cancels the deliveries that were still waiting
 * to be retried (§6.5), and those are gone. Turning it on costs nothing and
 * asks nothing.
 */
export function TurnOffWebhook({ slug, webhook, open, onOpenChange }: TurnOffWebhookProps) {
  const update = useUpdateWebhook(slug)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setFailure(null)
        onOpenChange(next)
      }}
      title={`Turn off “${webhook.name}”?`}
      target={webhook.name}
      description="No new deliveries will be sent, and any still waiting are cancelled. You can turn it on again at any time."
      confirmLabel="Turn off"
      error={failure}
      onConfirm={async () => {
        setFailure(null)
        try {
          await update.mutateAsync({ id: webhook.id, body: { active: false } })
          onOpenChange(false)
        } catch (err) {
          setFailure(errorMessage(err))
          throw err
        }
      }}
    />
  )
}
