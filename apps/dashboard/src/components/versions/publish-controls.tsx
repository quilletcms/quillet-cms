import { useId, useRef, useState, type ReactNode } from 'react'
import { CircleCheck, CircleDashed, EllipsisVertical, TriangleAlert } from 'lucide-react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { PublishDialog } from '@/components/versions/publish-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/** Why Publish is unavailable, in the order the reasons apply. */
const SAVE_FIRST = 'Save first'
const NOTHING_SAVED = 'There is nothing saved to publish yet.'

interface PublishControlsProps {
  /** The project and environment the confirmation reads its summary from. */
  slug: string
  env: string
  /** The document as the API last described it — never a guess about it. */
  document: DocumentView
  /** Whether the editor is holding an edit the API has not seen. */
  dirty: boolean
  /**
   * Awaited, because the confirmation stays open until it lands and closes
   * only if it worked — a dialog that dismissed itself on a refusal would
   * leave the person with no answer at all.
   *
   * Given the version the confirmation summarised, so the publish is of what
   * the person read rather than of whatever a colleague saved meanwhile.
   */
  onPublish: (version: number) => void | Promise<void>
  onUnpublish: () => void | Promise<void>
  /**
   * Why the last publish failed, if it did — the same bargain `unpublishError`
   * makes, for the same reason: the dialog is in front of the overlay and a
   * banner behind one is a message nobody can read.
   */
  publishError?: string | null
  /**
   * The publish error's machine code, so the confirmation can tell a stale
   * summary — answered with a fresh one — from a failure a retry might fix.
   */
  publishErrorCode?: string | null
  /** Called when the publish confirmation closes, so the caller can clear it. */
  onPublishClosed?: () => void
  /**
   * Why the last unpublish failed, if it did. It belongs in the confirmation
   * rather than on the page: the dialog is what the person is looking at, and a
   * banner behind a modal is hidden from sight and from screen readers alike.
   */
  unpublishError?: string | null
  /** Called when the confirmation closes, so the caller can clear that failure. */
  onUnpublishClosed?: () => void
  /**
   * The project's default locale, so the confirmation can say what a reader
   * will be served instead. Omitted where it is not known, which only makes the
   * sentence less specific.
   */
  defaultLocale?: string
  /**
   * Whether to draw the pill saying what is live. The editor and the builder
   * both say it on the page bar's left instead, with the version in a tooltip
   * (spec §5.3, §5.5), so both pass `false`.
   */
  status?: boolean
  /** The publish confirmation's question; `PublishDialog`'s own when omitted. */
  publishTitle?: string
  /** The unpublish confirmation's question; "Unpublish this document?" when omitted. */
  unpublishTitle?: string
  /**
   * What the unpublish confirmation says happens; the document's own sentence
   * — what its readers get instead — when omitted.
   */
  unpublishDescription?: string
  /** Drawn first in the publish confirmation's lists — see `PublishDialog`'s `notice`. */
  publishNotice?: ReactNode
  /** Whether the publish confirmation names the locales served by fallback. */
  publishFallbacks?: boolean
  /**
   * What goes between the publishing-actions menu and Publish: the editor's
   * divider and Save, so the row reads "…", then Save, then Publish, with the
   * one primary action last (spec §5.3).
   */
  children?: ReactNode
}

/**
 * What is live, and the two buttons that change it (spec §9.1).
 *
 * The pill is derived from the fetched document on every render rather than set
 * by a publish that just succeeded: a pill that remembers what it asked for is
 * a pill that lies the moment somebody else publishes, or the call half-fails.
 * `publishedVersion` and `version` are two numbers the API already keeps, and
 * the three states are the three ways they can relate.
 *
 * Publishing is not offered for an unsaved draft. Publish sends the *saved*
 * head, so a button that stayed live while somebody typed would publish
 * something other than what is on screen — the reason is spelled out as the
 * button's description rather than left to a greyed-out rectangle (spec §9.4),
 * and the button stays in reach so the description can be heard.
 *
 * The button asks before it does anything (feature review F1). What a publish
 * reaches is not visible from the document it is pressed on: a component goes
 * live inside every page that inlines it, and the default locale is served to
 * every locale with no translation of its own. `PublishDialog` reads all of
 * that from the API and says it, so the press is a decision rather than a
 * guess.
 *
 * The menu comes before Publish, so the primary action is always the last
 * thing on the row, wherever the row is (spec §5.3).
 */
export function PublishControls({
  slug,
  env,
  document,
  dirty,
  onPublish,
  onUnpublish,
  publishError = null,
  publishErrorCode = null,
  onPublishClosed,
  unpublishError = null,
  onUnpublishClosed,
  defaultLocale,
  status = true,
  publishTitle,
  unpublishTitle = 'Unpublish this document?',
  unpublishDescription,
  publishNotice,
  publishFallbacks,
  children,
}: PublishControlsProps) {
  const [confirming, setConfirming] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const hintId = useId()
  // Where focus goes when the confirmation closes. Left to Radix it would go
  // to whatever had focus when the dialog opened — the menu item, which
  // closed with the menu — and a keyboard user would land on `<body>`. Back
  // to the menu after a Cancel or an Escape; after an unpublish that went
  // through, to Publish, because the menu is about to go with the thing it
  // was about — nothing is live any more — and focus on an element that
  // unmounts falls to `<body>` just the same.
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const publishButton = useRef<HTMLButtonElement>(null)
  const unpublished = useRef(false)

  const published = document.publishedVersion
  const live = published !== null
  const stale = live && published !== document.version
  const blocked = dirty ? SAVE_FIRST : document.version === null ? NOTHING_SAVED : null

  // Colour is never the only carrier (spec §9.4): each state has a word and an
  // icon of its own, and "unpublished changes" is a sentence rather than a tint
  // on the version number.
  const Icon = !live ? CircleDashed : stale ? TriangleAlert : CircleCheck

  return (
    <>
      {status ? (
        <span
          data-state={!live ? 'draft' : stale ? 'stale' : 'published'}
          className="flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs data-[state=stale]:border-amber-500/40 data-[state=stale]:text-amber-700 dark:data-[state=stale]:text-amber-400"
        >
          <Icon aria-hidden="true" className="size-3.5" />
          <span className="font-medium">{live ? `Published v${published}` : 'Draft'}</span>
          {stale ? (
            <>
              <span aria-hidden="true" className="text-muted-foreground">
                ·
              </span>
              <span>{copy.unpublishedChanges}</span>
            </>
          ) : null}
        </span>
      ) : null}

      {live ? (
        <>
          {/* Not modal, the trade every other menu in this dashboard makes
              and the last one that had not: a modal menu puts `aria-hidden`
              over everything behind it — nine live nodes here, focusable
              controls and all — which for a dialog is the point and for a
              two-item menu on one row is the whole screen going quiet. */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                ref={menuTrigger}
                variant="outline"
                size="icon-sm"
                aria-label="Publishing actions"
              >
                <EllipsisVertical aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {/* The menu closes on select and takes its children with it, so
                  the dialog is a sibling the item merely opens. */}
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
                Unpublish
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <ConfirmDialog
            open={confirming}
            onOpenChange={(next) => {
              setConfirming(next)
              // Closing settles the question either way: a failure the person
              // has read and walked away from should not be waiting for them
              // the next time they open it.
              if (!next) onUnpublishClosed?.()
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              const done = unpublished.current
              unpublished.current = false
              ;(done ? publishButton.current : menuTrigger.current)?.focus()
            }}
            error={unpublishError}
            title={unpublishTitle}
            target={`${document.key} (${document.locale})`}
            description={
              unpublishDescription ??
              (defaultLocale && defaultLocale !== document.locale
                ? `Readers will get the ${defaultLocale} version, or a 404 if there is none.`
                : 'Readers will get a 404 for this document until it is published again.')
            }
            confirmLabel="Unpublish"
            destructive
            onConfirm={async () => {
              await onUnpublish()
              unpublished.current = true
            }}
          />
        </>
      ) : null}

      {children}

      {/* `aria-disabled` rather than `disabled`, the trade Save makes: a
          keyboard user can still land on Publish and hear why it does
          nothing, and focus has somewhere to go after an unpublish takes
          the menu away — a `disabled` button cannot take focus, and the
          hand-off below would land on `<body>` with the draft dirty. The
          click is refused here instead. */}
      <Button
        ref={publishButton}
        size="sm"
        aria-disabled={blocked !== null || undefined}
        // 70 rather than 50, for the reason Save carries: `aria-disabled` is
        // not `disabled`, so axe does not exempt this button, and at half
        // opacity the primary pair measures 3.34:1. At 70% it is 6.43:1 and
        // still plainly dimmed.
        className="aria-disabled:opacity-70"
        title={blocked ?? undefined}
        // Only while it applies: a description that says "Save first" over an
        // enabled button is a rule nobody is being held to.
        aria-describedby={blocked === null ? undefined : hintId}
        onClick={() => {
          if (blocked === null) setPublishing(true)
        }}
      >
        Publish
      </Button>
      {blocked === null ? null : (
        <span id={hintId} className="sr-only">
          {blocked}
        </span>
      )}

      {/* Unconditionally, unlike the unpublish confirmation above: a draft
          nobody has published yet is exactly what Publish is for. Closed, it
          asks the API nothing — the query is `enabled` only while it is
          open. */}
      <PublishDialog
        slug={slug}
        env={env}
        document={document}
        open={publishing}
        onOpenChange={(next) => {
          setPublishing(next)
          // Closing settles the question either way, the rule the unpublish
          // confirmation already follows.
          if (!next) onPublishClosed?.()
        }}
        error={publishError}
        errorCode={publishErrorCode}
        // The same seam the close uses: clearing the mutation is what takes the
        // refusal off the screen, whether the person leaves or asks again.
        onErrorCleared={() => onPublishClosed?.()}
        onConfirm={async (version) => {
          await onPublish(version)
        }}
        title={publishTitle}
        notice={publishNotice}
        fallbacks={publishFallbacks}
      />
    </>
  )
}
