import { useRef, useState } from 'react'
import { errorMessage } from '@/api/errors'
import { useRotateSecret, type CreatedWebhookView, type WebhookView } from '@/api/hooks/webhooks'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SecretReveal } from '@/components/secret-reveal'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { copy } from '@/lib/copy'

interface RotateSecretDialogProps {
  slug: string
  webhook: WebhookView
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * A new secret, and the day the old one keeps working (spec §9.4, §10.4).
 *
 * Confirmed rather than done on a click, because rotating twice inside the
 * overlap replaces the *first* old secret and a consumer still holding it
 * stops verifying — which the description says, since it is the one
 * consequence nobody would guess.
 *
 * Two dialogs rather than one with two acts, unlike the create: the question
 * is a `ConfirmDialog`, which owns its own button and error line, and the
 * answer is the reveal, which must not be dismissible. Swapping the contents
 * of a `ConfirmDialog` would mean reimplementing half of it here.
 */
export function RotateSecretDialog({ slug, webhook, open, onOpenChange }: RotateSecretDialogProps) {
  const rotate = useRotateSecret(slug)
  const [rotated, setRotated] = useState<CreatedWebhookView | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  /**
   * Whether the answer has arrived — as a ref, because it has to be readable
   * from a callback that was closed over before it did.
   */
  const revealing = useRef(false)

  if (rotated) {
    return (
      <Dialog open onOpenChange={() => {}}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Your new secret</DialogTitle>
            <DialogDescription>This is the only time the secret is shown.</DialogDescription>
          </DialogHeader>
          <SecretReveal
            secret={rotated.secret}
            notice={copy.webhookSecretShownOnce}
            caption={rotated.name}
            snippet={rotated.verifySnippet}
            onAcknowledge={() => {
              revealing.current = false
              setRotated(null)
              onOpenChange(false)
            }}
          />
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        // A `ConfirmDialog` closes itself the moment the confirmation
        // resolves — and here that resolution *is* the new secret. Passing
        // that close on would tell the panel to drop this dialog, taking the
        // one thing that is shown once with it, so the close that follows a
        // rotate is swallowed and the reveal's own button is the way out.
        if (!next && revealing.current) return
        if (!next) setFailure(null)
        onOpenChange(next)
      }}
      title={`Rotate the secret for “${webhook.name}”?`}
      target={webhook.name}
      description="The current secret keeps working for 24 hours, then only the new one does. Rotating again within that time replaces the old one at once."
      confirmLabel="Rotate secret"
      error={failure}
      onConfirm={async () => {
        setFailure(null)
        try {
          const secret = await rotate.mutateAsync(webhook.id)
          // Before the state, because `ConfirmDialog` closes itself as soon as
          // this returns and the flag is what that close is read against.
          revealing.current = true
          setRotated(secret)
        } catch (err) {
          // Rethrown so the dialog stays open: the message belongs where the
          // button that failed is, not on a page hidden behind it.
          setFailure(errorMessage(err))
          throw err
        }
      }}
    />
  )
}
