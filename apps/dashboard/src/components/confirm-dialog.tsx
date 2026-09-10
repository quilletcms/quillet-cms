import { useRef, useState, type ReactNode } from 'react'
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
  /** What happens after confirming, in the person's terms. */
  description?: ReactNode
  confirmLabel: string
  /** The exact thing being destroyed, shown verbatim (spec §9.2). */
  target: string
  onConfirm: () => void | Promise<void>
  destructive?: boolean
}

/**
 * The last stop before something irreversible.
 *
 * A confirmation that does not name its target is a reflex, not a decision — so
 * the button stays disabled until `target` is actually on screen. The guard is
 * a ref rather than the `pending` flag because a second click can land in the
 * same tick as the first, before any state has re-rendered the button.
 */
export function ConfirmDialog({
  trigger,
  open: controlledOpen,
  onOpenChange,
  title,
  description,
  confirmLabel,
  target,
  onConfirm,
  destructive = false,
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

  function handleOpenChange(next: boolean) {
    if (next) fired.current = false
    setOpen(next)
  }

  async function handleConfirm() {
    if (fired.current) return
    fired.current = true
    setPending(true)
    try {
      await onConfirm()
      setOpen(false)
    } catch {
      // The caller owns the mutation and therefore owns showing the failure —
      // a banner on the page behind, usually. All this has to do is let the
      // person press the button again.
      fired.current = false
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            <strong
              className="font-medium text-foreground"
              ref={(node) => {
                setTargetShown(node !== null)
              }}
            >
              {target}
            </strong>
            {description ? <span className="mt-1 block">{description}</span> : null}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={pending}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={!targetShown || pending}
            onClick={handleConfirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
