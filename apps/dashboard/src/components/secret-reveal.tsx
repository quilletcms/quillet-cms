import { useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'

interface SecretRevealProps {
  /** The string itself — the only time it will ever exist on this screen. */
  secret: string
  /** The sentence above it, in the words of whatever was just minted. */
  notice: string
  /** What it belongs to, under the field: a name and a public id. */
  caption: string
  /**
   * The code that verifies a delivery, **as the server sent it** — the string
   * on the webhook's own view (spec §4.3, §10.3), never a copy kept here.
   *
   * The arrangement is the point: one string lives in the API, is signed
   * against by the API's own suite, is quoted in the README by a test that
   * holds the two together, and is shown here. A second copy in this file
   * would be a fourth place for it to drift.
   *
   * Absent for a key, which has nothing to verify.
   */
  snippet?: string
  /** Acknowledged — the one way out, and the only thing that closes the dialog. */
  onAcknowledge: () => void
  /**
   * What goes with the secret, under it and above the one way out: the set-up
   * a connected app pastes, which quotes the secret and is therefore only
   * complete while the secret is on the screen.
   */
  children?: ReactNode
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
export function SecretReveal({
  secret,
  notice,
  caption,
  snippet,
  onAcknowledge,
  children,
}: SecretRevealProps) {
  const [copied, setCopied] = useState(false)
  const [copiedSnippet, setCopiedSnippet] = useState(false)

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

  async function onCopySnippet() {
    if (!snippet) return
    try {
      await navigator.clipboard?.writeText(snippet)
      setCopiedSnippet(true)
    } catch {
      // As above: the snippet is on screen and selectable.
    }
  }

  return (
    // `min-w-0`, because the dialog lays its children out in a grid and a grid
    // item's automatic minimum is its content: without it the snippet's
    // longest line set the column's width, the dialog scrolled sideways, and
    // the secret, the banner and both buttons were laid out at 812 px inside a
    // 384 px box. The `<pre>` scrolls instead, which is what it is for.
    <div className="flex min-w-0 flex-col gap-4">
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

      {snippet ? (
        // Open on arrival, because this is the moment the secret exists and
        // the code that uses it is what somebody is about to go and write.
        <details open className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">How to verify a delivery</summary>
          <div className="mt-3 flex flex-col gap-2">
            <p className="text-xs text-muted-foreground">{copy.verifyBeforeActing}</p>
            {/* Text, and never rendered as markup — the rule §7.2 sets for the
                response excerpt, and this follows it for the same reason. */}
            {/* A tab stop, because it scrolls: a region a pointer can scroll
                and a keyboard cannot is `scrollable-region-focusable`, and
                this one scrolls in both directions — the snippet's lines are
                longer than the dialog and taller than 16rem. */}
            <pre tabIndex={0} className="max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs">
              <code>{snippet}</code>
            </pre>
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void onCopySnippet()}
              >
                {copiedSnippet ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copiedSnippet ? 'Copied' : 'Copy snippet'}
              </Button>
            </div>
          </div>
        </details>
      ) : null}

      {children}

      <DialogFooter>
        <Button type="button" onClick={onAcknowledge}>
          I have copied the secret
        </Button>
      </DialogFooter>
    </div>
  )
}
