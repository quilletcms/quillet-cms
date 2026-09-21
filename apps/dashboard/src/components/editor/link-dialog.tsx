import { useId, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldDescription, FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { BAD_SCHEME, schemeProblem } from '@/lib/link-address'

/** What the selection is linked to now, or nothing at all. */
function hrefOf(editor: Editor): string {
  const href: unknown = editor.getAttributes('link').href
  return typeof href === 'string' ? href : ''
}

/** Whether this is an absolute address at all, which is what `setLink` needs. */
function parses(address: string): boolean {
  try {
    new URL(address)
    return true
  } catch {
    return false
  }
}

/**
 * Where a link's address is typed.
 *
 * A dialog rather than a prompt, because an address is a field: it has a label,
 * it has a rule about what it may be, and the refusal belongs under the box
 * rather than in an alert somebody has to dismiss to fix it.
 *
 * One module for both TipTap surfaces — the rich text field and the Markdown
 * document — rather than a copy each. The two editors differ in what they may
 * hold; what a link *is* does not differ at all, and two dialogs would be two
 * chances to disagree about which addresses the API accepts.
 *
 * It opens on whatever the selection already links to, so changing an address
 * is an edit rather than a retype — read once, at mount, which is the moment
 * of the press: the caller renders this only while it is open, so there is no
 * later render for a moved cursor to leak in through.
 *
 * `onClose` is told *why*, because the answer decides where the keyboard goes.
 * Applying or removing a link puts the caret back in the body itself, and a
 * caller that then restored focus to the button would make every link end with
 * a trip back into the text. A dismissal leaves focus nowhere — the dialog is
 * unmounted by its own closing, so Radix's focus scope never restores — and
 * that is the case a caller has to answer for. Reported rather than guessed at
 * from `document.activeElement`: TipTap focuses the view inside a
 * `requestAnimationFrame`, so at the moment the press is handled the body has
 * not taken it back yet, and a caller reading the DOM would steal it.
 */
export function LinkDialog({
  editor,
  onClose,
}: {
  editor: Editor | null
  onClose: (reason: 'applied' | 'dismissed') => void
}) {
  const [address, setAddress] = useState(() => (editor === null ? '' : hrefOf(editor)))
  // Generated rather than fixed, because there may be two of these on a page
  // now: the schema form's rich text field and a Markdown body's toolbar.
  const id = useId()

  const problem = schemeProblem(address)
  const empty = address.trim() === ''
  // Refused before the API sees it, and for the same reason: an address the
  // API will not store is one this editor should not have offered.
  const blocked = empty || problem !== null || !parses(address)

  function apply() {
    if (editor === null || blocked) return
    editor.chain().focus().extendMarkRange('link').setLink({ href: address }).run()
    onClose('applied')
  }

  function clear() {
    if (editor === null) return
    editor.chain().focus().extendMarkRange('link').unsetLink().run()
    onClose('applied')
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        // Escape, the overlay, and Cancel — which is a `DialogClose` — all
        // arrive here; Apply and Remove never do.
        if (!next) onClose('dismissed')
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Link</DialogTitle>
        </DialogHeader>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-address`} className="text-sm font-medium">
            Address
          </label>
          <Input
            id={`${id}-address`}
            value={address}
            autoComplete="off"
            aria-invalid={problem === null ? undefined : true}
            aria-describedby={problem === null ? `${id}-help` : `${id}-error`}
            onChange={(event) => setAddress(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              apply()
            }}
          />
          {problem === null ? (
            <FieldDescription id={`${id}-help`}>{BAD_SCHEME}</FieldDescription>
          ) : (
            <FieldError id={`${id}-error`}>{problem}</FieldError>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={clear}>
            Remove link
          </Button>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button onClick={apply} disabled={blocked}>
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
