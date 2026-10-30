import { useState, type ReactNode } from 'react'
import { Check, Copy, Download } from 'lucide-react'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import { downloadText } from '@/lib/download-text'

interface SecretRevealProps {
  /** The string itself — the only time it will ever exist on this screen. */
  secret: string
  /** The sentence above it, in the words of whatever was just minted. */
  notice: string
  /** What it belongs to, under the field: a name, and a public id when
   * `identity` does not already show it. */
  caption: string
  /**
   * The public half of the credential, shown as a field of its own above the
   * secret — a key's `keyId`, which is the Basic-auth username the secret is
   * the password for. Both halves are needed, and the moment of minting is
   * when both go into a CI secret or an `.env` file, so both are offered here
   * with a copy each. `name` is how the buttons say which half they act on:
   * "Copy key ID", beside "Copy secret".
   */
  identity?: { label: string; value: string; name: string }
  /**
   * File names to offer each half as a download under, `secret` and (when
   * `identity` is shown) `identity`. Absent, nothing is downloadable: a
   * webhook secret goes into a server's configuration by hand, and a file on
   * a laptop is not where it should rest.
   */
  download?: { identity?: string; secret: string }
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
  identity,
  download,
  snippet,
  onAcknowledge,
  children,
}: SecretRevealProps) {
  const [copiedSnippet, setCopiedSnippet] = useState(false)

  async function onCopySnippet() {
    if (!snippet) return
    try {
      await navigator.clipboard?.writeText(snippet)
      setCopiedSnippet(true)
    } catch {
      // Denied permission, or a browser without the API. Saying nothing is
      // right: the snippet is on screen and selectable, which is the fallback
      // the button was a shortcut for.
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

      {identity ? (
        <CredentialField
          id="minted-key-id"
          label={identity.label}
          value={identity.value}
          // Always said in full here: with two Copy buttons on one screen, the
          // one word alone names neither.
          name={identity.name}
          download={download?.identity}
        />
      ) : null}

      <CredentialField
        id="minted-secret"
        label="Secret"
        value={secret}
        // Spelled out only when there is another field to tell it from: alone,
        // "Copy" is already unambiguous, and is what every screen that shows
        // one secret has always said.
        name={identity ? 'secret' : undefined}
        download={download?.secret}
        caption={caption}
      />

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

/**
 * One half of a credential: a read-only field, a Copy, and a Download when
 * the half has a file name to go under.
 *
 * The value sits in a read-only input rather than in a paragraph so that
 * select-all, drag-select and a password manager's field detection all work on
 * it; the Copy button is for everybody else. It is read-only rather than
 * disabled because a disabled input cannot be focused, selected or copied from
 * by keyboard at all.
 *
 * `name` goes into the Copy button's accessible name — "Copy secret" — while
 * the button reads "Copy": the subject is right there in the label above, and
 * repeating it in print would cost width the dialog has not got on a phone.
 * The printed word is the first word of the label, as the content-name rule
 * asks.
 */
function CredentialField({
  id,
  label,
  value,
  name,
  download,
  caption,
}: {
  id: string
  label: string
  value: string
  name?: string
  download?: string
  caption?: string
}) {
  const [copied, setCopied] = useState(false)

  async function onCopy() {
    try {
      await navigator.clipboard?.writeText(value)
      setCopied(true)
    } catch {
      // Denied permission, or a browser without the API. Saying nothing is
      // right: the value is on screen and selectable, which is the fallback
      // the button was a shortcut for.
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          readOnly
          value={value}
          spellCheck={false}
          className="font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          type="button"
          variant="outline"
          aria-label={name ? `${copied ? 'Copied' : 'Copy'} ${name}` : undefined}
          onClick={() => void onCopy()}
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
        {download ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={`Download ${name ?? label.toLowerCase()}`}
            title={`Download ${name ?? label.toLowerCase()}`}
            onClick={() => downloadText(download, value)}
          >
            <Download aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {caption ? <p className="text-xs text-muted-foreground">{caption}</p> : null}
    </div>
  )
}
