import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { SecretReveal } from '@/components/secret-reveal'
import { fileStem } from '@/lib/download-text'
import { copy } from '@/lib/copy'
import { NewKeyForm } from './new-key-form'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']
type MintedKeyView = components['schemas']['MintedKeyView']

interface NewKeyDialogProps {
  slug: string
  /** What a delivery key may be bound to. */
  environments: EnvironmentView[]
}

/**
 * Minting a key, in two acts: the form, and then the secret.
 *
 * The second act replaces the first inside the same dialog rather than opening
 * another, because the secret is the *result* of what was just filled in — and
 * because a dialog that closes and reopens gives the browser a moment in which
 * a stray Enter would dismiss the one thing that must not be dismissed.
 *
 * While the secret is showing, `onOpenChange` is ignored outright: no Escape,
 * no click on the overlay, and `showCloseButton` is off. The only way out is
 * the button that says what leaving means. Closing then clears the secret with
 * the dialog's contents, so it can never be shown a second time.
 */
export function NewKeyDialog({ slug, environments }: NewKeyDialogProps) {
  const [open, setOpen] = useState(false)
  const [minted, setMinted] = useState<MintedKeyView | null>(null)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (minted) return
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <Plus aria-hidden="true" />
          New key
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={minted === null}>
        <DialogHeader>
          <DialogTitle>{minted ? 'Your new key' : 'New key'}</DialogTitle>
          <DialogDescription>
            {minted
              ? 'This is the only time the secret is shown.'
              : 'A key authenticates something that is not a person: a build, a deployment, a site.'}
          </DialogDescription>
        </DialogHeader>

        {minted ? (
          <SecretReveal
            secret={minted.secret}
            notice={copy.secretShownOnce}
            caption={`${minted.name} · ${minted.kind} key`}
            // The id is public and in the table afterwards; the secret is
            // neither. Both are offered here because both are needed, and
            // this is the moment they go into a CI secret or an `.env`.
            identity={{ label: 'Key ID', value: minted.keyId, name: 'key ID' }}
            download={{
              identity: `quillet-key-${fileStem(minted.name, 'key')}-id.txt`,
              secret: `quillet-key-${fileStem(minted.name, 'key')}-secret.txt`,
            }}
            onAcknowledge={() => {
              setMinted(null)
              setOpen(false)
            }}
          />
        ) : (
          <NewKeyForm slug={slug} environments={environments} onMinted={setMinted} />
        )}
      </DialogContent>
    </Dialog>
  )
}
