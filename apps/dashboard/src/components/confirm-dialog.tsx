import { useRef, useState, type ReactNode } from 'react'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

interface ConfirmDialogProps {
  /**
   * The control that opens it — rendered as the trigger, not wrapped by one.
   *
   * Omitted when nothing on screen opens the dialog: an unsaved-changes guard
   * is opened by an attempt to leave, and `open` is what says so.
   */
  trigger?: ReactNode
  /**
   * Controlled openness, for a dialog something other than a click opens. Left
   * out, the dialog owns the state itself, which is what a trigger wants.
   */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  title: string
  /**
   * What happens after confirming, in the person's terms.
   *
   * Announced as it changes, not merely printed: a dialog that has to find
   * something out before it can say what confirming would destroy — a count of
   * the documents going with an environment — opens on "Counting…" and swaps
   * the answer in. A screen reader reads a description once, when the dialog
   * opens, so without a live region the person who was told the dialog was
   * counting is never told it finished. Polite, because it is the answer to a
   * question they are already waiting for rather than an interruption; a
   * failure belongs in `error`, which is assertive.
   */
  description?: ReactNode
  /**
   * A control that belongs to the question rather than to the answer — the
   * retry for something the dialog could not find out, above all.
   *
   * Rendered beneath the description and *outside* it, because
   * `DialogDescription` is what Radix wires as the dialog's
   * `aria-describedby`: a screen reader reads that target as flat text, so a
   * button in there is announced as part of the sentence rather than as
   * something that can be pressed.
   */
  action?: ReactNode
  /**
   * Part of the answer that is not flat text — a list of links, above all.
   *
   * Rendered after the description and *outside* it, for the reason `action`
   * is: `DialogDescription` is what Radix wires as `aria-describedby`, and a
   * screen reader reads that target as one sentence — so an anchor in there is
   * announced as part of the prose rather than as something that can be
   * followed.
   */
  body?: ReactNode
  confirmLabel: string
  /** The exact thing being destroyed, shown verbatim (spec §9.2). */
  target: string
  /**
   * Why the last attempt failed, if it did.
   *
   * A modal covers the page it is over — the banner behind it is hidden from
   * sight and from assistive technology alike — so a failure has to be answered
   * inside the dialog or the person is left pressing a button that silently
   * does nothing. The caller owns the mutation and therefore the message; `null`
   * while there is nothing to report.
   */
  error?: string | null
  /**
   * Whether the thing being confirmed cannot be done at all.
   *
   * For a refusal that is known *before* the attempt — a document other
   * documents point at — where the dialog is the explanation rather than the
   * question: the reason goes in `error`, and the button that would have done
   * it is unavailable rather than waiting to fail.
   */
  confirmDisabled?: boolean
  onConfirm: () => void | Promise<void>
  destructive?: boolean
  /**
   * Where focus goes when the dialog closes, for a caller that knows better
   * than the default. Left alone, Radix returns it to whatever had focus when
   * the dialog opened — which, opened from a menu item, is an element that
   * closed with the menu. `preventDefault` on the event and focus something.
   */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * The last stop before something irreversible.
 *
 * A confirmation that does not name its target is a reflex, not a decision — so
 * the button stays disabled until `target` is actually on screen, and a target
 * of nothing but whitespace is on screen and names nothing. The guard is a ref
 * rather than the `pending` flag because a second click can land in the same
 * tick as the first, before any state has re-rendered the button.
 */
export function ConfirmDialog({
  trigger,
  open: controlledOpen,
  onOpenChange,
  title,
  description,
  action,
  body,
  confirmLabel,
  target,
  error = null,
  confirmDisabled = false,
  onConfirm,
  destructive = false,
  onCloseAutoFocus,
}: ConfirmDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const [targetShown, setTargetShown] = useState(false)
  const [pending, setPending] = useState(false)
  const fired = useRef(false)

  const open = controlledOpen ?? uncontrolledOpen

  function setOpen(next: boolean) {
    if (controlledOpen === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }

  async function handleConfirm() {
    if (fired.current) return
    fired.current = true
    setPending(true)
    try {
      await onConfirm()
      setOpen(false)
    } catch {
      // The caller owns the mutation and therefore owns the message, which it
      // hands back through `error`. All this has to do is let the person press
      // the button again — or cancel, now that they know why.
    } finally {
      // The attempt is over, so the guard comes off — whether it succeeded or
      // not, and whoever opens the dialog next.
      //
      // Released here rather than when the dialog opens, because Radix calls
      // `onOpenChange` only when *Radix* changes openness: a parent that owns
      // `open` and flips it is never heard, so a dialog that stays mounted
      // between attempts kept this attempt's guard and refused every later one
      // — Retry after a 429, Promote after "Compare again", Promote after
      // "Deselect them" all armed the button and sent nothing. Nothing is lost
      // by releasing it here: a second click can only land while `onConfirm`
      // is still running, and for the whole of that window the guard is set
      // and the button is disabled.
      fired.current = false
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            <strong
              className="font-medium text-foreground"
              ref={(node) => {
                setTargetShown(node !== null && target.trim().length > 0)
              }}
            >
              {target}
            </strong>
            {description ? (
              <span role="status" className="mt-1 block">
                {description}
              </span>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {body ? <div className="-mt-2 text-sm">{body}</div> : null}

        {action ? <div className="-mt-2 text-sm">{action}</div> : null}

        {/* Between what is about to happen and the button that would do it,
            because that is the order the decision is made in. `Banner`'s error
            tone carries `role="alert"`, so it is announced rather than waited
            for. Only with something to say: an empty string is a caller with
            nothing to report, not an empty red box. */}
        {error ? <Banner tone="error">{error}</Banner> : null}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={pending}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={!targetShown || pending || confirmDisabled}
            onClick={handleConfirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
