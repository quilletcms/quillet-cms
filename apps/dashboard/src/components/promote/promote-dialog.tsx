import { useState } from 'react'
import { nameKeys } from '@/lib/name-keys'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { FieldLayout } from '@/components/form/field'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import type { CompareItem } from '@/api/hooks/promotion'

interface PromoteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  from: string
  to: string
  /** The rows the selection covers, so the dialog counts what it will do. */
  selected: CompareItem[]
  /** Whether the footer's checkbox is on, which changes two sentences and a button. */
  publish: boolean
  onConfirm: (message: string) => void | Promise<void>
}

/**
 * The question a promotion asks before it writes (§9.5).
 *
 * It counts and it names: the writes as two numbers, because nobody reads
 * fourteen keys to find out how many are new, and the **deletions in full**,
 * because a deletion is the one thing here that destroys something and a count
 * of them is not a decision anybody can make. Five, then a count — `nameKeys`'
 * rule, so the two places in this dashboard that name-some-then-count stop at
 * the same place.
 *
 * The closing sentence is the one thing the checkbox in the footer changes
 * about this dialog, and it is spelled out rather than implied: "nothing is
 * published" and "they are published as soon as the promotion finishes" are
 * different promises, and the person confirming is entitled to the one that
 * is true.
 */
export function PromoteDialog({
  open,
  onOpenChange,
  from,
  to,
  selected,
  publish,
  onConfirm,
}: PromoteDialogProps) {
  const [message, setMessage] = useState('')

  const added = selected.filter((item) => item.status === 'added')
  const deleted = selected.filter((item) => item.status === 'removed')
  // Everything that is neither: a `changed` row and an `unchanged` row both
  // become a version in the target, and the sentence is about what lands.
  const changed = selected.length - added.length - deleted.length

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        // A message belongs to the attempt it was typed for, not to the screen,
        // and this dialog stays mounted between attempts — so it is dropped
        // when the dialog closes rather than when the next one opens.
        if (!next) setMessage('')
        onOpenChange(next)
      }}
      title={copy.promote.confirmTitle(selected.length, from, to)}
      target={`${from} → ${to}`}
      description={
        <>
          <span className="block">{copy.promote.willWrite(added.length, changed, to)}</span>
          {deleted.length > 0 ? (
            <span className="mt-1 block">
              {copy.promote.willDelete(
                nameKeys(deleted.map((item) => `${item.key} (${item.locale})`)),
                deleted.length,
                to,
              )}
            </span>
          ) : null}
          <span className="mt-2 block">
            {publish ? copy.promote.publishedWith(to) : copy.promote.draftsOnly(to)}
          </span>
        </>
      }
      body={
        <FieldLayout label={copy.promote.messageLabel} help={copy.promote.messageHelp(to, from)}>
          {(wiring) => (
            <Input
              {...wiring}
              autoComplete="off"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          )}
        </FieldLayout>
      }
      // No `error`: this dialog closes as the run starts, so a refusal never
      // arrives while it is open. §9.6 puts every one of them on the page —
      // on the banner for what is about the call, and on the row for what is
      // about an entry — which is where they can actually be acted on.
      // A promotion that deletes is the one shape of this that destroys
      // something in the target, and the button says so.
      destructive={deleted.length > 0}
      confirmLabel={publish ? copy.promote.confirmAndPublish : copy.promote.confirm}
      onConfirm={() => onConfirm(message)}
    />
  )
}
