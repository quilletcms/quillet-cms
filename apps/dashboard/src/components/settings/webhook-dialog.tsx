import { useState } from 'react'
import { SecretReveal } from '@/components/secret-reveal'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { copy } from '@/lib/copy'
import { WebhookForm } from './webhook-form'
import type { CreatedWebhookView, WebhookView } from '@/api/hooks/webhooks'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

interface WebhookDialogProps {
  slug: string
  environments: EnvironmentView[]
  /** The subscription being edited, or `null` for a new one. */
  webhook: WebhookView | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Making a webhook, in two acts: the form, and then the secret (spec §10.2,
 * §10.3).
 *
 * The second act replaces the first inside the same dialog rather than opening
 * another, for the reason the key dialog does it: the secret is the *result*
 * of what was just filled in, and a dialog that closes and reopens gives the
 * browser a moment in which a stray Enter would dismiss the one thing that
 * must not be dismissed. While the secret is showing, `onOpenChange` is
 * ignored outright — no Escape, no click on the overlay, no close button.
 *
 * An edit has one act: the API has no secret to give on a `PATCH` (§9.1).
 */
export function WebhookDialog({
  slug,
  environments,
  webhook,
  open,
  onOpenChange,
}: WebhookDialogProps) {
  const [created, setCreated] = useState<CreatedWebhookView | null>(null)
  const editing = webhook !== null

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (created) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={created === null} className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {created ? 'Your new webhook' : editing ? 'Edit webhook' : 'New webhook'}
          </DialogTitle>
          <DialogDescription>
            {created
              ? 'This is the only time the secret is shown.'
              : 'A webhook posts a small signed message to a URL you own whenever something here changes.'}
          </DialogDescription>
        </DialogHeader>

        {created ? (
          // `copy.webhookSecretShownOnce` and the verify snippet are Task 4's:
          // until it lands, the reveal says what every other minted credential
          // says.
          <SecretReveal
            secret={created.secret}
            notice={copy.secretShownOnce}
            caption={created.name}
            onAcknowledge={() => {
              setCreated(null)
              onOpenChange(false)
            }}
          />
        ) : (
          <WebhookForm
            slug={slug}
            environments={environments}
            webhook={webhook}
            onCreated={setCreated}
            onSaved={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
