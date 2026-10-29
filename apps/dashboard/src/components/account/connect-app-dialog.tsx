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
import { Input } from '@/components/ui/input'
import { bearerOf, claudeCodeCommand, mcpJsonSnippet, mcpUrl } from '@/lib/connected-apps'
import { copy } from '@/lib/copy'
import { ConnectAppForm } from './connect-app-form'
import type { components } from '@/api/schema'

type MintedPersonalTokenView = components['schemas']['MintedPersonalTokenView']

/**
 * Connecting an app, the way most of them connect first (design §7.2): the
 * instance's MCP URL, to paste into the app, which then sends the person here
 * to sign in and approve. Below it, for the clients that take a header
 * instead of signing in, a token minted on the spot — and, once it is, the
 * second act: the bearer value and the two snippets that quote it.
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
  // Where this dashboard is served from is where the MCP server is: the two
  // share an origin whenever one process serves both, and a split deployment
  // routes `/mcp` on the same host.
  const origin = window.location.origin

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
            {minted ? `${minted.name} is ready to connect` : 'Connect an app'}
          </DialogTitle>
          <DialogDescription>
            {minted
              ? 'This is the only time the token is shown. Paste it, or one of the set-ups below, into the app before closing this.'
              : 'An app signs in to Quillet’s MCP server as you, with a token of its own that you can revoke here.'}
          </DialogDescription>
        </DialogHeader>

        {minted ? (
          <MintedSetup
            origin={origin}
            minted={minted}
            onAcknowledge={() => {
              setMinted(null)
              setOpen(false)
            }}
          />
        ) : (
          <>
            <ConnectByUrl origin={origin} />
            <Section title="Or mint a token for a header-configured client">
              <p className="text-xs text-muted-foreground">
                For a client that is given a header rather than signing in — Claude Code, LM Studio.
              </p>
              <ConnectAppForm onMinted={setMinted} />
            </Section>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** A titled part of the dialog: a region named by its heading. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3">
      <h3 id={titleId} className="text-sm font-medium">
        {title}
      </h3>
      {children}
    </section>
  )
}

/**
 * The URL, and where each kind of app takes it. Nothing here is secret: the
 * URL is the same for everybody on this instance, and what makes a
 * connection *yours* is the sign-in the app sends you to.
 */
function ConnectByUrl({ origin }: { origin: string }) {
  const url = mcpUrl(origin)
  return (
    <Section title="Connect by URL">
      <div className="flex items-center gap-2">
        {/* Read-only rather than text, so select-all and drag-select work on
            it as they do on the secret; the button is for everybody else. */}
        <Input
          aria-label="MCP URL"
          readOnly
          value={url}
          spellCheck={false}
          className="font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
        <CopyButton text={url} label="Copy URL" copiedLabel="Copied URL" />
      </div>
      <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
        <li>
          Claude Desktop or claude.ai: Settings › Connectors › Add custom connector, paste the URL,
          then sign in and approve when asked.
        </li>
        <li>
          ChatGPT: Settings › Connectors › Create, paste the URL, then sign in and approve when
          asked.
        </li>
        <li>
          Any other MCP client: add a remote server with this URL; it will open Quillet to sign in.
        </li>
      </ol>
    </Section>
  )
}

/**
 * The second act: the bearer value once, and the two set-ups that quote it.
 *
 * The snippets live inside the reveal because each is complete only while
 * the secret is on the screen. Each `<pre>` is a tab stop, because it scrolls
 * sideways — the header line is longer than the dialog — and a region a
 * pointer can scroll and a keyboard cannot is `scrollable-region-focusable`.
 */
function MintedSetup({
  origin,
  minted,
  onAcknowledge,
}: {
  origin: string
  minted: MintedPersonalTokenView
  onAcknowledge: () => void
}) {
  const bearer = bearerOf(minted.tokenId, minted.secret)
  return (
    <SecretReveal
      secret={bearer}
      notice={copy.tokenShownOnce}
      caption={`${minted.name} · ${minted.tokenId}`}
      onAcknowledge={onAcknowledge}
    >
      <Snippet
        title="Claude Code"
        text={claudeCodeCommand(origin, bearer)}
        copyLabel="Copy command"
        copiedLabel="Copied command"
      />
      <Snippet
        title="mcp.json (LM Studio and others)"
        text={mcpJsonSnippet(origin, bearer)}
        copyLabel="Copy JSON"
        copiedLabel="Copied JSON"
      />
    </SecretReveal>
  )
}

function Snippet({
  title,
  text,
  copyLabel,
  copiedLabel,
}: {
  title: string
  text: string
  copyLabel: string
  copiedLabel: string
}) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
    >
      <h3 id={titleId} className="text-sm font-medium">
        {title}
      </h3>
      <pre tabIndex={0} className="max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs">
        <code>{text}</code>
      </pre>
      <div>
        <CopyButton text={text} label={copyLabel} copiedLabel={copiedLabel} size="sm" />
      </div>
    </section>
  )
}

/** Puts `text` on the clipboard, and says so on the button once it has. */
function CopyButton({
  text,
  label,
  copiedLabel,
  size,
}: {
  text: string
  label: string
  copiedLabel: string
  size?: 'sm'
}) {
  const [copied, setCopied] = useState(false)

  async function onCopy() {
    try {
      await navigator.clipboard?.writeText(text)
      setCopied(true)
    } catch {
      // Denied permission, or a browser without the API. The text is on the
      // screen and selectable, which is what the button was a shortcut for.
    }
  }

  return (
    <Button type="button" variant="outline" size={size} onClick={() => void onCopy()}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? copiedLabel : label}
    </Button>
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
