import { useRef } from 'react'
import { EllipsisVertical, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Referrers } from './use-referrers'

interface RowMenuProps {
  /** The document's leaf name — what the row is called, so the menu is named after it. */
  name: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * What the row knows about the documents pointing at it. Said on the items
   * rather than discovered in the dialog, so a refused action looks refused
   * before it is picked.
   */
  referrers: Referrers
  /**
   * A refusal the *key* makes, whatever points at the document — today only a
   * singleton's instance (§6.6) — or `null` for a row neither action is fixed
   * on.
   *
   * Separate from `referrers` because it is a different fact and a different
   * answer: what points here can be removed, and this cannot. It is also the
   * one refusal with nowhere else to be said — the dialogs behind these items
   * explain a reference by naming the documents, and there is nothing to name
   * here — so it is said in the menu, and picking the item does nothing.
   */
  fixed: string | null
  onRename: () => void
  onDelete: () => void
  /**
   * Called when the menu closes with nothing picked, to put focus back on the
   * row. Radix would put it on the trigger, which is inside the row and out of
   * the tab order: from there Enter would open the menu *and* the row's link,
   * and the arrows would move the tree from a button nobody meant to be on.
   */
  onDismiss: () => void
}

/**
 * The actions a document row has, in a menu anybody can see.
 *
 * The trigger is drawn on hover and on focus within the row and hidden the
 * rest of the time — forty ellipses down a sidebar are noise, one under the
 * pointer is an affordance — and it is out of the tab order: the tree is one
 * tab stop, and a row is reached with the arrows, not with Tab. Each item
 * names the key that does the same thing from the row itself, which is the
 * rule that a shortcut is only a shortcut if somebody is told it exists.
 *
 * The items open the dialogs the tree renders beside this menu rather than
 * containing them: a menu closes on select and takes its children with it.
 * When one is picked the menu leaves focus alone, because the dialog is about
 * to take it — returning it to the trigger first is a fight the dialog wins,
 * but only after the trigger has flashed.
 *
 * Not modal: a modal menu hides the rest of the page from assistive
 * technology while it is open, which for a dialog is the point and for a
 * three-item menu on one row is the whole sidebar going quiet.
 */
export function RowMenu({
  name,
  open,
  onOpenChange,
  referrers,
  fixed,
  onRename,
  onDelete,
  onDismiss,
}: RowMenuProps) {
  const picked = useRef(false)
  const pick = (action: () => void) => () => {
    picked.current = true
    action()
  }
  // A pointer pressed elsewhere is on its way to that somewhere; Radix leaves
  // focus alone then, and so does this.
  const outside = useRef(false)
  // `aria-disabled` rather than `disabled`, the trade the Form tab makes: a
  // control that cannot be reached can never say why it is there. A reference
  // still opens its dialog — onto the reason rather than onto the question,
  // and that dialog is where the documents are named — while a fixed key does
  // not, because there is nothing further for a dialog to say and opening one
  // would look like a question.
  const reason = fixed ?? referrers.reason
  const blocked = fixed !== null || referrers.blocked
  const refused = {
    'aria-disabled': blocked || undefined,
    'aria-description': reason ?? undefined,
    // A colour that passes rather than a dimmed one that does not.
    // `aria-disabled` is not `disabled`, so axe does not exempt these items,
    // and the half opacity this used to carry measured 3.71:1 on the popover —
    // 2.4:1 on the destructive item, which starts at 4.76:1 and has the least
    // to give. The muted token is 4.73:1 here, and beside items at 19.79:1 it
    // is plainly the pair that cannot be picked.
    className: blocked ? 'text-muted-foreground' : undefined,
  }
  // Picked, not merely hovered: the sentence is in the menu for everybody, and
  // the item stays reachable so a keyboard can land on it and hear why.
  const refuse = (event: Event) => {
    if (fixed === null) return
    event.preventDefault()
  }
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          tabIndex={-1}
          data-row-action="menu"
          aria-label={`Actions for ${name}`}
          className="shrink-0 opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
        >
          <EllipsisVertical aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-40"
        onInteractOutside={() => {
          outside.current = true
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const wasPicked = picked.current
          const wasOutside = outside.current
          picked.current = false
          outside.current = false
          if (!wasPicked && !wasOutside) onDismiss()
        }}
      >
        <DropdownMenuItem
          onSelect={(event) => {
            refuse(event)
            if (fixed === null) pick(onRename)()
          }}
          {...refused}
        >
          <Pencil aria-hidden="true" />
          Rename <DropdownMenuShortcut>(F2)</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          // Not destructive while it is refused: an action that cannot be taken
          // destroys nothing, and the red it would be drawn in is the one
          // colour on this menu with nothing left to dim.
          variant={blocked ? undefined : 'destructive'}
          onSelect={(event) => {
            refuse(event)
            if (fixed === null) pick(onDelete)()
          }}
          {...refused}
        >
          <Trash2 aria-hidden="true" />
          Delete <DropdownMenuShortcut>(Del)</DropdownMenuShortcut>
        </DropdownMenuItem>
        {/* Drawn as well as described, because `aria-description` is not
            something a sighted keyboard user can read — the Components
            library's own row menu says its refusal the same way. */}
        {reason === null ? null : (
          <DropdownMenuLabel className="max-w-56 text-xs font-normal text-wrap text-muted-foreground">
            {reason}
          </DropdownMenuLabel>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
