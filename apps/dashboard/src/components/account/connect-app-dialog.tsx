import { useId, useState, type ReactNode } from 'react'
import { Check, Copy, Plus } from 'lucide-react'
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
import { appLabel, setupFor, type Credential } from '@/lib/connected-apps'
import { copy } from '@/lib/copy'
import { ConnectAppForm } from './connect-app-form'
import type { components } from '@/api/schema'
import type { TokenApp } from '@/api/hooks/tokens'

type MintedPersonalTokenView = components['schemas']['MintedPersonalTokenView']

/**
 * Connecting an app, in two acts: the form, and then the secret with the
 * set-up that quotes it.
 *
 * The same two-act dialog the Tokens page uses, for the same reasons: the
 * second act replaces the first because the secret is the *result* of what
 * was just filled in, and while it shows `onOpenChange` is ignored — no
 * Escape, no overlay click, no close button. The only way out is the button
 * that says what leaving means. The dialog wraps the list rather than sitting
 * beside its button, because connecting the first app moves the button from
 * the empty card to above the table, and a dialog that lived with the empty
 * card would go with it — secret and all — the moment the list refetched.
 */
export function ConnectAppDialog({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [minted, setMinted] = useState<MintedPersonalTokenView | null>(null)
  const app: TokenApp = minted?.app ?? 'other'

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
          <DialogTitle>
            {minted ? `${appLabel(app)} is ready to connect` : 'Connect an app'}
          </DialogTitle>
          <DialogDescription>
            {minted
              ? 'This is the only time the secret is shown. Paste the set-up below into the app before closing this.'
              : 'The app signs in as you through Quillet’s MCP server, with a token of its own that you can revoke here.'}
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
          >
            <AppSetup
              app={app}
              credential={{
                apiUrl: window.location.origin,
                tokenId: minted.tokenId,
                secret: minted.secret,
              }}
            />
          </SecretReveal>
        ) : (
          <ConnectAppForm onMinted={setMinted} />
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * What to paste where, for the app that was chosen: the steps in the app's
 * own words, and the snippet with the credential filled in.
 *
 * A region named for the app, so it is found by name among the dialog's
 * other landmarks. The snippet quotes the secret, which is why it lives
 * inside the reveal: it is complete only while the secret is on the screen.
 */
function AppSetup({ app, credential }: { app: TokenApp; credential: Credential }) {
  const titleId = useId()
  const [copied, setCopied] = useState(false)
  const setup = setupFor(app, credential)

  async function onCopy() {
    try {
      await navigator.clipboard?.writeText(setup.snippet)
      setCopied(true)
    } catch {
      // Denied permission, or a browser without the API. The snippet is on
      // the screen and selectable, which is what the button was a shortcut for.
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
    >
      <h3 id={titleId} className="text-sm font-medium">
        Set up {appLabel(app)}
      </h3>
      <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
        {setup.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      {/* A tab stop, because it scrolls sideways: the credential line is
          longer than the dialog, and a region a pointer can scroll and a
          keyboard cannot is `scrollable-region-focusable`. */}
      <pre tabIndex={0} className="max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs">
        <code>{setup.snippet}</code>
      </pre>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => void onCopy()}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? 'Copied set-up' : 'Copy set-up'}
        </Button>
      </div>
    </section>
  )
}

/** What opens `ConnectAppDialog`, from anywhere inside it. */
export function ConnectAppButton() {
  return (
    <DialogTrigger asChild>
      <Button>
        <Plus aria-hidden="true" />
        Connect an app
      </Button>
    </DialogTrigger>
  )
}
