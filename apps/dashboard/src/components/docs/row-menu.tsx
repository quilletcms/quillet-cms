import { useRef } from 'react'
import { EllipsisVertical, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
  // control that cannot be reached can never say why it is there. Both still
  // open — onto the reason rather than onto the question.
  const refused = {
    'aria-disabled': referrers.blocked || undefined,
    'aria-description': referrers.reason ?? undefined,
    className: referrers.blocked ? 'opacity-50' : undefined,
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
        <DropdownMenuItem onSelect={pick(onRename)} {...refused}>
          <Pencil aria-hidden="true" />
          Rename <DropdownMenuShortcut>(F2)</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={pick(onDelete)} {...refused}>
          <Trash2 aria-hidden="true" />
          Delete <DropdownMenuShortcut>(Del)</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
