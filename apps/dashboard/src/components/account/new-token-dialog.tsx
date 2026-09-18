import { useState } from 'react'
import { Plus } from 'lucide-react'
import { SecretReveal } from '@/components/secret-reveal'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { copy } from '@/lib/copy'
import { NewTokenForm } from './new-token-form'
import type { components } from '@/api/schema'

type MintedPersonalTokenView = components['schemas']['MintedPersonalTokenView']

/**
 * Minting a token, in two acts: the form, and then the secret.
 *
 * The same two-act dialog the Keys page uses, and for the same reasons: the
 * second act replaces the first inside one dialog because the secret is the
 * *result* of what was just filled in, and while it is showing `onOpenChange`
 * is ignored outright — no Escape, no click on the overlay, no close button.
 * The only way out is the button that says what leaving means.
 */
export function NewTokenDialog() {
  const [open, setOpen] = useState(false)
  const [minted, setMinted] = useState<MintedPersonalTokenView | null>(null)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (minted) return
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden="true" />
          New token
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={minted === null}>
        <DialogHeader>
          <DialogTitle>{minted ? 'Your new token' : 'New token'}</DialogTitle>
          <DialogDescription>
            {minted
              ? 'This is the only time the secret is shown.'
              : 'A token signs you in from a terminal: it is you, in every project you are a member of.'}
          </DialogDescription>
        </DialogHeader>

        {minted ? (
          <SecretReveal
            secret={minted.secret}
            notice={copy.tokenShownOnce}
            caption={`${minted.name} · ${minted.tokenId}`}
            onAcknowledge={() => {
              setMinted(null)
              setOpen(false)
            }}
          />
        ) : (
          <NewTokenForm onMinted={setMinted} />
        )}
      </DialogContent>
    </Dialog>
  )
}
