import { useState, type ReactNode } from 'react'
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
 *
 * The dialog wraps the list rather than sitting beside its button, and the
 * button is `NewTokenButton`, wherever the list puts it: in the empty card at
 * first, above the table once there is one. Minting the first token is what
 * moves it from one to the other, and a dialog that lived with the empty
 * card's button would go with that card — secret and all — the moment the
 * list refetched.
 */
export function NewTokenDialog({ children }: { children: ReactNode }) {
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
      {children}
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

/** What opens `NewTokenDialog`, from anywhere inside it. */
export function NewTokenButton() {
  return (
    <DialogTrigger asChild>
      <Button>
        <Plus aria-hidden="true" />
        New token
      </Button>
    </DialogTrigger>
  )
}
