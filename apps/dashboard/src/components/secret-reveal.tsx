import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

interface SecretRevealProps {
  /** The string itself — the only time it will ever exist on this screen. */
  secret: string
  /** The sentence above it, in the words of whatever was just minted. */
  notice: string
  /** What it belongs to, under the field: a name and a public id. */
  caption: string
  /** Acknowledged — the one way out, and the only thing that closes the dialog. */
  onAcknowledge: () => void
}

/**
 * The one moment a credential's secret exists on screen (spec §9.1).
 *
 * Everything here is arranged around a single fact: the API will not show this
 * string again. So there is no X, no overlay to click through and no Escape —
 * the dialog that owns this ignores `onOpenChange` while it is up — and the
 * only control that closes it says what pressing it means. A person who dismissed
 * this by reflex would have to revoke the credential and mint another.
 *
 * The secret sits in a read-only input rather than in a paragraph so that
 * select-all, drag-select and a password manager's field detection all work on
 * it; the Copy button is for everybody else. It is read-only rather than
 * disabled because a disabled input cannot be focused, selected or copied from
 * by keyboard at all.
 */
export function SecretReveal({ secret, notice, caption, onAcknowledge }: SecretRevealProps) {
  const [copied, setCopied] = useState(false)

  async function onCopy() {
    try {
      await navigator.clipboard?.writeText(secret)
      setCopied(true)
    } catch {
      // Denied permission, or a browser without the API. Saying nothing is
      // right: the secret is on screen and selectable, which is the fallback
      // the button was a shortcut for.
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Announced politely rather than as an alert: nothing has gone wrong,
          and this has to be read before the button underneath it is pressed. */}
      <Banner tone="info">{notice}</Banner>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="minted-secret" className="text-sm font-medium">
          Secret
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="minted-secret"
            readOnly
            value={secret}
            spellCheck={false}
            className="font-mono"
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button type="button" variant="outline" onClick={() => void onCopy()}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{caption}</p>
      </div>

      <DialogFooter>
        <Button type="button" onClick={onAcknowledge}>
          I have copied the secret
        </Button>
      </DialogFooter>
    </div>
  )
}
