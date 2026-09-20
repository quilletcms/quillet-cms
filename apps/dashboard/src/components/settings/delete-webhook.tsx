import { useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useDeleteWebhook, type WebhookView } from '@/api/hooks/webhooks'
import { ConfirmDialog } from '@/components/confirm-dialog'

interface DeleteWebhookProps {
  slug: string
  webhook: WebhookView
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * The one irreversible thing on this screen (spec §10.7).
 *
 * The log goes with the subscription — a deleted endpoint's history is nobody's
 * evidence, and the owner who deleted it is the only person who could have read
 * it (§3.1) — so the description says so rather than leaving it to be
 * discovered.
 */
export function DeleteWebhook({ slug, webhook, open, onOpenChange }: DeleteWebhookProps) {
  const remove = useDeleteWebhook(slug)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setFailure(null)
        onOpenChange(next)
      }}
      title={`Delete “${webhook.name}”?`}
      target={webhook.name}
      description="Its endpoint stops receiving events and its delivery log is removed. This cannot be undone."
      confirmLabel="Delete webhook"
      error={failure}
      destructive
      onConfirm={async () => {
        setFailure(null)
        try {
          await remove.mutateAsync(webhook.id)
          onOpenChange(false)
        } catch (err) {
          setFailure(errorMessage(err))
          throw err
        }
      }}
    />
  )
}
