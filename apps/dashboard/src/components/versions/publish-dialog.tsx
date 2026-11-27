import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { errorMessage, pathLedMessage } from '@/api/errors'
import { usePublishImpact } from '@/api/hooks/publishing'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { folderOf } from '@/lib/key'
import { documentPath } from '@/lib/tree'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']
type PublishImpactView = components['schemas']['PublishImpactView']

/** Rows listed before the summary starts counting; the API caps at 200 per hop. */
const MAX_LISTED = 50

/** A small count as a person says it; the numeral wherever there is no word for it. */
function inWords(count: number): string {
  return ['zero', 'one', 'two', 'three', 'four', 'five'][count] ?? String(count)
}

interface PublishDialogProps {
  slug: string
  env: string
  document: DocumentView
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Why the last publish failed, if it did; the caller owns the mutation. */
  error: string | null
  /**
   * The error's machine code, so a conflict can be answered rather than
   * retried: a publish refused because the draft moved on is a summary that has
   * gone out of date, and the only useful next step is a fresh one.
   */
  errorCode: string | null
  /** Called when that failure is answered, so the caller can clear the mutation. */
  onErrorCleared: () => void
  /** Given the version the summary showed — what the person actually reviewed. */
  onConfirm: (version: number) => void | Promise<void>
  /** The question, for a caller whose document is something more particular. */
  title?: string
  /**
   * What the caller knows that the summary does not, drawn above the lists and
   * announced with them — a data lake's fields that will be delivered empty
   * (design §5.4). Omitted, the dialog is exactly what it was without it.
   */
  notice?: ReactNode
  /**
   * Whether to say which locales are served this version by fallback. `false`
   * for a document that is never translated — a data lake — where the API
   * still counts every other locale as falling back, and the sentence would
   * promise readers a translation story that does not exist.
   */
  fallbacks?: boolean
}

/**
 * The question a publish asks first (feature review F1).
 *
 * What is about to happen is read from the API while the dialog is open, and
 * nothing is offered until it arrives: a Publish button that could be pressed
 * before the summary loaded would be a confirmation of nothing in particular.
 *
 * The whole answer is announced, not only the half that is flat text. The
 * description is a live region (`ConfirmDialog`), and the lists in `body` are a
 * second one of their own — so a person who cannot see the Publish button go
 * grey still hears the count, the list and, above all, "Publishing would be
 * refused:" and why.
 *
 * A refusal the API already knows about disables the button rather than
 * letting the press fail: the dialog is then the explanation, and the fix is
 * elsewhere — usually "publish the thing this points at first".
 *
 * A summary that failed to *re*fresh disables it too. The old answer is still
 * on screen, because throwing it away would leave the person staring at an
 * empty dialog; but it is an answer about a moment that has passed, and
 * confirming over it would be exactly the blind confirmation the retry exists
 * to prevent.
 */
export function PublishDialog({
  slug,
  env,
  document,
  open,
  onOpenChange,
  error,
  errorCode,
  onErrorCleared,
  onConfirm,
  title = 'Publish this document?',
  notice,
  fallbacks = true,
}: PublishDialogProps) {
  const impact = usePublishImpact(slug, env, document.key, document.locale, { enabled: open })
  const refused = (impact.data?.blockers.length ?? 0) > 0
  // Nothing to put in `body` at all for a document nothing points at and
  // nothing is blocking: an empty box under the description is a frame around
  // no answer.
  const hasLists = (impact.data?.affects.length ?? 0) > 0 || refused
  // A draft that moved on between the summary and the press. Nothing on screen
  // is wrong, it is simply about a version that is no longer the draft — so the
  // offer is a fresh summary rather than the same press again.
  const conflicted = errorCode === 'conflict'

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      target={`${document.key} (${document.locale})`}
      description={
        impact.data ? (
          <Summary impact={impact.data} fallbacks={fallbacks} />
        ) : impact.isError ? null : (
          'Checking what this changes…'
        )
      }
      body={
        // One live region for the notice and the lists, so what the caller
        // added is announced the way the API's answer is.
        notice || (impact.data && hasLists) ? (
          <div role="status">
            {notice}
            {impact.data && hasLists ? <Lists slug={slug} impact={impact.data} /> : null}
          </div>
        ) : undefined
      }
      action={
        conflicted ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              onErrorCleared()
              void impact.refetch()
            }}
          >
            Refresh summary
          </Button>
        ) : impact.isError ? (
          <Button variant="outline" size="sm" onClick={() => void impact.refetch()}>
            Try again
          </Button>
        ) : undefined
      }
      error={error ?? (impact.isError ? errorMessage(impact.error) : null)}
      // `isFetching` with the rest: the summary being fetched again — after a
      // conflict, above all — is a summary that is not the answer yet, and a
      // button that came back before it did would be confirming the old one.
      confirmDisabled={
        impact.data === undefined || impact.isFetching || impact.isError || conflicted || refused
      }
      confirmLabel="Publish"
      // The button is unavailable while `impact.data` is undefined, so by the
      // time this can run there is a summary and a version it was about.
      onConfirm={() => onConfirm(impact.data!.version)}
    />
  )
}

/**
 * What publishing would change, as flat text.
 *
 * Spans all the way down. This is rendered inside `ConfirmDialog`'s
 * description, which Radix wires as the dialog's `aria-describedby` and renders
 * as a `<p>` — so a `<ul>` or a `<div>` in here is a block inside a paragraph,
 * which is invalid HTML React warns about and which browsers repair by closing
 * the paragraph early. The lists live in `body` for that reason, and because
 * the links in them have to be reachable rather than read out as prose.
 */
function Summary({ impact, fallbacks }: { impact: PublishImpactView; fallbacks: boolean }) {
  return (
    <>
      <span className="block">
        {impact.status === 'unchanged'
          ? `Version ${impact.version} is already live. Publishing again changes nothing.`
          : `Version ${impact.version} goes live for readers.`}
      </span>
      {fallbacks && impact.fallbackLocales.length > 0 ? (
        <span className="mt-2 block">
          {impact.fallbackLocales.length === 1
            ? `Readers in ${impact.fallbackLocales[0]} get this version too: that locale has no published translation of its own.`
            : `Readers in ${impact.fallbackLocales.join(', ')} get this version too: those locales have no published translation of their own.`}
        </span>
      ) : null}
    </>
  )
}

/**
 * The two lists, each under the sentence that introduces it.
 *
 * Outside the description, so an affected document is a link somebody can
 * follow rather than a key they have to retype. Each opens in a new tab: the
 * review asks for a way to look at what a publish would change *without*
 * discarding the draft underneath, and a new tab is exactly that — the editor,
 * its unsaved guard and this very dialog are all still there afterwards.
 *
 * Inside a live region (the dialog's `body`), because the sentences that
 * introduce these lists came out here with them. "Publishing would be
 * refused:" is the reason the Publish button is unavailable, and a reason only
 * sighted people are given is not a reason. Polite, matching the
 * description's: it is the answer to a question already being waited for.
 */
function Lists({ slug, impact }: { slug: string; impact: PublishImpactView }) {
  const listed = impact.affects.slice(0, MAX_LISTED)
  const more = impact.affects.length - listed.length
  const count = impact.affects.length
  // Every number read off the answer rather than restated here: a dialog that
  // owned its own copy of the API's caps would go on claiming them after the
  // API changed its mind.
  const limits = impact.affectsTruncated
    ? `Showing the first ${listed.length}. The list stops at ${impact.affectsLimit} documents per level, ${inWords(impact.affectsDepth)} levels deep, so there may be more.`
    : more > 0
      ? `and ${more} more`
      : null

  return (
    <>
      {count > 0 ? (
        <>
          <p>
            {`It also updates ${count} live document${count === 1 ? '' : 's'} that use${count === 1 ? 's' : ''} this one:`}
          </p>
          <ul className="mt-1 list-disc pl-5 font-mono text-xs">
            {listed.map((row) => (
              <li key={`${row.key}@${row.locale}`}>
                <Link
                  to={documentPath(slug, row.key)}
                  search={(current) => ({
                    ...current,
                    locale: row.locale,
                    prefix: folderOf(row.key),
                  })}
                  target="_blank"
                  rel="noopener"
                  className="underline-offset-4 hover:underline"
                >{`${row.key} (${row.locale})`}</Link>
              </li>
            ))}
          </ul>
          {limits ? <p className="text-muted-foreground">{limits}</p> : null}
        </>
      ) : null}
      {impact.blockers.length > 0 ? (
        <>
          <p className="mt-2 text-destructive">Publishing would be refused:</p>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {impact.blockers.map((blocker) => (
              <li key={blocker.path}>
                {pathLedMessage(blocker.path, blocker.message)}
                {blocker.target === null ? null : (
                  <OpenTarget slug={slug} target={blocker.target} />
                )}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  )
}

/** The link a blocker about another document carries: that document, in a new tab. */
function OpenTarget({ slug, target }: { slug: string; target: string }) {
  return (
    <>
      {' '}
      <Link
        to={documentPath(slug, target)}
        search={(current) => ({ ...current, prefix: folderOf(target) })}
        target="_blank"
        rel="noopener"
        className="underline underline-offset-4"
      >{`Open ${target}`}</Link>
    </>
  )
}
