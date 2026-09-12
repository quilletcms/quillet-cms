import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/**
 * A dialog with more in it than a window holds: the shape of the new-key form
 * with a refusal on it at 768 px, which is where the height cap came from.
 */
function renderTallDialog() {
  return render(
    <Dialog open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New key</DialogTitle>
          <DialogDescription>A long form.</DialogDescription>
        </DialogHeader>
        {Array.from({ length: 40 }, (_, row) => (
          <p key={row}>Field {row + 1}</p>
        ))}
        <DialogFooter>
          <Button>Create key</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>,
  )
}

describe('Dialog', () => {
  // jsdom lays nothing out, so this is the structure the cap depends on: one
  // scroll container for the fields, and everything that has to stay in reach
  // either outside it or pinned to its edges. The browser half — the buttons
  // in view at a short window — is `followup-states.spec.ts`.
  it('scrolls its body and keeps the header, the footer and Close in reach', () => {
    renderTallDialog()
    const dialog = screen.getByRole('dialog')
    const body = dialog.querySelector<HTMLElement>('[data-slot="dialog-body"]')
    expect(body).not.toBeNull()

    // The body is the only thing that scrolls: the cap sits on the dialog,
    // the overflow on the body.
    expect(body).toHaveClass('overflow-y-auto')
    expect(dialog).not.toHaveClass('overflow-y-auto')
    expect(dialog).toHaveClass('max-h-[calc(100%-2rem)]')

    // Close is outside the scroll container, so it cannot scroll away.
    const close = within(dialog).getByRole('button', { name: 'Close' })
    expect(close.closest('[data-slot="dialog-body"]')).toBeNull()
    expect(close.closest('[data-slot="dialog-content"]')).toBe(dialog)

    // The header and the footer scroll with the body but stick to its edges,
    // so the title and the buttons are on screen wherever the person is.
    const footer = within(dialog).getByRole('button', { name: 'Create key' }).parentElement
    expect(footer).toHaveAttribute('data-slot', 'dialog-footer')
    expect(footer).toHaveClass('sticky', '-bottom-4')
    const header = within(dialog).getByRole('heading', { name: 'New key' }).parentElement
    expect(header).toHaveAttribute('data-slot', 'dialog-header')
    expect(header).toHaveClass('sticky', '-top-4')
  })
})
