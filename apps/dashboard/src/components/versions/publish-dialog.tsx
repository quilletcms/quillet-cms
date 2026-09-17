import { errorMessage, pathLedMessage } from '@/api/errors'
import { usePublishImpact } from '@/api/hooks/publishing'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']
type PublishImpactView = components['schemas']['PublishImpactView']

/** Rows listed before the summary starts counting; the API caps at 200 per hop. */
const MAX_LISTED = 50

interface PublishDialogProps {
  slug: string
  env: string
  document: DocumentView
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Why the last publish failed, if it did; the caller owns the mutation. */
  error: string | null
  onConfirm: () => void | Promise<void>
}

/**
 * The question a publish asks first (feature review F1).
 *
 * What is about to happen is read from the API while the dialog is open, and
 * nothing is offered until it arrives: a Publish button that could be pressed
 * before the summary loaded would be a confirmation of nothing in particular.
 * The description is a live region (`ConfirmDialog`), so a screen reader hears
 * the answer swap in.
 *
 * A refusal the API already knows about disables the button rather than
 * letting the press fail: the dialog is then the explanation, and the fix is
 * elsewhere — usually "publish the thing this points at first".
 */
export function PublishDialog({
  slug,
  env,
  document,
  open,
  onOpenChange,
  error,
  onConfirm,
}: PublishDialogProps) {
  const impact = usePublishImpact(slug, env, document.key, document.locale, { enabled: open })
  const problems = impact.data ? Object.entries(impact.data.problems) : []
  const refused = problems.length > 0

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Publish this document?"
      target={`${document.key} (${document.locale})`}
      description={
        impact.data ? (
          <Summary impact={impact.data} problems={problems} />
        ) : impact.isError ? null : (
          'Checking what this changes…'
        )
      }
      action={
        impact.isError ? (
          <Button variant="outline" size="sm" onClick={() => void impact.refetch()}>
            Try again
          </Button>
        ) : undefined
      }
      error={error ?? (impact.isError ? errorMessage(impact.error) : null)}
      confirmDisabled={impact.data === undefined || refused}
      confirmLabel="Publish"
      onConfirm={onConfirm}
    />
  )
}

/**
 * What publishing would change, in the order it matters.
 *
 * Spans all the way down, lists included. This is rendered inside
 * `ConfirmDialog`'s description, which Radix wires as the dialog's
 * `aria-describedby` and renders as a `<p>` — so a `<ul>` or a `<div>` in here
 * is a block inside a paragraph, which is invalid HTML React warns about and
 * which browsers repair by closing the paragraph early. `role="list"` and
 * `role="listitem"` carry the semantics a screen reader needs, and
 * `display: list-item` carries the markers, without any of the nesting.
 */
function Summary({
  impact,
  problems,
}: {
  impact: PublishImpactView
  problems: [string, string][]
}) {
  const listed = impact.affects.slice(0, MAX_LISTED)
  const more = impact.affects.length - listed.length
  const count = impact.affects.length
  return (
    <>
      <span className="block">
        {impact.status === 'unchanged'
          ? `Version ${impact.version} is already live. Publishing again changes nothing.`
          : `Version ${impact.version} goes live for readers.`}
      </span>
      {count > 0 ? (
        <>
          <span className="mt-2 block">
            {`It also updates ${count} live document${count === 1 ? '' : 's'} that use${count === 1 ? 's' : ''} this one:`}
          </span>
          <span role="list" className="mt-1 block list-disc pl-5 font-mono text-xs">
            {listed.map((row) => (
              <span
                role="listitem"
                className="list-item"
                key={`${row.key}@${row.locale}`}
              >{`${row.key} (${row.locale})`}</span>
            ))}
          </span>
          {more > 0 || impact.affectsTruncated ? (
            <span className="block text-muted-foreground">
              {more > 0 ? `and ${more} more` : 'and more'}
            </span>
          ) : null}
        </>
      ) : null}
      {impact.fallbackLocales.length > 0 ? (
        <span className="mt-2 block">
          {impact.fallbackLocales.length === 1
            ? `Readers in ${impact.fallbackLocales[0]} get this version too: that locale has no published translation of its own.`
            : `Readers in ${impact.fallbackLocales.join(', ')} get this version too: those locales have no published translation of their own.`}
        </span>
      ) : null}
      {problems.length > 0 ? (
        <>
          <span className="mt-2 block text-destructive">Publishing would be refused:</span>
          <span role="list" className="mt-1 block list-disc pl-5 text-xs">
            {problems.map(([path, message]) => (
              <span role="listitem" className="list-item" key={path}>
                {pathLedMessage(path, message)}
              </span>
            ))}
          </span>
        </>
      ) : null}
    </>
  )
}
